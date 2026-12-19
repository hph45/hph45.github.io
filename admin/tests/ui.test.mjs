import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Window } from "happy-dom";
import { createAdminApp } from "../src/ui.js";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const ratings = counts => ({ total: counts.reduce((a, b) => a + b, 0), average: counts.some(Boolean) ? counts.reduce((sum, n, i) => sum + n * (i + 1), 0) / counts.reduce((a, b) => a + b, 0) : null, distribution: counts.map((review_count, i) => ({ rating: i + 1, review_count })) });
const sample = {
  generated_at: "2026-11-19T12:00:00Z", total_members: 20, active_members: 17, median_age: 31.5,
  city_count: 14, country_count: 2,
  reviews: { total_reviews: 8, reviewers: 6, reviewed_matches: 5, compatibility: ratings([0, 1, 1, 2, 4]), book: ratings([0, 0, 1, 1, 2]) },
  rounds: [
    { round_number: 1, week_start: "2026-11-02", first_released_at: "2026-11-01T23:58:00Z", account_count: 12,
      reviews: { total_reviews: 6, reviewers: 4, reviewed_matches: 3, compatibility: ratings([0, 1, 0, 1, 4]), book: ratings([0, 0, 0, 1, 2]) } },
    { round_number: 2, week_start: "2026-11-16", first_released_at: "2026-11-17T00:25:39Z", account_count: 18,
      reviews: { total_reviews: 2, reviewers: 2, reviewed_matches: 2, compatibility: ratings([0, 0, 1, 1, 0]), book: ratings([0, 0, 1, 0, 0]) } },
  ],
  age_groups: [{ label: "18–24", member_count: 5 }, { label: "25–34", member_count: 15 }],
  genders: [{ key: "woman", label: "Woman", member_count: 12 }, { key: "not_provided", label: "Not provided", member_count: 8 }],
  connection_types: [{ key: "romance", label: "Romance", member_count: 12 }, { key: "friends", label: "Friends", member_count: 15 }, { key: "business_partners", label: "Business partners", member_count: 8 }],
  countries: [{ country: "United States", member_count: 19, top_book: { work_id: "OL1W", title: "Favorite in the US", author: "An author", votes: 8 } }, { country: "Brazil", member_count: 1, top_book: { work_id: "OL2W", title: "Favorite in Brazil", author: "Another author", votes: 1 } }],
  cities: Array.from({ length: 14 }, (_, i) => ({ id: i + 1, name: i === 13 ? "São Paulo" : `City ${i + 1}`, region: "Region", country: i === 13 ? "Brazil" : "United States", latitude: 35, longitude: -120 + i * 10, member_count: i === 0 ? 7 : 1 })),
};
const success = () => ({ data: structuredClone(sample), error: null });
const sampleProfile = {
  display_name: "Example reader", age: 31, city: "Oakland", region: "California", country: "United States",
  intents: ["romance", "friends", "business_partners"], is_active: true, email_matches: false, location_preference: "same_city",
  favorite_books: [{ title: "Favorite one", author: "First author" }, { title: "Favorite two", author: "Second author" }, { title: "Favorite three", author: "Third author" }],
  gender: "other", interested_in: ["woman", "other"], age_min: 25, age_max: 120, romance_ideal_match: "A thoughtful reader.",
  friendship_interests: "Bookshops and coffee.", business_about: "A bookshop.", business_skills: "Events and community.", business_seeking: "An operations partner.", business_linkedin_url: "https://www.linkedin.com/in/reader",
};
const membersSuccess = () => ({ data: { total_count: 1, page: 1, page_size: 20, profiles: [structuredClone(sampleProfile)] }, error: null });
const samplePoems = [
  { slug: "example-one", title: "First example", author: "Example author", body: "First line.\nSecond line.\n\nAnother stanza.", language: "en", context: "Excerpt", source_url: "https://example.org/poem", source_label: "Source" },
  { slug: "example-two", title: "Second example", author: "Another author", body: "Una línea.\n\nOtra estrofa.", language: "es", translation: "One line.\n\nAnother stanza.", translation_note: "Translation for this test.", source_label: "Supplied text" },
];
const poetrySuccess = () => ({ data: structuredClone(samplePoems), error: null });
const zookSuccess = () => ({ data: [
  { puzzle: 4, date: "2026-12-18", distribution: [1, 2, 3, 4, 5, 2, 3] },
  { puzzle: 3, date: "2026-12-17", distribution: [0, 0, 0, 0, 0, 0, 0] },
  { puzzle: 2, date: "2026-12-16", distribution: [0, 0, 5, 1, 0, 0, 0] },
], error: null });
const forbidden = { data: null, error: { code: "42501", message: "ADMIN_ONLY" } };
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { resolve, promise }; };

async function setup(t, { signedIn = true, response = success(), profileResponse = membersSuccess(), poetryResponse = poetrySuccess(), zookResponse = zookSuccess(), autoStart = true } = {}) {
  const window = new Window({ url: "https://zebrabookclub.com/admin/", settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true, enableJavaScriptEvaluation: false } });
  window.document.write(html);
  const state = { session: signedIn ? { user: { id: "owner" } } : null, response, profileResponse, poetryResponse, zookResponse, calls: [], requests: [], unsubscribed: false };
  const client = {
    auth: {
      getSession: async () => ({ data: { session: state.session }, error: null }),
      onAuthStateChange(callback) { state.onAuth = callback; return { data: { subscription: { unsubscribe() { state.unsubscribed = true; } } } }; },
    },
    rpc: async (name, args) => {
      state.calls.push(name); state.requests.push({ name, args });
      if (name === "get_admin_zook_stats") return state.zookResponse;
      if (name === "get_admin_poetry") return state.poetryResponse;
      return name === "get_matchmaking_admin_profiles" ? state.profileResponse : state.response;
    },
  };
  const app = createAdminApp({ client, document: window.document, window, fetch: async () => ({ ok: false }) });
  const $ = selector => window.document.querySelector(selector);
  const event = async (selector, type = "click") => { $(selector).dispatchEvent(new window.Event(type, { bubbles: true })); await app.settled(); };
  const auth = (event, id = null) => { state.session = id ? { user: { id } } : null; state.onAuth(event, state.session); };
  t.after(async () => { app.destroy(); await window.happyDOM.close(); });
  if (autoStart) await app.start();
  return { app, window, state, $, event, auth };
}

