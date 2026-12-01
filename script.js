const tickerTrack = document.querySelector("#ticker-track");
const BOOK_CLUB_CURRENT_CSV_URL = "./book_club_current.csv";
const TBR_CSV_URL = "./tbr.csv";
const MOTION_RATE = 0.8;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let readingQueuePromise = null;
let tbrPromise = null;
let sectionScrollFrame = 0;
let pendingSocialsLink = window.location.hash === "#socials";

function stopSectionScroll() {
  pendingSocialsLink = false;
  window.cancelAnimationFrame(sectionScrollFrame);
  sectionScrollFrame = 0;
}

function scrollToSection(target) {
  stopSectionScroll();
  if (reducedMotion.matches) {
    target.scrollIntoView({ behavior: "instant" });
    return;
  }
  // Layout offsets exclude the temporary translation used to reveal a section.
  let top = 0;
  for (let node = target; node; node = node.offsetParent) top += node.offsetTop;
  const margin = parseFloat(window.getComputedStyle(target).scrollMarginTop) || 0;
  const limit = document.scrollingElement.scrollHeight - window.innerHeight;
  const start = window.scrollY;
  const distance = Math.max(0, Math.min(limit, top - margin)) - start;
  if (Math.abs(distance) < 1) return;

  const duration = Math.min(620, Math.max(160, 14 * Math.sqrt(Math.abs(distance)))) / MOTION_RATE;
  const started = performance.now();
  function step(now) {
    const progress = Math.min(1, Math.max(0, (now - started) / duration));
    const eased = progress * progress * (3 - 2 * progress);
    window.scrollTo({ top: start + distance * eased, behavior: "instant" });
    sectionScrollFrame = progress < 1 ? window.requestAnimationFrame(step) : 0;
  }
  sectionScrollFrame = window.requestAnimationFrame(step);
}

document.addEventListener("click", (event) => {
  const link = event.target.closest?.('a[href^="#"]');
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
      event.shiftKey || event.altKey || link.hasAttribute("download") || (link.target && link.target !== "_self") ||
      reducedMotion.matches) return;
  const target = document.getElementById(link.hash.slice(1));
  if (!target) return;
  event.preventDefault();
  if (window.location.hash !== link.hash) window.history.pushState(null, "", link.hash);
  target.focus({ preventScroll: true });
  scrollToSection(target);
});

for (const event of ["wheel", "touchstart", "pointerdown", "keydown", "popstate", "pagehide"]) {
  window.addEventListener(event, stopSectionScroll, { passive: true });
}
reducedMotion.addEventListener("change", stopSectionScroll);

