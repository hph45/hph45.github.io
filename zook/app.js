import { createLibrary } from "./library.js?v=20261216.1";
import { amazonLink, createResults } from "./results.js?v=20261216.1";
import { hintsByBook } from "./hints.js?v=20261217.2";
import { createStory } from "./story.js?v=20261217.5";
import { alreadyGuessed, byId, compare, exactTitle, guessBook, limit, nextReset, normalize, outcome, practiceBook, puzzle, remaining, resume, search, shareText, stats } from "./game.js?v=20261216.1";

const storageKey = "zook:v1";
const hintsKey = "zook:hints-day";

export function start(win) {
  const doc = win.document;
  const get = id => doc.getElementById(id);
  const form = get("guess"), input = get("title"), list = get("suggestions");
  const practice = new URLSearchParams(win.location.search).has("practice");
  const hintMode = get("hint-mode");
  const element = (name, className, text) => {
    const node = doc.createElement(name);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    return node;
  };
  const library = createLibrary(win);
  const globalStats = createResults(win);
  const story = createStory(win);
  let day, answer, guesses, results = [], selected;
  let lookupTimer, revision = 0, attempt = 0;
  let history = {};
  let resetAt, memoryOnly = false;
  let active = -1;

  function load() {
    if (memoryOnly) return;
    try {
      const saved = JSON.parse(win.localStorage.getItem(storageKey));
      if (saved && typeof saved === "object" && !Array.isArray(saved)) history = saved;
    } catch {
      // A blocked storage API should leave the current round playable.
    }
  }

  function save() {
    if (practice) return;
    history[day.number] = { answer: answer.id, guesses };
    try {
      win.localStorage.setItem(storageKey, JSON.stringify(history));
    } catch {
      memoryOnly = true;
      get("message").textContent = "Progress won’t save in this browser.";
    }
  }

  function row(index, animate, clue) {
    const book = guessBook(guesses[index]);
    const li = element("li", "row");
    const title = element("div", "book");
    title.append(element("span", "number", index + 1));
    li.append(title);
    if (!book) {
      li.classList.add("empty");
      (clue ? title : li).setAttribute("aria-hidden", "true");
      for (let i = 0; i < 5; i++) li.append(element("div", "tile"));
      return li;
    }
    if (animate) li.classList.add("reveal-clues");
    const name = element("div");
    name.append(element("strong", "", book.title), element("span", "byline", book.author));
    title.append(name);
    const feedback = compare(book, answer);
    feedback.forEach(({ label, value, mark, state, hint }, i) => {
      const tile = element("div", "tile " + state);
      if (i === 0 && book.year) tile.title = "First published in " + book.year;
      if (i === 2 && book.pages) tile.title = book.pages + " pages" + (book.isbn ? " · ISBN " + book.isbn : "");
      tile.style.setProperty("--index", i);
      const icon = element("b", "", mark);
      icon.setAttribute("aria-hidden", "true");
      tile.append(icon, element("span", "visually-hidden", label + " "), element("span", "", value),
        element("span", "visually-hidden", ", " + hint));
      li.append(tile);
    });
    if (animate && !form.hidden) {
      const hints = feedback.map(cell => `${cell.label} ${cell.value}, ${cell.hint}`);
      if (clue) hints.push("Hint " + (index + 1) + ". " + clue);
      get("feedback").textContent = [book.title, ...hints, `${limit - guesses.length} guesses left`].join(". ");
    }
    return li;
  }

  function drawBoard(finished, animate = false) {
    hintMode.hidden = finished;
    const enabled = finished || hintMode.getAttribute("aria-checked") === "true";
    // While playing, every accepted guess is a miss. Once finished, reveal
    // all five hints, including the ones alongside unused rows.
    const hintCount = finished ? limit - 1 : guesses.length;
    const clues = enabled ? hintsByBook[answer.gutenbergId].slice(0, hintCount) : [];
    get("board").classList.toggle("with-hints", enabled);
    get("board").querySelector(".hint-heading").hidden = !enabled;
    get("guesses").replaceChildren(...Array.from({length: limit}, (_, i) => {
      const item = row(i, animate && i === guesses.length - 1, clues[i]);
      if (clues[i]) {
        const cell = element("div", "hint-cell", clues[i]);
        cell.prepend(element("span", "visually-hidden", "Hint " + (i + 1) + ". "));
        item.append(cell);
      }
      return item;
    }));
    get("finish-hints").replaceChildren(...(finished ? clues.map(text => element("li", "", text)) : []));
    const bar = get("hint-bar");
    bar.hidden = !clues.length;
    bar.replaceChildren(...clues.map((text, i) => {
      const item = element("li");
      item.append(element("b", "label", "Hint " + (i + 1)), element("span", "", text));
      return item;
    }).reverse());
  }

  hintMode.addEventListener("click", () => {
    sync();
    if (hintMode.hidden) return;
    const enabled = hintMode.getAttribute("aria-checked") !== "true";
    hintMode.setAttribute("aria-checked", String(enabled));
    if (!practice) {
      try {
        if (enabled) win.localStorage.setItem(hintsKey, String(day.number));
        else win.localStorage.removeItem(hintsKey);
      } catch { /* The toggle also works with browser storage blocked. */ }
    }
    get("feedback").textContent = "";
    drawBoard(false);
  });

  function showScore() {
    const won = outcome(guesses, answer) === "won";
    const edition = practice ? "Practice" : "#" + day.number;
    const score = `${won ? guesses.length : "X"}/${limit}`;
    get("round").textContent = `Zook ${edition} · ${score}`;
    get("headline").textContent = won ? (guesses.length === 1 ? "First try!" : "You got it!") : "Out of guesses";
    const grid = guesses.map(id => compare(guessBook(id), answer).map(cell => cell.state));
    get("score-grid").replaceChildren(...grid.flatMap(row => row.map(state => element("span", state))));
    get("shared").textContent = "";
    get("copy").hidden = true;
    get("finish").showModal();
    story.prepare({
      cover: get("solution-link").querySelector("img"),
      number: practice ? null : day.number, date: day.date, grid
    });
  }

  function revealBook() {
    for (const id of ["result-link", "solution-link"]) {
      const link = get(id);
      link.href = amazonLink(answer);
      link.setAttribute("aria-label", answer.title + " on Amazon (affiliate link, opens in a new tab)");
      const cover = link.querySelector("img");
      cover.hidden = false;
      cover.onerror = () => { cover.hidden = true; };
      cover.src = "/assets/zook-covers/" + answer.isbn + ".jpg";
    }
    get("answer").textContent = get("solution-title").textContent = answer.title;
    get("author").textContent = get("solution-author").textContent = "by " + answer.author;
    get("solution-details").textContent = answer.year + " · " + answer.pages + " pages · " + answer.genre;
    get("read-free").href = "https://www.gutenberg.org/ebooks/" + answer.gutenbergId;
  }

  function report(fresh = false) {
    if (practice) return;
    const state = outcome(guesses, answer);
    if (state !== "playing") globalStats.record(day.number, state === "won", guesses.length, fresh);
  }

  function draw(animate = false) {
    const state = outcome(guesses, answer);
    const finished = state !== "playing";
    form.hidden = finished;
    get("count").textContent = `${guesses.length} / ${limit}`;
    drawBoard(finished, animate);
    get("result").hidden = !finished;
    get("free-edition").hidden = !finished;
    if (finished) {
      get("feedback").textContent = "";
      get("verdict").textContent = state === "won"
        ? `Solved in ${guesses.length} ${guesses.length === 1 ? "guess" : "guesses"}!`
        : "Out of guesses · The book was";
      revealBook();
      if (animate) {
        get("show-score").focus({ preventScroll: true });
        showScore();
      }
    }
  }

  function sync() {
    const current = puzzle(new win.Date());
    const changed = day && current.number !== day.number;
    if (day && practice) return false;
    if (!practice && (!day || changed)) {
      let enabled = false;
      try { enabled = win.localStorage.getItem(hintsKey) === String(current.number); } catch { /* Start off. */ }
      hintMode.setAttribute("aria-checked", String(enabled));
    }
    load();
    const saved = history[current.number];
    const restored = !practice && saved?.answer === current.answer.id ? resume(saved.guesses, current.answer) : [];
    if (day && !changed && JSON.stringify(restored) === JSON.stringify(guesses)) return false;
    day = current;
    if (get("story-preview").open) get("story-preview").close();
    if (get("finish").open) get("finish").close();
    answer = practice ? practiceBook : day.answer;
    guesses = restored;
    get("practice").hidden = !practice;
    if (!practice) {
      resetAt = nextReset(day);
      get("timer").parentElement.hidden = false;
      get("timer").textContent = remaining(resetAt - win.Date.now());
    }
    clearSearch();
    get("quote").textContent = "“" + answer.quote + "”";
    get("shared").textContent = get("feedback").textContent = "";
    get("copy").hidden = true;
    if (changed) get("message").textContent = "It’s a new day. A fresh book is ready.";
    draw();
    if (changed && get("statistics").open) get("statistics").close();
    if (!changed) report();
    return changed;
  }

  function closeList() {
    revision++;
    win.clearTimeout(lookupTimer);
    if (get("message").dataset.status === "loading") message("");
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    active = -1;
  }

  function message(text, status = "") {
    get("message").textContent = text;
    get("message").dataset.status = status;
  }

  function cancelAttempt() {
    attempt++;
    form.removeAttribute("aria-busy");
  }

  function clearSearch() {
    cancelAttempt();
    results = [];
    input.value = "";
    selected = null;
    get("clear").hidden = true;
    get("message").textContent = "";
    closeList();
  }

  function suggest() {
    closeList();
    message("");
    results = [];
    const query = input.value.trim();
    if (!normalize(query)) return;
    const local = search(query);
    display(local);
    if (exactTitle(query)) return;
    const token = revision;
    lookupTimer = win.setTimeout(async () => {
      if (!local.length) message("Searching for titles…", "loading");
      try {
        const found = await library.find(query);
        if (token !== revision) return;
        const exact = found.find(book => normalize(book.title) === normalize(query));
        if (exact && active === -1) display([exact, ...local, ...found.filter(b => b !== exact)]);
        else display([...local, ...found]);
        message(results.length ? "" : "No playable title found. Check the spelling or try another book.");
      } catch {
        if (token === revision && !local.length) message("Book search is unavailable. Try again in a moment.");
      }
    }, query.length < 3 ? 950 : 550);
  }

  function display(books) {
    results = books;
    if (!results.length) return;
    const scrollTop = list.hidden ? 0 : list.scrollTop;
    const options = results.map((book, i) => {
      const item = element("li");
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(i === active));
      item.id = "option-" + i;
      item.append(element("span", "", book.title));
      if (alreadyGuessed(guesses, book)) item.append(element("small", "", "Already guessed"));
      return item;
    });
    list.replaceChildren(...options);
    list.hidden = false;
    list.scrollTop = scrollTop;
    input.setAttribute("aria-expanded", "true");
  }

  function highlight(index, scroll) {
    if (active !== -1) list.children[active].setAttribute("aria-selected", "false");
    active = index;
    const item = list.children[index];
    item.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", item.id);
    if (scroll) item.scrollIntoView({block: "nearest"});
  }

  function select(index) {
    selected = results[index];
    input.value = selected.title;
    get("clear").hidden = false;
    closeList();
    get("message").textContent = "";
    if (win.matchMedia("(pointer: coarse)").matches) input.blur();
    else form.querySelector("button[type=submit]").focus({preventScroll: true});
  }

  input.addEventListener("input", () => {
    cancelAttempt();
    selected = null;
    get("clear").hidden = !input.value;
    suggest();
  });
  input.addEventListener("focus", () => { if (!selected && input.value) suggest(); });
  input.addEventListener("click", () => { if (list.hidden && input.value) suggest(); });
  input.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Escape") closeList();
    if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      if (list.hidden) suggest();
      if (!list.hidden) {
        const next = event.key === "ArrowDown" ? active + 1 : active === -1 ? -1 : active - 1;
        highlight((next + results.length) % results.length, true);
      }
    } else if (event.key === "Enter" && active !== -1) {
      event.preventDefault();
      select(active);
    }
  });
  get("clear").addEventListener("click", () => {
    clearSearch();
    input.focus();
  });
  list.addEventListener("mousedown", event => event.preventDefault());
  list.addEventListener("pointermove", event => {
    const item = event.target.closest("li");
    if (item && event.pointerType === "mouse") highlight(Number(item.id.slice(7)), false);
  });
  list.addEventListener("click", event => {
    const item = event.target.closest("li");
    if (item) select(Number(item.id.slice(7)));
  });
  doc.addEventListener("pointerdown", event => {
    if (!input.contains(event.target) && !list.contains(event.target)) closeList();
  });
  doc.addEventListener("focusin", event => { if (event.target !== input) closeList(); });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (form.hasAttribute("aria-busy") || sync() || outcome(guesses, answer) !== "playing") return;
    const query = input.value.trim();
    const title = normalize(query);
    closeList();
    if (!title) return message("Enter a book title first.");

    const exact = book => normalize(book.title) === title;
    let book = selected || exactTitle(query) || results.find(exact);
    const token = ++attempt;
    form.setAttribute("aria-busy", "true");
    try {
      if (!book) {
        message("Searching for titles…", "loading");
        const found = await library.find(query);
        if (token !== attempt) return;
        book = found.find(exact);
        if (!book) {
          const options = [...search(query), ...found];
          display(options);
          return message(options.length ? "Choose a title from the list." : "No playable title found. Your guess wasn’t used.");
        }
      }
      if (alreadyGuessed(guesses, book)) return message("You’ve already guessed that book.");
      if (!byId.has(book.id)) {
        message("Checking book details…", "loading");
        book = await library.complete(book);
        if (token !== attempt) return;
        if (!book.genre || !book.pages || !book.year || !book.gender || !book.nationality) {
          return message("We couldn’t verify all five clues. Your guess wasn’t used.");
        }
      }
    } catch {
      if (token === attempt) message("Book search is unavailable. Your guess wasn’t used.");
      return;
    } finally {
      if (token === attempt) form.removeAttribute("aria-busy");
    }
    if (sync() || token !== attempt || outcome(guesses, answer) !== "playing") return;
    guesses.push(byId.has(book.id) ? book.id : book);
    clearSearch();
    save();
    input.blur();
    draw(true);
    report(true);
  });

  get("show-score").addEventListener("click", showScore);
  get("share").addEventListener("click", async () => {
    const text = shareText(practice ? "Practice" : "#" + day.number, guesses, answer);
    if (win.navigator.share) {
      try {
        await win.navigator.share({ text });
        return;
      } catch (error) {
        if (error.name === "AbortError") return;
      }
    }
    try {
      await win.navigator.clipboard.writeText(text);
      get("shared").textContent = "Copied to clipboard.";
    } catch {
      get("copy").value = text;
      get("copy").hidden = false;
      get("copy").select();
    }
  });

  const welcomeKey = "zook:instructions";
  get("rules").addEventListener("close", () => {
    try { win.localStorage.setItem(welcomeKey, "seen"); } catch { /* private browsing */ }
  });
  get("help").addEventListener("click", () => get("rules").showModal());
  get("stats").addEventListener("click", async () => {
    load();
    const today = puzzle(new win.Date()).number;
    const totals = stats(history, today);
    for (const key of ["played", "rate", "streak", "best"]) get(key).textContent = String(totals[key]);
    get("distribution").replaceChildren(...totals.distribution.map((count, i) => {
      const item = element("li", "", i + 1);
      const bar = element("strong", "", count);
      bar.style.width = (count / Math.max(1, ...totals.distribution)) * 90 + "%";
      item.append(bar);
      return item;
    }));
    const status = get("global-message");
    get("global-totals").hidden = true;
    status.hidden = false;
    status.textContent = "Loading results…";
    get("statistics").showModal();
    if (day.number === today) report();
    const daily = await globalStats.today(today);
    if (!get("statistics").open || puzzle(new win.Date()).number !== today) return;
    if (!daily || daily.played === "0") {
      status.textContent = daily ? "No finished games yet today." : "Global results are temporarily unavailable.";
      return;
    }
    for (const key of ["played", "rate", "average"]) get("global-" + key).textContent = daily[key];
    status.hidden = true;
    get("global-totals").hidden = false;
  });
  for (const dialog of doc.querySelectorAll("dialog")) {
    dialog.addEventListener("click", event => {
      if (event.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
    });
  }

  sync();
  let firstVisit = true;
  try { firstVisit = !win.localStorage.getItem(welcomeKey); } catch { /* private browsing */ }
  if (firstVisit && !guesses.length) get("rules").showModal();
  if (!practice) {
    win.addEventListener("online", () => { sync(); report(); });
    win.addEventListener("storage", event => { if (event.key === storageKey) sync(); });
    win.addEventListener("pageshow", sync);
    doc.addEventListener("visibilitychange", () => { if (!doc.hidden) sync(); });
    win.setInterval(() => {
      if (doc.hidden) return;
      const now = win.Date.now();
      if (now >= resetAt) sync();
      get("timer").textContent = remaining(resetAt - now);
    }, 1000);
  }
}

if (typeof window !== "undefined") start(window);