test("the private member directory displays the saved distance radius", async t => {
  const response = membersSuccess();
  response.data.profiles[0].location_preference = "radius";
  response.data.profiles[0].match_radius_miles = 75;
  const { $ } = await setup(t, { profileResponse: response });
  assert.match($("#member-list").textContent, /Within 75 miles \(120.7 km\) of my city/);
  assert.doesNotMatch($("#member-list").textContent, /Best matches, any distance/);
});

test("the private member directory distinguishes a country preference from worldwide", async t => {
  const response = membersSuccess();
  response.data.profiles[0].location_preference = "same_country";
  const { $ } = await setup(t, { profileResponse: response });
  assert.match($("#member-list").textContent, /Anywhere in my country/);
});

test("signed-out visitors redirect without making a statistics request", async t => {
  const { $, state, window } = await setup(t, { signedIn: false });
  assert.equal(window.location.pathname, "/matchmaking/");
  assert.equal($("#admin-view").hidden, true);
  assert.deepEqual(state.calls, []);
});

test("Zook loads on demand with daily and all-days counts, percentages and separate unsolved results", async t => {
  const { $, event, state } = await setup(t);
  const bars = () => Array.from($("#zook-chart").children, row => row.querySelector("strong").textContent);
  assert.ok(!state.calls.includes("get_admin_zook_stats"));
  await event("#tab-zook");
  assert.equal($("#panel-zook").hidden, false);
  assert.equal($("#panel-matchmaking").hidden, true);
  assert.equal($("#zook-total").textContent, "20");
  assert.equal($("#zook-solved").textContent, "17 solved · 85%");
  assert.equal($("#zook-days [aria-pressed=true]").dataset.puzzle, "4");
  assert.deepEqual(bars(), ["1", "2", "3", "4", "5", "2", "3"]);
  assert.equal($("#zook-chart li:nth-child(6) .bar-fill").style.width, "10%");
  assert.match($("#zook-chart li:last-child").textContent, /Unsolved.*15%/);
  await event('[data-puzzle="3"] span');
  assert.equal($("#zook-total").textContent, "0");
  assert.equal($("#zook-solved").textContent, "No results yet");
  assert.deepEqual(bars(), Array(7).fill("0"));
  await event('[data-puzzle="0"]');
  assert.equal($("#zook-total").textContent, "26");
  assert.deepEqual(bars(), ["1", "2", "8", "5", "5", "2", "3"]);
  assert.equal(state.calls.filter(name => name === "get_admin_zook_stats").length, 1);
  await event('[data-puzzle="2"]');
  state.zookResponse.data[2].distribution[4] = 10;
  await event("#refresh-zook");
  assert.equal($("#zook-total").textContent, "16");
  assert.equal($("#zook-days [aria-pressed=true]").dataset.puzzle, "2");
});

test("Zook history pages by week and totals include days on other pages", async t => {
  const data = Array.from({ length: 8 }, (_, i) => ({
    puzzle: 9 - i, date: `2026-12-${23 - i}`, distribution: [1, 0, 0, 0, 0, 0, 0],
  }));
  const { $, event } = await setup(t, { zookResponse: { data, error: null } });
  await event("#tab-zook");
  assert.equal($("#newer-zook").disabled, true);
  await event("#older-zook");
  assert.equal($("#older-zook").disabled, true);
  assert.equal($("#zook-days [aria-pressed=true]").dataset.puzzle, "2");
  await event('[data-puzzle="0"]');
  assert.equal($("#zook-total").textContent, "8");
  await event("#newer-zook");
  assert.ok($('[data-puzzle="9"]'));
});

test("Zook distinguishes empty results from a failed request and recovers on refresh", async t => {
  const { $, state, event } = await setup(t, { zookResponse: { data: [], error: null } });
  await event("#tab-zook");
  assert.match($("#zook-status").textContent, /No daily results/);
  state.zookResponse = { data: null, error: new Error("Offline") };
  await event("#refresh-zook");
  assert.match($("#zook-status").textContent, /couldn’t load/);
  assert.equal($("#zook-results").hidden, true);
  state.zookResponse = zookSuccess();
  await event("#refresh-zook");
  assert.equal($("#zook-status").hidden, true);
  assert.equal($("#zook-results").hidden, false);
});

test("Zook is unavailable to non-owners and revocation clears rendered results", async t => {
  const denied = await setup(t, { response: forbidden });
  await denied.event("#tab-zook");
  await denied.event("#refresh-zook");
  assert.ok(!denied.state.calls.includes("get_admin_zook_stats"));
  const { $, event, window, state } = await setup(t);
  await event("#tab-zook");
  state.zookResponse = forbidden;
  await event("#refresh-zook");
  assert.equal(window.location.pathname, "/matchmaking/");
  assert.equal($("#admin-view").hidden, true);
  assert.equal($("#zook-days").textContent, "");
  assert.equal($("#zook-chart").textContent, "");
  assert.equal($("#zook-selection").textContent, "");
});