function loadReadingQueue() {
  if (!readingQueuePromise) {
    readingQueuePromise = fetch(BOOK_CLUB_CURRENT_CSV_URL, { cache: "no-store" })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Request failed with ${response.status}`);
        }
        return response.text();
      })
      .then((csv) => {
        const rows = parseCsv(csv);
        const headerIndex = rows.findIndex(
          (row) => row[0]?.trim().toLowerCase() === "status"
        );

        if (headerIndex === -1) {
          throw new Error("Reading queue header row not found");
        }

        return rows
          .slice(headerIndex + 1)
          .map((row) => ({
            status: row[0]?.trim(),
            author: row[1]?.trim(),
            title: row[2]?.trim(),
            note: row[3]?.trim(),
            link: row[4]?.trim(),
          }))
          .filter((book) => book.status && book.author && book.title);
      });
  }

  return readingQueuePromise;
}

async function loadTicker() {
  if (!tickerTrack) return;
  try {
    const readingQueue = await loadReadingQueue();
    const tickerItems = [
      ...readingQueue.map((book) => ({ label: book.status, title: book.title })),
      ...allReviews
        .filter((review) => review.isRecommended)
        .map((review) => ({ label: "Recommended", title: review.title })),
    ];
    if (tickerItems.length === 0) throw new Error("No ticker items found");

    const repeat = 6;
    const fragment = document.createDocumentFragment();

    for (let index = 0; index < repeat; index += 1) {
      tickerItems.forEach((book) => {
        const item = document.createElement("span");
        item.dataset.tickerTitle = book.title;
        item.textContent = `${book.label}: ${book.title}`;
        fragment.append(item);
      });
    }

    tickerTrack.replaceChildren(fragment);
    // Scale the loop with the item count so the scroll speed stays constant.
    tickerTrack.style.animationDuration = `${tickerItems.length * 18}s`;
    tickerTrack.addEventListener("click", (e) => {
      const span = e.target.closest("[data-ticker-title]");
      if (!span) return;
      const title = span.dataset.tickerTitle.toLowerCase();
      const match = allReviews.find(
        (r) => r.title.toLowerCase() === title && r.link
      );
      if (match) {
        window.open(match.link, "_blank", "noreferrer");
      } else {
        const reviews = document.getElementById("reviews");
        if (reviews) scrollToSection(reviews);
      }
    });
  } catch (error) {
    tickerTrack.closest(".ticker").hidden = true;
    console.error(error);
  }
}

const revealItems = document.querySelectorAll(".reveal");
const eventsBelt = document.querySelector(".events-belt");
const eventsTrack = document.querySelector("#events-track");
const eventsViewport = document.querySelector("#events-viewport");
const eventsPrev = document.querySelector("#events-prev");
const eventsNext = document.querySelector("#events-next");
const reviewsGrid = document.querySelector("#reviews-grid");
const reviewsToggle = document.querySelector("#reviews-toggle");
const reviewsSearch = document.querySelector("#reviews-search");
const reviewsRatingFilter = document.querySelector("#reviews-rating-filter");
const tbrTrigger = document.querySelector("#tbr-trigger");
const tbrDialog = document.querySelector("#tbr-dialog");
const tbrClose = document.querySelector("#tbr-close");
const tbrSearch = document.querySelector("#tbr-search");
const tbrCount = document.querySelector("#tbr-count");
const tbrList = document.querySelector("#tbr-list");
const INITIAL_REVIEW_COUNT = 6;
const REVIEWS_CSV_URL = "./reviews.csv";
const RECOMMENDED_REVIEWS_CSV_URL = "./recommended_reviews.csv";
const EVENTS_CSV_URL = "./events.csv";
let allReviews = [];
let recommendedReviewNotes = new Map();
let reviewsExpanded = false;
let eventsAutoScrollFrame = null;
let allTbrBooks = [];

const observer = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      }
    });
  },
  {
    threshold: 0.08,
    rootMargin: "0px 0px -6% 0px",
  }
);

revealItems.forEach((item) => observer.observe(item));

const aboutSection = document.querySelector("#about");
if (aboutSection) {
  const scrollArea = aboutSection.querySelector(".about-scroll");
  const stage = aboutSection.querySelector(".about-stage");
  const copy = aboutSection.querySelector(".about-copy");
  const timelineWindow = aboutSection.querySelector(".timeline-window");
  const plot = timelineWindow.querySelector(".timeline-plot");
  const track = plot.querySelector(".timeline-track");
  const header = document.querySelector(".site-header");
  const motion = window.matchMedia("(prefers-reduced-motion: no-preference) and (forced-colors: none)");

  const dates = Array.from(plot.querySelectorAll("time"), (time) => ({
    label: time.parentElement,
    date: Date.parse(time.dateTime),
  }));
  const firstDate = dates[0].date;
  const dateSpan = dates[dates.length - 1].date - firstDate;
  const stops = dates.map(({ label, date }) => ({
    label,
    position: dateSpan ? (date - firstDate) / dateSpan : 0,
  }));
  for (const { label, position } of stops) label.style.setProperty("--position", `${position * 100}%`);
  plot.classList.add("is-scaled");

  const clamp = (value) => Math.max(0, Math.min(1, value));
  let frame = 0;
  let pinTop = 0;
  let pinDistance = 0;
  let inkLead = 0;
  let inkTravel = 0;
  let panStart = 0;
  let panTravel = 0;
  let vertical = false;

  function visibleProgress(element) {
    const { top, height } = element.getBoundingClientRect();
    if (vertical && element === track) return clamp((window.innerHeight / 2 - top) / height);
    return clamp((0.86 * window.innerHeight - top) * MOTION_RATE / (0.42 * window.innerHeight + height));
  }

  function updateAboutProgress() {
    frame = 0;
    if (!motion.matches) return;
    const distance = pinTop - scrollArea.getBoundingClientRect().top;
    const ink = pinDistance ? clamp((distance + inkLead) / inkTravel) : visibleProgress(copy);
    const progress = pinDistance ? clamp(distance / pinDistance) : visibleProgress(track);
    copy.style.setProperty("--scroll-progress", `${ink * 100}%`);
    track.style.setProperty("--scroll-progress", `${progress * 100}%`);
    for (const { label, position } of stops) {
      label.classList.toggle("is-reached", progress >= position);
    }
    const pan = panStart + progress * panTravel;
    if (vertical) {
      if (pinDistance) timelineWindow.scrollTop = pan;
    } else if (timelineWindow.scrollWidth > timelineWindow.clientWidth) {
      timelineWindow.scrollLeft = pan;
    }
  }

  function scheduleAboutProgress() {
    if (!frame) frame = window.requestAnimationFrame(updateAboutProgress);
  }

  function measureAbout() {
    const viewport = window.innerHeight;
    // Measure the compact timeline first. If the text cannot fit, the full timeline stays in page flow.
    scrollArea.classList.toggle("is-pinned", motion.matches);
    vertical = track.offsetHeight > track.offsetWidth;
    const headerInset = getComputedStyle(header).position === "sticky" ? header.offsetHeight : 0;
    const freeHeight = viewport - headerInset - stage.offsetHeight;
    pinTop = headerInset + freeHeight / 2;
    inkLead = Math.min(viewport * 0.24, stage.offsetHeight / 2);
    const trackTravel = Math.max(viewport * 0.8, vertical ? track.offsetHeight : 0) / MOTION_RATE;
    inkTravel = Math.max((viewport * 0.42 + copy.offsetHeight) / MOTION_RATE, inkLead + 0.6 * trackTravel);
    pinDistance = motion.matches && freeHeight >= 0
      ? Math.ceil(Math.max(inkTravel - inkLead, trackTravel))
      : 0;
    scrollArea.style.setProperty("--pin-top", `${pinTop}px`);
    scrollArea.style.setProperty("--pin-distance", `${pinDistance}px`);
    scrollArea.classList.toggle("is-pinned", pinDistance > 0);

    // Keep the whole caption in view as the dot travels along either axis.
    const rail = track.getBoundingClientRect();
    const bounds = timelineWindow.getBoundingClientRect();
    const length = vertical ? timelineWindow.clientHeight : timelineWindow.clientWidth;
    const largestLabel = Math.max(...stops.map(({ label }) => vertical ? label.offsetHeight : label.offsetWidth));
    const room = Math.min(length / 2, largestLabel);
    const railStart = vertical ? rail.top - bounds.top + timelineWindow.scrollTop
                               : rail.left - bounds.left + timelineWindow.scrollLeft;
    panStart = railStart - room;
    panTravel = (vertical ? rail.height : rail.width) - (length - 2 * room);
    scheduleAboutProgress();
  }

  measureAbout();
  new ResizeObserver(measureAbout).observe(stage);
  window.addEventListener("resize", measureAbout);
  motion.addEventListener("change", measureAbout);
  new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) {
      window.addEventListener("scroll", scheduleAboutProgress, { passive: true });
    } else {
      window.removeEventListener("scroll", scheduleAboutProgress);
    }
    scheduleAboutProgress();
  }).observe(aboutSection);
}

function formatEventDate(date) {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(date);
}

function normalizeDate(date) {
  const normalized = new Date(date);
  normalized.setHours(0, 0, 0, 0);
  return normalized;
}

function parseWeekday(value) {
  const weekdays = {
    sunday: 0,
    monday: 1,
    tuesday: 2,
    wednesday: 3,
    thursday: 4,
    friday: 5,
    saturday: 6,
  };

  return weekdays[value?.trim().toLowerCase()] ?? null;
}

function matchesEventCadence(eventDate, schedule) {
  if (schedule.frequency === "weekly") {
    return true;
  }

  if (schedule.frequency !== "biweekly" || !schedule.startDate) {
    return false;
  }

  const diffMs = normalizeDate(eventDate) - schedule.startDate;
  const diffDays = Math.round(diffMs / 86400000);
  return diffDays >= 0 && diffDays % 14 === 0;
}

function renderEvents(events) {
  if (!eventsTrack || !eventsViewport) {
    return;
  }

  if (events.length === 0) {
    eventsTrack.innerHTML = `
      <article class="event-card event-card--placeholder">
        <p class="event-date">No events scheduled</p>
        <h3>Check back soon.</h3>
        <p class="event-detail">TBD</p>
      </article>
    `;
    return;
  }

  const repeatedEvents = [...events, ...events];

  eventsTrack.innerHTML = repeatedEvents
    .map(
      (event, index) => `
        <article class="event-card"${index >= events.length ? ' aria-hidden="true"' : ""}>
          <p class="event-date">${event.dateLabel}</p>
          <h3>${event.name}</h3>
          <p class="event-detail">${event.detail}</p>
        </article>
      `
    )
    .join("");

  eventsViewport.scrollLeft = 0;
}

function stepEventsBelt() {
  if (!eventsViewport || !eventsTrack) {
    return;
  }

  const shouldPause =
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    eventsBelt?.matches(":hover");

  if (!shouldPause) {
    const loopPoint = eventsTrack.scrollWidth / 2;
    eventsViewport.scrollLeft += 0.45;

    if (eventsViewport.scrollLeft >= loopPoint) {
      eventsViewport.scrollLeft -= loopPoint;
    }
  }

  eventsAutoScrollFrame = window.requestAnimationFrame(stepEventsBelt);
}

function startEventsBelt() {
  if (eventsAutoScrollFrame !== null) {
    window.cancelAnimationFrame(eventsAutoScrollFrame);
  }

  eventsAutoScrollFrame = window.requestAnimationFrame(stepEventsBelt);
}

function getEventStepSize() {
  const firstCard = eventsTrack?.querySelector(".event-card");

  if (!firstCard) {
    return 320;
  }

  const cardWidth = firstCard.getBoundingClientRect().width;
  const trackStyles = window.getComputedStyle(eventsTrack);
  const gap = Number.parseFloat(trackStyles.columnGap || trackStyles.gap || "16");

  return cardWidth + gap;
}

function moveEvents(direction) {
  if (!eventsViewport || !eventsTrack) {
    return;
  }

  const loopPoint = eventsTrack.scrollWidth / 2;
  const step = getEventStepSize() * direction;
  let nextScrollLeft = eventsViewport.scrollLeft + step;

  if (nextScrollLeft < 0) {
    nextScrollLeft += loopPoint;
    eventsViewport.scrollLeft = nextScrollLeft;
    return;
  }

  if (nextScrollLeft >= loopPoint) {
    nextScrollLeft -= loopPoint;
  }

  eventsViewport.scrollTo({
    left: nextScrollLeft,
    behavior: "smooth",
  });
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];

    if (char === "\"") {
      if (inQuotes && next === "\"") {
        value += "\"";
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === "," && !inQuotes) {
      row.push(value);
      value = "";
    } else if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") {
        i += 1;
      }
      row.push(value);
      if (row.some((cell) => cell.trim() !== "")) {
        rows.push(row);
      }
      row = [];
      value = "";
    } else {
      value += char;
    }
  }

  if (value || row.length) {
    row.push(value);
    if (row.some((cell) => cell.trim() !== "")) {
      rows.push(row);
    }
  }

  return rows;
}

function loadTbrBooks() {
  if (!tbrPromise) {
    tbrPromise = fetch(TBR_CSV_URL, { cache: "no-store" })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Request failed with ${response.status}`);
        }

        return response.text();
      })
      .then((csv) => {
        const rows = parseCsv(csv);
        const headerIndex = rows.findIndex(
          (row) => row[0]?.trim().toLowerCase() === "title"
        );

        if (headerIndex === -1) {
          throw new Error("TBR header row not found");
        }

        return rows
          .slice(headerIndex + 1)
          .map((row) => ({
            title: row[0]?.trim(),
            author: row[1]?.trim(),
          }))
          .filter((book) => book.title && book.author);
      });
  }

  return tbrPromise;
}

