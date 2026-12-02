export const INITIAL_REVIEW_COUNT = 6;

export function parseCsv(text) {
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

export function parseReadingQueue(csv) {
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
}

export function buildHomeReviews(csv, recommendedCsv, readingQueue) {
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

  const recommendedReviewNotes = new Map(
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

  return [...queueCards, ...reviews];
}

export function createReviewCard(document, review) {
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
    cover.setAttribute("loading", "lazy");
    cover.setAttribute("decoding", "async");
    card.append(cover);
  }
  return card;
}
