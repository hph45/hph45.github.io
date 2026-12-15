import { byId, compare, limit, nextReset, normalize, outcome, practiceBook, puzzle, remaining, resume, search, shareText, stats } from "./game.js";

const storageKey = "zook:v1";

export function start(win) {
  const doc = win.document;
  const get = id => doc.getElementById(id);
  const form = get("guess"), input = get("title"), list = get("suggestions");
  const practice = new URLSearchParams(win.location.search).has("practice");
  const element = (name, className, text) => {
    const node = doc.createElement(name);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    return node;
  };
  let day, answer, guesses, results, selected;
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

  function row(index, animate) {
    const book = byId.get(guesses[index]);
    const li = element("li", "row");
    const title = element("div", "book");
    title.append(element("span", "number", index + 1));
    li.append(title);
    if (!book) {
      li.classList.add("empty");
      li.setAttribute("aria-hidden", "true");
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
      if (i === 0) tile.title = "First published in " + book.year;
      if (i === 2) tile.title = book.pages + " pages · ISBN " + book.isbn;
      tile.style.setProperty("--index", i);
      const icon = element("b", "", mark);
      icon.setAttribute("aria-hidden", "true");
      tile.append(icon, element("span", "visually-hidden", label + " "), element("span", "", value),
        element("span", "visually-hidden", ", " + hint));
      li.append(tile);
    });
    if (animate) {
      const hints = feedback.map(cell => `${cell.label} ${cell.value}, ${cell.hint}`);
      get("feedback").textContent = [book.title, ...hints, `${limit - guesses.length} guesses left`].join(". ");
    }
    return li;
  }

  function showScore() {
    const won = outcome(guesses, answer) === "won";
    get("round").textContent = `Zook ${practice ? "Practice" : "#" + day.number} · ${won ? guesses.length : "X"}/${limit}`;
    get("headline").textContent = won ? (guesses.length === 1 ? "First try!" : "You got it!") : "Out of guesses";
    get("solution-title").textContent = answer.title;
    get("solution-author").textContent = "by " + answer.author;
    get("solution-details").textContent = answer.year + " · " + answer.pages + " pages · " + answer.genre;
    get("score-grid").replaceChildren(...guesses.flatMap(id =>
      compare(byId.get(id), answer).map(cell => element("span", cell.state))));
    get("shared").textContent = "";
    get("copy").hidden = true;
    get("finish").showModal();
  }

  function draw(animate = false) {
    const state = outcome(guesses, answer);
    const finished = state !== "playing";
    form.hidden = finished;
    get("count").textContent = `${guesses.length} / ${limit}`;
    get("guesses").replaceChildren(...Array.from({length: limit}, (_, i) =>
      row(i, animate && i === guesses.length - 1)));
    get("result").hidden = !finished;
    if (finished) {
      get("verdict").textContent = state === "won"
        ? `Solved in ${guesses.length} ${guesses.length === 1 ? "guess" : "guesses"}!`
        : "Out of guesses · The book was";
      get("answer").textContent = answer.title;
      get("answer").href = "https://www.gutenberg.org/ebooks/" + answer.id;
      get("author").textContent = "by " + answer.author;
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
    load();
    const saved = history[current.number];
    const restored = !practice && saved?.answer === current.answer.id ? resume(saved.guesses, current.answer) : [];
    if (day && !changed && restored.join() === guesses.join()) return false;
    day = current;
    if (get("finish").open) get("finish").close();
    answer = practice ? practiceBook : day.answer;
    guesses = restored;
    get("edition").textContent = practice ? "Practice" : "No. " + day.number;
    get("date").hidden = practice;
    get("daily").hidden = !practice;
    if (!practice) {
      resetAt = nextReset(day);
      get("timer").parentElement.hidden = false;
      get("timer").textContent = remaining(resetAt - win.Date.now());
      get("date").dateTime = day.date.toISOString().slice(0, 10);
      get("date").textContent = day.date.toLocaleDateString("en-US", {
        timeZone: "UTC", month: "short", day: "numeric", year: "numeric"
      });
    }
    clearSearch();
    get("quote").textContent = "“" + answer.quote + "”";
    get("shared").textContent = get("feedback").textContent = "";
    get("copy").hidden = true;
    if (changed) get("message").textContent = "It’s a new day. A fresh book is ready.";
    draw();
    return changed;
  }

  function closeList() {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    active = -1;
  }

  function clearSearch() {
    input.value = "";
    selected = null;
    get("clear").hidden = true;
    get("message").textContent = "";
    closeList();
  }

  function suggest() {
    closeList();
    get("message").textContent = "";
    results = search(input.value);
    if (!results.length) {
      get("message").textContent = "No title found. Try another book.";
      return;
    }
    const options = results.map((book, i) => {
      const item = element("li");
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", "false");
      item.id = "option-" + i;
      item.append(element("span", "", book.title));
      if (guesses.includes(book.id)) item.append(element("small", "", "Already guessed"));
      return item;
    });
    list.replaceChildren(...options);
    list.hidden = false;
    list.scrollTop = 0;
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
    selected = null;
    get("clear").hidden = !input.value;
    suggest();
  });
  input.addEventListener("focus", () => { if (!selected) suggest(); });
  input.addEventListener("click", () => { if (list.hidden) suggest(); });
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
    if (list.hidden) suggest();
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

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (sync() || outcome(guesses, answer) !== "playing") return;
    const title = normalize(input.value);
    const book = selected || search(input.value).find(item => normalize(item.title) === title);
    closeList();
    if (!book || guesses.includes(book.id)) {
      get("message").textContent = book ? "You’ve already guessed that book." : "Choose a book from the list first.";
      return;
    }
    guesses.push(book.id);
    save();
    clearSearch();
    input.blur();
    draw(true);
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

  get("size").textContent = byId.size;
  get("help").addEventListener("click", () => get("rules").showModal());
  get("stats").addEventListener("click", () => {
    load();
    const totals = stats(history, puzzle(new win.Date()).number);
    for (const key of ["played", "rate", "streak", "best"]) get(key).textContent = String(totals[key]);
    get("distribution").replaceChildren(...totals.distribution.map((count, i) => {
      const item = element("li", "", i + 1);
      const bar = element("strong", "", count);
      bar.style.width = (count / Math.max(1, ...totals.distribution)) * 90 + "%";
      item.append(bar);
      return item;
    }));
    get("statistics").showModal();
  });
  for (const dialog of doc.querySelectorAll("dialog")) {
    dialog.addEventListener("click", event => {
      if (event.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
    });
  }

  sync();
  if (!practice) {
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
