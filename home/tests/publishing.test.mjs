import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, readdir, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Window } from "happy-dom";
import { fetchPublicSnapshot, writePublicSnapshot } from "../../scripts/refresh-public-map.mjs";
import { parseCommunityStats, refreshCommunityStats, renderReaderMap } from "../../scripts/refresh-community-stats.mjs";
import { buildPages, PUBLIC_FILES } from "../../scripts/build-pages.mjs";

const now = Date.parse("2026-11-02T12:00:00Z");
const sample = () => ({ generated_at: new Date(now).toISOString(), total_members: 1,
  cities: [{ id: 1, name: "Oakland", region: "California", country: "United States", latitude: 37.8, longitude: -122.27, member_count: 1 }] });
const temporary = async t => { const folder = await mkdtemp(join(tmpdir(), "zbc-publishing-test-")); t.after(() => rm(folder, { recursive: true, force: true })); return folder; };

test("publishing reads the public aggregate once and strips unexpected personal fields", async () => {
  let calls = 0;
  const data = sample(); data.profiles = [{ email: "private@example.invalid" }]; data.cities[0].user_ids = ["private"];
  const result = await fetchPublicSnapshot({ now: () => now, fetch: async (url, options) => {
    calls++; assert.match(url, /\/rpc\/get_public_matchmaking_map$/);
    assert.equal(options.headers.apikey.startsWith("sb_publishable_"), true);
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.credentials, "omit"); assert.equal(options.body, "{}");
    return { ok: true, json: async () => data };
  } });
  assert.deepEqual(result, sample()); assert.equal(calls, 1);
});

test("failed, stale, and malformed snapshots never replace a known-good publication", async t => {
  const file = join(await temporary(t), "map.json"); await writeFile(file, JSON.stringify(sample()));
  for (const response of [{ ok: false, status: 503 },
    { ok: true, json: async () => ({ ...sample(), total_members: 9 }) },
    { ok: true, json: async () => ({ ...sample(), generated_at: new Date(now - 2 * 60 * 60 * 1000).toISOString() }) }]) {
    await assert.rejects(writePublicSnapshot(file, { now: () => now, fetch: async () => response }));
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")), sample());
  }
});

test("published community totals match the pages and the named countries match the map", async () => {
  const read = path => readFile(new URL(`../../${path}`, import.meta.url), "utf8");
  const stats = parseCommunityStats(JSON.parse(await read("assets/community-stats.json")));
  const community = await read("community-stats/index.html");
  const press = await read("press/index.html");
  for (const field of ["active_accounts", "reader_country_count", "matches_made"]) {
    const marker = `<!-- stats:${field} -->${stats[field].toLocaleString("en-US")}<!-- /stats:${field} -->`;
    assert.ok(community.includes(marker), field);
    if (field === "active_accounts") assert.ok(press.includes(marker), field);
  }
  for (const page of [community, press]) assert.ok(page.includes(`<time datetime="${stats.measured_at}">`));
  assert.equal(await read("assets/community-readers-map.svg"), renderReaderMap(stats.reader_countries));
});

test("separately dated country details can accompany published totals but cannot be used for a database refresh", async t => {
  const current = { methodology_version: 2, measured_at: "2026-11-30T12:00:00Z", active_accounts: 3,
    matches_made: 1, reader_country_count: 2, reader_countries: [{ country: "Canada", latitude: 43.65, longitude: -79.38 }] };
  assert.throws(() => parseCommunityStats(current));
  const published = { ...current, totals_source: "https://zebrabookclub.com/community-stats/",
    reader_countries_snapshot: { measured_at: "2026-11-24T12:00:00Z", count: 1 } };
  assert.deepEqual(parseCommunityStats(published), published);
  assert.throws(() => parseCommunityStats({ ...published, reader_countries_snapshot: { measured_at: published.measured_at, count: 1 } }));
  assert.throws(() => parseCommunityStats({ ...published, reader_countries_snapshot: { ...published.reader_countries_snapshot, count: 2 } }));
  await assert.rejects(refreshCommunityStats(await temporary(t), published), /same database snapshot/);
  const complete = { ...current, reader_country_count: 1 };
  assert.deepEqual(parseCommunityStats({ rows: [complete] }), complete);
});

test("the Pages artifact contains public assets and excludes private snapshots and database tooling", async t => {
  const root = await temporary(t), source = join(root, "source"), destination = join(root, "site");
  const contents = {
    "index.html": '<div id="reviews-grid">\n<!-- published review cards -->\nold content\n<!-- /published review cards -->\n</div>',
    "book_club_current.csv": "Status,Author,Title,Note,Link\nCurrently reading,A,Current\nNext week,B,Next",
    "recommended_reviews.csv": "episode\n2\n1",
    "reviews.csv": 'Ep. #,Author,Title,Rating,#,Date,Link\n7,A,Newest,🦓,1\n6,B,Sixth,🦓🦓,2\n5,C,Fifth\n2,D,"Two, with <i> & signs",🦓🦓🦓,3\n1,E,One'
  };
  const files = [...PUBLIC_FILES, "assets/icons.svg", "assets/review-covers/sources.csv", "matchmaking/data/books.hash.json",
    ".matchmaking-private/members.json", "supabase/migrations/private.sql", ".env", ".DS_Store", "assets/.secret", "matchmaking/src/app.js"];
  for (const file of files) {
    await mkdir(dirname(join(source, file)), { recursive: true });
    await writeFile(join(source, file), contents[file] ?? "fixture");
  }
  await buildPages(source, destination);
  assert.equal(await readFile(join(destination, "support/index.html"), "utf8"), "fixture", "The App Store support route must be published");
  for (const file of [...PUBLIC_FILES, "assets/icons.svg", "assets/review-covers/sources.csv", "matchmaking/data/books.hash.json"]) {
    if (file !== "index.html") assert.equal(await readFile(join(destination, file), "utf8"), contents[file] ?? "fixture");
  }
  const window = new Window();
  t.after(() => window.happyDOM.close());
  const page = new window.DOMParser().parseFromString(await readFile(join(destination, "index.html"), "utf8"), "text/html");
  const cards = [...page.querySelectorAll("#reviews-grid article.review-card")];
  assert.deepEqual(cards.map(card => card.querySelector("h3").textContent), ["Next", "Current", "Two, with <i> & signs", "One", "Newest", "Sixth"]);
  assert.equal(cards[2].querySelector("i"), null);
  assert.equal(cards[2].querySelector(".review-tag").textContent, "Recommended");
  assert.equal(cards[2].querySelector(".review-rating").textContent, "🦓🦓🦓");
  assert.equal(await readFile(join(source, "index.html"), "utf8"), contents["index.html"]);
  for (const file of [".matchmaking-private", "supabase", ".env", ".DS_Store", "assets/.secret", "matchmaking/src"])
    await assert.rejects(readFile(join(destination, file)), error => error.code === "ENOENT");
  assert.equal((await readdir(destination)).includes(".nojekyll"), true);
  await assert.rejects(buildPages(source, destination), error => error.code === "EEXIST");
  await symlink(join(source, ".env"), join(source, "assets/leak.json"));
  await assert.rejects(buildPages(source, join(root, "unsafe")), /Symlinks/);
});
