import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { Window } from "happy-dom";
import { catalog } from "../../zook/catalog.js";
import { books } from "../../zook/books.js";
import { hintsByBook } from "../../zook/hints.js";
import { byId, compare, exactTitle, nextReset, normalize, outcome, practiceBook, puzzle, remaining,
  resume, search, shareText, stats } from "../../zook/game.js";
import { start } from "../../zook/app.js";
import { amazonLink } from "../../zook/results.js";
import { createLibrary, mainGenre } from "../../zook/library.js";
import { PUBLIC_FILES } from "../../scripts/build-pages.mjs";

const read = file => readFile(new URL("../../" + file, import.meta.url), "utf8");
const html = await read("zook/index.html");

test("Zook is reachable through both homepage menus and included in the public build", async () => {
  assert.equal((await read("index.html")).match(/href="\/zook\/"/g).length, 2);
  for (const file of ["index.html", "game.js", "app.js", "books.js", "catalog.js", "library.js", "results.js", "hints.js", "story.js", "styles.css"]) {
    assert.ok(PUBLIC_FILES.includes("zook/" + file));
  }
  assert.doesNotMatch(html, /zook-reader|href="\?practice"|title or author|Later or longer/i);
});

test("Zook has one crawlable daily URL, a spoiler-free description and a matching share card without JS", async t => {
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const parse = markup => new win.DOMParser().parseFromString(markup, "text/html");
  const schema = doc => JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent);
  const page = parse(html);
  const url = "https://zebrabookclub.com/zook/";
  assert.equal(page.querySelector('link[rel="canonical"]').getAttribute("href"), url);
  assert.equal(page.querySelector('meta[property="og:url"]').content, url);
  assert.match(page.title, /^Zook\b.*book guessing game.*Zebra Book Club/i);
  assert.match(page.querySelector('meta[name="description"]').content, /Zook.*quote.*six guesses/i);
  assert.match(page.querySelector("main").textContent, /Zook.*daily book guessing game.*Zebra Book Club/);
  assert.doesNotMatch(html, /noindex/i);
  for (const id of ["quote", "answer", "guesses", "solution-title", "timer"]) {
    assert.ok(page.getElementById(id).closest("section[data-nosnippet], div[data-nosnippet], span[data-nosnippet]"), id);
  }
  const home = schema(parse(await read("index.html")))["@graph"];
  const site = home.find(node => node["@type"] === "WebSite");
  const gamePage = schema(page);
  const game = gamePage.mainEntity;
  assert.equal(site.hasPart["@id"], gamePage["@id"]);
  assert.equal(gamePage.isPartOf["@id"], site["@id"]);
  assert.equal(game.publisher["@id"], site.publisher["@id"]);
  assert.equal(game.name, "Zook");
  assert.equal(game.url, url);
  assert.equal(game.image, page.querySelector('meta[property="og:image"]').content);
  assert.equal(game.image, "https://zebrabookclub.com/assets/zook-share.png");
  const image = await readFile(new URL("../../assets/zook-share.png", import.meta.url));
  assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20)], [1200, 630]);
  assert.match(parse(await read("press/index.html")).querySelector('a[href="/zook/"]').textContent, /Zook.*game/);
  assert.deepEqual((await read("sitemap.xml")).match(/<loc>[^<]*\/zook[^<]*<\/loc>/g), ["<loc>" + url + "</loc>"]);
});

test("daily and practice books have unique titles, a quote, five clues and a print edition", () => {
  assert.equal(new Set(books.map(b => normalize(b.title))).size, books.length);
  assert.equal(new Set(books.map(b => normalize(b.quote))).size, books.length);
  assert.equal(new Set(books.map(b => b.gutenbergId)).size, books.length);
  assert.equal(byId.size, books.length + catalog.length);
  for (const book of books) {
    assert.ok(Number.isInteger(book.gutenbergId) && book.gutenbergId > 0);
    assert.ok(book.author && book.genre && book.gender && book.nationality && book.quote);
    assert.ok(!(" " + normalize(book.quote) + " ").includes(" " + normalize(book.title) + " "), book.title);
    for (const alias of [book.aliases].flat().filter(Boolean)) assert.equal(exactTitle(alias).id, book.id, alias);
    assert.ok(Number.isInteger(book.year) && Number.isInteger(book.pages) && book.pages > 0);
    assert.match(book.isbn, /^97[89]\d{10}$/);
    assert.equal([...book.isbn].reduce((sum, n, i) => sum + n * (i % 2 ? 3 : 1), 0) % 10, 0, book.title);
    assert.ok(search(book.title).some(result => result.id === book.id));
    assert.deepEqual(compare(book, book).map(c => c.state), Array(5).fill("match"));
  }
});