test("sign-out clears Zook history and a late refresh cannot restore it", async t => {
  const { $, auth, state, app, event } = await setup(t);
  await event("#tab-zook");
  const delayed = deferred();
  state.zookResponse = delayed.promise;
  $("#refresh-zook").click();
  $("#tab-zook").click();
  assert.equal(state.calls.filter(name => name === "get_admin_zook_stats").length, 2);
  auth("SIGNED_OUT");
  delayed.resolve(zookSuccess());
  await app.settled();
  for (const id of ["days", "total", "chart", "selection", "solved", "range"]) assert.equal($("#zook-" + id).textContent, "");
});

test("Kaizen loads once on demand and switching tabs preserves matchmaking", async t => {
  const { $, state, event } = await setup(t);
  assert.equal($("#panel-kaizen").hidden, true);
  assert.equal($("#panel-matchmaking").hidden, false);
  assert.ok(!state.calls.includes("get_admin_poetry"));
  await event("#tab-kaizen");
  assert.equal($("#tab-kaizen").getAttribute("aria-selected"), "true");
  assert.equal($("#tab-matchmaking").tabIndex, -1);
  assert.equal($("#panel-kaizen").hidden, false);
  assert.equal($("#panel-matchmaking").hidden, true);
  assert.equal($("#poetry-list").children.length, 2);
  await event('[data-poem="example-one"]');
  assert.equal($("#poem-dialog").open, true);
  assert.equal($("#poem-body").textContent, samplePoems[0].body);
  assert.equal($("#poem-title").textContent, samplePoems[0].title);
  assert.equal($("#poem-source a").rel, "noopener noreferrer");
  assert.equal($("#poem-translation-section").hidden, true);
  await event("#close-poem");
  assert.equal($("#poem-dialog").open, false);
  await event("#tab-matchmaking");
  assert.equal($("#panel-matchmaking").hidden, false);
  assert.equal($("#summary-total").textContent, "20");
  assert.equal($("#member-list").children.length, 1);
  await event("#tab-kaizen");
  await event('[data-poem="example-two"]');
  assert.equal($("#poem-body").lang, "es");
  assert.equal($("#poem-translation-section").hidden, false);
  assert.equal($("#poem-translation").textContent, samplePoems[1].translation);
  assert.equal($("#poem-translation-note").textContent, samplePoems[1].translation_note);
  assert.equal($("#poem-context").hidden, true);
  assert.equal($("#poem-source a"), null);
  assert.equal(state.calls.filter(name => name === "get_admin_poetry").length, 1);
});

test("admin tabs support arrow, Home, and End keys", async t => {
  const { $, window, app, state } = await setup(t);
  for (const [from, key, to] of [["matchmaking", "ArrowRight", "zook"], ["zook", "ArrowRight", "kaizen"], ["kaizen", "ArrowRight", "matchmaking"], ["matchmaking", "End", "kaizen"], ["kaizen", "Home", "matchmaking"], ["matchmaking", "ArrowLeft", "kaizen"]]) {
    $(`#tab-${from}`).dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true }));
    await app.settled();
    assert.equal(window.document.activeElement, $(`#tab-${to}`));
    assert.equal($(`#tab-${to}`).getAttribute("aria-selected"), "true");
  }
  assert.equal(state.calls.filter(name => name === "get_admin_poetry").length, 1);
});

test("poem text is never HTML and unsafe source URLs cannot become links", async t => {
  const data = structuredClone(samplePoems);
  data[0] = { ...data[0], title: "<img src=x>", author: "<script>unsafe()</script>", body: "<img onerror=unsafe()>", source_url: "javascript:unsafe()", source_label: "<img src=x>" };
  const { $, event, window } = await setup(t, { poetryResponse: { data, error: null } });
  await event("#tab-kaizen"); await event('[data-poem="example-one"]');
  assert.equal($("#poem-title").textContent, data[0].title);
  assert.equal($("#poem-body").textContent, data[0].body);
  assert.equal($("#poetry-list img"), null);
  assert.equal($("#poem-dialog img"), null);
  assert.equal($("#poem-source a"), null);
  assert.equal(window.localStorage.length, 0);
  assert.equal(window.sessionStorage.length, 0);
});

test("poetry failures support retry and empty collections are explicit", async t => {
  const { $, state, event } = await setup(t, { poetryResponse: { data: null, error: new Error("Offline") } });
  await event("#tab-kaizen");
  assert.equal($("#poetry-error").hidden, false);
  assert.equal($("#poetry-loading").hidden, true);
  assert.equal($("#poetry-list").children.length, 0);
  state.poetryResponse = poetrySuccess(); await event("#retry-poetry");
  assert.equal($("#poetry-error").hidden, true);
  assert.equal($("#poetry-list").children.length, 2);
  const empty = await setup(t, { poetryResponse: { data: [], error: null } });
  await empty.event("#tab-kaizen");
  assert.equal(empty.$("#poetry-empty").hidden, false);
});

test("non-admins cannot load poems and a revoked poetry request redirects", async t => {
  const denied = await setup(t, { response: forbidden });
  await denied.event("#tab-kaizen");
  assert.ok(!denied.state.calls.includes("get_admin_poetry"));
  assert.equal(denied.$("#poetry-list").children.length, 0);
  const { $, event, window } = await setup(t, { poetryResponse: forbidden });
  await event("#tab-kaizen");
  assert.equal(window.location.pathname, "/matchmaking/");
  assert.equal($("#admin-view").hidden, true);
  assert.equal($("#poem-body").textContent, "");
});

