import { books } from "./books.js?v=20261216.1";
import { catalog } from "./catalog.js?v=20261216.1";

export const limit = 6;
export const byId = new Map([...books, ...catalog].map(book => [book.id, book]));
export const practiceBook = byId.get(768);
const rotation = books.filter(book => book.id !== practiceBook.id);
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

export function nextReset(day) {
  // Midnight in Los Angeles falls at 07:00 or 08:00 UTC. Check tomorrow’s offset.
  const seven = day.date.getTime() + dayMs + 7 * 3600000;
  return puzzle(new Date(seven)).number === day.number ? seven + 3600000 : seven;
}

export function remaining(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, "0")).join(":");
}

export function normalize(text) {
  return text.normalize("NFD").replace(/\p{Mark}/gu, "").toLowerCase()
    .replace(/™/g, " tm ").replace(/&/g, " and ").replace(/[’'.]/g, "").replace(/[^\p{Letter}\p{Number}]+/gu, " ").trim();
}

// Keep searchable guesses separate from the daily rotation. Index every
// translation under the same work so an alias cannot cost a second turn.
const titles = new Map();
const shortTitles = new Map();
const library = Array.from(byId.values(), book => {
  const title = normalize(book.title);
  const aliases = (Array.isArray(book.aliases) ? book.aliases : [book.aliases]).filter(Boolean).map(normalize);
  const names = [title, ...aliases];
  titles.set(title, book);
  for (const name of aliases) if (!titles.has(name)) titles.set(name, book);
  const prefixes = names.map(n => n.replace(/^(the|a|an) /, ""));
  // Dropping the leading article is safe only if one work has that title.
  for (const name of new Set(prefixes)) {
    if (name.length >= 3 && !names.includes(name)) shortTitles.set(name, shortTitles.has(name) ? null : book);
  }
  return { book, names, prefixes };
});
for (const [name, book] of shortTitles) if (book && !titles.has(name)) titles.set(name, book);

export function exactTitle(text) {
  return titles.get(normalize(text));
}

export function search(text, limit = 8) {
  const query = normalize(text);
  if (!query) return [];
  const exact = titles.get(query);
  const translations = [], leading = [], alternate = [], stripped = [], contains = [], partial = [];
  const words = query.split(" ");
  for (const { book, names, prefixes } of library) {
    if (book === exact) continue;
    if (names.includes(query)) translations.push(book);
    else if (names[0].startsWith(query)) leading.push(book);
    else if (names.some(n => n.startsWith(query))) alternate.push(book);
    else if (prefixes.some(n => n.startsWith(query))) stripped.push(book);
    else if (names.some(n => n.includes(query))) contains.push(book);
    else if (words.length > 1 && names.some(n => words.every(word => n.includes(word)))) partial.push(book);
    if (leading.length >= limit) break;
  }
  return [...(exact ? [exact] : []), ...translations, ...leading, ...alternate, ...stripped, ...contains, ...partial].slice(0, limit);
}

const feedback = {
  match: { mark: "✓", hint: "correct", square: "🟩" },
  close: { mark: "≈", hint: "close", square: "🟨" },
  miss: { mark: "×", hint: "not close", square: "⬜" },
  unknown: { mark: "?", hint: "unavailable", square: "▫️" }
};

function cell(label, value, state) {
  return { label, value, state, ...feedback[state] };
}

function block(label, value, target, size, nearby) {
  if (!value) return cell(label, "", "unknown");
  const index = Math.floor(value / size);
  const distance = Math.abs(Math.floor(target / size) - index);
  const low = index * size;
  const state = distance === 0 ? "match" : distance <= nearby ? "close" : "miss";
  return cell(label, low + "–" + (low + size - 1), state);
}

function category(label, value, target) {
  if (!value) return cell(label, "", "unknown");
  return cell(label, value, value === target ? "match" : "miss");
}

export function compare(guess, answer) {
  return [
    block("Publication date", guess.year, answer.year, 25, 1),
    category("Genre", guess.genre, answer.genre),
    block("Length in pages", guess.pages, answer.pages, 20, 3),
    category("Author nationality", guess.nationality, answer.nationality),
    category("Author gender", guess.gender, answer.gender)
  ];
}

export function outcome(guesses, answer) {
  if (guesses.includes(answer.id)) return "won";
  return guesses.length >= limit ? "lost" : "playing";
}

// Original rounds used numeric Gutenberg IDs. Catalog guesses keep a snapshot
// of their five clues so a reload never needs to repeat a network lookup.
export function guessBook(value) {
  if (byId.has(value)) return byId.get(value);
  if (!value || !/^OL\d+W$/.test(value.id) || !value.title) return null;
  if (![value.title, value.author, value.genre, value.gender, value.nationality]
    .every(field => field == null || (typeof field === "string" && field.length <= 240))) return null;
  if (![value.year, value.pages].every(n => n == null || (Number.isInteger(n) && n > 0))) return null;
  return value;
}

export function alreadyGuessed(guesses, book) {
  return guesses.some(guess => {
    const other = guessBook(guess);
    return other.id === book.id || normalize(other.title) === normalize(book.title);
  });
}

// Treat saved games as untrusted input. Resume up to the first terminal guess.
export function resume(saved, answer) {
  const guesses = [];
  if (Array.isArray(saved)) {
    for (const guess of saved) {
      const book = guessBook(guess);
      if (!book || alreadyGuessed(guesses, book)) continue;
      guesses.push(guess);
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
  const grid = guesses.map(guess => compare(guessBook(guess), answer)
    .map(cell => cell.square).join(""));
  const link = "https://zebrabookclub.com/zook/" + (answer.id === practiceBook.id ? "?practice" : "");
  return [`Zook ${label}  ${score}/${limit}`, ...grid, link].join("\n");
}
