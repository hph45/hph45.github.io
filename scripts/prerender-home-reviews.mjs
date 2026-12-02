import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { INITIAL_REVIEW_COUNT, buildHomeReviews, createReviewCard, parseReadingQueue } from "../assets/home-reviews.js";

const cardRegion = /^([ \t]*)<!-- published review cards -->[\s\S]*?^[ \t]*<!-- \/published review cards -->/m;

export async function prerenderHomeReviews(root) {
  const [html, reviewCsv, recommendedCsv, queueCsv] = await Promise.all(
    ["index.html", "reviews.csv", "recommended_reviews.csv", "book_club_current.csv"]
      .map(file => readFile(join(root, file), "utf8"))
  );
  if (!cardRegion.test(html)) throw new Error("Missing published review card markers in index.html");

  const firstReviews = buildHomeReviews(reviewCsv, recommendedCsv, parseReadingQueue(queueCsv)).slice(0, INITIAL_REVIEW_COUNT);
  const window = new Window();
  try {
    const cards = firstReviews.map(review => createReviewCard(window.document, review).outerHTML);
    const updated = html.replace(cardRegion, (_match, indent) => [
      "<!-- published review cards -->", ...cards, "<!-- /published review cards -->"
    ].map(line => indent + line).join("\n"));
    if (updated !== html) await writeFile(join(root, "index.html"), updated);
  } finally {
    await window.happyDOM.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await prerenderHomeReviews(process.cwd());
}
