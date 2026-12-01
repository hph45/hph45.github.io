import { displayCountry } from "./country-names.js";

export const INTENTS = {
  romance: "Romance",
  friends: "Friends",
  business_partners: "Business partners",
};

export const AGE_RANGE_FIELDS = {
  romance: ["age_min", "age_max"],
  friends: ["friendship_age_min", "friendship_age_max"],
  business_partners: ["business_age_min", "business_age_max"],
};

export const GENDERS = {
  woman: "Woman",
  man: "Man",
  other: "Other",
};

const READING_PREFERENCES = {
  library: "Libraries",
  bookstore: "Bookstores",
  pre_loved: "Pre-loved books",
  new: "New books",
  ebook: "E-books",
  audiobook: "Audiobooks",
  comics: "Comics",
  short_stories: "Short stories",
};

function bookSources(profile) {
  const selected = profile.book_sources;
  return Array.isArray(selected) ? Object.keys(READING_PREFERENCES).filter(source => selected.includes(source)) : [];
}

export function emailContactMode(profile) {
  if (profile.share_email_with_matches === false) return "private";
  return profile.share_email_alongside_instagram === true ? "both" : "fallback";
}

export function emailContactFields(mode) {
  return {
    share_email_with_matches: mode === "both" || mode === "fallback",
    share_email_alongside_instagram: mode === "both",
  };
}

// The array is authoritative, including an empty selection. Accept the old
// single choice when restoring a profile or a pre-sign-in preference.
export function profileIntents(profile) {
  const intents = profile.intents ?? (profile.intent ? [profile.intent] : []);
  return Array.isArray(intents) ? [...new Set(intents)] : [];
}

export function ageRangeLabel(minimum, maximum) {
  if (maximum === 120) return minimum >= 80 ? `${minimum}+` : `${minimum}–80+`;
  return `${minimum}–${maximum}`;
}

// Store just the handle; every rendered link uses our fixed Instagram host.
export function normalizeInstagramHandle(value) {
  let input = String(value ?? "").trim();
  if (!input) return "";
  if (input.length > 300) return null;
  if (/^(?:https?:\/\/)?(?:www\.)?instagram\.com(?:\/|$)/i.test(input) || input.includes("://")) {
    try {
      const url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port
        || !/^(?:www\.)?instagram\.com$/i.test(url.hostname)) return null;
      const path = decodeURIComponent(url.pathname).match(/^\/([a-z\d_.]{1,30})\/?$/i);
      if (!path) return null;
      input = path[1];
    } catch { return null; }
  } else input = input.replace(/^@/, "");
  input = input.toLowerCase();
  if (!/^[a-z\d_][a-z\d_.]{0,29}$/.test(input) || input.endsWith(".") || input.includes("..")
    || ["accounts", "explore", "direct", "stories", "reel", "reels", "p", "about", "developer", "legal", "privacy", "terms"].includes(input)) return null;
  return input;
}

export function instagramProfileURL(value) {
  const handle = normalizeInstagramHandle(value);
  return handle ? `https://www.instagram.com/${handle}/` : "";
}

// Accept pasted personal or company links, then store one safe HTTPS format.
// Invalid input stays in the form so the member can correct it.
export function normalizeLinkedInURL(value) {
  const input = String(value ?? "").trim();
  if (!input) return "";
  if (input.length > 300) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(input) ? input : `https://${input}`);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port
      || !/^(?:(?:www|[a-z]{2,3})\.)?linkedin\.com$/i.test(url.hostname)
      || !/^\/(in|company)\/(?:[a-z\d_-]|%[a-f\d]{2})+\/?$/i.test(url.pathname)) return null;
    const [, type, slug] = url.pathname.split("/");
    const canonical = `https://www.linkedin.com/${type.toLowerCase()}/${slug}`;
    return canonical.length <= 300 ? canonical : null;
  } catch { return null; }
}

export function ageOn(birthDate, today = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate ?? "")) return NaN;
  const birth = new Date(`${birthDate}T00:00:00Z`);
  if (Number.isNaN(birth.valueOf()) || birth.toISOString().slice(0, 10) !== birthDate) return NaN;
  const birthdayPending = today.getUTCMonth() < birth.getUTCMonth()
    || (today.getUTCMonth() === birth.getUTCMonth() && today.getUTCDate() < birth.getUTCDate());
  return today.getUTCFullYear() - birth.getUTCFullYear() - Number(birthdayPending);
}

