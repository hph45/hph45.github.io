import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, PROFILE_TABLE, getAuthRedirect } from "./config.js";
import { INTENTS, AGE_RANGE_FIELDS, profileIntents, ageOn, birthdayBounds, makeProfile, validateProfile, locationLabel, preferenceDetails, bookEditTime, currentReadEditTime, favoriteBooks, normalizeLinkedInURL, normalizeInstagramHandle, instagramProfileURL, matchRadiusLabel, emailContactMode, emailContactFields } from "./profile.js";
import { attachAutocomplete } from "./autocomplete.js";
import { createStaticCatalogSearch } from "./static-catalogs.js";
import { attachAgeRange } from "./age-range.js";
import { createBookshelf } from "./bookshelf.js";
import { renderCommunityMap } from "./map.js";
import { renderCountryMap, clearCountryMap, cityCountrySummaries } from "./country-map.js";
import { displayCountry } from "./country-names.js";
import { attachMapZoom } from "./map-zoom.js";
import { loadReviewCatalog } from "./review-catalog.js";
import { renderTopBooks } from "./top-books.js";
import { renderRisingBooks } from "./rising-books.js";
import { attachInvites } from "./invite.js";
import { createReferralDraft } from "./referrals.js";
import { createMatches } from "./matches.js";
import { createFriendMatchmaking } from "./friend-matchmaking.js";
import { createGoogleProviderCheck } from "./google-provider.js";
import { createCommunityCache, communityChanged } from "./community-cache.js";

