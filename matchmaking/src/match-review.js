export function createMatchReview({ client, document }) {
  const dialog = document.querySelector("#match-review-dialog");
  const form = document.querySelector("#match-review-form");
  const fields = [...form.querySelectorAll("fieldset[data-rating]")];
  const responseField = form.querySelector("#match-review-response");
  const responseInputs = [...responseField.querySelectorAll("input")];
  const selectedResponse = () => responseInputs.find(input => input.checked)?.value ?? null;
  const noConversation = response => response === "no" || response === "not_contacted";
  const feedback = form.querySelector("#match-review-feedback");
  const feedbackCount = form.querySelector("#match-review-feedback-count");
  const feedbackLabel = form.querySelector('label[for="match-review-feedback"]');
  const originalFeedbackLabel = feedbackLabel?.textContent;
  const optionalBookLabel = form.querySelector("#match-review-book-optional");
  const submit = document.querySelector("#match-review-save");
  const message = document.querySelector("#match-review-message");
  const error = document.querySelector("#match-review-error");
  const retry = document.querySelector("#match-review-retry");
  const cache = new Map(), cleanups = [];
  let generation = 0, active = null, trigger = null, onSaved = null, ready = false, busy = false;
  let savedResponse = null, savedFeedback = "";
  const on = (node, event, handler) => {
    node.addEventListener(event, handler);
    cleanups.push(() => node.removeEventListener(event, handler));
  };
  const rating = name => Number(form.querySelector(`input[name="${name}"]:checked`)?.value) || null;
  const key = match => `${match.id}:${match.recommended_book?.work_id || ""}`;
  const valid = value => Number.isInteger(value) && value >= 1 && value <= 5;
  for (const field of fields) {
    const stars = field.querySelector(".review-stars");
    for (let value = 1; value <= 5; value++) {
      const label = document.createElement("label"), input = document.createElement("input");
      input.type = "radio"; input.name = field.dataset.rating; input.value = String(value);
      input.setAttribute("aria-label", `${value} out of 5 stars`);
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
      const path = document.createElementNS(svg.namespaceURI, "path");
      path.setAttribute("d", "m12 3 2.78 5.63L21 9.54l-4.5 4.39 1.06 6.2L12 17.2l-5.56 2.93 1.06-6.2L3 9.54l6.22-.91Z");
      svg.append(path); label.append(input, svg); stars.append(label);
    }
  }
  function update() {
    responseField.disabled = !ready || busy;
    const unanswered = noConversation(selectedResponse());
    if (optionalBookLabel) optionalBookLabel.hidden = !unanswered;
    if (feedbackLabel) feedbackLabel.textContent = unanswered ? "Additional feedback (optional)" : originalFeedbackLabel;
    const length = Array.from(feedback?.value ?? "").length;
    if (feedback) {
      feedback.disabled = !ready || busy;
      feedback.setAttribute("aria-invalid", String(length > 150));
      feedbackCount.textContent = length > 150
        ? `${length} / 150 characters. Shorten your note to save.`
        : `${length} / 150 characters`;
    }
    let ratingsComplete = true;
    for (const field of fields) {
      field.hidden = field.dataset.rating === "book_rating" ? !active?.recommended_book : unanswered;
      const required = !field.hidden && !unanswered;
      const selected = rating(field.dataset.rating);
      if (required && !valid(selected)) ratingsComplete = false;
      field.disabled = !ready || busy || field.hidden;
      for (const input of field.querySelectorAll("input")) {
        input.required = required;
        input.parentElement.dataset.filled = String(Number(input.value) <= selected);
      }
      field.querySelector("output").textContent = selected ? `${selected} / 5` : "Not rated";
    }
    submit.disabled = !ready || busy || length > 150 || !ratingsComplete;
    submit.textContent = busy ? "Saving…" : "Save review";
  }
  function fill(review) {
    savedResponse = review?.response_status ?? null;
    savedFeedback = review?.feedback ?? "";
    if (feedback) feedback.value = savedFeedback;
    for (const input of responseInputs) input.checked = input.value === savedResponse;
    for (const name of ["compatibility_rating", "book_rating"]) {
      let value = review?.[name];
      if (name === "book_rating" && review?.recommended_book_id !== (active?.recommended_book?.work_id || null)) value = null;
      if (valid(value)) form.querySelector(`input[name="${name}"][value="${value}"]`).checked = true;
    }
  }
  function cleanup() {
    generation++; active = null; ready = false; busy = false; onSaved = null; savedResponse = null; savedFeedback = "";
    const previous = trigger; trigger = null;
    form.reset(); message.textContent = ""; error.hidden = true; error.textContent = ""; retry.hidden = true;
    document.querySelector("#match-review-context").textContent = "";
    document.querySelector("#match-review-book").textContent = "";
    update();
    if (previous?.isConnected && previous.closest("dialog")?.open) previous.focus({ preventScroll: true });
  }
  function close() {
    if (dialog.open) dialog.close();
    cleanup();
  }
  async function load() {
    if (!active) return;
    const current = ++generation, match = active;
    ready = false; error.hidden = true; retry.hidden = true; message.textContent = "Loading your review…"; update();
    try {
      let review;
      if (cache.has(key(match))) review = cache.get(key(match));
      else {
        const { data, error: failure } = await client.rpc("get_my_matchmaking_match_review", { p_match_id: match.id });
        if (failure) throw failure;
        review = data;
      }
      if (current !== generation || !dialog.open) return;
      cache.set(key(match), review); fill(review); ready = true; message.textContent = "";
    } catch {
      if (current !== generation || !dialog.open) return;
      message.textContent = ""; error.textContent = "We couldn’t load your review. Please try again."; error.hidden = false; retry.hidden = false;
    } finally { if (current === generation) update(); }
  }
  async function open(match, button, saved) {
    close(); active = match; trigger = button; onSaved = saved;
    document.querySelector("#match-review-context").textContent = `Your introduction to ${match.display_name}`;
    document.querySelector("#match-review-book").textContent = match.recommended_book?.title || "";
    update(); dialog.showModal(); await load();
  }
  async function save(event) {
    event.preventDefault();
    if (!ready || busy || !active || submit.disabled) return;
    const current = generation, match = active, saved = onSaved;
    const response = selectedResponse();
    const bookRating = match.recommended_book ? rating("book_rating") : null;
    const values = { p_match_id: match.id, p_compatibility_rating: noConversation(response) ? null : rating("compatibility_rating"),
      p_book_rating: bookRating, p_recommended_book_id: bookRating === null ? null : match.recommended_book.work_id };
    const changes = {};
    if (response !== savedResponse) changes.response_status = response;
    if (feedback && feedback.value.trim() !== savedFeedback) changes.feedback = feedback.value.trim() || null;
    if (Object.keys(changes).length) values.p_changes = changes;
    busy = true; error.hidden = true; message.textContent = ""; update();
    try {
      const { data, error: failure } = await client.rpc("save_matchmaking_match_review", values);
      if (current !== generation || !dialog.open) return;
      if (failure || !data) throw failure || new Error("Review not saved");
      cache.set(key(match), data); close(); saved?.();
    } catch {
      if (current !== generation || !dialog.open) return;
      cache.delete(key(match));
      error.textContent = "We couldn’t save your review. Your answers are still here. Please try again."; error.hidden = false;
    } finally { if (current === generation) { busy = false; update(); } }
  }
  if (feedback) on(feedback, "input", update);
  on(form, "change", update); on(form, "submit", save); on(retry, "click", load);
  on(document.querySelector("#match-review-close"), "click", close);
  on(document.querySelector("#match-review-cancel"), "click", close);
  on(dialog, "close", () => { if (!dialog.open) cleanup(); });
  on(dialog, "click", event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
  });
  return { open, close, reset() { close(); cache.clear(); }, destroy() { close(); cache.clear(); cleanups.forEach(fn => fn()); } };
}