export function birthdayBounds(today = new Date()) {
  const yearsAgo = (years) => {
    const year = today.getUTCFullYear() - years;
    const month = today.getUTCMonth();
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return new Date(Date.UTC(year, month, Math.min(today.getUTCDate(), lastDay)));
  };
  const earliest = yearsAgo(121);
  earliest.setUTCDate(earliest.getUTCDate() + 1);
  return { min: earliest.toISOString().slice(0, 10), max: yearsAgo(18).toISOString().slice(0, 10) };
}

// Build an explicit allowlist of writable fields. Irrelevant category answers are
// cleared when someone deselects a type; timestamps and account IDs stay out.
export function makeProfile(values, { isActive = true, exactAgeBounds = false } = {}) {
  const text = (key) => String(values[key] ?? "").trim();
  const bookID = title => text(`${title}_id`) || (text(title) ? "manual" : null);
  const intents = profileIntents(values);
  const romance = intents.includes("romance");
  const business = intents.includes("business_partners");
  const ages = { age_min: null, age_max: null };
  for (const [intent, [min, max]] of Object.entries(AGE_RANGE_FIELDS)) {
    if (!intents.includes(intent) || (!Object.hasOwn(values, min) && !Object.hasOwn(values, max))) continue;
    ages[min] = text(min) ? Number(values[min]) : null;
    const upper = text(max) ? Number(values[max]) : null;
    ages[max] = upper === 80 && !exactAgeBounds ? 120 : upper;
  }
  return {
    display_name: text("display_name"),
    instagram_handle: normalizeInstagramHandle(text("instagram_handle")) || text("instagram_handle") || null,
    ...(Object.hasOwn(values, "match_contact_email") ? { match_contact_email: text("match_contact_email") || null } : {}),
    birth_date: text("birth_date"),
    city_id: Number(values.city_id) || null,
    city: text("city"), region: text("region"), country: text("country"), intents,
    ...(Object.hasOwn(values, "book_sources") ? { book_sources: bookSources(values) } : {}),
    ...(Object.hasOwn(values, "reader_pick") ? {
      reader_pick_id: bookID("reader_pick"), reader_pick: text("reader_pick"), reader_pick_author: text("reader_pick_author"),
    } : {}),
    favorite_book_id: bookID("favorite_book"),
    favorite_book: text("favorite_book"), favorite_author: text("favorite_author"),
    favorite_book_2_id: bookID("favorite_book_2"),
    favorite_book_2: text("favorite_book_2"), favorite_author_2: text("favorite_author_2"),
    favorite_book_3_id: bookID("favorite_book_3"),
    favorite_book_3: text("favorite_book_3"), favorite_author_3: text("favorite_author_3"),
    current_book_id: bookID("current_book"),
    current_book: text("current_book"), current_author: text("current_author"),
    location_preference: text("location_preference"),
    match_radius_miles: text("location_preference") === "radius" && text("match_radius_miles") ? Number(text("match_radius_miles")) : null,
    gender: romance ? text("gender") || null : null,
    interested_in: romance && Array.isArray(values.interested_in) ? [...new Set(values.interested_in)] : [],
    ...ages,
    romance_ideal_match: romance ? text("romance_ideal_match") : "",
    friendship_interests: intents.includes("friends") ? text("friendship_interests") : "",
    business_about: business ? text("business_about") : "",
    business_skills: business ? text("business_skills") : "",
    business_seeking: business ? text("business_seeking") : "",
    business_linkedin_url: business ? normalizeLinkedInURL(text("business_linkedin_url")) ?? text("business_linkedin_url") : "",
    ...(Object.hasOwn(values, "share_email_with_matches") ? { share_email_with_matches: values.share_email_with_matches === true } : {}),
    ...(Object.hasOwn(values, "share_email_alongside_instagram") ? { share_email_alongside_instagram: values.share_email_alongside_instagram === true } : {}),
    is_active: Boolean(isActive), email_matches: values.email_matches === true,
  };
}

