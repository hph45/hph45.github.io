const WEEK = 7 * 24 * 60 * 60 * 1000;
const FOLLOWER_DURATION = 8000;
const POST_DURATION = 1400;
const number = new Intl.NumberFormat("en-US");
const count = value => Number.isSafeInteger(value) && value >= 0;

function publicImage(path, origin) {
  if (typeof path !== "string") return null;
  if (/^\/assets\/instagram\/[\w-]+\.jpg$/.test(path)) return path;
  const prefix = `${origin}/storage/v1/object/public/instagram-profile-media/`;
  return path.startsWith(prefix) && /^[\w-]+\.(jpg|png|webp)$/.test(path.slice(prefix.length)) ? path : null;
}

// Each rounded corner continues the two straight metal rails around a quarter circle.
// Chords sit on the rail surface and overlap by a fraction of a pixel to avoid hairline seams.
function buildCaseCorners(band) {
  if (!band || band.querySelector(".iphone-corner")) return;
  const doc = band.ownerDocument;
  const segments = 9;
  const halfStep = Math.PI / (4 * segments);
  const radius = 50 * Math.cos(halfStep);
  const width = 100 * Math.sin(halfStep);
  const fragment = doc.createDocumentFragment();
  const corners = [["right", "top"], ["right", "bottom"], ["left", "bottom"], ["left", "top"]];
  for (const [quarter, [horizontal, vertical]] of corners.entries()) {
    const corner = doc.createElement("div");
    corner.className = "iphone-corner";
    corner.style.setProperty("--half-arc", `${halfStep}rad`);
    corner.style[horizontal] = corner.style[vertical] = "0";
    for (let segment = 0; segment < segments; segment++) {
      const angle = quarter * Math.PI / 2 + (2 * segment + 1) * halfStep;
      const facet = doc.createElement("i");
      facet.className = "iphone-edge";
      facet.style.width = `calc(${width}% + 0.6px)`;
      facet.style.left = `${50 + radius * Math.sin(angle)}%`;
      facet.style.top = `${50 - radius * Math.cos(angle)}%`;
      facet.style.setProperty("--edge-angle", `${angle}rad`);
      corner.append(facet);
    }
    fragment.append(corner);
  }
  band.append(fragment);
}

export function startInstagramPhone(root, win = window) {
  const doc = root.ownerDocument;
  buildCaseCorners(root.querySelector(".iphone-band"));
  const endpoint = root.dataset.instagramEndpoint;
  const origin = new URL(endpoint).origin;
  const motion = win.matchMedia("(prefers-reduced-motion: reduce)");
  const counters = root.querySelector(".instagram-counts");
  const grid = root.querySelector(".instagram-grid");
  const stats = Object.fromEntries([...root.querySelectorAll("[data-ig-count]")].map(el => {
    const [display, reading] = el.children;
    const target = Number(reading.textContent.replaceAll(",", ""));
    return [el.dataset.igCount, { display, reading, current: target, target, from: target, elapsed: 0 }];
  }));
  const animated = [stats.posts, stats.followers];
  let visible = false, countersVisible = false, started = false, frame = 0, lastFrameAt = 0;
  let loading = false, timer = 0, nextRead = 0;

  function display(stat, value) {
    stat.current = value;
    const text = number.format(value);
    if (stat.display.textContent !== text) stat.display.textContent = text;
  }
  function pauseCounts() {
    win.cancelAnimationFrame(frame);
    frame = 0;
  }
  const countsMoving = () => animated.some(stat => stat.current !== stat.target);
  function step(time) {
    const delta = Math.max(0, time - lastFrameAt);
    lastFrameAt = time;
    for (const stat of animated) {
      if (stat.current === stat.target) continue;
      stat.elapsed += delta;
      const progress = stat === stats.followers
        ? Math.min(1, stat.elapsed / FOLLOWER_DURATION)
        : 1 - (1 - Math.min(1, stat.elapsed / POST_DURATION)) ** 3;
      display(stat, Math.round(stat.from + (stat.target - stat.from) * progress));
    }
    frame = countsMoving() ? win.requestAnimationFrame(step) : 0;
  }
  function syncCounts() {
    if (motion.matches) {
      pauseCounts();
      for (const stat of animated) display(stat, stat.target);
      if (countersVisible) started = true;
      return;
    }
    if (!visible || !countersVisible || doc.hidden) return pauseCounts();
    if (!started) {
      started = true;
      for (const stat of animated) {
        stat.from = 0;
        stat.elapsed = 0;
        display(stat, 0);
      }
    }
    if (!frame && countsMoving()) {
      lastFrameAt = win.performance.now();
      frame = win.requestAnimationFrame(step);
    }
  }

  function tiltPhone() {
    if (!visible || motion.matches || doc.hidden || !win.innerHeight) return;
    const { top, height } = root.getBoundingClientRect();
    const distanceFromCenter = win.innerHeight / 2 - (top + height / 2);
    const lean = Math.max(-1, Math.min(1, distanceFromCenter / (win.innerHeight * 0.42)));
    root.style.setProperty("--phone-lean", lean.toFixed(3));
  }

  function render(profile) {
    const observed = Date.parse(profile.checkedAt);
    if (profile.username !== "zebrabookclub" || !count(profile.followers) || !count(profile.posts) ||
        !Number.isFinite(observed) || observed < Date.parse(root.dataset.igCheckedAt) || !Array.isArray(profile.tiles)) return;
    for (const [key, stat] of Object.entries(stats)) {
      if (!count(profile[key]) || profile[key] === stat.target) continue;
      stat.from = stat.current;
      stat.elapsed = 0;
      stat.target = profile[key];
      stat.reading.textContent = number.format(stat.target);
      if (key === "following") display(stat, stat.target);
    }
    root.dataset.igCheckedAt = profile.checkedAt;
    syncCounts();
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
        // Keep the last verified numbers when the endpoint cannot be reached.
        nextRead = Date.now() + 60 * 60 * 1000;
      } finally { loading = false; }
    }
    if (visible && !doc.hidden) timer = win.setTimeout(check, Math.max(1000, nextRead - Date.now()));
  }
  function visibility() {
    syncCounts();
    tiltPhone();
    if (visible && !doc.hidden) void check();
    else win.clearTimeout(timer);
  }
  doc.addEventListener("visibilitychange", visibility);
  motion.addEventListener("change", visibility);
  win.addEventListener("scroll", tiltPhone, { passive: true });
  win.addEventListener("resize", tiltPhone);
  win.addEventListener("pageshow", visibility);
  win.addEventListener("pagehide", () => { win.clearTimeout(timer); pauseCounts(); });
  if ("IntersectionObserver" in win) {
    const observer = new win.IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.target === root) visible = entry.isIntersecting;
        if (entry.target === counters) countersVisible = entry.isIntersecting && entry.intersectionRatio >= 0.5;
      }
      visibility();
    }, { threshold: [0, 0.5] });
    observer.observe(root);
    observer.observe(counters);
  } else { visible = countersVisible = true; visibility(); }
}

if (typeof document !== "undefined") {
  const phone = document.querySelector("[data-instagram-endpoint]");
  if (phone) startInstagramPhone(phone);
}