function renderTbrBooks() {
  if (!tbrList || !tbrCount) {
    return;
  }

  const query = tbrSearch?.value.trim().toLowerCase() ?? "";
  const visibleBooks = allTbrBooks.filter(
    (book) =>
      !query ||
      book.title.toLowerCase().includes(query) ||
      book.author.toLowerCase().includes(query)
  );

  tbrCount.textContent = query
    ? `${visibleBooks.length} of ${allTbrBooks.length} books`
    : `${allTbrBooks.length} books`;

  if (visibleBooks.length === 0) {
    const message = document.createElement("p");
    message.className = "tbr-message";
    message.textContent = "No books match that search.";
    tbrList.replaceChildren(message);
    return;
  }

  const fragment = document.createDocumentFragment();

  visibleBooks.forEach((book) => {
    const row = document.createElement("div");
    row.className = "tbr-row";

    const title = document.createElement("span");
    title.className = "tbr-book-title";
    title.textContent = book.title;

    const author = document.createElement("span");
    author.className = "tbr-book-author";
    author.textContent = book.author;

    row.append(title, author);
    fragment.append(row);
  });

  tbrList.replaceChildren(fragment);
}

async function openTbrDialog() {
  if (!tbrDialog || !tbrTrigger || !tbrSearch || !tbrList || !tbrCount) {
    return;
  }

  tbrSearch.value = "";
  tbrTrigger.setAttribute("aria-expanded", "true");

  if (!tbrDialog.open) {
    tbrDialog.showModal();
  }

  window.requestAnimationFrame(() => tbrSearch.focus());

  if (allTbrBooks.length > 0) {
    renderTbrBooks();
    return;
  }

  tbrCount.textContent = "Loading books";
  const message = document.createElement("p");
  message.className = "tbr-message";
  message.textContent = "Loading the reading list.";
  tbrList.replaceChildren(message);

  try {
    allTbrBooks = await loadTbrBooks();
    renderTbrBooks();
  } catch (error) {
    tbrCount.textContent = "List unavailable";
    message.textContent = "The reading list could not be loaded right now.";
    tbrList.replaceChildren(message);
    console.error(error);
  }
}