test("each answer has five distinct short hints that avoid the title and its aliases", () => {
  assert.equal(Object.keys(hintsByBook).length, books.length);
  for (const book of books) {
    const hints = hintsByBook[book.gutenbergId];
    assert.equal(hints.length, 5, book.title);
    assert.equal(new Set(hints.map(normalize)).size, 5, book.title);
    for (const hint of hints) {
      assert.ok(hint.trim() && hint.length <= 60, hint);
      for (const title of [book.title, book.aliases].flat().filter(Boolean)) {
        assert.ok(!(" " + normalize(hint) + " ").includes(" " + normalize(title) + " "), hint);
      }
    }
  }
});

test("search is title-only and tolerates accents, punctuation and alternative titles", () => {
  assert.equal(search("les miserables")[0].title, "Les Misérables");
  assert.equal(search("pride & prejudice")[0].id, 1342);
  assert.equal(search("alice in wonderland")[0].id, 11);
  // Books with an author’s name in their actual title still count.
  assert.deepEqual(search("jane austen").map(b => b.title), ["The Jane Austen Book Club"]);
  for (const query of ["Emily Brontë", "Antoine de Saint-Exupéry", "shelley", "&&&!!!???////???xxx"]) {
    assert.deepEqual(search(query), []);
  }
});

test("page and publication blocks show proximity without revealing direction", () => {
  const target = { ...practiceBook, pages: 98, year: 1824 };
  const grade = (pages, year) => compare({ ...target, pages, year }, target);
  assert.equal(grade(98, 1824)[2].value, "80–99");
  assert.equal(grade(98, 1824)[0].value, "1800–1824");
  for (const [pages, year, state] of [[80, 1800, "match"], [99, 1824, "match"],
    [79, 1799, "close"], [100, 1825, "close"], [150, 1849, "close"], [159, 1775, "close"],
    [160, 1850, "miss"], [500, 1774, "miss"]]) {
    const cells = grade(pages, year);
    for (const index of [0, 2]) {
      assert.equal(cells[index].state, state);
      assert.ok(["correct", "close", "not close"].includes(cells[index].hint));
      assert.ok(["✓", "≈", "×"].includes(cells[index].mark));
    }
  }
  assert.deepEqual(compare(byId.get(1342), practiceBook).map(c => c.state),
    ["close", "miss", "match", "match", "match"]);
});

test("rounds roll at midnight Pacific including both daylight saving transitions", () => {
  for (const [start, duration] of [["2026-12-15T08:00:00Z", 24], ["2027-03-14T08:00:00Z", 23], ["2027-11-07T07:00:00Z", 25]]) {
    const day = puzzle(new Date(start));
    const reset = nextReset(day);
    assert.equal(reset - Date.parse(start), duration * 3600000);
    assert.equal(puzzle(new Date(reset - 1)).number, day.number);
    assert.equal(puzzle(new Date(reset)).number, day.number + 1);
  }
  assert.equal(remaining(1), "00:00:01");
  assert.equal(remaining(3601000), "01:00:01");
});

test("at least 300 different daily titles play before the rotation wraps, excluding practice", () => {
  const size = books.length - 1;
  assert.ok(size >= 300);
  const seen = new Set();
  const first = puzzle(new Date("2026-12-15T08:00:00Z"));
  let day = first;
  for (let i = 1; i <= size; i++) {
    assert.equal(day.number, i);
    assert.notEqual(day.answer.id, practiceBook.id);
    seen.add(normalize(day.answer.title));
    const reset = nextReset(day);
    assert.equal(puzzle(new Date(reset - 1)).answer, day.answer);
    const next = puzzle(new Date(reset));
    assert.notEqual(next.answer.author, day.answer.author);
    day = next;
  }
  assert.equal(seen.size, size);
  assert.equal(day.answer, first.answer);
});

test("only the exact title wins, and a round ends on the first win or sixth miss", () => {
  const ids = books.filter(b => b.id !== practiceBook.id).slice(0, 6).map(b => b.id);
  assert.equal(outcome(ids.slice(0, 5), practiceBook), "playing");
  assert.equal(outcome(ids, practiceBook), "lost");
  assert.equal(outcome([...ids.slice(1), practiceBook.id], practiceBook), "won");
  assert.deepEqual(resume([...ids, practiceBook.id], practiceBook), ids);
  assert.deepEqual(resume([0, 1342, 1342, practiceBook.id, 84], practiceBook), [1342, practiceBook.id]);
  const won = { answer: practiceBook.id, guesses: [1342, practiceBook.id] };
  const history = { 1: won, 2: won, 3: { answer: practiceBook.id, guesses: ids } };
  assert.deepEqual(stats(history, 3), { played: 3, rate: 67, streak: 0, best: 2, distribution: [0, 2, 0, 0, 0, 0] });
  assert.match(shareText("#123", ids, practiceBook), /X\/6/);
});