test("private poems and open readers are erased on sign-out, account change, navigation, and destruction", async t => {
  for (const action of ["sign-out", "switch", "navigation", "destroy"]) {
    const { $, app, state, auth, event, window } = await setup(t);
    await event("#tab-kaizen"); await event('[data-poem="example-one"]');
    assert.equal($("#poem-dialog").open, true);
    if (action === "destroy") app.destroy();
    else if (action === "navigation") window.dispatchEvent(new window.Event("pagehide"));
    else if (action === "sign-out") auth("SIGNED_OUT");
    else { state.response = forbidden; auth("SIGNED_IN", "another-member"); }
    await app.settled();
    assert.equal($("#poem-dialog").open, false);
    assert.equal($("#poem-body").textContent, "");
    assert.equal($("#poetry-list").children.length, 0);
    assert.equal($("#poem-source").textContent, "");
  }
});

test("late private poem responses cannot restore content after access changes", async t => {
  for (const action of ["sign-out", "switch", "navigation", "destroy"]) {
    const delayed = deferred();
    const { $, app, state, auth, window } = await setup(t, { poetryResponse: delayed.promise });
    $("#tab-kaizen").click(); $("#tab-kaizen").click();
    assert.equal(state.calls.filter(name => name === "get_admin_poetry").length, 1, "concurrent loads share a request");
    if (action === "destroy") app.destroy();
    else if (action === "navigation") window.dispatchEvent(new window.Event("pagehide"));
    else if (action === "sign-out") auth("SIGNED_OUT");
    else { state.response = forbidden; auth("SIGNED_IN", "another-member"); }
    delayed.resolve(poetrySuccess()); await app.settled();
    assert.equal($("#poetry-list").children.length, 0);
    assert.equal($("#poem-body").textContent, "");
    assert.equal($("#admin-view").hidden, true);
  }
});

test("signed-in non-admins and expired sessions redirect without rendering data", async t => {
  for (const error of [forbidden.error, { code: "PGRST301" }, { status: 401 }]) {
    const { $, window, state } = await setup(t, { response: { data: sample, error } });
    assert.equal(window.location.pathname, "/matchmaking/");
    assert.equal($("#admin-view").hidden, true);
    assert.equal($("#summary-total").textContent, "—");
    assert.deepEqual(state.calls, ["get_matchmaking_admin_stats"]);
  }
});

test("authorized aggregates render clear counts, shares, and a zoomable map", async t => {
  const { $, window, event, state } = await setup(t);
  assert.equal($("#admin-view").hidden, false);
  assert.equal($("#loading-view").hidden, true);
  assert.equal($("#summary-total").textContent, "20");
  assert.equal($("#summary-age").textContent, "31.5");
  assert.equal($("#population-note").textContent, "20 profiles · 17 active · 3 paused");
  assert.equal($("#age-chart li .bar-value").textContent, "525%");
  assert.equal($("#age-chart li .bar-fill").style.width, "25%");
  assert.match($("#gender-chart").textContent, /Not provided840%/);
  assert.match($("#connection-chart").textContent, /Friends1575%/);
  assert.equal(window.document.querySelectorAll(".map-marker").length, 14);
  const calls = state.calls.length;
  await event('[data-country="United States"]', "mouseenter");
  assert.equal($("#map-selection").textContent, "United States · 19 readers");
  await event(".map-marker", "mouseenter");
  assert.match($("#map-selection").textContent, /City 1.*7 readers/);
  assert.equal(state.calls.length, calls);
  await event("#map-zoom-in");
  assert.match($("#map-content").getAttribute("transform"), /scale\(1.5\)/);
  assert.equal(window.localStorage.length, 0, "no demographic data is persisted");
});

test("review charts show separate 1–5 star distributions, averages, and denominators without extra requests", async t => {
  const { $, state, window, event } = await setup(t);
  assert.equal($("#review-summary").textContent, "8 reviews · 6 readers · 5 matches");
  assert.equal($("#compatibility-average").textContent, "4.1");
  assert.equal($("#book-rating-average").textContent, "4.3");
  assert.equal($("#compatibility-count").textContent, "8 ratings");
  assert.equal($("#book-rating-count").textContent, "4 ratings");
  assert.deepEqual([...window.document.querySelectorAll("#compatibility-chart .bar-label > span:first-child")].map(node => node.textContent), ["1 star", "2 stars", "3 stars", "4 stars", "5 stars"]);
  assert.equal($("#compatibility-chart li:nth-child(2) .bar-value").textContent, "112.5%");
  assert.equal($("#book-rating-chart li:nth-child(3) .bar-value").textContent, "125%");
  assert.equal($("#book-rating-chart li:nth-child(5) .bar-fill").style.width, "50%");
  assert.deepEqual(state.calls, ["get_matchmaking_admin_stats", "get_matchmaking_admin_profiles"]);
  assert.equal(window.localStorage.length, 0); assert.equal(window.sessionStorage.length, 0);
  state.response.data.reviews = { total_reviews: 1, reviewers: 1, reviewed_matches: 1, compatibility: ratings([0, 0, 0, 0, 1]), book: ratings([0, 0, 0, 0, 0]) };
  await event("#refresh");
  assert.equal($("#review-summary").textContent, "1 review · 1 reader · 1 match");
  assert.equal($("#compatibility-average").textContent, "5.0");
  assert.equal($("#book-rating-average").textContent, "—");
  assert.equal($("#book-rating-count").textContent, "No ratings yet");
});

