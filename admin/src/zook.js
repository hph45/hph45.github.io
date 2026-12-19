const PAGE_SIZE = 7;
const scores = ["1 guess", "2 guesses", "3 guesses", "4 guesses", "5 guesses", "6 guesses", "Unsolved"];
const dateFormat = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
const total = counts => counts.reduce((sum, count) => sum + count, 0);

export function createZookPanel({ document, renderChart, listen }) {
  const $ = selector => document.querySelector(selector);
  const list = $("#zook-days");
  let days = [], allDays, selected, page = 0;

  function status(message) {
    $("#zook-status").textContent = message;
    $("#zook-status").hidden = !message;
    $("#zook-results").hidden = Boolean(message);
  }

  function clear() {
    days = [];
    allDays = selected = null;
    page = 0;
    list.replaceChildren();
    $("#zook-chart").replaceChildren();
    for (const id of ["selection", "total", "unit", "solved", "range", "status"]) $("#zook-" + id).textContent = "";
    $("#zook-status").hidden = $("#zook-results").hidden = $("#zook-pagination").hidden = true;
    $("#refresh-zook").disabled = false;
  }

  function select(day) {
    selected = day.puzzle;
    for (const button of list.children) {
      button.setAttribute("aria-pressed", String(button.dataset.puzzle === String(selected)));
    }
    const { distribution, games } = day;
    const solved = games - distribution[6];
    $("#zook-selection").textContent = selected ? `Zook #${selected} · ${day.label}` : "All days";
    $("#zook-total").textContent = games.toLocaleString();
    $("#zook-unit").textContent = games === 1 ? " game" : " games";
    $("#zook-solved").textContent = games
      ? `${solved.toLocaleString()} solved · ${Number((100 * solved / games).toFixed(1))}%` : "No results yet";
    renderChart("#zook-chart", scores.map((label, i) => ({ label, games: distribution[i] })), games, "games");
  }

  function renderPage() {
    const start = page * PAGE_SIZE;
    const visible = days.slice(start, start + PAGE_SIZE);
    const max = Math.max(1, ...days.map(day => day.games));
    const fragment = document.createDocumentFragment();
    for (const day of [allDays, ...visible]) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.puzzle = day.puzzle;
      button.setAttribute("aria-controls", "zook-scores");
      const date = document.createElement("span");
      date.textContent = day.label;
      if (day.puzzle) {
        const puzzle = document.createElement("small");
        puzzle.textContent = " #" + day.puzzle;
        date.append(puzzle);
        button.style.setProperty("--share", `${day.games / max * 100}%`);
      }
      const count = document.createElement("span");
      count.textContent = day.games.toLocaleString();
      button.append(date, count);
      fragment.append(button);
    }
    list.replaceChildren(fragment);
    $("#zook-pagination").hidden = days.length <= PAGE_SIZE;
    $("#zook-range").textContent = `${start + 1}–${start + visible.length} of ${days.length} days`;
    $("#newer-zook").disabled = page === 0;
    $("#older-zook").disabled = start + visible.length >= days.length;
    select(selected === 0 ? allDays : visible.find(day => day.puzzle === selected) || visible[0]);
  }

  function render(data) {
    if (!Array.isArray(data)) throw new Error("Invalid Zook history");
    if (!data.length) {
      clear();
      status("No daily results yet.");
      return;
    }
    const totals = scores.map(() => 0);
    days = data.map(({ puzzle, date, distribution }) => {
      if (!Number.isSafeInteger(puzzle) || puzzle < 1 || !/^\d{4}-\d{2}-\d{2}$/.test(date)
        || !Array.isArray(distribution) || distribution.length !== scores.length
        || distribution.some(count => !Number.isSafeInteger(count) || count < 0)) {
        throw new Error("Invalid Zook result");
      }
      distribution.forEach((count, i) => { totals[i] += count; });
      return { puzzle, label: dateFormat.format(new Date(date + "T00:00:00Z")), distribution, games: total(distribution) };
    });
    allDays = { puzzle: 0, label: "All days", distribution: totals, games: total(totals) };
    page = Math.max(0, Math.floor(days.findIndex(day => day.puzzle === selected) / PAGE_SIZE));
    renderPage();
    status("");
  }

  listen(list, "click", event => {
    const button = event.target.closest("button[data-puzzle]");
    if (!button) return;
    const puzzle = Number(button.dataset.puzzle);
    select(puzzle ? days.find(day => day.puzzle === puzzle) : allDays);
    const viewport = document.defaultView;
    if (event.detail && viewport.matchMedia("(max-width: 680px)").matches) {
      $("#zook-scores").scrollIntoView({
        block: "nearest", behavior: viewport.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
    }
  });
  listen($("#newer-zook"), "click", () => { if (page > 0) { page--; renderPage(); } });
  listen($("#older-zook"), "click", () => { if ((page + 1) * PAGE_SIZE < days.length) { page++; renderPage(); } });

  return { clear, status, render };
}