export function validateProfile(profile, { consent, today = new Date() } = {}) {
  const errors = [];
  const intents = profileIntents(profile);
  const error = (field, step, message) => errors.push({ field, step, message });
  const length = (field, min, max, step, label) => {
    const size = String(profile[field] ?? "").trim().length;
    if (size < min || size > max) error(field, step, `${label} should be ${min}–${max} characters.`);
  };
  if (!intents.length || intents.some(intent => !Object.hasOwn(INTENTS, intent))) error("intents", 0, "Choose at least one kind of connection. You can select more than one.");
  length("display_name", 1, 60, 0, "Your name");
  const instagram = normalizeInstagramHandle(profile.instagram_handle);
  if (instagram === null) error("instagram_handle", 0, "Enter a valid Instagram username or profile link, or leave it blank.");
  const email = profile.match_contact_email;
  if (email && (email.length > 254 || email.split("@")[0].length > 64 ||
      !/^[A-Za-z0-9!$'*+\/=^_~|-]+(?:\.[A-Za-z0-9!$'*+\/=^_~|-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(email))) {
    error("match_contact_email", 0, "Enter a valid contact email, or leave it blank to use your sign-in email.");
  }
  const age = ageOn(profile.birth_date, today);
  if (!Number.isInteger(age) || age < 18 || age > 120) error("birth_date", 0, "Enter a valid birthday. Matchmaking is for people 18 and over.");
  if (!Number.isInteger(profile.city_id) || profile.city_id <= 0) error("city", 0, "Choose your city or a nearby city from the suggestions.");
  length("city", 1, 200, 0, "Your city");
  length("region", 0, 200, 0, "Your state or region");
  length("country", 2, 200, 0, "Your country");
  const bookIDs = new Set();
  const bookNames = new Set();
  const validBookID = id => /^(?:OL\d+W|ZB[a-f0-9]{32}|manual)$/.test(id || "");
  const bookKey = value => String(value ?? "").normalize("NFKC").toLowerCase().replace(/[\p{P}\s]/gu, "");
  for (const suffix of ["", "_2", "_3"]) {
    const title = profile[`favorite_book${suffix}`];
    const author = profile[`favorite_author${suffix}`];
    const id = profile[`favorite_book${suffix}_id`];
    if (suffix && !title && !id && !author) continue;
    const name = JSON.stringify([bookKey(title), bookKey(author || "Unknown author")]);
    if (!validBookID(id)) error(`favorite_book${suffix}`, 1, "Enter a book title or choose a suggestion.");
    else if ((id !== "manual" && bookIDs.has(id)) || bookNames.has(name)) error(`favorite_book${suffix}`, 1, "Choose a different book for each of your favorites.");
    if (id !== "manual") bookIDs.add(id);
    bookNames.add(name);
    length(`favorite_book${suffix}`, 1, 300, 1, "The book’s title");
    length(`favorite_author${suffix}`, id === "manual" ? 0 : 1, 300, 1, "The author’s name");
  }
  if (profile.favorite_book_3_id && !profile.favorite_book_2_id) error("favorite_book_2", 1, "Add your second favorite before your third.");
  for (const [title, author, prompt] of [
    ["current_book", "current_author", "Enter your current read, choose a suggestion, or leave it blank."],
    ["reader_pick", "reader_pick_author", "Enter the book you recommend, choose a suggestion, or leave it blank."],
  ]) {
    const id = profile[`${title}_id`];
    if (!profile[title] && !id && !profile[author]) continue;
    if (!validBookID(id)) error(title, 1, prompt);
    length(title, 1, 300, 1, "The book’s title");
    length(author, id === "manual" ? 0 : 1, 300, 1, "The author’s name");
  }
  if (!["same_city", "radius", "same_country", "anywhere"].includes(profile.location_preference)) error("location_preference", 2, "Choose where you’d like to connect.");
  if (profile.location_preference === "radius" && (!Number.isInteger(profile.match_radius_miles) || profile.match_radius_miles < 1 || profile.match_radius_miles > 300)) {
    error("match_radius_miles", 2, "Choose a distance from 1 to 300+ miles.");
  }
  if (intents.includes("romance")) {
    if (!Object.hasOwn(GENDERS, profile.gender ?? "")) error("gender", 2, "Choose how you describe your gender.");
    if (!Array.isArray(profile.interested_in) || !profile.interested_in.length || profile.interested_in.some((value) => !Object.hasOwn(GENDERS, value))) {
      error("interested_in", 2, "Choose at least one group of people you’d like to meet.");
    }
    length("romance_ideal_match", 0, 600, 2, "Your ideal-match answer");
  }
  for (const [intent, fields] of Object.entries(AGE_RANGE_FIELDS)) {
    if (!intents.includes(intent) || (intent !== "romance" && fields.every(key => !Object.hasOwn(profile, key)))) continue;
    const [min, max] = fields;
    for (const field of fields) {
      if (!Number.isInteger(profile[field]) || profile[field] < 18 || profile[field] > 120) error(field, 2, "Choose a whole-number age between 18 and 120.");
    }
    if (profile[min] > profile[max]) error(max, 2, "The maximum age must be at least the minimum age.");
  }
  if (intents.includes("friends")) length("friendship_interests", 5, 600, 2, "Your friendship answer");
  if (intents.includes("business_partners")) {
    length("business_about", 5, 600, 2, "Your project answer");
    length("business_skills", 5, 600, 2, "Your skills answer");
    length("business_seeking", 5, 600, 2, "Your partner answer");
    if (normalizeLinkedInURL(profile.business_linkedin_url) === null) {
      error("business_linkedin_url", 2, "Enter a LinkedIn profile or company URL, such as linkedin.com/in/your-name, or leave it blank.");
    }
  }
  if (!consent) error("profile_consent", 2, "Please confirm that you’re happy to share your profile with your matches.");
  return errors;
}

export function locationLabel(profile) {
  return [profile.city, profile.region, displayCountry(profile.country)].filter(Boolean).join(", ");
}

export function locationPreferenceLabel(profile) {
  if (profile.location_preference === "same_city") return "My city or metro area";
  if (profile.location_preference === "same_country") return "Anywhere in my country";
  if (profile.location_preference === "radius") return profile.match_radius_miles === 300
    ? `${matchRadiusLabel(300)} · Any distance`
    : `Within ${matchRadiusLabel(profile.match_radius_miles)} of my city`;
  return "Best matches, wherever they are";
}

export function matchRadiusLabel(miles) {
  if (miles === 300) return "300+ miles (483+ km)";
  const km = (miles * 1.609344).toLocaleString("en-US", { maximumFractionDigits: 1 });
  return `${miles} ${miles === 1 ? "mile" : "miles"} (${km} km)`;
}

export function bookEditTime(profile) {
  const lastEdit = Date.parse(profile?.books_updated_at);
  return Number.isFinite(lastEdit) ? lastEdit + 24 * 60 * 60 * 1000 : 0;
}

export function currentReadEditTime(profile) {
  const lastEdit = Date.parse(profile?.current_book_updated_at);
  return Number.isFinite(lastEdit) ? lastEdit + 24 * 60 * 60 * 1000 : 0;
}

export function favoriteBooks(profile) {
  return ["", "_2", "_3"].map(suffix => ({
    work_id: profile[`favorite_book${suffix}_id`],
    title: profile[`favorite_book${suffix}`], author: profile[`favorite_author${suffix}`],
  })).filter(book => book.title);
}

export function preferenceDetails(profile) {
  const intents = profileIntents(profile);
  const details = [["Where", locationPreferenceLabel(profile)]];
  const sources = bookSources(profile);
  if (sources.length) details.push(["Reading preferences", sources.map(source => READING_PREFERENCES[source]).join(", ")]);
  if (profile.reader_pick) details.push(["My pick for matches", [profile.reader_pick, profile.reader_pick_author].filter(Boolean).join(" · ")]);
  if (intents.includes("romance")) {
    details.push(["Who you’d like to meet", profile.interested_in.map((gender) => GENDERS[gender]).join(", ")]);
    details.push(["Romance age range", ageRangeLabel(profile.age_min, profile.age_max)]);
    if (profile.romance_ideal_match) details.push(["Your ideal match", profile.romance_ideal_match]);
  }
  if (intents.includes("friends")) {
    details.push(["Friend age range", ageRangeLabel(profile.friendship_age_min ?? 18, profile.friendship_age_max ?? 120)]);
    details.push(["Time well spent", profile.friendship_interests]);
  }
  if (intents.includes("business_partners")) {
    details.push(["Business partner age range", ageRangeLabel(profile.business_age_min ?? 18, profile.business_age_max ?? 120)]);
    details.push(["What you’re building", profile.business_about], ["What you bring", profile.business_skills], ["Your ideal partner", profile.business_seeking]);
  }
  return details;
}