function closeTbrDialog() {
  if (tbrDialog?.open) {
    tbrDialog.close();
  }
}

function renderReviewCards(reviews) {
  if (!reviewsGrid) {
    return;
  }

  reviewsGrid.innerHTML = "";

  if (reviews.length === 0) {
    reviewsGrid.innerHTML = `
      <article class="review-card review-card--placeholder">
        <p class="review-meta">No matching reviews</p>
        <h3>Try a different search or zebra rating.</h3>
      </article>
    `;
    return;
  }

  reviews.forEach((review) => {
    const card = document.createElement("article");
    card.className = "review-card";

    const header = document.createElement("div");
    header.className = "review-header";

    const meta = document.createElement("p");
    meta.className = "review-meta";
    meta.textContent = review.isReadingQueue
      ? review.queueStatus
      : `Book #${review.episode}`;
    header.append(meta);

    const title = document.createElement("h3");
    title.textContent = review.title;

    const author = document.createElement("p");
    author.className = "review-meta";
    author.textContent = review.author;

    const markerLabel = review.isRecommended ? "Recommended" : "";

    if (markerLabel) {
      const marker = document.createElement("div");
      marker.className = "review-marker";
      const tag = document.createElement("p");
      tag.className = "review-tag";
      tag.textContent = markerLabel;
      marker.append(tag);

      header.append(marker);
    }

    card.append(header, title, author);

    if (review.note) {
      const note = document.createElement("p");
      note.className = "review-status-note";
      note.textContent = review.note;
      card.append(note);
    }

    if (review.rating) {
      const rating = document.createElement("p");
      rating.className = "review-rating";
      rating.textContent = review.rating;
      card.append(rating);
    }

    if (review.date) {
      const date = document.createElement("p");
      date.className = "review-date";
      date.textContent = review.date;
      card.append(date);
    }

    if (review.link) {
      const link = document.createElement("a");
      link.className = "review-link";
      link.href = review.link;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = "View book";
      card.append(link);
    }

    if (review.cover) {
      const cover = document.createElement("img");
      cover.className = "review-cover";
      cover.src = review.cover;
      cover.alt = "";
      cover.loading = "lazy";
      cover.decoding = "async";
      card.append(cover);
    }

    reviewsGrid.append(card);
  });
}