function game(t, { practice = false, saved, firstVisit = false, now, live, fetch, pending, hintsDay } = {}) {
  const host = live ? "https://zebrabookclub.com" : "https://example.org";
  const win = new Window({url: host + "/zook/" + (practice ? "?practice" : ""),
    settings: { disableJavaScriptFileLoading: true, disableCSSFileLoading: true, disableJavaScriptEvaluation: true }});
  t.after(() => win.happyDOM.close());
  if (now !== undefined) {
    win.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    };
  }
  win.document.body.innerHTML = html.split("<body>")[1].split("</body>")[0];
  win.fetch = fetch || (async () => ({ ok: true, json: async () => ({ docs: [] }) }));
  if (pending) win.localStorage.setItem("zook:pending-result", pending);
  if (!firstVisit) win.localStorage.setItem("zook:instructions", "seen");
  if (saved) win.localStorage.setItem("zook:v1", saved);
  if (hintsDay) win.localStorage.setItem("zook:hints-day", hintsDay);
  start(win);
  const get = id => win.document.getElementById(id);
  const type = title => {
    get("title").value = title;
    get("title").dispatchEvent(new win.Event("input"));
  };
  const enter = title => {
    type(title);
    get("guess").dispatchEvent(new win.Event("submit", { cancelable: true }));
  };
  return { win, get, enter, type, save: () => win.localStorage.getItem("zook:v1") };
}

function checkFinishedHints(get, book) {
  const clues = hintsByBook[book.gutenbergId];
  assert.ok(get("hint-mode").hidden);
  assert.ok(get("board").classList.contains("with-hints"));
  assert.ok(!get("board").querySelector(".hint-heading").hidden);
  const cells = get("guesses").querySelectorAll(".hint-cell");
  assert.equal(cells.length, 5);
  cells.forEach((cell, i) => {
    assert.ok(cell.textContent.endsWith(clues[i]));
    assert.equal(cell.closest('[aria-hidden="true"]'), null);
  });
  assert.ok(!get("hint-bar").hidden);
  assert.deepEqual(Array.from(get("hint-bar").querySelectorAll("li span"), el => el.textContent), [...clues].reverse());
  assert.deepEqual(Array.from(get("finish-hints").children, el => el.textContent), clues);
}

test("the hints switch reveals only misses during play, then all five hints on an early win", t => {
  const { get, enter } = game(t, { practice: true });
  const toggle = get("hint-mode");
  const clues = hintsByBook[practiceBook.gutenbergId];
  assert.equal(toggle.getAttribute("aria-checked"), "false");
  enter("Pride and Prejudice");
  assert.ok(get("hint-bar").hidden);
  assert.equal(get("guesses").querySelector(".hint-cell"), null);
  toggle.click();
  enter("Pride and Prejudice");
  assert.equal(get("hint-bar").children.length, 1);
  assert.equal(get("finish-hints").children.length, 0);
  enter("Jane Eyre");
  assert.ok(get("feedback").textContent.includes(clues[1]));
  const cells = get("guesses").querySelectorAll(".hint-cell");
  assert.equal(cells.length, 2);
  cells.forEach((cell, i) => assert.ok(cell.textContent.endsWith(clues[i])));
  assert.deepEqual(Array.from(get("hint-bar").querySelectorAll("li span"), el => el.textContent), [clues[1], clues[0]]);
  toggle.click();
  assert.ok(!get("board").textContent.includes(clues[1]));
  assert.ok(get("hint-bar").hidden);
  toggle.click();
  enter(practiceBook.title);
  assert.ok(get("finish").open);
  assert.equal(get("score-grid").children.length, 15);
  checkFinishedHints(get, practiceBook);
});