export function createMatchmakingApp({ client, document, window, fetch = window.fetch.bind(window) }) {
  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];
  const form = $("#profile-form");
  const views = $$("main > section");
  const steps = $$("#profile-form > fieldset[data-step]");
  const field = (name) => form.querySelector(`[name="${name}"]`);
  const text = (selector, value) => { $(selector).textContent = value; };
  const pending = new Set();
  let user = null;
  let profile = null;
  let currentStep = 0;
  let generation = 0;
  let authReady = false;
  let subscription;
  let mutationPending = false;
  let instagramPromptDismissed = false;
  let selectedIntents = [];
  let bookTimer;
  let communityRequest = 0;
  const autocompletes = [];
  const ageRanges = $$(".age-range").map(attachAgeRange);
  const mapZoom = attachMapZoom(document);
  const referralDraft = createReferralDraft(window);
  const invites = attachInvites(document, window, { getProfile: () => profile, draft: referralDraft, action,
    async savePreference(patch) {
      if (mutationPending || !profile || !user) return null;
      const version = generation;
      setMutationBusy(true);
      try {
        const { data, error } = await client.from(PROFILE_TABLE).update(patch).eq("user_id", user.id).select("*").single();
        if (version !== generation) return null;
        if (error) throw error;
        profile = data; instagramPromptDismissed = true;
        if ($("#onboarding-view").hidden) renderDashboard();
        else if (Object.hasOwn(patch, "instagram_handle")) field("instagram_handle").value = data.instagram_handle || "";
        return data;
      } finally { if (version === generation) setMutationBusy(false); }
    },
    beginSignup() {
      if (user) {
        if ($("#onboarding-view").hidden) openForm();
        else { $("#onboarding-title").focus(); window.scrollTo(0, 0); }
      } else { $("#google-sign-in").scrollIntoView({ block: "center" }); $("#google-sign-in").focus(); }
    },
    requestInstagram() { openInstagramPrompt(); },
  });
  const friendMatchmaking = createFriendMatchmaking({ client, document, window, action });
  const catalogSearch = createStaticCatalogSearch(fetch);
  let reviewCatalog;
  let storage;
  try { storage = window.localStorage; } catch { /* Browser storage is optional. */ }
  const community = createCommunityCache({ client, storage });
  const googleProvider = createGoogleProviderCheck({ fetch, storage, url: SUPABASE_URL, key: SUPABASE_PUBLISHABLE_KEY });
  const matches = createMatches({ client, document, window, action,
    getCatalog: () => reviewCatalog ||= loadReviewCatalog(fetch), getProfile: () => profile,
    getUserId: () => user?.id,
  });
  const bookshelf = createBookshelf({ client, document, window, action, search: catalogSearch,
    getCatalog: () => reviewCatalog ||= loadReviewCatalog(fetch), getUserId: () => profile && user?.id,
  });

  try {
    const stored = window.localStorage.getItem("zebra-matchmaking-intents");
    selectedIntents = profileIntents(stored === null
      ? { intent: window.localStorage.getItem("zebra-matchmaking-intent") }
      : { intents: JSON.parse(stored) });
  } catch { /* Storage is optional. */ }

  function notice(message = "") {
    text("#notice", message);
    $("#notice").hidden = !message;
  }

  function showView(id, focus) {
    if (id !== "bookshelf-view" && !$("#bookshelf-view").hidden) bookshelf.reset();
    views.forEach((view) => { view.hidden = view.id !== id; });
    if (focus) $(focus)?.focus();
  }

  function action(element, event, handler) {
    element.addEventListener(event, (e) => {
      const work = Promise.resolve().then(() => handler(e)).catch(() => {
        notice("Something interrupted that request. Please try again.");
      });
      pending.add(work);
      void work.finally(() => pending.delete(work));
      // Prevent navigation synchronously; the handler may make an async request.
      if (event === "submit") e.preventDefault();
    });
  }

  function rememberIntents(intents) {
    selectedIntents = Object.keys(INTENTS).filter(intent => intents.includes(intent));
    try { window.localStorage.setItem("zebra-matchmaking-intents", JSON.stringify(selectedIntents)); } catch { /* No personal answers are stored here. */ }
    $$("[data-intent]").forEach((button) => button.setAttribute("aria-pressed", String(selectedIntents.includes(button.dataset.intent))));
  }
  rememberIntents(selectedIntents);

  async function checkGoogle(options) {
    const version = generation;
    text("#google-button-label", "Continue with Google");
    try {
      const unavailable = !await googleProvider(options);
      if (version !== generation || user) return;
      $("#google-sign-in").disabled = unavailable;
      $("#sign-in-status").hidden = !unavailable;
      return !unavailable;
    } catch {
      // An unavailable settings endpoint need not prevent an OAuth attempt.
      if (version !== generation || user) return;
      $("#google-sign-in").disabled = false;
      $("#sign-in-status").hidden = true;
      return true;
    }
  }

  function updateDistanceFields() {
    const radius = field("location_preference").value === "radius";
    const slider = $("#match-radius-slider");
    const miles = Number(slider.value);
    $("#match-radius-fields").hidden = !radius;
    slider.disabled = !radius;
    field("match_radius_miles").value = radius ? String(miles) : "";
    text("#match-radius-value", matchRadiusLabel(miles));
    slider.setAttribute("aria-valuetext", `${matchRadiusLabel(miles)}${miles === 300 ? ", no distance limit" : ""}`);
  }

  function restoreDistanceFields(values = {}) {
    const mode = field("location_preference");
    const legacy = mode.querySelector('option[value="same_city"]');
    if (legacy) legacy.hidden = legacy.disabled = values.location_preference !== "same_city";
    mode.value = values.location_preference ?? "radius";
    $("#match-radius-slider").value = String(values.match_radius_miles ?? 50);
    if ($("#match-anywhere")) $("#match-anywhere").checked = mode.value === "anywhere";
    updateDistanceFields();
  }

  function updatePreferenceFields() {
    const intents = $$('#profile-form [name="intents"]:checked').map(input => input.value);
    $$("[data-preferences]").forEach((group) => {
      group.hidden = !intents.includes(group.dataset.preferences);
      group.disabled = currentStep !== 2 || group.hidden;
    });
  }

  function showStep(index, focus = true) {
    currentStep = index;
    steps.forEach((step, i) => { step.hidden = i !== index; step.disabled = i !== index; });
    $$("[data-progress]").forEach((item) => {
      if (Number(item.dataset.progress) === index) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    });
    const titles = ["A little about you.", "Your books.", "Your kind of people."];
    const descriptions = ["The basics, before the book.", "A little shelf that says a lot about you.", "Tell us what a good connection looks like."];
    text("#onboarding-title", titles[index]);
    text("#form-description", descriptions[index]);
    text("#next-step-label", index === 2 ? (profile ? "Save changes" : "Create my profile") : "Continue");
    $("#next-step-arrow").toggleAttribute("hidden", index === 2);
    $("#previous-step").hidden = index === 0;
    $("#cancel-edit").hidden = !profile;
    $("#form-error").hidden = true;
    form.querySelectorAll('[aria-invalid="true"]').forEach(input => {
      input.removeAttribute("aria-invalid");
      input.removeAttribute("aria-errormessage");
    });
    updatePreferenceFields();
    updateBookLock();
    autocompletes.forEach(control => control.close());
    if (focus) {
      $("#onboarding-title").focus();
      window.scrollTo(0, 0);
    }
  }

  function updateBookLock() {
    window.clearTimeout(bookTimer);
    const locks = [
      [bookEditTime(profile), "favorites", "#favorite-book-fields", "#books-lock-note", "#book-edit-status"],
      [currentReadEditTime(profile), "current read", "#current-reading-fields", "#current-reading-lock-note", "#profile-current-reading-status"],
    ];
    let nextUnlock = Infinity;
    for (const [unlocks, label, fields, note, status] of locks) {
      const remaining = unlocks - Date.now();
      const locked = remaining > 0;
      $(fields).disabled = locked;
      const message = locked
        ? `You can change your ${label} again ${new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(unlocks))}.`
        : `You can update your ${label} now. Changes are available once every 24 hours.`;
      text(note, message);
      $(note).hidden = currentStep !== 1 || !locked;
      text(status, message);
      if (status === "#profile-current-reading-status") $(status).hidden = !locked && !profile?.current_book;
      if (locked) nextUnlock = Math.min(nextUnlock, remaining);
    }
    if (Number.isFinite(nextUnlock)) bookTimer = window.setTimeout(updateBookLock, Math.min(nextUnlock + 50, 24 * 60 * 60 * 1000));
  }

  function openForm() {
    notice();
    text("#contact-email-account", profile?.match_contact_email || user?.email || "your sign-in email");
    resetForm();
    const values = profile || {
      intents: selectedIntents,
      display_name: user?.user_metadata?.given_name || user?.user_metadata?.full_name?.split(" ")[0] || "",
    };
    for (const input of form.querySelectorAll("[name]")) {
      if (input.type === "checkbox") {
        input.checked = input.name === "intents" ? profileIntents(values).includes(input.value)
          : Array.isArray(values[input.name]) ? values[input.name].includes(input.value)
          : input.name === "profile_consent" ? Boolean(profile)
          : values[input.name] === true;
      } else if (values[input.name] !== undefined) input.value = values[input.name] ?? (input.type === "range" ? input.defaultValue : "");
    }
    field("country").value = displayCountry(field("country").value);
    restoreDistanceFields(values);
    field("email_contact_mode").value = emailContactMode(values);
    field("birth_date").readOnly = Boolean(profile);
    text("#birthday-help", profile
      ? "Your birthday is fixed after signup. Only your age is shown to a match. Contact us if it is incorrect."
      : "You must be 18 or older. Only your age is shown to a match. Your birthday cannot be changed after signup.");
    $("#referral-field").hidden = Boolean(profile);
    $("#match-contact-email-field").hidden = !profile;
    field("match_contact_email").disabled = !profile;
    field("match_contact_email").placeholder = profile ? user?.email || "" : "";
    field("referred_by_instagram").value = profile ? "" : referralDraft.handle;
    for (const range of ageRanges) range.restore(values);
    text("#form-eyebrow", profile ? "Edit your chapter" : "Your first chapter");
    showStep(0, false);
    showView("onboarding-view", "#onboarding-title");
    // The desktop intro is sticky: focusing it alone can leave the form's first
    // questions above the viewport when editing from a scrolled dashboard.
    window.scrollTo(0, 0);
  }

  function resetForm() {
    form.reset();
    field("match_contact_email").placeholder = "";
    for (const range of ageRanges) range.restore();
    // Hidden inputs reflect .value into their default value, unlike text inputs.
    // Clear catalog IDs explicitly so a later account never inherits old picks.
    form.querySelectorAll('input[type="hidden"]').forEach(input => { input.value = ""; });
    restoreDistanceFields();
  }

  function clearInstagramPrompt() {
    if ($("#instagram-dialog").open) $("#instagram-dialog").close();
    $("#instagram-form").reset();
    $("#instagram-prompt-input").value = "";
    $("#instagram-prompt-input").disabled = false;
    $("#save-instagram").disabled = $("#instagram-later").disabled = false;
    text("#save-instagram", "Save Instagram");
    $("#instagram-prompt-input").removeAttribute("aria-invalid");
    $("#instagram-error").textContent = "";
    $("#instagram-error").hidden = true;
  }

  function openInstagramPrompt() {
    if (!user || !profile || normalizeInstagramHandle(profile.instagram_handle)) return;
    if (!$("#instagram-dialog").open) {
      $("#instagram-dialog").showModal();
      $("#instagram-prompt-input").focus();
    }
  }

  function instagramLink(value) {
    const handle = normalizeInstagramHandle(value);
    if (!handle) return null;
    const link = document.createElement("a");
    link.className = "text-link instagram-link";
    link.textContent = `Instagram · @${handle}`;
    link.href = instagramProfileURL(handle);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label", `Instagram: @${handle} (opens in a new tab)`);
    return link;
  }

  function readProfile() {
    const values = { intents: [], interested_in: [], book_sources: [] };
    // FormData omits disabled earlier steps, so collect the known controls directly.
    for (const input of form.querySelectorAll("[name]")) {
      if (Array.isArray(values[input.name])) {
        if (input.checked) values[input.name].push(input.value);
      } else {
        values[input.name] = input.type === "checkbox" ? input.checked : input.value;
      }
    }
    for (const range of ageRanges) Object.assign(values, range.bounds());
    if (profile) values.birth_date = profile.birth_date;
    else delete values.match_contact_email;
    return makeProfile({ ...values, ...emailContactFields(values.email_contact_mode) }, { isActive: profile?.is_active ?? true, exactAgeBounds: true });
  }

  function detail(container, title, value) {
    const group = document.createElement("div");
    const heading = document.createElement("h3");
    heading.textContent = title;
    const paragraph = document.createElement("p");
    paragraph.className = "preserve-lines";
    paragraph.textContent = value;
    group.append(heading, paragraph);
    container.append(group);
  }

  function linkedInDetail(container, profile) {
    const url = normalizeLinkedInURL(profile.business_linkedin_url);
    if (!profileIntents(profile).includes("business_partners") || !url) return;
    const group = document.createElement("div");
    const heading = document.createElement("h3");
    heading.textContent = "LinkedIn";
    const paragraph = document.createElement("p");
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "View LinkedIn page ";
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("class", "icon-arrow"); icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true"); icon.setAttribute("focusable", "false");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", "/assets/icons.svg#arrow-up-right");
    icon.append(use); link.append(icon);
    paragraph.append(link);
    group.append(heading, paragraph);
    container.append(group);
  }

  function renderDashboard(focus = false) {
    text("#account-name", profile.display_name);
    text("#profile-category", profileIntents(profile).map(intent => INTENTS[intent]).join(" · "));
    text("#dashboard-title", `Hello, ${profile.display_name}.`);
    text("#profile-name", `${profile.display_name}, ${ageOn(profile.birth_date)}`);
    text("#profile-location", locationLabel(profile));
    const contact = $("#profile-instagram");
    contact.replaceChildren();
    const instagram = instagramLink(profile.instagram_handle);
    if (instagram) contact.append(instagram);
    else {
      const add = document.createElement("button");
      add.type = "button"; add.id = "add-instagram"; add.className = "text-button";
      add.textContent = "Add Instagram (optional)";
      action(add, "click", openInstagramPrompt); contact.append(add);
    }
    text("#profile-book", profile.favorite_book);
    text("#profile-author", `by ${profile.favorite_author}`);
    const extraBooks = $("#profile-extra-books");
    extraBooks.replaceChildren();
    favoriteBooks(profile).slice(1).forEach(book => detail(extraBooks, book.title, `by ${book.author}`));
    const currentReading = $("#profile-current-reading");
    currentReading.replaceChildren();
    currentReading.hidden = !profile.current_book;
    if (profile.current_book) {
      const label = document.createElement("p"); label.className = "eyebrow"; label.textContent = "Currently reading";
      currentReading.append(label);
      detail(currentReading, profile.current_book, `by ${profile.current_author}`);
    }
    updateBookLock();
    text("#participation-description", profile.is_active ? "Active" : "Paused");
    text("#pause-matching", profile.is_active ? "Pause matching" : "Resume matching");
    text("#account-email", user.email || "your Google account");
    $("#email-preference").checked = profile.email_matches;
    $("#share-contact-email").value = emailContactMode(profile);
    friendMatchmaking.setAvailable(true);
    const preferences = $("#profile-preferences");
    preferences.replaceChildren();
    preferenceDetails(profile).forEach(([title, value]) => detail(preferences, title, value));
    linkedInDetail(preferences, profile);
    showView("dashboard-view", focus ? "#dashboard-title" : undefined);
    if (!instagramPromptDismissed) openInstagramPrompt();
  }

  async function loadMatches(version) {
    if (version === generation) await matches.load();
  }

  async function loadCommunity(version) {
    const request = ++communityRequest;
    try {
      const [data, catalog] = await Promise.all([
        community.load(user?.id), reviewCatalog ||= loadReviewCatalog(fetch),
      ]);
      if (version !== generation || request !== communityRequest) return;
      renderCommunityMap(document, data, { countrySummaries: cityCountrySummaries(data.countries) });
      renderCountryMap(document, data.countries, catalog);
      mapZoom.refresh();
      renderTopBooks(document, data.top_books || [], catalog);
      renderRisingBooks(document, data.rising_books || [], data.top_books || [], catalog);
      text("#top-books-status", data.top_books?.length ? "" : "The first favorites will appear here as readers join.");
    } catch {
      if (version !== generation || request !== communityRequest) return;
      text("#member-count", "—");
      clearCountryMap(document);
      text("#map-selection", "We couldn’t load the community right now.");
      $("#rising-books-list").replaceChildren();
      $("#rising-books-status").hidden = false;
      text("#rising-books-status", "Rising favorites are temporarily unavailable.");
      text("#top-books-status", "The community shelf is temporarily unavailable. ");
      const retry = document.createElement("button"); retry.type = "button"; retry.className = "text-button"; retry.textContent = "Try again";
      action(retry, "click", () => loadCommunity(generation)); $("#top-books-status").append(retry);
    }
  }

  async function loadProfile(version = ++generation) {
    showView("loading-view");
    try {
      const { data, error } = await client.from(PROFILE_TABLE).select("*").eq("user_id", user.id).maybeSingle();
      if (version !== generation) return;
      if (error) throw error;
      profile = data;
      if (!profile) openForm();
      else {
        referralDraft.consumeReferral();
        if (referralDraft.shouldOpen) instagramPromptDismissed = true;
        renderDashboard(true);
        invites.resume();
        await Promise.all([loadMatches(version), loadCommunity(version)]);
      }
    } catch {
      if (version === generation) showView("error-view");
    }
  }

  async function acceptSession(session) {
    const version = ++generation;
    if (!session?.user || (user && user.id !== session.user.id)) community.invalidate();
    matches.reset();
    bookshelf.reset();
    friendMatchmaking.reset();
    invites.reset();
    $("#profile-more").open = false;
    text("#profile-more-label", "View more");
    user = session?.user || null;
    $("#welcome-view").toggleAttribute("data-signed-out", !user);
    profile = null;
    clearCountryMap(document);
    instagramPromptDismissed = false;
    clearInstagramPrompt();
    setMutationBusy(false);
    mapZoom.reset();
    resetForm();
    window.clearTimeout(bookTimer);
    autocompletes.forEach(control => control.close());
    $("#account-tools").hidden = !user;
    $("#back-to-club").hidden = Boolean(user);
    text("#account-name", "");
    notice();
    if (user) await loadProfile(version);
    else {
      $$("#dashboard-view [id^='profile-']:not(#profile-more):not(#profile-more-label), #account-email, #contact-email-account, #matches-list, #top-books-list, #rising-books-list, #rising-books-status, #map-markers").forEach((element) => element.replaceChildren());
      if ($("#delete-dialog").open) $("#delete-dialog").close();
      showView("welcome-view");
      await checkGoogle();
      invites.resume();
    }
  }

  function setMutationBusy(busy) {
    mutationPending = busy;
    for (const selector of ["#pause-matching", "#email-preference", "#share-contact-email", "#edit-profile", "#edit-bookshelf", "#delete-account"]) $(selector).disabled = busy;
  }

  async function saveSettings(patch) {
    if (mutationPending || !profile || !user) return;
    const version = generation;
    setMutationBusy(true);
    notice();
    try {
      const { data, error } = await client.from(PROFILE_TABLE).update(patch).eq("user_id", user.id).select("*").single();
      if (version !== generation) return;
      if (error) throw error;
      profile = data;
      renderDashboard();
      notice("Your preferences are saved.");
    } catch {
      if (version !== generation) return;
      renderDashboard();
      notice("We couldn’t save that change. Your previous preference is still in place. Please try again.");
    } finally { setMutationBusy(false); }
  }

  action($("#share-contact-email"), "change", () => saveSettings(emailContactFields($("#share-contact-email").value)));
  $("#profile-more").addEventListener("toggle", () => {
    text("#profile-more-label", $("#profile-more").open ? "View less" : "View more");
  });

  action(form, "submit", async () => {
    if (mutationPending || !user) return;
    const values = readProfile();
    const errors = validateProfile(values, { consent: field("profile_consent").checked });
    const referrer = normalizeInstagramHandle(field("referred_by_instagram").value);
    if (!profile && referrer === null) errors.unshift({ field: "referred_by_instagram", step: 0, message: "Enter your friend’s Instagram username or profile link, or leave it blank." });
    const invalid = errors.find((error) => currentStep === 2 || error.step === currentStep);
    if (invalid) {
      showStep(invalid.step, false);
      text("#form-error", invalid.message);
      $("#form-error").hidden = false;
      const input = field(invalid.field);
      input?.setAttribute("aria-invalid", "true");
      input?.setAttribute("aria-errormessage", "form-error");
      input?.focus();
      return;
    }
    const controls = [...steps[currentStep].querySelectorAll("input, select, textarea")]
      .filter((input) => !input.disabled && !input.closest("fieldset[disabled]"));
    if (!controls.every((input) => input.reportValidity())) return;
    if (currentStep < 2) { showStep(currentStep + 1); return; }
    const version = generation;
    setMutationBusy(true);
    form.inert = true;
    $("#next-step").disabled = true;
    text("#next-step-label", "Saving…");
    try {
      const table = client.from(PROFILE_TABLE);
      const changes = { ...values };
      delete changes.birth_date;
      if (profile) {
        if (changes.location_preference === profile.location_preference && changes.match_radius_miles === (profile.match_radius_miles ?? null)) {
          delete changes.location_preference;
          delete changes.match_radius_miles;
        }
        if (changes.match_contact_email === (profile.match_contact_email ?? null)) delete changes.match_contact_email;
        for (const [min, max] of Object.values(AGE_RANGE_FIELDS)) {
          if (changes[min] === profile[min] && changes[max] === profile[max]) {
            delete changes[min];
            delete changes[max];
          }
        }
      }
      // An unrelated edit must preserve a newer answer saved on another device.
      const savedSources = profile?.book_sources ?? [];
      if (savedSources.length === values.book_sources.length && savedSources.every(source => values.book_sources.includes(source))) {
        delete changes.book_sources;
      }
      const pickFields = ["reader_pick_id", "reader_pick", "reader_pick_author"];
      if (profile && pickFields.every(key => (values[key] ?? "") === (profile[key] ?? ""))) {
        for (const key of pickFields) delete changes[key];
      }
      if (profile && emailContactMode(values) === emailContactMode(profile)) {
        delete changes.share_email_with_matches;
        delete changes.share_email_alongside_instagram;
      }
      const query = profile ? table.update(changes).eq("user_id", user.id) : table.insert({ ...values, user_id: user.id,
        referred_by_instagram: referrer || null, merch_raffle_prize: referralDraft.prize || null });
      const { data, error } = await query.select("*").single();
      if (version !== generation) return;
      if (error) throw error;
      if (communityChanged(profile, data)) community.invalidate();
      profile = data;
      referralDraft.consumeReferral();
      // Leaving Instagram blank in the form is already a deliberate choice.
      instagramPromptDismissed = true;
      rememberIntents(profileIntents(profile));
      renderDashboard(true);
      notice("Your profile is saved.");
      invites.resume();
      await Promise.all([loadMatches(version), loadCommunity(version)]);
    } catch (error) {
      if (version !== generation) return;
      const duplicateBook = error?.code === "23514" && error.message?.includes("distinct_favorite_books");
      if (duplicateBook) showStep(1, false);
      text("#form-error", duplicateBook ? "Choose a different book for each of your favorites."
        : error?.message === "INVALID_INSTAGRAM" ? "Enter a valid Instagram username or profile link."
        : error?.message === "INVALID_REFERRAL_INSTAGRAM" ? "Check the Instagram username for the friend who invited you."
        : error?.message === "BOOKS_LOCKED"
        ? "Your favorites can be changed once every 24 hours. Please wait until your next update is available."
        : error?.message === "CURRENT_READING_LOCKED"
          ? "Your current read can be changed once every 24 hours. Please wait until your next update is available."
        : "We couldn’t save your profile. Your answers are still here—please try again.");
      $("#form-error").hidden = false;
    } finally {
      form.inert = false;
      $("#next-step").disabled = false;
      text("#next-step-label", profile ? "Save changes" : "Create my profile");
      setMutationBusy(false);
    }
  });

  $$("[data-intent]").forEach((button) => action(button, "click", () => {
    const intent = button.dataset.intent;
    rememberIntents(selectedIntents.includes(intent) ? selectedIntents.filter(value => value !== intent) : [...selectedIntents, intent]);
  }));
  $$('#profile-form [name="intents"]').forEach(input => action(input, "change", updatePreferenceFields));
  action($("#match-radius-slider"), "input", updateDistanceFields);
  action(field("location_preference"), "change", updateDistanceFields);
  // A previously cached form may still have the worldwide checkbox.
  if ($("#match-anywhere")) action($("#match-anywhere"), "change", () => {
    field("location_preference").value = $("#match-anywhere").checked ? "anywhere" : "radius";
    updateDistanceFields();
  });
  field("match_contact_email").addEventListener("input", () => {
    text("#contact-email-account", field("match_contact_email").value.trim() || user?.email || "your sign-in email");
  });
  action($("#previous-step"), "click", () => showStep(Math.max(0, currentStep - 1)));
  action($("#edit-profile"), "click", openForm);
  action($("#edit-bookshelf"), "click", async () => {
    if (!user || !profile || mutationPending) return;
    notice(); showView("bookshelf-view", "#bookshelf-title"); window.scrollTo(0, 0);
    await bookshelf.load();
  });
  action($("#bookshelf-back"), "click", () => {
    if (!profile || !user) return;
    renderDashboard(); $("#edit-bookshelf").focus();
  });
  action($("#cancel-edit"), "click", () => { resetForm(); renderDashboard(true); });
  action($("#retry-profile"), "click", () => user ? loadProfile() : acceptSession(null));
  action($("#pause-matching"), "click", () => saveSettings({ is_active: !profile.is_active }));
  action($("#email-preference"), "change", () => saveSettings({ email_matches: $("#email-preference").checked }));

  action($("#instagram-later"), "click", () => {
    if (mutationPending) return;
    instagramPromptDismissed = true;
    clearInstagramPrompt();
    invites.cancelInstagram();
  });
  $("#instagram-dialog").addEventListener("cancel", event => {
    if (mutationPending) event.preventDefault();
    else { instagramPromptDismissed = true; clearInstagramPrompt(); invites.cancelInstagram(); }
  });
  action($("#instagram-form"), "submit", async () => {
    if (mutationPending || !user || !profile) return;
    const input = $("#instagram-prompt-input");
    const handle = normalizeInstagramHandle(input.value);
    if (!handle) {
      text("#instagram-error", "Enter your Instagram username or profile link.");
      $("#instagram-error").hidden = false; input.setAttribute("aria-invalid", "true"); input.focus(); return;
    }
    const version = generation;
    setMutationBusy(true);
    input.disabled = true;
    $("#save-instagram").disabled = $("#instagram-later").disabled = true;
    text("#save-instagram", "Saving…");
    $("#instagram-error").hidden = true;
    input.removeAttribute("aria-invalid");
    try {
      const { data, error } = await client.from(PROFILE_TABLE).update({ instagram_handle: handle }).eq("user_id", user.id).select("*").single();
      if (version !== generation) return;
      if (error || data?.instagram_handle !== handle) throw error || new Error("Instagram was not saved");
      profile = data;
      instagramPromptDismissed = true;
      clearInstagramPrompt();
      if ($("#onboarding-view").hidden) renderDashboard(true);
      else field("instagram_handle").value = data.instagram_handle;
      invites.instagramSaved();
      notice("Your Instagram is saved.");
    } catch {
      if (version !== generation) return;
      text("#instagram-error", "We couldn’t save your Instagram. Please try again.");
      $("#instagram-error").hidden = false;
    } finally {
      if (version === generation) {
        input.disabled = false;
        $("#save-instagram").disabled = $("#instagram-later").disabled = false;
        text("#save-instagram", "Save Instagram");
        setMutationBusy(false);
      }
    }
  });

  action($("#google-sign-in"), "click", async () => {
    notice();
    $("#google-sign-in").disabled = true;
    text("#google-button-label", "Opening Google…");
    try {
      const { data, error } = await client.auth.signInWithOAuth({
        provider: "google", options: { redirectTo: getAuthRedirect(window.location), skipBrowserRedirect: true },
      });
      if (error || !data?.url) throw error || new Error("No sign-in URL");
      window.location.assign(data.url);
    } catch {
      notice("We couldn’t start Google sign-in. Please try again in a moment.");
      await checkGoogle({ force: true });
    }
  });

  action($("#sign-out"), "click", async () => {
    $("#sign-out").disabled = true;
    try {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) throw error;
      referralDraft.clear();
      await acceptSession(null);
    } catch { notice("We couldn’t sign you out. Please try again."); }
    finally { $("#sign-out").disabled = false; }
  });

  action($("#delete-account"), "click", () => {
    $("#delete-form").reset();
    $("#delete-error").hidden = true;
    $("#delete-dialog").showModal();
  });
  action($("#cancel-delete"), "click", () => $("#delete-dialog").close());
  action($("#delete-form"), "submit", async () => {
    if (!user || mutationPending || $("#delete-confirmation").value !== "DELETE") return;
    const version = generation;
    setMutationBusy(true);
    $("#confirm-delete").disabled = true;
    text("#confirm-delete", "Deleting…");
    try {
      const { data, error } = await client.functions.invoke("delete-matchmaking-account", { body: { confirmation: "DELETE" } });
      if (version !== generation) return;
      if (error) throw error;
      // A revoked session may already be gone after Auth deletes the account.
      await client.auth.signOut({ scope: "local" });
      await acceptSession(null);
      notice(data?.apple_revocation === "manual_required"
        ? "Your matchmaking account has been deleted. To remove Apple’s remaining permission, open iPhone Settings → your name → Sign in with Apple → Zebra Book Club and stop using Sign in with Apple."
        : "Your matchmaking account has been deleted.");
    } catch {
      if (version !== generation) return;
      text("#delete-error", "We couldn’t delete your account. Please try again, or contact us for help.");
      $("#delete-error").hidden = false;
    } finally {
      $("#confirm-delete").disabled = false;
      text("#confirm-delete", "Delete account");
      setMutationBusy(false);
    }
  });

  form.noValidate = true;
  field("referred_by_instagram").addEventListener("input", () => {
    if (!profile) referralDraft.rememberHandle(field("referred_by_instagram").value);
  });
  const bounds = birthdayBounds();
  field("birth_date").min = bounds.min;
  field("birth_date").max = bounds.max;

  field("city").addEventListener("focus", () => { void catalogSearch.preloadCities().catch(() => {}); });
  autocompletes.push(attachAutocomplete(field("city"), {
    document, window, delay: 150,
    emptyMessage: "No city found. Try a nearby city or its local name.",
    search: catalogSearch.cities,
    describe: city => [city.name, [city.region, displayCountry(city.country)].filter(Boolean).join(", ")],
    onSelect(city) { field("city_id").value = city.id; field("city").value = city.name; field("region").value = city.region; field("country").value = displayCountry(city.country); },
    onClear() { field("city_id").value = ""; field("region").value = ""; field("country").value = ""; },
  }));
  const bookFields = ["", "_2", "_3"].map(suffix => [`favorite_book${suffix}`, `favorite_author${suffix}`]);
  bookFields.push(["current_book", "current_author"], ["reader_pick", "reader_pick_author"]);
  for (const [titleField, authorField] of bookFields) {
    field(titleField).addEventListener("focus", () => { void catalogSearch.preloadBooks().catch(() => {}); });
    field(authorField).addEventListener("input", () => { field(`${titleField}_id`).value = ""; });
    autocompletes.push(attachAutocomplete(field(titleField), {
      document, window, delay: 150,
      emptyMessage: "No suggestions found. You can use the title you typed and add the author below.",
      failureMessage: "Suggestions are unavailable. You can still enter your book and continue.",
      suggestionMessage: "Choose a suggestion, or keep the title you typed.",
      search: catalogSearch.books,
      describe: book => [book.title, book.author],
      onSelect(book) { field(`${titleField}_id`).value = book.work_id; field(titleField).value = book.title; field(authorField).value = book.author; },
      onClear() {
        // Clear an autofilled author when replacing its book, but preserve an
        // author the member has typed while they finish editing the title.
        if (field(`${titleField}_id`).value || !field(titleField).value.trim()) field(authorField).value = "";
        field(`${titleField}_id`).value = "";
      },
    }));
  }

  return {
    async start() {
      showView("loading-view");
      const initialURL = new URL(window.location.href);
      const hadOAuthError = initialURL.searchParams.has("error") || new URLSearchParams(initialURL.hash.slice(1)).has("error");
      const listener = client.auth.onAuthStateChange((_event, session) => {
        // Never await another Auth method in this callback: it holds Auth's lock.
        if (authReady && (session?.user?.id || null) !== (user?.id || null)) {
          window.setTimeout(() => {
            if ((session?.user?.id || null) !== (user?.id || null)) void acceptSession(session);
          }, 0);
        }
      });
      subscription = listener.data.subscription;
      try {
        const { data, error } = await client.auth.getSession();
        authReady = true;
        await acceptSession(data?.session);
        if (error || hadOAuthError) notice("Google sign-in wasn’t completed. Please try again.");
      } catch {
        authReady = true;
        await acceptSession(null);
        notice("We couldn’t restore your sign-in. Please try signing in again.");
      } finally {
        // Remove OAuth return values from browser history once the SDK has handled them.
        for (const name of ["code", "error", "error_code", "error_description", "ref", "raffle"]) initialURL.searchParams.delete(name);
        if (/access_token=|error=|refresh_token=/.test(initialURL.hash)) initialURL.hash = "";
        window.history.replaceState({}, "", `${initialURL.pathname}${initialURL.search}${initialURL.hash}`);
      }
    },
    async settled() { while (pending.size) await Promise.allSettled([...pending]); await invites.settled(); },
    destroy() { subscription?.unsubscribe(); generation++; matches.destroy(); bookshelf.destroy(); friendMatchmaking.destroy(); clearInstagramPrompt(); clearCountryMap(document); window.clearTimeout(bookTimer); ageRanges.forEach(range => range.destroy()); mapZoom.destroy(); invites.destroy(); autocompletes.forEach(control => control.destroy()); },
  };
}