function syncReviewsToggle() {
  if (!reviewsToggle) {
    return;
  }

  const filteredCount = getFilteredReviews().length;

  if (filteredCount <= INITIAL_REVIEW_COUNT) {
    reviewsToggle.hidden = true;
    return;
  }

  reviewsToggle.hidden = false;
  reviewsToggle.textContent = reviewsExpanded ? "Show less" : "Show more";
}

function renderVisibleReviews() {
  const filteredReviews = getFilteredReviews();
  const visibleReviews = reviewsExpanded
    ? filteredReviews
    : filteredReviews.slice(0, INITIAL_REVIEW_COUNT);

  renderReviewCards(visibleReviews);
  syncReviewsToggle();
}

function getFilteredReviews() {
  const searchValue = reviewsSearch?.value.trim().toLowerCase() ?? "";
  const ratingValue = reviewsRatingFilter?.value ?? "all";

  return allReviews.filter((review) => {
    const matchesSearch =
      searchValue === "" ||
      review.title.toLowerCase().includes(searchValue) ||
      review.author.toLowerCase().includes(searchValue);

    let matchesRating;
    if (ratingValue === "all") {
      matchesRating = true;
    } else if (review.isReadingQueue) {
      matchesRating = false;
    } else if (ratingValue === "guest") {
      matchesRating = review.rating && !review.rating.includes("🦓");
    } else {
      matchesRating = String(review.ratingCount) === ratingValue;
    }

    return matchesSearch && matchesRating;
  });
}