test("a first-try win shows all five hints with hints off, including on reload and reopening the score", t => {
  const now = Date.parse("2026-12-16T12:00:00Z");
  const { answer } = puzzle(new Date(now));
  const first = game(t, { now });
  assert.equal(first.get("hint-mode").getAttribute("aria-checked"), "false");
  first.enter(answer.title);
  checkFinishedHints(first.get, answer);
  assert.equal(first.get("score-grid").children.length, 5);
  assert.equal(first.win.localStorage.getItem("zook:hints-day"), null);
  const resumed = game(t, { now, saved: first.save() });
  assert.equal(resumed.get("finish").open, false);
  checkFinishedHints(resumed.get, answer);
  resumed.get("show-score").click();
  assert.ok(resumed.get("finish").open);
  checkFinishedHints(resumed.get, answer);
});

test("hints resume for the same daily book, stop at five and reset for the next day", t => {
  const now = Date.parse("2026-12-16T12:00:00Z");
  const answer = puzzle(new Date(now)).answer;
  const misses = books.filter(b => b.id !== answer.id).slice(0, 6);
  const first = game(t, { now });
  first.get("hint-mode").click();
  first.enter(misses[0].title);
  const hintsDay = first.win.localStorage.getItem("zook:hints-day");
  const resumed = game(t, { now, hintsDay, saved: first.save() });
  assert.equal(resumed.get("hint-bar").children.length, 1);
  for (const book of misses.slice(1)) resumed.enter(book.title);
  checkFinishedHints(resumed.get, answer);
  assert.equal(resumed.get("finish").open, true);
  assert.equal(resumed.get("solution-title").textContent, answer.title);
  assert.equal(resumed.get("share").textContent.trim(), "Share with friends");
  const next = game(t, { now: now + 86400000, hintsDay, saved: resumed.save() });
  assert.equal(next.get("hint-mode").getAttribute("aria-checked"), "false");
  assert.equal(next.get("hint-mode").hidden, false);
  assert.equal(next.get("finish-hints").children.length, 0);
  assert.equal(next.get("guesses").querySelector(".hint-cell"), null);
});

test("a former guess-only title keeps its saved ID and links to the right book after a win", t => {
  const now = Date.UTC(2026, 11, 15 + 75, 12);
  const first = game(t, { now });
  first.enter("The Man in the Iron Mask");
  assert.equal(first.get("headline").textContent, "First try!");
  assert.deepEqual(JSON.parse(first.save())[76], { answer: "GR2971402", guesses: ["GR2971402"] });
  const resumed = game(t, { now, saved: first.save() });
  assert.equal(resumed.get("guess").hidden, true);
  assert.equal(resumed.get("read-free").href, "https://www.gutenberg.org/ebooks/2759");
  resumed.get("stats").click();
  assert.equal(resumed.get("streak").textContent, "1");
});

test("every answer has a local JPEG and a tagged Amazon product link for its print edition", async () => {
  const images = new Set();
  for (const book of books) {
    const url = new URL(amazonLink(book));
    assert.equal(url.origin, "https://www.amazon.com");
    assert.equal(url.search, "?tag=zebrabookclub-20");
    assert.match(url.pathname, /^\/dp\/[A-Z0-9]{10}$/);
    if (book.isbn.startsWith("978")) {
      const isbn = url.pathname.slice(4);
      assert.equal(isbn.slice(0, 9), book.isbn.slice(3, 12));
      assert.equal([...isbn].reduce((n, c, i) => n + (c === "X" ? 10 : +c) * (10 - i), 0) % 11, 0);
    }
    const cover = await readFile(new URL("../../assets/zook-covers/" + book.isbn + ".jpg", import.meta.url));
    assert.equal(cover.readUInt16BE(), 0xffd8, book.title);
    assert.ok(cover.length > 2000, book.title);
    images.add(createHash("sha256").update(cover).digest("hex"));
  }
  assert.equal(images.size, books.length);
  assert.match(amazonLink(exactTitle("Peter Pan")), /\/dp\/B0GFZ9KLX6\?/);
  assert.match(amazonLink(exactTitle("Moby-Dick")), /\/dp\/B0GFT942WQ\?/);
});