test("empty and unavailable review statistics are distinct, and invalid distributions cannot render", async t => {
  const data = structuredClone(sample);
  data.reviews = { total_reviews: 0, reviewers: 0, reviewed_matches: 0, compatibility: ratings([0, 0, 0, 0, 0]), book: ratings([0, 0, 0, 0, 0]) };
  const empty = await setup(t, { response: { data, error: null } });
  assert.equal(empty.$("#review-summary").textContent, "0 reviews · 0 readers · 0 matches");
  assert.equal(empty.$("#compatibility-average").textContent, "—");
  assert.equal(empty.$("#compatibility-count").textContent, "No ratings yet");
  assert.equal(empty.$("#compatibility-chart").children.length, 5);
  assert.ok([...empty.window.document.querySelectorAll("#review-charts .bar-fill")].every(node => node.style.width === "0%"));
  const responseOnly = structuredClone(data);
  Object.assign(responseOnly.reviews, { total_reviews: 1, reviewers: 1, reviewed_matches: 1 });
  const unanswered = await setup(t, { response: { data: responseOnly, error: null } });
  assert.equal(unanswered.$("#review-summary").textContent, "1 review · 1 reader · 1 match");
  assert.equal(unanswered.$("#compatibility-count").textContent, "No ratings yet");
  assert.equal(unanswered.$("#book-rating-count").textContent, "No ratings yet");
  const legacy = structuredClone(sample); delete legacy.reviews;
  const unavailable = await setup(t, { response: { data: legacy, error: null } });
  assert.equal(unavailable.$("#reviews-unavailable").hidden, false);
  assert.equal(unavailable.$("#review-charts").hidden, true);
  assert.equal(unavailable.$("#review-summary").textContent, "");
  data.reviews.compatibility.distribution[0].review_count = 1;
  const invalid = await setup(t, { response: { data, error: null } });
  assert.equal(invalid.$("#error-view").hidden, false);
  assert.equal(invalid.$("#compatibility-chart").children.length, 0);
});

test("the account chart and review tabs cover each round and switch both summaries without requests", async t => {
  const { $, state, event, window } = await setup(t);
  assert.equal($("#round-account-chart").children.length, 2);
  assert.match($("#round-account-chart li").textContent, /12Round 1Week of .*2026/);
  assert.equal($("#round-account-chart li .round-bar").style.height, "36px");
  assert.equal($("#round-account-chart li:nth-child(2) .round-bar").style.height, "54px");
  assert.deepEqual([...$("#review-round-tabs").children].map(tab => tab.textContent), ["Overview", "Round 1", "Round 2"]);
  assert.equal($("#review-tab-all").getAttribute("aria-selected"), "true");
  const calls = state.calls.length;
  await event("#review-tab-2026-11-02");
  assert.equal($("#review-summary").textContent, "6 reviews · 4 readers · 3 matches");
  assert.equal($("#compatibility-average").textContent, "4.3");
  assert.equal($("#book-rating-average").textContent, "4.7");
  assert.equal($("#book-rating-count").textContent, "3 ratings");
  assert.equal($("#review-results").getAttribute("aria-labelledby"), "review-tab-2026-11-02");
  assert.match($("#review-note").textContent, /Round 1 · Week of .*2026/);
  await event("#review-tab-2026-11-16");
  assert.equal($("#review-summary").textContent, "2 reviews · 2 readers · 2 matches");
  assert.equal($("#compatibility-average").textContent, "3.5");
  assert.equal($("#book-rating-average").textContent, "3.0");
  assert.equal($("#book-rating-count").textContent, "1 rating");
  assert.equal($("#book-rating-chart li:nth-child(3) .bar-fill").style.width, "100%");
  await event("#review-tab-all");
  assert.equal($("#review-summary").textContent, "8 reviews · 6 readers · 5 matches");
  assert.equal($("#book-rating-count").textContent, "4 ratings");
  assert.equal(state.calls.length, calls);
  assert.equal(window.localStorage.length, 0); assert.equal(window.sessionStorage.length, 0);
});

test("new rounds appear automatically, allow keyboard navigation, and keep empty ratings explicit", async t => {
  const { $, window, state, event } = await setup(t);
  for (const [round_number, week_start] of [[3, "2026-11-30"], [4, "2026-12-14"]]) state.response.data.rounds.push({
    round_number, week_start, first_released_at: `${week_start}T12:00:00Z`, account_count: 20,
    reviews: { total_reviews: 0, reviewers: 0, reviewed_matches: 0, compatibility: ratings([0, 0, 0, 0, 0]), book: ratings([0, 0, 0, 0, 0]) },
  });
  await event("#refresh");
  assert.equal($("#round-account-chart").children.length, 4);
  assert.equal($("#review-round-tabs").children.length, 5);
  for (const [from, key, to] of [["all", "End", "2026-12-14"], ["2026-12-14", "ArrowLeft", "2026-11-30"], ["2026-11-30", "Home", "all"], ["all", "ArrowLeft", "2026-12-14"], ["2026-12-14", "ArrowRight", "all"]]) {
    $(`#review-tab-${from}`).dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true }));
    assert.equal(window.document.activeElement, $(`#review-tab-${to}`));
    assert.equal($(`#review-tab-${to}`).getAttribute("aria-selected"), "true");
    assert.equal([...$("#review-round-tabs").children].filter(tab => tab.tabIndex === 0).length, 1);
  }
  await event("#review-tab-2026-11-30");
  assert.equal($("#review-summary").textContent, "0 reviews · 0 readers · 0 matches");
  assert.equal($("#compatibility-average").textContent, "—");
  assert.equal($("#book-rating-count").textContent, "No ratings yet");
  assert.ok([...window.document.querySelectorAll("#review-charts .bar-fill")].every(bar => bar.style.width === "0%"));
});