function renderReviewsError() {
  if (!reviewsGrid) {
    return;
  }

  if (reviewsToggle) {
    reviewsToggle.hidden = true;
  }

  reviewsGrid.innerHTML = `
    <article class="review-card review-card--placeholder">
      <p class="review-meta">Reviews unavailable</p>
      <h3>The published review feed could not be loaded right now.</h3>
    </article>
  `;
}

async function loadReviews() {
  if (!reviewsGrid) {
    return;
  }

  try {
    const [reviewsResponse, recommendedResponse, readingQueue] = await Promise.all([
      fetch(REVIEWS_CSV_URL, { cache: "no-store" }),
      fetch(RECOMMENDED_REVIEWS_CSV_URL, { cache: "no-store" }),
      loadReadingQueue(),
    ]);

    if (!reviewsResponse.ok) {
      throw new Error(`Request failed with ${reviewsResponse.status}`);
    }

    if (!recommendedResponse.ok) {
      throw new Error(`Request failed with ${recommendedResponse.status}`);
    }

    const [csv, recommendedCsv] = await Promise.all([
      reviewsResponse.text(),
      recommendedResponse.text(),
    ]);
    const rows = parseCsv(csv);
    const recommendedRows = parseCsv(recommendedCsv);
    const headerIndex = rows.findIndex(
      (row) => row[0]?.trim().toLowerCase() === "ep. #"
    );
    const recommendedHeaderIndex = recommendedRows.findIndex(
      (row) => row[0]?.trim().toLowerCase() === "episode"
    );

    if (headerIndex === -1) {
      throw new Error("Header row not found");
    }

    if (recommendedHeaderIndex === -1) {
      throw new Error("Recommended reviews header row not found");
    }

    recommendedReviewNotes = new Map(
      recommendedRows
        .slice(recommendedHeaderIndex + 1)
        .map((row, index) => [
          row[0]?.trim(),
          { note: row[1]?.trim(), order: index },
        ])
        .filter(([episode]) => episode)
    );

    const reviews = rows
      .slice(headerIndex + 1)
      .map((row) => ({
        episode: row[0]?.trim(),
        author: row[1]?.trim(),
        title: row[2]?.trim(),
        rating: row[3]?.trim(),
        ratingCount: row[4]?.trim(),
        date: row[5]?.trim(),
        link: row[6]?.trim(),
        cover: `./assets/review-covers/review-${row[0]?.trim().padStart(2, "0")}.jpg`,
        isRecommended: recommendedReviewNotes.has(row[0]?.trim()),
        recommendationNote:
          recommendedReviewNotes.get(row[0]?.trim())?.note || "",
      }))
      .filter(
        (row) =>
          row.episode &&
          /^\d+$/.test(row.episode) &&
          row.title
      )
      .sort((left, right) => {
        const leftRecommended = recommendedReviewNotes.get(left.episode);
        const rightRecommended = recommendedReviewNotes.get(right.episode);

        if (leftRecommended && rightRecommended) {
          return leftRecommended.order - rightRecommended.order;
        }

        if (leftRecommended) {
          return -1;
        }

        if (rightRecommended) {
          return 1;
        }

        return Number(right.episode) - Number(left.episode);
      });

    if (reviews.length === 0) {
      throw new Error("No review rows found");
    }

    const queueCards = readingQueue
      .map((book) => {
        const isCurrent = book.status.toLowerCase() === "currently reading";
        const coverFile = isCurrent ? "current.jpg" : "next.jpg";

        return {
          author: book.author,
          title: book.title,
          note: book.note,
          link: book.link,
          // The file name stays fixed as the queue changes, so key the URL to
          // the title to keep browsers from showing the previous book's cover.
          cover: `./assets/review-covers/${coverFile}?v=${encodeURIComponent(book.title)}`,
          queueStatus: book.status,
          isReadingQueue: true,
        };
      })
      .sort((left, right) => {
        const order = { "Next week": 0, "Currently reading": 1 };
        return (order[left.queueStatus] ?? 2) - (order[right.queueStatus] ?? 2);
      });

    allReviews = [...queueCards, ...reviews];

    if (reviewsSearch) {
      reviewsSearch.value = "";
    }

    if (reviewsRatingFilter) {
      reviewsRatingFilter.value = "all";
    }

    reviewsExpanded = false;
    renderVisibleReviews();
  } catch (error) {
    renderReviewsError();
    console.error(error);
  }
}