const settle = () => new Promise(resolve => setImmediate(resolve));
test("story sharing shows the centered grid on navy with the Pacific date and daily number", async t => {
  const now = Date.parse("2026-12-18T06:45:00Z"); // Still December 17 in Los Angeles.
  const { win, get, enter } = game(t, { now });
  const words = [];
  const backgroundFills = [];
  const tiles = [];
  const cover = get("solution-link").querySelector("img");
  cover.decode = async () => {};
  Object.defineProperties(cover, { naturalWidth: { value: 279 }, naturalHeight: { value: 450 } });
  const coverTargets = [];
  // Record canvas operations in happy-dom, which has no rasterizer.
  const canvases = win.HTMLCanvasElement.prototype;
  t.mock.method(canvases, "getContext", function () {
    return new Proxy({
      canvas: this,
      fillText: text => words.push(text),
      drawImage: source => { if (source === cover) coverTargets.push([this.width, this.height]); },
      fillRect(...args) { backgroundFills.push([this.fillStyle, ...args]); },
      roundRect: (x, y, width) => tiles.push({ x, y, width }),
    }, { get: (target, key) => target[key] ?? (() => {}) });
  });
  let size;
  t.mock.method(canvases, "toBlob", function (done, type) {
    size = [this.width, this.height];
    done(new win.Blob(["image"], { type }));
  });
  let payload;
  win.navigator.canShare = () => true;
  win.navigator.share = async data => { payload = data; };
  enter(puzzle(new Date(now)).answer.title);
  assert.equal(get("post-story").nextElementSibling, get("share"));
  get("post-story").click();
  await settle();
  assert.deepEqual(size, [1080, 1920]);
  assert.deepEqual(Object.keys(payload), ["files"]);
  assert.deepEqual(payload.files.map(f => [f.name, f.type]), [["zook-story.png", "image/png"]]);
  assert.ok(["Zook #3", "December 17, 2026"].every(word => words.includes(word)));
  assert.doesNotMatch(words.join(" "), /Score|[1-6X]\/6/);
  assert.doesNotMatch(words.join(" "), /Puzzle|Practice|Result|First try|Solved|Missed|Alice|Carroll|1865|176|Fantasy/);
  assert.deepEqual(backgroundFills, [["#0b1930", 0, 0, 1080, 1920]]);
  assert.equal(tiles.length, 5);
  assert.equal(tiles[0].x, size[0] - tiles[4].x - tiles[4].width);
  assert.equal(coverTargets.length, 1);
  assert.ok(coverTargets[0][0] < 60 && coverTargets[0][1] < 70);
  assert.equal(get("story-preview").open, false);
  win.navigator.share = async () => { throw new win.DOMException("Cancel", "AbortError"); };
  get("post-story").click();
  await settle();
  assert.equal(get("story-preview").open, false);
  assert.equal(get("story-options").hidden, false);
  win.navigator.canShare = () => false;
  t.mock.method(win.URL, "createObjectURL", () => "blob:story");
  get("post-story").click();
  await settle();
  assert.ok(get("story-preview").open);
  assert.equal(get("save-story").href, get("story-image").src);
  assert.equal(get("save-story").download, "zook-story.png");
  assert.equal(coverTargets.length, 1);
  words.length = 0;
  const practice = game(t, { practice: true, now });
  practice.win.navigator.canShare = () => true;
  practice.win.navigator.share = async () => {};
  practice.get("solution-link").querySelector("img").decode = async () => {};
  practice.enter(practiceBook.title);
  await settle();
  assert.ok(words.includes("Zook"));
  assert.doesNotMatch(words.join(" "), /Practice|#|Wuthering|Heights|Emily|Bront|1847|352|Gothic/);
});

test("daily finishes submit a minimal result without credentials, with no backfill or practice submissions", async t => {
  const now = Date.parse("2026-12-16T12:00:00Z");
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async () => ({ puzzle: 2, played: 8, wins: 6, winning_guesses: 15 }) };
  };
  const opts = { now, live: true, fetch };
  const round = game(t, opts);
  round.enter("Dracula");
  assert.equal(calls.length, 0);
  assert.equal(round.win.document.querySelector(".cover[src]"), null);
  assert.equal(round.get("free-edition").hidden, true);
  round.enter("The Great Gatsby");
  await settle();
  const { url, options } = calls[0];
  assert.ok(url.endsWith("/rpc/record_zook_result"));
  assert.equal(options.credentials, "omit");
  assert.equal(options.referrerPolicy, "no-referrer");
  assert.deepEqual(Object.keys(options.headers).sort(), ["Content-Type", "apikey"]);
  const body = JSON.parse(options.body);
  assert.match(body.p_receipt, /^[\da-f-]{36}$/);
  assert.deepEqual(body, { p_puzzle: 2, p_guesses: 2, p_won: true, p_receipt: body.p_receipt });
  for (const [container, title, author] of [["solution", "solution-title", "solution-author"], ["result", "answer", "author"]]) {
    const section = round.get(container);
    const link = section.querySelector("img.cover").closest("a");
    assert.equal(round.get(title).closest("a"), link);
    assert.equal(round.get(author).closest("a"), null);
    assert.equal(link.textContent.trim(), "The Great Gatsby");
    assert.doesNotMatch(section.textContent, /Amazon|qualifying purchases|Project Gutenberg/);
    assert.equal(link.href, "https://www.amazon.com/dp/059320106X?tag=zebrabookclub-20");
    assert.ok(link.relList.contains("sponsored") && link.relList.contains("noopener"));
    assert.match(link.querySelector("img").src, /zook-covers\/9780593201060.jpg$/);
  }
  assert.equal(round.get("free-edition").hidden, false);
  assert.ok(round.get("read-free").closest("#rules details"));
  game(t, { ...opts, saved: round.save() });
  game(t, { ...opts, practice: true }).enter(practiceBook.title);
  game(t, { ...opts, live: false }).enter("The Great Gatsby");
  assert.equal(calls.length, 1);
  round.get("finish").close();
  round.get("stats").click();
  await settle();
  assert.ok(calls[1].url.endsWith("/rpc/get_zook_stats"));
  assert.equal(calls[1].options.body, "{}");
  assert.equal(round.get("global-rate").textContent, "75%");
  assert.equal(round.get("global-average").textContent, "2.50");
  assert.equal(round.get("global-played").textContent, "8");
  assert.equal(round.get("played").textContent, "1");
});

