const sans = 'Arial, Helvetica, sans-serif';
const colors = { match: "#44c48e", close: "#ffcf57", miss: "#ececea", unknown: "#a8a8a8" };

function surface(doc, width, height) {
  const canvas = doc.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext("2d");
}

function text(ctx, value, font, x, y, width, spacing = 0) {
  ctx.save();
  ctx.fillStyle = "#fff";
  ctx.font = font;
  ctx.textAlign = "center";
  if ("letterSpacing" in ctx) ctx.letterSpacing = spacing + "px";
  ctx.fillText(value, x + spacing / 2, y, width);
  ctx.restore();
}

// Flatten the blur into the pixels before exporting. Offscreen downsampling
// also works on phones without canvas filter support.
function soften(source, width, height, passes) {
  const doc = source.ownerDocument;
  const low = surface(doc, width, height);
  low.imageSmoothingQuality = "high";
  low.drawImage(source, 0, 0, width, height);
  const copy = surface(doc, width, height);
  for (let n = 0; n < passes; n++) {
    copy.clearRect(0, 0, width, height);
    copy.drawImage(low.canvas, 0, 0);
    low.clearRect(0, 0, width, height);
    low.globalCompositeOperation = "lighter";
    low.globalAlpha = 1 / 9;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) low.drawImage(copy.canvas, dx, dy);
    }
  }
  return low.canvas;
}

function book(ctx, cover) {
  if (cover) {
    const w = Math.round(500 * (cover.width - 4) / (cover.height - 4));
    ctx.save();
    ctx.shadowColor = "#0005";
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 16;
    ctx.drawImage(cover, 2, 2, cover.width - 4, cover.height - 4, 540 - w / 2, 284, w, 500);
    ctx.restore();
  }
  // At a light blur, real words can be read or guessed from their length.
  // Mask all three lines before blurring, including the year, pages and genre.
  const info = surface(ctx.canvas.ownerDocument, 924, 208);
  text(info, "Today’s Mystery Book", "bold 54px " + sans, 462, 65, 820, -1);
  text(info, "by a mystery author", "44px " + sans, 462, 125, 820);
  text(info, "Year · Page count · Genre", "38px " + sans, 462, 180, 820);
  const blurred = soften(info.canvas, 94, 30, 2);
  ctx.drawImage(blurred, 78, 816, 924, 208);
}

// puzzle() stores the Pacific calendar date as midnight UTC.
const storyDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", month: "long", day: "numeric", year: "numeric"
});

function results(ctx, { number, date, grid }) {
  ctx.save();
  ctx.shadowColor = "#0006";
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 3;
  const heading = number == null ? "Zook" : "Zook #" + number;
  text(ctx, heading, 'bold 130px "Times New Roman", Times, serif', 540, 1178, 850, -7);
  text(ctx, storyDate.format(date), "bold 45px " + sans, 540, 1253, 800, -1);
  const width = 80, gap = 10;
  const left = (ctx.canvas.width - (grid[0].length * (width + gap) - gap)) / 2;
  const height = Math.min(56, Math.floor((256 - gap * (grid.length - 1)) / grid.length));
  const top = 1448 - (grid.length * (height + gap) - gap) / 2;
  grid.forEach((row, i) => row.forEach((state, j) => {
    ctx.fillStyle = colors[state];
    ctx.beginPath();
    ctx.roundRect(left + j * (width + gap), top + i * (height + gap), width, height, 7);
    ctx.fill();
  }));
  text(ctx, "zebrabookclub.com/zook", "bold 34px " + sans, 540, 1665, 650, -0.5);
  ctx.restore();
}

export function storyCard(doc, data) {
  const ctx = surface(doc, 1080, 1920);
  ctx.fillStyle = "#0b1930";
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  const { cover } = data;
  const thumbnail = cover?.naturalWidth && cover.naturalHeight
    ? soften(cover, Math.round(50 * cover.naturalWidth / cover.naturalHeight) + 4, 54, 2)
    : null;
  book(ctx, thumbnail);
  results(ctx, data);
  return ctx.canvas;
}

export function createStory(win) {
  const doc = win.document;
  const get = id => doc.getElementById(id);
  const button = get("post-story");
  const preview = get("story-preview");
  let current, previewURL;

  async function render(data) {
    try {
      await data.cover.decode?.().catch(() => {});
      if (data !== current) return;
      const canvas = storyCard(doc, data);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
      if (blob) return new win.File([blob], "zook-story.png", { type: "image/png" });
    } catch { /* Leave text sharing available on browsers without canvas export. */ }
  }

  function prepare(data) {
    current = data;
    const nativeShare = !!(win.navigator.share && win.navigator.canShare);
    get("story-options").hidden = !nativeShare;
    button.disabled = false;
    // File sharing needs a user gesture. Have the image ready before the tap
    // on phones, and skip the render on desktop unless the player asks.
    if (nativeShare) current.file = render(current);
  }

  function showPreview(file) {
    previewURL = win.URL.createObjectURL(file);
    get("story-image").src = get("save-story").href = previewURL;
    preview.showModal();
  }

  preview.addEventListener("close", () => {
    win.URL.revokeObjectURL(previewURL);
    previewURL = undefined;
    get("story-image").removeAttribute("src");
    get("save-story").removeAttribute("href");
  });

  async function post(share) {
    const data = current;
    button.disabled = true;
    get("shared").textContent = "";
    try {
      data.file ??= render(data);
      const file = await data.file;
      if (current !== data || !get("finish").open) return;
      if (!file) {
        data.file = null;
        get("shared").textContent = "Couldn’t make the story image. You can still share your score.";
        return;
      }
      // The browser chooses which apps to offer. Never include answer text,
      // the ISBN, the cover URL or the original file name in the payload.
      const payload = { files: [file] };
      try {
        if (share && win.navigator.share && win.navigator.canShare?.(payload)) {
          await win.navigator.share(payload);
          return;
        }
      } catch (error) {
        if (error?.name === "AbortError" || data !== current || !get("finish").open) return;
      }
      showPreview(file);
    } finally {
      if (current === data) button.disabled = false;
    }
  }

  button.addEventListener("click", () => post(true));
  get("story-options").addEventListener("click", () => post(false));
  return { prepare };
}