async function loadEvents() {
  if (!eventsTrack || !eventsViewport) {
    return;
  }

  try {
    const response = await fetch(EVENTS_CSV_URL);
    if (!response.ok) {
      throw new Error(`Request failed with ${response.status}`);
    }

    const csv = await response.text();
    const rows = parseCsv(csv);
    const headerIndex = rows.findIndex(
      (row) => row[0]?.trim().toLowerCase() === "title"
    );

    if (headerIndex === -1) {
      throw new Error("Event header row not found");
    }

    const today = new Date();
    const normalizedToday = normalizeDate(today);
    const schedules = rows
      .slice(headerIndex + 1)
      .map((row) => ({
        name: row[0]?.trim(),
        weekday: parseWeekday(row[1]),
        frequency: row[2]?.trim().toLowerCase(),
        startDate: row[3]?.trim()
          ? normalizeDate(new Date(`${row[3].trim()}T00:00:00`))
          : null,
        detail: row[4]?.trim() || "TBD",
      }))
      .filter(
        (schedule) =>
          schedule.name &&
          schedule.weekday !== null &&
          (schedule.frequency === "weekly" || schedule.frequency === "biweekly") &&
          (schedule.frequency === "weekly" || schedule.startDate)
      );

    const events = [];

    for (let offset = 0; offset < 14; offset += 1) {
      const eventDate = new Date(normalizedToday);
      eventDate.setDate(normalizedToday.getDate() + offset);

      schedules.forEach((schedule) => {
        if (eventDate.getDay() !== schedule.weekday) {
          return;
        }

        if (!matchesEventCadence(eventDate, schedule)) {
          return;
        }

        events.push({
          dateValue: normalizeDate(eventDate),
          dateLabel: formatEventDate(eventDate),
          name: schedule.name,
          detail: schedule.detail,
        });
      });
    }

    events.sort((left, right) => left.dateValue - right.dateValue);

    renderEvents(events);
    startEventsBelt();
  } catch (error) {
    renderEvents([]);
    console.error(error);
  }
}