test("losses retry with the same receipt after an outage and cannot reappear on another day", async t => {
  const requests = [];
  const opts = { now: Date.parse("2026-12-16T18:00:00Z"), live: true, fetch: async (_, options) => {
    requests.push(JSON.parse(options.body));
    if (requests.length === 1) throw new Error("offline");
    return { ok: true };
  }};
  const round = game(t, opts);
  for (const book of books.slice(2, 8)) round.enter(book.title);
  await settle();
  assert.equal(requests[0].p_won, false);
  assert.equal(requests[0].p_guesses, 6);
  assert.equal(round.get("finish").open, true);
  const pending = round.win.localStorage.getItem("zook:pending-result");
  const reload = game(t, { ...opts, pending, saved: round.save() });
  await settle();
  assert.deepEqual(requests[1], requests[0]);
  assert.equal(reload.win.localStorage.getItem("zook:pending-result"), null);
  const next = game(t, { ...opts, pending, saved: round.save(), now: opts.now + 86400000 });
  next.enter(books[2].title);
  await settle();
  assert.equal(requests.length, 3);
  assert.equal(requests[2].p_puzzle, 3);
  assert.notEqual(requests[2].p_receipt, requests[0].p_receipt);
});

test("practice supports keyboard selection, ignores authors and duplicates, and opens a spoiler-free score", async t => {
  const { win, get, enter, type, save } = game(t, { practice: true });
  enter("Emily Brontë");
  assert.equal(get("count").textContent, "0 / 6");
  type("pride");
  for (const key of ["ArrowDown", "Enter"]) get("title").dispatchEvent(new win.KeyboardEvent("keydown", {key}));
  assert.equal(get("title").value, "Pride and Prejudice");
  get("guess").requestSubmit();
  enter("Pride and Prejudice");
  assert.match(get("message").textContent, /already/);
  assert.equal(get("count").textContent, "1 / 6");
  assert.equal(get("guesses").querySelectorAll(".tile.close").length, 1);
  type("Wuth");
  get("suggestions").firstElementChild.click();
  get("guess").requestSubmit();
  assert.equal(get("finish").open, true);
  assert.match(get("round").textContent, /2\/6/);
  assert.equal(get("score-grid").children.length, 10);
  assert.equal(save(), null);
  let shared;
  win.navigator.share = async ({ text }) => { shared = text; };
  get("share").click();
  assert.match(shared, /2\/6\n🟨⬜🟩🟩🟩\n🟩🟩🟩🟩🟩/);
  assert.doesNotMatch(shared, /Wuthering|Heights|Bront|Pride|Jane|souls/);
  get("finish").close();
  get("show-score").click();
  assert.ok(get("finish").open);
  get("finish").close();
  get("stats").click();
  assert.equal(get("played").textContent, "0");
});

