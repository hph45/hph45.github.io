const WEEK = 7 * 24 * 60 * 60 * 1000;
const number = new Intl.NumberFormat("en-US");
const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" });
const count = value => Number.isSafeInteger(value) && value >= 0;

function publicImage(path, origin) {
  if (typeof path !== "string") return null;
  if (/^\/assets\/instagram\/[\w-]+\.jpg$/.test(path)) return path;
  const prefix = `${origin}/storage/v1/object/public/instagram-profile-media/`;
  return path.startsWith(prefix) && /^[\w-]+\.(jpg|png|webp)$/.test(path.slice(prefix.length)) ? path : null;
}

export function startInstagramPhone(root, win = window) {
  const doc = root.ownerDocument;
  const endpoint = root.dataset.instagramEndpoint;
  const origin = new URL(endpoint).origin;
  const motion = win.matchMedia("(prefers-reduced-motion: reduce)");
  const timestamp = root.querySelector("time");
  const grid = root.querySelector(".instagram-grid");
  const stats = Object.fromEntries([...root.querySelectorAll("[data-ig-count]")].map(el => {
    const [display, reading] = el.children;
    const target = Number(reading.textContent.replaceAll(",", ""));
    return [el.dataset.igCount, { display, reading, current: target, target }];
  }));
  const animated = [stats.posts, stats.followers];
  let visible = false, started = false, loading = false, frame = 0, timer = 0, nextRead = 0;

  function display(stat, value) {
    stat.current = value;
    const text = number.format(value);
    if (stat.display.textContent !== text) stat.display.textContent = text;
  }
  function finish() {
    win.cancelAnimationFrame(frame);
    for (const stat of animated) display(stat, stat.target);
  }
  function animate(first = false) {
    win.cancelAnimationFrame(frame);
    if (motion.matches || !visible || doc.hidden) return finish();
    if (first) for (const stat of animated) display(stat, 0);
    const from = animated.map(stat => stat.current);
    const start = win.performance.now();
    function step(time) {
      const progress = Math.min(1, Math.max(0, (time - start) / 1400));
      const eased = 1 - (1 - progress) ** 3;
      animated.forEach((stat, i) => display(stat, Math.round(from[i] + (stat.target - from[i]) * eased)));
      if (progress < 1) frame = win.requestAnimationFrame(step);
    }
    frame = win.requestAnimationFrame(step);
  }

  function render(profile) {
    const observed = Date.parse(profile.checkedAt);
    if (profile.username !== "zebrabookclub" || !count(profile.followers) || !count(profile.posts) ||
        !Number.isFinite(observed) || observed < Date.parse(timestamp.dateTime) || !Array.isArray(profile.tiles)) return;
    const changed = stats.posts.target !== profile.posts || stats.followers.target !== profile.followers;
    for (const [key, stat] of Object.entries(stats)) {
      if (!count(profile[key])) continue;
      stat.target = profile[key];
      stat.reading.textContent = number.format(stat.target);
      if (key === "following") display(stat, stat.target);
    }
    if (changed) animate();
    timestamp.dateTime = profile.checkedAt;
    timestamp.textContent = date.format(observed);
    if (typeof profile.name === "string") root.querySelector(".instagram-name").textContent = profile.name;
    if (typeof profile.bio === "string") root.querySelector(".instagram-bio").textContent = profile.bio;
    const avatar = publicImage(profile.avatar, origin);
    const image = root.querySelector(".instagram-avatar");
    if (avatar && image.getAttribute("src") !== avatar) image.src = avatar;

    const links = [...grid.children];
    const existing = new Map(links.map(link => [link.href, link]));
    const next = [];
    for (const tile of profile.tiles.slice(0, 6)) {
      const src = publicImage(tile?.image, origin);
      if (!src || !/^[\w-]{1,40}$/.test(tile.code)) continue;
      const href = `https://www.instagram.com/p/${tile.code}/`;
      let link = existing.get(href);
      if (!link) {
        link = doc.createElement("a");
        link.href = href;
        link.target = "_blank";
        link.rel = "noreferrer";
        const thumbnail = doc.createElement("img");
        thumbnail.loading = "lazy";
        thumbnail.src = src;
        link.append(thumbnail);
      }
      link.firstElementChild.alt = tile.caption || "Open this Zebra Book Club post on Instagram";
      next.push(link);
    }
    if ((next.length || profile.posts === 0) && (next.length !== links.length || next.some((link, i) => link !== links[i]))) {
      grid.replaceChildren(...next);
    }
  }

  async function check() {
    win.clearTimeout(timer);
    if (!visible || doc.hidden || loading) return;
    if (!started) { started = true; animate(true); }
    if (Date.now() >= nextRead) {
      loading = true;
      try {
        const response = await win.fetch(endpoint, {
          credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error("Profile unavailable");
        const profile = await response.json();
        render(profile);
        const delay = Date.parse(profile.nextCheckAt) - Date.now();
        nextRead = Date.now() + (Number.isFinite(delay) ? Math.max(60000, Math.min(WEEK, delay)) : WEEK);
      } catch {
        // Keep the last verified numbers and their date when the endpoint cannot be reached.
        nextRead = Date.now() + 60 * 60 * 1000;
      } finally { loading = false; }
    }
    if (visible && !doc.hidden) timer = win.setTimeout(check, Math.max(1000, nextRead - Date.now()));
  }
  function visibility() {
    if (visible && !doc.hidden) { void check(); return; }
    win.clearTimeout(timer);
    if (started) finish();
  }
  doc.addEventListener("visibilitychange", visibility);
  motion.addEventListener("change", () => { if (motion.matches && started) finish(); });
  win.addEventListener("pageshow", visibility);
  win.addEventListener("pagehide", () => { win.clearTimeout(timer); if (started) finish(); });
  if ("IntersectionObserver" in win) {
    new win.IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      visibility();
    }).observe(root);
  } else { visible = true; visibility(); }
}

if (typeof document !== "undefined") {
  const phone = document.querySelector("[data-instagram-endpoint]");
  if (phone) startInstagramPhone(phone);
}
