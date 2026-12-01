export const USERNAME = "zebrabookclub";
export const PROFILE_URL = `https://www.instagram.com/${USERNAME}/`;
export const WEEK = 7 * 24 * 60 * 60 * 1000;

const count = value => Number.isSafeInteger(value) && value >= 0;

function imageURL(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      (url.hostname.endsWith(".cdninstagram.com") || url.hostname.endsWith(".fbcdn.net")) ? url.href : null;
  } catch { return null; }
}

// The official public profile embed carries a JSON string inside its HTML.
// Decode the string as data without running Instagram's scripts.
export function readEmbed(html) {
  const match = /"contextJSON"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(html);
  const context = match && JSON.parse(JSON.parse(match[1])).context;
  if (context?.type !== "Profile" || context.username !== USERNAME ||
      !count(context.followers_count) || !count(context.posts_count) || !Array.isArray(context.graphql_media)) {
    throw new Error("Instagram profile unavailable");
  }
  const tiles = [];
  for (const item of context.graphql_media.slice(0, 6)) {
    const post = item?.shortcode_media;
    if (!post || !/^[A-Za-z0-9_-]{1,40}$/.test(post.shortcode || "")) continue;
    const image = imageURL(post.display_resources?.[0]?.src) || imageURL(post.display_url);
    const caption = post.edge_media_to_caption?.edges?.[0]?.node?.text;
    tiles.push({ code: post.shortcode, image, caption: typeof caption === "string" ? caption.trim().slice(0, 140) : "" });
  }
  return { username: USERNAME, name: String(context.full_name || USERNAME).slice(0, 100),
    followers: context.followers_count, posts: context.posts_count, avatar: imageURL(context.profile_pic_url), tiles };
}

export function readDescription(html) {
  const tag = html.match(/<meta\b[^>]*\bname=["']description["'][^>]*>/i)?.[0] ||
    html.match(/<meta\b[^>]*\bproperty=["']og:description["'][^>]*>/i)?.[0];
  const raw = tag?.match(/\bcontent=(["'])([\s\S]*?)\1/i)?.[2] || "";
  const entities = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };
  const text = raw.replace(/&(amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi, (whole, key) => {
    if (Object.hasOwn(entities, key)) return entities[key];
    const point = key.startsWith("#x") ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return Number.isInteger(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  });
  if (!text.includes(`(@${USERNAME})`)) return {};
  const totals = text.match(/^\s*([\d,]+) Followers?,\s*([\d,]+) Following,\s*([\d,]+) Posts?\b/i);
  const [followers, following, posts] = (totals?.slice(1) || []).map(value => Number(value.replaceAll(",", "")));
  const bio = text.match(/on Instagram:\s*"([\s\S]*)"\s*$/i);
  return { ...([followers, following, posts].every(count) ? { followers, following, posts } : {}),
    ...(bio ? { bio: bio[1].trim().slice(0, 300) } : {}) };
}

async function get(url, fetcher) {
  const response = await fetcher(url, { redirect: "error", signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("Instagram request failed");
  return response;
}

export async function refreshProfile(previous, { fetcher = fetch, storeImage, now = Date.now }) {
  const [embed, description] = await Promise.all([
    get(PROFILE_URL + "embed/", fetcher).then(response => response.text()).then(readEmbed).catch(() => null),
    get(PROFILE_URL, fetcher).then(response => response.text()).then(readDescription).catch(() => ({})),
  ]);
  if (!embed) {
    if (!count(description.followers) || !count(description.posts) || !previous) throw new Error("Instagram profile unavailable");
    return { ...previous, ...description, tiles: description.posts ? previous.tiles : [], checkedAt: new Date(now()).toISOString() };
  }
  const cacheImage = async (key, url, fallback) => {
    if (!url) return fallback;
    try {
      const response = await get(url, fetcher);
      const type = response.headers.get("content-type")?.split(";")[0];
      if (!["image/jpeg", "image/png", "image/webp"].includes(type) || Number(response.headers.get("content-length")) > 2097152) return fallback;
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!bytes.length || bytes.length > 2097152) return fallback;
      return await storeImage(key, bytes, type);
    } catch { return fallback; }
  };
  const [avatar, tiles] = await Promise.all([
    cacheImage("avatar", embed.avatar, previous?.avatar || "/assets/instagram/avatar.jpg"),
    Promise.all(embed.tiles.map(async tile => {
      const saved = previous?.tiles.find(post => post.code === tile.code);
      const image = saved?.image || await cacheImage(tile.code, tile.image, null);
      return image ? { ...tile, image } : null;
    })),
  ]);
  return { ...embed, avatar, tiles: tiles.filter(Boolean),
    bio: description.bio ?? previous?.bio ?? "", following: description.following ?? previous?.following ?? null,
    checkedAt: new Date(now()).toISOString() };
}

export function createProfileHandler({ read, reserve, refresh, save, now = Date.now }) {
  const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS" };
  const unavailable = () => Response.json({ error: "Instagram profile is temporarily unavailable." },
    { status: 503, headers: { ...headers, "Cache-Control": "no-store", "Retry-After": "60" } });

  return async request => {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, OPTIONS" } });
    try {
      let { profile, next_check_at: nextCheck } = await read();
      const time = now();
      if (!(Date.parse(nextCheck) > time)) {
        const deadline = new Date(time + WEEK).toISOString();
        if (await reserve(nextCheck, deadline)) {
          nextCheck = deadline;
          try {
            const updated = await refresh(profile);
            await save(updated, deadline);
            profile = updated;
          } catch { /* Serve the last successful snapshot with its original date. */ }
        } else {
          ({ profile, next_check_at: nextCheck } = await read());
        }
      }
      if (!profile) return unavailable();
      // A parallel request may still be writing this week's snapshot.
      const deadline = Date.parse(nextCheck);
      const reservedAt = deadline - WEEK;
      const inFlight = Date.parse(profile.checkedAt) < reservedAt && time < reservedAt + 60000;
      const nextRead = inFlight ? reservedAt + 60000 : deadline;
      const maxAge = Math.max(0, Math.floor((nextRead - now()) / 1000));
      return Response.json({ ...profile, nextCheckAt: new Date(nextRead).toISOString() },
        { headers: { ...headers, "Cache-Control": `public, max-age=${maxAge}` } });
    } catch { return unavailable(); }
  };
}