test("a daily game resumes, ends after six misses, offers clipboard sharing and stays finished", async t => {
  const first = game(t);
  const answer = puzzle(new first.win.Date()).answer;
  const wrong = books.filter(book => book.id !== answer.id).slice(0, 6);
  assert.match(first.get("timer").textContent, /^\d\d:\d\d:\d\d$/);
  first.enter(wrong[0].title);
  const second = game(t, { saved: first.save() });
  assert.equal(second.get("count").textContent, "1 / 6");
  for (const book of wrong.slice(1)) second.enter(book.title);
  const { win, get } = second;
  assert.ok(get("finish").open);
  assert.match(get("round").textContent, /X\/6/);
  assert.equal(get("score-grid").children.length, 30);
  assert.equal(get("solution-title").textContent, answer.title);
  checkFinishedHints(get, answer);
  let copied;
  win.navigator.share = undefined;
  win.navigator.clipboard.writeText = async text => { copied = text; };
  get("share").click();
  await Promise.resolve();
  assert.ok(copied.endsWith("https://zebrabookclub.com/zook/"));
  assert.ok(!copied.includes(answer.title));
  assert.ok(hintsByBook[answer.gutenbergId].every(clue => !copied.includes(clue)));
  const last = game(t, { saved: second.save() });
  assert.equal(last.get("guess").hidden, true);
  assert.equal(last.get("finish").open, false);
  assert.equal(last.get("count").textContent, "6 / 6");
});

test("new players see how to play once, and the daily header goes straight to the quote", async t => {
  const first = game(t, { firstVisit: true });
  assert.ok(first.get("rules").open);
  assert.ok(first.get("practice").hidden);
  assert.doesNotMatch(first.win.document.querySelector("main").textContent, /No\. \d|Guess the book in six tries/);
  assert.equal(first.get("date"), null);
  first.get("rules").close();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(first.win.localStorage.getItem("zook:instructions"), "seen");
  const returning = game(t);
  assert.equal(returning.get("rules").open, false);
  returning.get("help").click();
  assert.ok(returning.get("rules").open);
});

const external = {
  key: "/works/OL893414W", title: "The Painted Library", first_publish_year: 1965,
  author_key: ["OL79034A"], author_name: ["Example Author"],
  number_of_pages_median: 605, subject: ["Fiction", "Fiction, science fiction, general", "Fantasy"]
};
const reply = data => ({ ok: true, json: async () => data });

test("external title lookup enriches a book from its linked author, scores one genre, and caches results", async () => {
  const urls = [];
  const claim = id => [{ mainsnak: { datavalue: { value: {id} } } }];
  const library = createLibrary({
    Date, AbortSignal, setTimeout: resolve => resolve(),
    async fetch(url) {
      urls.push(new URL(url));
      if (url.includes("/search.json")) return reply({docs: [
        { ...external, key: "/works/OL123W", edition_count: 50, number_of_pages_median: null },
        { ...external, key: "/works/OL124W", edition_count: 20, subject: [] },
        external, external, {...external, title:"Frankenstein"}
      ]});
      if (url.includes("/authors/OL79034A")) return reply({remote_ids: {wikidata: "Q7934"}});
      return reply({ entities: { Q7934: { claims: { P21: claim("Q6581097"), P27: claim("Q30") } } } });
    }
  });
  const options = await library.find("The Painted Library");
  assert.equal(options.length, 1);
  assert.equal(options[0].id, "OL893414W");
  const guess = await library.complete(options[0]);
  assert.equal(urls[0].searchParams.get("title"), "The Painted Library");
  assert.equal(urls[0].searchParams.has("author"), false);
  assert.equal(guess.nationality, "American");
  assert.equal(guess.gender, "Man");
  assert.equal(guess.genre, "Sci-fi");
  assert.equal(byId.get(84).genre, "Sci-fi");
  assert.equal(compare(guess, byId.get(84))[1].state, "match");
  assert.equal(mainGenre(["Fantasy", "Science fiction"]), "Fantasy");
  assert.equal(mainGenre(["Fiction"]), null);
  await library.complete((await library.find("The Painted Library"))[0]);
  assert.equal(urls.length, 3);
});

test("the expanded guess catalog has five clues, stable IDs and exact title lookup throughout", () => {
  assert.ok(catalog.length > 7000);
  const titles = new Set();
  for (const book of byId.values()) {
    const key = normalize(book.title);
    assert.ok(key && !titles.has(key), book.title);
    titles.add(key);
    assert.equal(exactTitle(book.title).id, book.id);
    assert.ok(book.author && book.genre && book.nationality && book.gender, book.title);
    assert.ok(Number.isInteger(book.pages) && book.pages > 0, book.title);
    assert.ok(Number.isInteger(book.year) && book.year > 0, book.title);
    assert.ok(compare(book, practiceBook).every(cell => cell.state !== "unknown"), book.title);
  }
  for (const title of ["Project Hail Mary", "Dune", "The Hobbit", "Circe", "Normal People", "Fourth Wing", "1984",
    "The Dog Stars", "Six of Crows", "Fahrenheit 451", "Letters to a Young Poet", "The Myth of Sisyphus"]) {
    assert.equal(search(title)[0].title, title);
  }
  assert.equal(exactTitle("Dune Messiah").author, "Frank Herbert");
  assert.equal(exactTitle("Sapiens").title, "Sapiens: A Brief History of Humankind");
  assert.equal(exactTitle("Hobbit"), exactTitle("The Hobbit"));
  assert.equal(exactTitle("The Death of Ivan Ilych"), exactTitle("The Death of Ivan Ilyich"));
  assert.equal(exactTitle("Harry Potter"), undefined);
});

