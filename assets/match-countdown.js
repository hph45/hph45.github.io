export const FIRST_MATCH_AT = Date.parse("2026-11-02T00:00:00Z");
export const NEXT_MATCH_AT = Date.parse("2026-11-17T00:00:00Z");
export const FINAL_MATCH_AT = Date.parse("2026-12-01T00:00:00Z"); // Round 3
export const ROUND_FOUR_AT = Date.parse("2026-12-25T00:00:00Z");
const ROUND_INTERVAL = 14 * 24 * 60 * 60 * 1000;
const UNITS = ["days", "hours", "minutes", "seconds"];

function nextDeadline(now) {
  if (now < FIRST_MATCH_AT) return FIRST_MATCH_AT;
  if (now < NEXT_MATCH_AT) return NEXT_MATCH_AT;
  if (now < FINAL_MATCH_AT) return FINAL_MATCH_AT;
  if (now < ROUND_FOUR_AT) return ROUND_FOUR_AT;
  const elapsedCycles = Math.floor((now - ROUND_FOUR_AT) / ROUND_INTERVAL);
  return ROUND_FOUR_AT + (elapsedCycles + 1) * ROUND_INTERVAL;
}

export function countdownParts(now = Date.now(), deadline = nextDeadline(now)) {
  const total = Math.ceil((deadline - now) / 1000);
  return [Math.floor(total / 86400), Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60];
}

export function startMatchCountdown({ document, window, now = Date.now }) {
  const clocks = [...document.querySelectorAll("[data-match-countdown]")].map(root => {
    const clock = root.querySelector("[data-countdown-clock]");
    // The class/ID fallback also supports HTML cached before this update.
    const label = root.querySelector("[data-countdown-label], .hero-countdown-label, #match-launch-title");
    const nextLabel = label?.id === "match-launch-title" ? "Next match in: 🦌🦓" : "Next match in:";
    clock.setAttribute("role", "timer");
    clock.setAttribute("aria-live", "off");
    const values = [];
    let letterIndex = 15;
    clock.replaceChildren();
    for (const [i, unit] of UNITS.entries()) {
      if (i) {
        const colon = document.createElement("span");
        colon.className = "countdown-colon"; colon.textContent = ":";
        colon.setAttribute("aria-hidden", "true");
        colon.style.setProperty("--letter-index", letterIndex++);
        clock.append(colon);
      }
      const group = document.createElement("span"); group.className = "countdown-unit";
      group.setAttribute("aria-hidden", "true");
      const value = document.createElement("span"); value.className = "countdown-value";
      value.dataset.countdownPart = unit;
      const label = document.createElement("span"); label.className = "countdown-unit-label"; label.textContent = unit;
      values.push({ value, firstIndex: letterIndex }); letterIndex += 2;
      group.append(value, label); clock.append(group);
    }
    return { root, clock, label, nextLabel, values };
  });
  let timer, lastDeadline, destroyed = false;
  function pause() { window.clearTimeout(timer); }
  function update() {
    pause();
    if (destroyed || !clocks.length || document.hidden) return;
    const time = now(), deadline = nextDeadline(time), parts = countdownParts(time, deadline);
    const phase = time < FIRST_MATCH_AT ? "first" : "next";
    const crossedDeadline = lastDeadline !== undefined && deadline > lastDeadline;
    lastDeadline = Math.max(lastDeadline ?? deadline, deadline);
    for (const { root, clock, label, nextLabel, values } of clocks) {
      const heading = phase === "first" ? "First match in:" : nextLabel;
      if (label && label.textContent !== heading) label.textContent = heading;
      root.dataset.countdownPhase = phase;
      root.dataset.countdownState = "running";
      clock.setAttribute("aria-label", parts.map((value, i) => `${value} ${value === 1 ? UNITS[i].slice(0, -1) : UNITS[i]}`).join(", ") + ` until the ${phase} matches.`);
      for (const [i, { value, firstIndex }] of values.entries()) {
        const digits = String(parts[i]).padStart(2, "0");
        while (value.children.length < digits.length) {
          const digit = document.createElement("span"); digit.className = "countdown-digit";
          digit.style.setProperty("--letter-index", firstIndex + value.children.length);
          value.append(digit);
        }
        while (value.children.length > digits.length) value.lastChild.remove();
        [...value.children].forEach((digit, index) => {
          // Keep the same elements so changing seconds never restarts animation.
          if (digit.textContent !== digits[index]) digit.textContent = digits[index];
        });
      }
    }
    if (crossedDeadline) window.dispatchEvent(new window.Event("matchmaking-round-start"));
    timer = window.setTimeout(update, 1000 - (time % 1000) + 10);
  }
  document.addEventListener("visibilitychange", update);
  window.addEventListener("pageshow", update);
  window.addEventListener("pagehide", pause);
  update();
  return { destroy() {
    destroyed = true; pause();
    document.removeEventListener("visibilitychange", update);
    window.removeEventListener("pageshow", update);
    window.removeEventListener("pagehide", pause);
  } };
}

if (typeof document !== "undefined" && typeof window !== "undefined") startMatchCountdown({ document, window });