if (reviewsToggle) {
  reviewsToggle.addEventListener("click", () => {
    reviewsExpanded = !reviewsExpanded;
    renderVisibleReviews();
  });
}

if (reviewsSearch) {
  reviewsSearch.addEventListener("input", () => {
    reviewsExpanded = false;
    renderVisibleReviews();
  });
}

if (reviewsRatingFilter) {
  reviewsRatingFilter.addEventListener("change", () => {
    reviewsExpanded = false;
    renderVisibleReviews();
  });
}

if (tbrTrigger) {
  tbrTrigger.addEventListener("click", openTbrDialog);
}

if (tbrClose) {
  tbrClose.addEventListener("click", closeTbrDialog);
}

if (tbrSearch) {
  tbrSearch.addEventListener("input", renderTbrBooks);
}

if (tbrDialog) {
  tbrDialog.addEventListener("click", (event) => {
    const bounds = tbrDialog.getBoundingClientRect();
    const clickedInside =
      event.clientX >= bounds.left &&
      event.clientX <= bounds.right &&
      event.clientY >= bounds.top &&
      event.clientY <= bounds.bottom;

    if (!clickedInside) {
      closeTbrDialog();
    }
  });

  tbrDialog.addEventListener("close", () => {
    tbrTrigger?.setAttribute("aria-expanded", "false");
    tbrTrigger?.focus();
  });
}

// The ticker lists the recommended reviews, so it waits for them to load.
loadReviews().then(loadTicker).then(() => {
  // The reviews above Socials arrive after the browser first follows a direct link.
  if (pendingSocialsLink && window.location.hash === "#socials") {
    document.getElementById("socials")?.scrollIntoView({ behavior: "instant" });
  }
  pendingSocialsLink = false;
});
loadEvents();

if (eventsPrev && eventsViewport) {
  eventsPrev.addEventListener("click", () => {
    moveEvents(-1);
  });
}

if (eventsNext && eventsViewport) {
  eventsNext.addEventListener("click", () => {
    moveEvents(1);
  });
}