test("The Little Prince is instantly playable offline under the original and translated titles", t => {
  const { win, get, enter, type, save } = game(t);
  let requests = 0;
  win.fetch = async () => { requests++; throw new Error("offline"); };
  for (const title of ["little pri", "the little prin", "the little prince", "Little Prince", "Le Petit Prince", "El Principito", "小王子"]) {
    type(title);
    assert.equal(get("suggestions").firstElementChild.textContent, "The Little Prince");
  }
  const book = exactTitle("Le Petit Prince");
  assert.equal(book.id, "OL10263W");
  assert.equal(book.author, "Antoine de Saint-Exupéry");
  assert.deepEqual(compare(book, practiceBook).map(c => c.value),
    ["1925–1949", "Fantasy", "80–99", "French", "Man"]);
  enter("le petit prince");
  assert.equal(get("count").textContent, "1 / 6");
  assert.match(get("guesses").textContent, /The Little Prince/);
  assert.equal(get("guesses").querySelectorAll(".unknown").length, 0);
  enter("The Little Prince");
  assert.match(get("message").textContent, /already/);
  assert.equal(get("count").textContent, "1 / 6");
  assert.equal(requests, 0);
  const restored = game(t, {saved: save()});
  assert.match(restored.get("guesses").textContent, /Antoine de Saint-Exupéry/);
});

test("incomplete external guesses no longer cost a turn, but old saves remain readable", async t => {
  const first = game(t);
  first.win.fetch = async () => reply({docs: [{ ...external, author_key: [], number_of_pages_median: null }]});
  first.enter(external.title);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(first.get("count").textContent, "0 / 6");
  assert.match(first.get("message").textContent, /guess wasn’t used/);
  assert.equal(first.save(), null);
  const unknown = game(t);
  // Simulate the interval between the work and author lookups.
  let now = Date.now();
  unknown.win.Date = class extends Date { static now() { return now; } };
  unknown.win.fetch = async url => reply(url.includes("search.json") ? {docs: [external]} : {});
  unknown.enter(external.title);
  now += 1100;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(unknown.get("count").textContent, "0 / 6");
  assert.match(unknown.get("message").textContent, /five clues/);
  const old = {id:"OL893414W", title: external.title, author:"Example Author", year:1965, genre:"Sci-fi"};
  assert.deepEqual(resume([old], practiceBook), [old]);
  assert.equal(compare(old, practiceBook).filter(c => c.state === "unknown").length, 3);
});

test("an English edition outside the catalog gets complete feedback and survives a reload", async t => {
  const first = game(t);
  first.win.fetch = async () => reply({docs: [{ ...external, title: "La Bibliothèque peinte",
    editions: {docs: [{title:external.title}]}, author_name: ["Mary Shelley"] }]});
  first.enter(external.title);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(first.get("count").textContent, "1 / 6");
  const second = game(t, { saved: first.save() });
  assert.match(second.get("guesses").textContent, /The Painted Library/);
  assert.equal(second.get("guesses").querySelectorAll(".unknown").length, 0);
  second.win.fetch = async () => reply({docs:[external]});
  second.enter(external.title);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(second.get("message").textContent, /already/);
  second.enter(puzzle(new second.win.Date()).answer.title);
  assert.match(second.get("round").textContent, /2\/6/);
  assert.equal(second.get("score-grid").children.length, 10);
});

test("a stale, failed or empty lookup cannot consume a guess", async t => {
  const round = game(t);
  let finish;
  round.win.fetch = () => new Promise(resolve => { finish = resolve; });
  round.enter(external.title);
  round.enter("Frankenstein");
  finish(reply({ docs: [external] }));
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(round.get("guesses").textContent, /The Painted Library/);
  assert.equal(round.get("count").textContent, "1 / 6");
  const offline = game(t);
  offline.win.fetch = async () => { throw new Error("Offline"); };
  offline.enter("Unlisted title");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(offline.get("count").textContent, "0 / 6");
  assert.match(offline.get("message").textContent, /unavailable/);
  offline.enter("Frankenstein");
  assert.equal(offline.get("count").textContent, "1 / 6");
});
