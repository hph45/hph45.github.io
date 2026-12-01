import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { createProfileHandler, refreshProfile } from "./profile.js";

const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
const client = createClient(Deno.env.get("SUPABASE_URL")!, keys.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const table = () => client.from("instagram_profile_cache");
const media = client.storage.from("instagram-profile-media");

Deno.serve(createProfileHandler({
  async read() {
    const { data, error } = await table().select("profile,next_check_at").eq("singleton", true).single();
    if (error) throw error;
    return data;
  },
  async reserve(previous: string, next: string) {
    // Compare and set in Postgres, across all visitors, cold starts and edge regions.
    const { data, error } = await table().update({ next_check_at: next }).eq("singleton", true)
      .eq("next_check_at", previous).select("singleton").maybeSingle();
    if (error) throw error;
    return Boolean(data);
  },
  refresh: (previous: object | null) => refreshProfile(previous, {
    async storeImage(key: string, bytes: Uint8Array<ArrayBuffer>, type: string) {
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const hash = Array.from(digest.slice(0, 10), n => n.toString(16).padStart(2, "0")).join("");
      const extension = type === "image/jpeg" ? "jpg" : type.split("/")[1];
      const path = `${key}-${hash}.${extension}`;
      const { error } = await media.upload(path, bytes, { contentType: type, cacheControl: "31536000", upsert: true });
      if (error) throw error;
      return media.getPublicUrl(path).data.publicUrl;
    },
  }),
  async save(profile: object, deadline: string) {
    const { data, error } = await table().update({ profile }).eq("singleton", true)
      .eq("next_check_at", deadline).select("singleton").single();
    if (error || !data) throw new Error("Instagram cache reservation expired");
  },
}));