test("missing, empty, and malformed round data cannot present invented account counts", async t => {
  const legacy = structuredClone(sample); delete legacy.rounds;
  const missing = await setup(t, { response: { data: legacy } });
  assert.equal(missing.$("#rounds-unavailable").hidden, false);
  assert.equal(missing.$("#review-round-tabs").hidden, true);
  assert.equal(missing.$("#review-summary").textContent, "8 reviews · 6 readers · 5 matches");
  const empty = await setup(t, { response: { data: { ...sample, rounds: [] } } });
  assert.equal(empty.$("#rounds-empty").hidden, false);
  assert.equal(empty.$("#round-account-chart").children.length, 0);
  for (const mutate of [data => { data.rounds[0].account_count = -1; }, data => { data.rounds[1].week_start = "2026-02-30"; }, data => { data.rounds[1].reviews.book.distribution[0].review_count = 9; }]) {
    const data = structuredClone(sample); mutate(data);
    const invalid = await setup(t, { response: { data } });
    assert.equal(invalid.$("#error-view").hidden, false);
    assert.equal(invalid.$("#round-account-chart").children.length, 0);
    assert.equal(invalid.$("#review-round-tabs").children.length, 0);
  }
});

test("review aggregates are erased on sign-out, account switch, navigation, and destruction", async t => {
  for (const action of ["sign-out", "switch", "navigation", "destroy"]) {
    const { $, app, state, auth, window } = await setup(t);
    assert.equal($("#compatibility-chart").children.length, 5);
    if (action === "destroy") app.destroy();
    else if (action === "navigation") window.dispatchEvent(new window.Event("pagehide"));
    else if (action === "sign-out") auth("SIGNED_OUT");
    else { state.response = forbidden; auth("SIGNED_IN", "another-member"); }
    await app.settled();
    assert.equal($("#review-summary").textContent, "");
    assert.equal($("#compatibility-chart").children.length, 0);
    assert.equal($("#book-rating-chart").children.length, 0);
    assert.equal($("#compatibility-average").textContent, "—");
    assert.equal($("#book-rating-count").textContent, "");
    assert.equal($("#round-account-chart").children.length, 0);
    assert.equal($("#review-round-tabs").children.length, 0);
    assert.equal($("#review-note").textContent, "");
  }
});

test("location modes, pagination, and accent-insensitive search retain the full-population shares", async t => {
  const { $, event, window } = await setup(t);
  assert.equal($("#location-status").textContent, "1–2 of 2");
  assert.match($("#location-rows").textContent, /United States1995%/);
  await event('[data-location-mode="cities"]');
  assert.equal($("#location-status").textContent, "1–12 of 14");
  assert.equal(window.document.querySelectorAll("#location-rows tr").length, 12);
  await event("#next-locations");
  assert.equal($("#location-status").textContent, "13–14 of 14");
  assert.equal($("#next-locations").disabled, true);
  $("#location-search").value = "sao"; await event("#location-search", "input");
  assert.equal($("#location-status").textContent, "1–1 of 1");
  assert.match($("#location-rows").textContent, /São PauloRegion, Brazil15%/);
  assert.equal($("#previous-locations").disabled, true);
  $("#location-search").value = "nowhere"; await event("#location-search", "input");
  assert.equal($("#location-empty").hidden, false);
  assert.equal($("#location-rows").children.length, 0);
});

test("server labels render as text and an empty community has no false counts", async t => {
  const data = structuredClone(sample);
  data.countries[0].country = '<img src=x onerror="alert(1)">';
  const { $, window } = await setup(t, { response: { data, error: null } });
  assert.equal($("#location-rows img"), null);
  assert.match($("#location-rows").textContent, /<img/);
  assert.equal(window.document.querySelectorAll("script").length, 1);
  const empty = { ...sample, total_members: 0, active_members: 0, median_age: null, city_count: 0, country_count: 0, cities: [], countries: [], age_groups: [], genders: [] };
  const zero = await setup(t, { response: { data: empty, error: null } });
  assert.equal(zero.$("#summary-total").textContent, "0");
  assert.equal(zero.$("#summary-age").textContent, "—");
  assert.equal(zero.$("#location-empty").hidden, false);
});

test("a failed refresh clears old data, supports retry, and checks revocation again", async t => {
  const { $, state, event, window } = await setup(t);
  state.response = { data: null, error: new Error("Network unavailable") };
  await event("#refresh");
  assert.equal($("#error-view").hidden, false);
  assert.equal($("#admin-view").hidden, true);
  assert.equal($("#age-chart").children.length, 0);
  assert.equal($("#compatibility-chart").children.length, 0);
  assert.equal($("#map-markers").children.length, 0);
  assert.equal($("#map-countries").children.length, 0);
  assert.equal($("#member-list").children.length, 0);
  assert.equal($("#summary-total").textContent, "—");
  state.response = success(); await event("#retry");
  assert.equal($("#admin-view").hidden, false);
  state.response = forbidden; await event("#refresh");
  assert.equal(window.location.pathname, "/matchmaking/");
  assert.equal($("#admin-view").hidden, true);
});

