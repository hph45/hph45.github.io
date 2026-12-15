import { books } from "./books.js";

export const limit = 6;
export const byId = new Map(books.map(book => [book.id, book]));
export const practiceBook = byId.get(768);
const rotation = books.filter(book => book !== practiceBook);
const calendar = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", year: "numeric", month: "numeric", day: "numeric"
});
const start = Date.UTC(2026, 11, 15);
const dayMs = 86400000;

// Compare calendar dates, so even the 23- and 25-hour days have one puzzle.
export function puzzle(now = new Date()) {
  const parts = Object.fromEntries(calendar.formatToParts(now).map(({type, value}) => [type, +value]));
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const index = (date - start) / dayMs;
  const answer = rotation[((index % rotation.length) + rotation.length) % rotation.length];
  return { number: index + 1, date, answer };
}

export function normalize(text) {
  return text.normalize("NFD").replace(/\p{Mark}/gu, "").toLowerCase()
    .replace(/&/g, " and ").replace(/[’'.]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

const library = books.toSorted((a, b) => a.title.localeCompare(b.title, "en")).map(book => ({
  book,
  title: normalize(book.title),
  terms: normalize([book.title, book.author, book.aliases].join(" "))
}));

export function search(text) {
  const query = normalize(text);
  const words = query.split(" ");
  return library.filter(item => words.every(word => item.terms.includes(word)))
    .sort((a, b) => Number(b.title.startsWith(query)) - Number(a.title.startsWith(query)))
    .map(item => item.book);
}

export function compare(guess, answer) {
  const period = book => Math.floor(book.year / 25);
  const length = book => Math.min(4, Math.floor(book.words / 50));
  return [
    ["Period", guess.year, Math.sign(period(answer) - period(guess))],
    ["Genre", guess.genre, guess.genre === answer.genre ? 0 : null],
    ["Length", guess.words + "k", Math.sign(length(answer) - length(guess))],
    ["Author nationality", guess.nationality, guess.nationality === answer.nationality ? 0 : null],
    ["Author gender", guess.gender, guess.gender === answer.gender ? 0 : null]
  ].map(([label, value, direction]) => ({
    label, value, match: direction === 0,
    mark: direction === null ? "–" : direction === 0 ? "✓" : direction > 0 ? "↑" : "↓",
    hint: direction === null ? "different" : direction === 0 ? "match" :
      label === "Period" ? (direction > 0 ? "later" : "earlier") : (direction > 0 ? "longer" : "shorter")
  }));
}

export function outcome(guesses, answer) {
  if (guesses.includes(answer.id)) return "won";
  return guesses.length >= limit ? "lost" : "playing";
}

// Treat saved games as untrusted input. Resume up to the first terminal guess.
export function resume(saved, answer) {
  const guesses = [];
  if (Array.isArray(saved)) {
    for (const id of saved) {
      if (!byId.has(id) || guesses.includes(id)) continue;
      guesses.push(id);
      if (outcome(guesses, answer) !== "playing") break;
    }
  }
  return guesses;
}

export function stats(history, today) {
  const distribution = Array(limit).fill(0);
  let played = 0, wins = 0, streak = 0, best = 0, lastWin;
  const days = Object.keys(history).map(Number).filter(day => day <= today).sort((a, b) => a - b);
  for (const day of days) {
    const entry = history[day];
    const answer = byId.get(entry?.answer);
    if (!answer) continue;
    const guesses = resume(entry.guesses, answer);
    const state = outcome(guesses, answer);
    if (state === "playing") continue;
    played++;
    if (state === "won") {
      wins++;
      distribution[guesses.length - 1]++;
      streak = lastWin === day - 1 ? streak + 1 : 1;
      lastWin = day;
      best = Math.max(best, streak);
    } else {
      streak = 0;
    }
  }
  if (lastWin < today - 1) streak = 0;
  return { played, rate: played ? Math.round(wins * 100 / played) : 0, streak, best, distribution };
}

export function shareText(label, guesses, answer) {
  const score = outcome(guesses, answer) === "won" ? guesses.length : "X";
  const grid = guesses.map(id => compare(byId.get(id), answer)
    .map(cell => cell.match ? "🟩" : "⬜").join(""));
  const link = "https://zebrabookclub.com/zook/" + (answer === practiceBook ? "?practice" : "");
  return [`Zook ${label}  ${score}/${limit}`, ...grid, link].join("\n");
}
