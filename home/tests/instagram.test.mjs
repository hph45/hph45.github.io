import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { Window } from "happy-dom";
import { createProfileHandler, readEmbed, readDescription, refreshProfile, WEEK } from "../../supabase/functions/instagram-profile/profile.js";
import { startInstagramPhone } from "../../assets/instagram-phone.js";

const start = Date.parse("2026-12-01T19:16:14Z");
const iso = time => new Date(time).toISOString();
const profile = { username: "zebrabookclub", name: "Henry", posts: 34, followers: 8466, following: 35,
  avatar: "/assets/instagram/avatar.jpg", bio: "Books", tiles: [], checkedAt: iso(start) };
const img = "https://scontent.cdninstagram.com/example.jpg";
const wrap = c => '<script>setup(' + JSON.stringify({ contextJSON: JSON.stringify({ context: c }) }) + ')</script>';
const context = {
  type: "Profile", username: "zebrabookclub", full_name: "Henry", followers_count: 8466, posts_count: 34, profile_pic_url: img,
  graphql_media: [{ shortcode_media: {
    shortcode: "Post_1", display_url: img, edge_media_to_caption: { edges: [{ node: { text: "Our latest book." } }] },
  } }],
};

test("only the service role can reserve the weekly refresh, while the thumbnail bucket is public", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  `);
  await db.exec(await readFile(new URL("../../supabase/migrations/20261201000300_instagram_profile_cache.sql", import.meta.url), "utf8"));
  assert.equal((await db.query("select public from storage.buckets where id='instagram-profile-media'")).rows[0].public, true);
  for (const role of ["anon", "authenticated"]) {
    await db.exec("set role " + role);
    await assert.rejects(db.query("select profile from public.instagram_profile_cache"), { code: "42501" });
    await assert.rejects(db.query("update public.instagram_profile_cache set next_check_at=now()"), { code: "42501" });
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  const claim = "update public.instagram_profile_cache set next_check_at=now()+interval '7 days' where singleton and next_check_at='-infinity' returning singleton";
  assert.equal((await db.query(claim)).rows.length, 1);
  assert.equal((await db.query(claim)).rows.length, 0);
});

test("only the club's public profile supplies exact counts and public Instagram images", async () => {
  assert.equal(readEmbed(wrap(context)).followers, 8466);
  assert.throws(() => readEmbed(wrap({ ...context, username: "another_reader" })));
  assert.throws(() => readEmbed(wrap({ ...context, followers_count: "8.5K" })));
  assert.throws(() => readEmbed("Please log in"));
  assert.equal(readEmbed(wrap({ ...context, profile_pic_url: "https://example.com/avatar" })).avatar, null);
  const meta = '<meta name="description" content="8,466 Followers, 35 Following, 34 Posts - Henry (@zebrabookclub) on Instagram: &quot;Books &amp; readers&quot;">';
  assert.deepEqual(readDescription(meta), { followers: 8466, posts: 34, following: 35, bio: "Books & readers" });
  assert.equal(readDescription(meta.replace("8,466", "8.5K")).followers, undefined);
  const previous = { ...profile, tiles: [{ code: "Post_1", image: "/assets/instagram/Post_1.jpg" }] };
  let photoReads = 0;
  const next = await refreshProfile(previous, { now: () => start + WEEK,
    fetcher: async url => {
      if (url.endsWith("embed/")) return new Response(wrap(context));
      if (url.endsWith("zebrabookclub/")) return new Response(meta);
      photoReads++; return new Response(null, { status: 403 });
    }, storeImage: () => assert.fail("failed CDN reads cannot replace saved images") });
  assert.equal(photoReads, 1);
  assert.equal(next.avatar, previous.avatar);
  assert.equal(next.tiles[0].image, previous.tiles[0].image);
  assert.equal(next.tiles[0].caption, "Our latest book.");
  assert.equal(next.checkedAt, iso(start + WEEK));
  const metaOnly = await refreshProfile(previous, { now: () => start + WEEK,
    fetcher: async url => new Response(url.endsWith("embed/") ? "Unavailable" : meta.replace("8,466", "8,477")) });
  assert.equal(metaOnly.followers, 8477);
  assert.deepEqual(metaOnly.tiles, previous.tiles);
});

test("separate edge instances share a weekly reservation and retain dated data after an upstream failure", async () => {
  let time = start + WEEK, attempts = 0, saves = 0, fail = false;
  const row = { profile: { ...profile, checkedAt: iso(start + 1100) }, next_check_at: iso(time) };
  const actions = {
    now: () => time, read: async () => ({ ...row }),
    reserve: async (previous, next) => {
      if (row.next_check_at !== previous) return false;
      row.next_check_at = next; return true;
    },
    refresh: async () => {
      attempts++;
      if (fail) throw Error("temporarily unavailable");
      return { ...profile, posts: 35, followers: 8450, checkedAt: iso(time) };
    },
    save: async (updated, deadline) => { assert.equal(row.next_check_at, deadline); row.profile = updated; saves++; },
  };
  const request = new Request("https://example.test/instagram-profile");
  const read = () => createProfileHandler(actions)(request);
  const results = await Promise.all(Array.from({ length: 10 }, read));
  assert.ok(results.every(response => response.status === 200));
  assert.equal(attempts, 1); assert.equal(saves, 1);
  for (const response of results) {
    const result = await response.json();
    assert.equal(result.nextCheckAt, iso(time + (result.followers === profile.followers ? 60000 : WEEK)));
  }
  // Followers can decline and archived posts can change the count in either direction.
  assert.equal((await (await read()).json()).followers, 8450);
  time += WEEK - 1; await read(); assert.equal(attempts, 1);
  time++; fail = true;
  const lastGood = await (await read()).json();
  assert.equal(lastGood.checkedAt, iso(start + WEEK)); assert.equal(attempts, 2);
  time += 120000;
  const stale = await (await read()).json();
  assert.equal(stale.nextCheckAt, iso(start + 3 * WEEK)); assert.equal(attempts, 2);
  const denied = await createProfileHandler(actions)(new Request(request.url, { method: "POST" }));
  assert.equal(denied.status, 405);
});

for (const reduced of [false, true]) {
  test(`phone tilt, bio link and counter timing follow scroll and motion preferences (reduced motion: ${reduced})`, async t => {
    const w = new Window(); t.after(() => w.close());
    const html = await readFile(new URL("../../index.html", import.meta.url), "utf8");
    const d = w.document, page = new w.DOMParser().parseFromString(html, "text/html");
    d.body.append(d.importNode(page.querySelector("[data-instagram-endpoint]"), true));
    const phone = d.querySelector("figure"), value = key => phone.querySelector(`[data-ig-count=${key}] [aria-hidden]`).textContent;
    const counters = phone.querySelector(".instagram-counts");
    assert.equal(phone.querySelector("figcaption"), null);
    assert.equal(page.getElementById("top"), page.body);
    let intersect, raf, reads = 0, clock = 0, delay, top = 550;
    const observed = new Set();
    w.IntersectionObserver = class {
      constructor(callback) {
        intersect = (visible, fraction) => callback([
          { target: phone, isIntersecting: visible, intersectionRatio: Number(visible) },
          { target: counters, isIntersecting: fraction > 0, intersectionRatio: fraction },
        ]);
      }
      observe(target) { observed.add(target); }
    };
    w.innerHeight = 800;
    t.mock.method(phone, "getBoundingClientRect", () => ({ top, height: 500 }));
    w.matchMedia = () => ({ matches: reduced, addEventListener() {} });
    t.mock.method(w.performance, "now", () => clock);
    w.requestAnimationFrame = fn => { raf = fn; return 1; }; w.cancelAnimationFrame = () => { raf = null; };
    w.setTimeout = (_fn, wait) => { delay = wait; return 1; }; w.clearTimeout = () => {};
    w.fetch = async () => {
      reads++;
      return Response.json({ ...profile, followers: 8900, posts: 41, checkedAt: iso(start + WEEK), nextCheckAt: iso(Date.now() + WEEK) });
    };
    startInstagramPhone(phone, w); assert.equal(reads, 0);
    const corners = [...phone.querySelectorAll('.iphone-band[aria-hidden="true"] .iphone-corner')];
    assert.equal(corners.length, 4);
    assert.ok(corners.every(corner => corner.querySelectorAll(".iphone-edge").length > 1));
    assert.equal(phone.querySelector(".instagram-actions a").href, "https://www.instagram.com/zebrabookclub/");
    assert.equal(phone.querySelector(".instagram-actions a:last-child").href, "https://ig.me/m/zebrabookclub");
    assert.deepEqual(observed, new Set([phone, counters]));
    intersect(true, 0.1);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(phone.dataset.igCheckedAt, iso(start + WEEK));
    assert.equal(phone.querySelector(".instagram-bio").textContent, "Books");
    const bioLink = phone.querySelector(".instagram-biography a");
    assert.equal(bioLink.textContent, "zebrabookclub.com");
    assert.equal(bioLink.getAttribute("href"), "#top");
    assert.equal(bioLink.target, "");
    assert.ok(!raf);

    const lean = () => phone.style.getPropertyValue("--phone-lean");
    assert.equal(lean(), reduced ? "" : "-1.000");
    top = 150; w.dispatchEvent(new w.Event("scroll"));
    assert.equal(lean(), reduced ? "" : "0.000");
    top = -250; w.dispatchEvent(new w.Event("scroll"));
    assert.equal(lean(), reduced ? "" : "1.000");
    top = 550; w.dispatchEvent(new w.Event("scroll"));
    assert.equal(lean(), reduced ? "" : "-1.000");

    intersect(true, 1);
    if (reduced) {
      assert.ok(!raf);
    } else {
      assert.equal(value("followers"), "0");
      clock = 1400; raf(clock);
      assert.equal(value("posts"), "41"); assert.equal(value("followers"), "1,558");
      clock = 4000; raf(clock);
      assert.equal(value("followers"), "4,450");
      intersect(true, 0); assert.ok(!raf);
      clock = 10000; intersect(true, 1);
      clock = 12000; raf(clock);
      assert.equal(value("followers"), "6,675");
      clock = 14000; raf(clock);
    }
    assert.equal(value("followers"), "8,900"); assert.equal(value("posts"), "41");
    assert.equal(phone.querySelector('[data-ig-count="posts"] .visually-hidden').textContent, "41");
    assert.ok(delay > WEEK - 2000);
    intersect(false, 0); intersect(true, 1); assert.equal(reads, 1); assert.equal(value("followers"), "8,900");
  });
}