test("a late authorized response cannot restore data after sign-out, account switch, or destruction", async t => {
  for (const action of ["sign-out", "switch", "destroy"]) {
    const delayed = deferred();
    const { $, app, state, auth, window } = await setup(t, { response: delayed.promise, autoStart: false });
    const loading = app.start();
    await Promise.resolve();
    assert.equal(state.calls.length, 1);
    if (action === "destroy") app.destroy();
    else if (action === "sign-out") auth("SIGNED_OUT");
    else { state.response = forbidden; auth("SIGNED_IN", "another-member"); }
    delayed.resolve(success()); await loading; await app.settled();
    assert.equal($("#admin-view").hidden, true);
    assert.equal($("#age-chart").children.length, 0);
    assert.equal($("#map-countries").children.length, 0);
    assert.equal($("#compatibility-chart").children.length, 0);
    assert.equal($("#review-summary").textContent, "");
    assert.equal($("#summary-total").textContent, "—");
    if (action !== "destroy") assert.equal(window.location.pathname, "/matchmaking/");
  }
});

test("back-forward cache clears data and requires fresh authorization on return", async t => {
  const { $, window, app, state } = await setup(t);
  window.dispatchEvent(new window.Event("pagehide"));
  assert.equal($("#admin-view").hidden, true);
  assert.equal($("#map-markers").children.length, 0);
  assert.equal($("#member-list").children.length, 0);
  state.response = forbidden;
  const returned = new window.Event("pageshow"); returned.persisted = true;
  window.dispatchEvent(returned); await app.settled();
  assert.equal(window.location.pathname, "/matchmaking/");
  assert.equal($("#admin-view").hidden, true);
});

test("the directory shows favorite books and answers for every selected type", async t => {
  const { $, window } = await setup(t);
  assert.equal($("#member-list").children.length, 1);
  assert.equal($("#member-list details").open, false);
  assert.match($("#member-list summary").textContent, /Example reader31 · Oakland, California, United States/);
  assert.match($("#member-list summary").textContent, /Romance · Friends · Business partners/);
  assert.equal(window.document.querySelectorAll(".member-book").length, 3);
  $("#member-list details").open = true;
  const answers = $(".member-answers").textContent;
  for (const value of ["25–80+", "Woman, Other", "A thoughtful reader.", "Bookshops and coffee.", "A bookshop.", "Events and community.", "An operations partner."]) assert.ok(answers.includes(value), value);
  assert.equal($(".member-answers a").href, "https://www.linkedin.com/in/reader");
  assert.equal($(".member-answers a").rel, "noopener noreferrer");
  assert.equal($("#member-status").textContent, "1–1 of 1 reader");
});

test("directory searches, type filters, and page changes call the protected endpoint", async t => {
  const { $, event, state } = await setup(t);
  state.profileResponse = { data: { total_count: 25, page: 1, page_size: 20, profiles: Array.from({ length: 20 }, () => structuredClone(sampleProfile)) }, error: null };
  $("#member-search").value = "  Reader.0+club@Example.invalid  "; await event("#member-search", "input");
  assert.deepEqual(state.requests.at(-1).args, { p_search: "Reader.0+club@Example.invalid", p_intent: null, p_page: 1, p_page_size: 20, p_min_age: null, p_max_age: null, p_gender: null });
  assert.equal($("#next-members").disabled, false);
  state.profileResponse.data.page = 2; state.profileResponse.data.profiles.length = 5;
  await event("#next-members");
  assert.equal(state.requests.at(-1).args.p_page, 2);
  assert.equal($("#member-status").textContent, "21–25 of 25 readers");
  state.profileResponse = membersSuccess();
  $("#member-intent").value = "friends"; await event("#member-intent", "change");
  assert.equal(state.requests.at(-1).args.p_page, 1);
  assert.equal(state.requests.at(-1).args.p_intent, "friends");
  state.profileResponse = { data: { total_count: 0, page: 1, page_size: 20, profiles: [] }, error: null };
  $("#member-search").value = "Nobody"; await event("#member-search", "input");
  assert.equal($("#members-empty").hidden, false);
  assert.equal($("#member-list").children.length, 0);
});

test("age and gender combine with existing filters, reset pagination, and persist through refresh", async t => {
  const { $, event, state } = await setup(t);
  state.profileResponse = { data: { total_count: 25, page: 1, page_size: 20, profiles: Array.from({ length: 20 }, () => structuredClone(sampleProfile)) }, error: null };
  $("#member-search").value = " @example.invalid ";
  $("#member-intent").value = "friends";
  $("#member-min-age").value = "25"; $("#member-max-age").value = "40";
  $("#member-gender").value = "other"; await event("#member-gender", "change");
  const args = { p_search: "@example.invalid", p_intent: "friends", p_min_age: 25, p_max_age: 40, p_gender: "other", p_page: 1, p_page_size: 20 };
  assert.deepEqual(state.requests.at(-1).args, args);
  state.profileResponse.data.page = 2; state.profileResponse.data.profiles.length = 5;
  await event("#next-members");
  assert.deepEqual(state.requests.at(-1).args, { ...args, p_page: 2 });
  state.profileResponse = membersSuccess();
  $("#member-min-age").value = "30"; await event("#member-min-age", "input");
  assert.deepEqual(state.requests.at(-1).args, { ...args, p_min_age: 30 });
  await event("#refresh");
  assert.deepEqual(state.requests.at(-1).args, { ...args, p_min_age: 30 });
  $("#member-min-age").value = ""; $("#member-max-age").value = "";
  $("#member-gender").value = ""; await event("#member-gender", "change");
  assert.deepEqual(state.requests.at(-1).args, { ...args, p_min_age: null, p_max_age: null, p_gender: null });
  $("#member-gender").value = "not_provided"; await event("#member-gender", "change");
  assert.equal(state.requests.at(-1).args.p_gender, "not_provided");
});

