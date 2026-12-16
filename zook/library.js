import { byId, exactTitle, normalize } from "./game.js?v=20261216.1";

const fields = "key,title,author_key,author_name,first_publish_year,number_of_pages_median,subject,edition_count,editions,editions.title";
const localAuthors = new Map();
for (const book of byId.values()) {
  const key = normalize(book.author);
  if (!localAuthors.has(key)) localAuthors.set(key, book);
}
const genres = [
  ["Sci-fi", /science fiction|sci fi|space opera|cyberpunk|dystopia/],
  ["Fantasy", /fantasy|fairy tales|magic realism/],
  ["Gothic", /gothic/],
  ["Mystery", /myster(y|ies)|detective|whodunit/],
  ["Romance", /romance|love stories/],
  ["Adventure", /adventure/],
  ["Historical", /historical fiction|fiction historical/],
  ["Memoir", /memoir|autobiograp/],
  ["Comedy", /comed(y|ies)|humorous fiction/],
  ["Satire", /satir(e|ical)/],
  ["Stories", /short stories/],
  ["Horror", /horror/],
  ["Thriller", /thriller|suspense/],
  ["Poetry", /poetry|poems/],
  ["Biography", /biography/],
  ["Literary", /literary fiction|fiction literary/],
  ["Philosophy", /philosophy/],
  ["History", /^history$/],
  ["Comics", /graphic novel|comic books/],
  ["Self-help", /self help/],
  ["Essays", /\bessays\b/],
  ["Drama", /^(drama|plays)$/],
  ["Science", /^science$/],
  ["Business", /^business$/],
  ["Psychology", /^psychology$/],
  ["Travel", /^travel$/],
  ["Religion", /^religion$/],
  ["Manga", /^manga$/],
  ["Nonfiction", /non ?fiction/]
];

// Prefer specific shelving terms over generic tags, using the catalog's order.
export function mainGenre(subjects) {
  for (const subject of subjects || []) {
    const tag = normalize(subject);
    const genre = genres.find(([, pattern]) => pattern.test(tag));
    if (genre) return genre[0];
  }
  return null;
}

function catalogBook(doc, query) {
  const id = doc.key?.match(/^\/works\/(OL\d+W)$/)?.[1];
  const edition = doc.editions?.docs?.[0]?.title?.trim();
  const work = doc.title?.trim() || "";
  const title = normalize(work) !== query && edition && normalize(edition).includes(query) ? edition : work;
  if (!id || !title || title.length > 240 || byId.has(id) || exactTitle(title) || exactTitle(work)) return null;
  const author = doc.author_name?.[0]?.trim();
  const authorKey = doc.author_key?.length === 1 ? doc.author_key[0] : null;
  const year = doc.first_publish_year;
  const pages = doc.number_of_pages_median;
  const genre = mainGenre(doc.subject);
  // Skip unusable editions before de-duplicating so they never hide a playable work.
  if (!author || author.length > 240 || !genre || !Number.isInteger(year) || year <= 0
    || !Number.isInteger(pages) || pages <= 0) return null;
  if (!localAuthors.has(normalize(author)) && !/^OL\d+A$/.test(authorKey)) return null;
  return { id, title, author, authorKey, year, pages, genre, nationality: null, gender: null };
}

function values(claims, property) {
  return (claims?.[property] || []).filter(claim => claim.rank !== "deprecated")
    .map(claim => claim.mainsnak?.datavalue?.value).filter(Boolean);
}

const countries = {
  Q30: "American", Q145: "British", Q174193: "British", Q27: "Irish",
  Q142: "French", Q16: "Canadian", Q159: "Russian", Q34266: "Russian", Q29: "Spanish"
};
const genders = { Q6581097: "Man", Q6581072: "Woman", Q48270: "Nonbinary" };

export function createLibrary(win) {
  const cache = new Map();
  let nextRequest = 0;

  // Share lookups across autocomplete, Enter and repeated authors. Space out
  // Open Library calls even when typing and submitting in quick succession.
  function read(url) {
    if (cache.has(url)) return cache.get(url);
    const request = (async () => {
      if (url.startsWith("https://openlibrary.org/")) {
        const now = win.Date.now();
        const delay = Math.max(0, nextRequest - now);
        nextRequest = now + delay + 1050;
        if (delay) await new Promise(resolve => win.setTimeout(resolve, delay));
      }
      const response = await win.fetch(url, {
        credentials: "omit", referrerPolicy: "no-referrer",
        signal: win.AbortSignal.timeout(5500)
      });
      if (!response.ok) throw new Error("Catalog lookup failed");
      return response.json();
    })();
    cache.set(url, request);
    if (cache.size > 60) cache.delete(cache.keys().next().value);
    request.catch(() => cache.delete(url));
    return request;
  }

  async function find(text) {
    const query = normalize(text);
    if (!query) return [];
    const url = "https://openlibrary.org/search.json?title=" + encodeURIComponent(text.trim())
      + "&fields=" + fields + "&lang=en&limit=20";
    const data = await read(url);
    const found = [];
    // Prefer widely published works over adaptations with the same title.
    for (const doc of data.docs.sort((a, b) => (b.edition_count || 0) - (a.edition_count || 0))) {
      const book = catalogBook(doc, query);
      if (!book) continue;
      const title = normalize(book.title);
      if (found.some(item => item.id === book.id || normalize(item.title) === title)) continue;
      found.push(book);
    }
    return found.sort((a, b) => Number(normalize(b.title) === query) - Number(normalize(a.title) === query)).slice(0, 8);
  }

  async function complete(book) {
    const known = localAuthors.get(normalize(book.author));
    if (known) return { ...book, nationality: known.nationality, gender: known.gender };
    if (!/^OL\d+A$/.test(book.authorKey)) return book;
    const result = { ...book };
    try {
      const author = await read("https://openlibrary.org/authors/" + book.authorKey + ".json");
      const id = author.remote_ids?.wikidata;
      if (!/^Q\d+$/.test(id)) return result;
      const api = "https://www.wikidata.org/w/api.php?";
      const data = await read(api + "action=wbgetentities&ids=" + id + "&props=claims&format=json&origin=*");
      const claims = data.entities?.[id]?.claims;
      result.gender = genders[values(claims, "P21")[0]?.id] || null;
      const country = values(claims, "P27")[0]?.id;
      if (countries[country]) result.nationality = countries[country];
      else if (/^Q\d+$/.test(country)) {
        const details = await read(api + "action=wbgetclaims&entity=" + country + "&property=P1549&format=json&origin=*");
        const names = values(details.claims, "P1549").filter(value => value.language === "en");
        result.nationality = names.sort((a, b) => a.text.length - b.text.length)[0]?.text || null;
      }
    } catch {
      // A missing author record should never turn into an incorrect clue.
    }
    return result;
  }
  return { find, complete };
}