test("invalid ages show an inline error without a request, and corrected or open bounds recover", async t => {
  const { $, event, state } = await setup(t);
  const requests = state.requests.length;
  for (const [min, max] of [["17", ""], ["", "121"], ["25.5", ""], ["40", "30"]]) {
    $("#member-min-age").value = min; $("#member-max-age").value = max;
    await event("#member-max-age", "input");
    assert.equal(state.requests.length, requests);
    assert.equal($("#member-filter-error").hidden, false);
    assert.equal($("#member-list").children.length, 0);
    assert.equal($("#members-loading").hidden, true);
    assert.equal($("#next-members").disabled, true);
  }
  assert.match($("#member-filter-error").textContent, /Minimum age/);
  assert.equal($("#member-min-age").getAttribute("aria-invalid"), "true");
  $("#member-min-age").value = ""; await event("#member-min-age", "input");
  assert.equal($("#member-filter-error").hidden, true);
  assert.equal($("#member-min-age").hasAttribute("aria-invalid"), false);
  assert.equal(state.requests.at(-1).args.p_min_age, null);
  assert.equal(state.requests.at(-1).args.p_max_age, 30);
  assert.equal($("#member-list").children.length, 1);
  $("#member-min-age").value = "80"; $("#member-max-age").value = "";
  await event("#member-max-age", "input");
  assert.equal(state.requests.at(-1).args.p_min_age, 80);
  assert.equal(state.requests.at(-1).args.p_max_age, null);
});

test("changing demographics cancels stale results and sign-out disables all filters", async t => {
  const { $, app, event, state, auth, window } = await setup(t);
  const old = deferred(); state.profileResponse = old.promise;
  $("#member-gender").value = "woman";
  $("#member-gender").dispatchEvent(new window.Event("change"));
  $("#member-min-age").value = "40"; $("#member-max-age").value = "30";
  $("#member-min-age").dispatchEvent(new window.Event("input"));
  old.resolve(membersSuccess()); await app.settled();
  assert.equal($("#member-list").children.length, 0);
  assert.equal($("#member-filter-error").hidden, false);
  state.profileResponse = membersSuccess();
  $("#member-max-age").value = ""; await event("#member-max-age", "input");
  assert.equal($("#member-list").children.length, 1);
  auth("SIGNED_OUT"); await app.settled();
  for (const id of ["member-search", "member-intent", "member-min-age", "member-max-age", "member-gender"]) assert.equal($(`#${id}`).disabled, true);
  assert.equal($("#member-list").children.length, 0);
});

test("profile text cannot inject HTML and unsafe LinkedIn links stay plain text", async t => {
  const response = membersSuccess();
  response.data.profiles[0].display_name = '<img src=x onerror="alert(1)">';
  response.data.profiles[0].romance_ideal_match = "<script>alert(1)</script>";
  response.data.profiles[0].business_linkedin_url = "javascript:alert(1)";
  response.data.profiles[0].instagram_handle = "javascript:alert(1)";
  response.data.profiles[0].current_book = '<img src=x onerror="alert(1)">';
  response.data.profiles[0].current_author = "Current author";
  const { $ } = await setup(t, { profileResponse: response });
  assert.equal($("#member-list img"), null); assert.equal($("#member-list script"), null);
  assert.equal($("#member-list a"), null);
  assert.match($("#member-list").textContent, /<script>/);
  assert.match($("#member-list").textContent, /Currently reading.*Current author/);
});

test("the owner directory shows Instagram links or the email-only contact choice", async t => {
  const response = membersSuccess();
  response.data.profiles[0].instagram_handle = "reader.books";
  const { $ } = await setup(t, { profileResponse: response });
  const link = $('#member-list a[href="https://www.instagram.com/reader.books/"]');
  assert.equal(link.textContent, "@reader.books");
  assert.equal(link.rel, "noopener noreferrer");
  const pending = await setup(t);
  assert.match(pending.$("#member-list").textContent, /InstagramNot provided · Email only/);
});

test("directory errors clear profiles, retry recovers, and revoked access clears the entire dashboard", async t => {
  const { $, state, event, window } = await setup(t);
  state.profileResponse = { data: null, error: new Error("Offline") };
  await event("#member-intent", "change");
  assert.equal($("#members-error").hidden, false);
  assert.equal($("#member-list").children.length, 0);
  state.profileResponse = membersSuccess(); await event("#retry-members");
  assert.equal($("#member-list").children.length, 1);
  state.profileResponse = forbidden; await event("#member-intent", "change");
  assert.equal(window.location.pathname, "/matchmaking/");
  assert.equal($("#admin-view").hidden, true);
  assert.equal($("#member-list").children.length, 0);
  assert.equal($("#age-chart").children.length, 0);
});

test("a late profile response cannot restore private answers after sign-out or a newer search", async t => {
  const { $, app, state, auth, window } = await setup(t);
  const old = deferred(); state.profileResponse = old.promise;
  $("#member-intent").dispatchEvent(new window.Event("change"));
  state.profileResponse = membersSuccess();
  state.profileResponse.data.profiles[0].display_name = "Newest result";
  $("#member-intent").dispatchEvent(new window.Event("change"));
  await Promise.resolve(); await Promise.resolve();
  old.resolve(membersSuccess()); await app.settled();
  assert.equal($(".member-name").textContent, "Newest result");
  const later = deferred(); state.profileResponse = later.promise;
  $("#member-intent").dispatchEvent(new window.Event("change"));
  auth("SIGNED_OUT");
  later.resolve(membersSuccess()); await app.settled();
  assert.equal($("#member-list").children.length, 0);
  assert.equal($("#admin-view").hidden, true);
});
