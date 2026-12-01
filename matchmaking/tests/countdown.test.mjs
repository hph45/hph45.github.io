import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Window } from "happy-dom";
import { FIRST_MATCH_AT, NEXT_MATCH_AT, FINAL_MATCH_AT, ROUND_FOUR_AT, countdownParts, startMatchCountdown } from "../../assets/match-countdown.js";

const pages = [
  ["../../index.html", "Next match in:"],
  ["../index.html", "Next match in: 🦌🦓"],
];

test("the first-match countdown targets midnight UTC and rolls through every unit", () => {
  assert.equal(new Date(FIRST_MATCH_AT).toISOString(), "2026-11-02T00:00:00.000Z");
  assert.equal(new Date(FIRST_MATCH_AT).getUTCDay(), 1);
  assert.deepEqual(countdownParts(FIRST_MATCH_AT - 90061000), [1, 1, 1, 1]);
  assert.deepEqual(countdownParts(FIRST_MATCH_AT - 86400000), [1, 0, 0, 0]);
  assert.deepEqual(countdownParts(FIRST_MATCH_AT - 86399000), [0, 23, 59, 59]);
  assert.deepEqual(countdownParts(FIRST_MATCH_AT - 3600000), [0, 1, 0, 0]);
  assert.deepEqual(countdownParts(FIRST_MATCH_AT - 60000), [0, 0, 1, 0]);
  assert.deepEqual(countdownParts(FIRST_MATCH_AT - 1), [0, 0, 0, 1]);
  assert.deepEqual(countdownParts(Date.parse("2026-11-01T15:00:00-08:00")), [0, 1, 0, 0]);
});

test("the existing November 17 UTC deadline remains unchanged until it passes", () => {
  assert.equal(new Date(NEXT_MATCH_AT).toISOString(), "2026-11-17T00:00:00.000Z");
  assert.equal(new Date(NEXT_MATCH_AT).getUTCDay(), 2);
  assert.equal(NEXT_MATCH_AT - FIRST_MATCH_AT, 15 * 86400000);
  assert.deepEqual(countdownParts(FIRST_MATCH_AT), [15, 0, 0, 0]);
  assert.deepEqual(countdownParts(FIRST_MATCH_AT + 1000), [14, 23, 59, 59]);
  assert.deepEqual(countdownParts(FIRST_MATCH_AT + 86400000), [14, 0, 0, 0]);
  assert.deepEqual(countdownParts(Date.parse("2026-11-16T15:00:00-08:00")), [0, 1, 0, 0]);
  assert.deepEqual(countdownParts(NEXT_MATCH_AT - 1), [0, 0, 0, 1]);
});

test("Round 4 starts at Christmas midnight UTC and anchors the following 14-day rounds", () => {
  assert.equal(new Date(FINAL_MATCH_AT).toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(Date.parse("2026-11-30T16:00:00-08:00"), FINAL_MATCH_AT);
  assert.equal(FINAL_MATCH_AT - NEXT_MATCH_AT, 14 * 86400000);
  assert.deepEqual(countdownParts(NEXT_MATCH_AT), [14, 0, 0, 0]);
  assert.deepEqual(countdownParts(NEXT_MATCH_AT + 1000), [13, 23, 59, 59]);
  assert.deepEqual(countdownParts(NEXT_MATCH_AT + 86400000), [13, 0, 0, 0]);
  assert.deepEqual(countdownParts(Date.parse("2026-11-30T15:00:00-08:00")), [0, 1, 0, 0]);
  assert.deepEqual(countdownParts(FINAL_MATCH_AT - 1), [0, 0, 0, 1]);
  assert.equal(new Date(ROUND_FOUR_AT).toISOString(), "2026-12-25T00:00:00.000Z");
  assert.deepEqual(countdownParts(FINAL_MATCH_AT), [24, 0, 0, 0]);
  assert.deepEqual(countdownParts(Date.parse("2026-12-14T16:00:00-08:00")), [10, 0, 0, 0]);
  for (const offset of [0, 1, 2, 8, 26, 104, 1040]) {
    const boundary = ROUND_FOUR_AT + offset * 14 * 86400000;
    assert.deepEqual(countdownParts(boundary - 1), [0, 0, 0, 1]);
    assert.deepEqual(countdownParts(boundary), [14, 0, 0, 0]);
    assert.deepEqual(countdownParts(boundary + 1000), [13, 23, 59, 59]);
  }
  assert.deepEqual(countdownParts(Date.parse("2026-12-24T16:00:00-08:00")), [14, 0, 0, 0]);
  assert.deepEqual(countdownParts(Date.parse("2027-03-18T17:00:00-07:00")), [14, 0, 0, 0]);
});

test("both pages switch without reloading, preserve animated digits, and recover after a suspended tab", async t => {
  for (const [path, nextLabel] of pages) {
    const window = new Window({ settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true, enableJavaScriptEvaluation: false } });
    t.after(() => window.happyDOM.close());
    window.document.write(await readFile(new URL(path, import.meta.url), "utf8"));
    assert.ok(window.document.querySelector('script[src="/assets/match-countdown.js?v=20261201.2"]'), "each page requests the updated countdown module");
    assert.equal(window.document.querySelector("[data-countdown-label]").textContent, nextLabel);
    const timers = new Map(); let id = 0, time = FIRST_MATCH_AT - 90061000, hidden = false;
    let releases = 0;
    window.addEventListener("matchmaking-round-start", () => { releases++; });
    window.setTimeout = callback => { timers.set(++id, callback); return id; };
    window.clearTimeout = timer => timers.delete(timer);
    Object.defineProperty(window.document, "hidden", { get: () => hidden });
    const countdown = startMatchCountdown({ document: window.document, window, now: () => time });
    t.after(() => countdown.destroy());
    const root = window.document.querySelector("[data-match-countdown]");
    const clock = root.querySelector("[data-countdown-clock]");
    const label = root.querySelector("[data-countdown-label]");
    const parts = () => [...clock.querySelectorAll(".countdown-value")].map(node => node.textContent).join(":");
    const tick = () => { const callback = [...timers.values()][0]; assert.ok(callback); callback(); };
    assert.equal(parts(), "01:01:01:01");
    assert.equal(label.textContent, "First match in:");
    assert.equal(releases, 0);
    assert.equal(root.dataset.countdownPhase, "first");
    assert.equal(clock.getAttribute("aria-live"), "off", "seconds are not announced repeatedly");
    assert.match(clock.getAttribute("aria-label"), /1 day, 1 hour, 1 minute, 1 second/);
    const digits = [...clock.querySelectorAll(".countdown-digit")];
    time += 1000; tick();
    assert.equal(parts(), "01:01:01:00");
    assert.deepEqual([...clock.querySelectorAll(".countdown-digit")], digits);
    assert.equal(timers.size, 1);
    hidden = true; window.document.dispatchEvent(new window.Event("visibilitychange"));
    assert.equal(timers.size, 0);
    time += 75000;
    hidden = false; window.document.dispatchEvent(new window.Event("visibilitychange"));
    assert.equal(parts(), "01:00:59:45", "elapsed time comes from the deadline, not tick counts");
    window.dispatchEvent(new window.Event("pagehide")); assert.equal(timers.size, 0);
    time = FIRST_MATCH_AT - 1000; window.dispatchEvent(new window.Event("pageshow"));
    assert.equal(parts(), "00:00:00:01");
    time = FIRST_MATCH_AT; tick();
    assert.equal(releases, 1);
    assert.equal(parts(), "15:00:00:00");
    assert.equal(label.textContent, nextLabel);
    assert.equal(root.dataset.countdownPhase, "next");
    assert.equal(root.dataset.countdownState, "running");
    assert.match(clock.getAttribute("aria-label"), /^15 days,.*until the next matches\.$/);
    assert.equal(timers.size, 1, "the timer keeps running after the first release");
    assert.deepEqual([...clock.querySelectorAll(".countdown-digit")], digits, "the release transition preserves the animation elements");
    time += 1000; tick();
    assert.equal(parts(), "14:23:59:59");
    hidden = true; window.document.dispatchEvent(new window.Event("visibilitychange"));
    time = FIRST_MATCH_AT + 3 * 86400000;
    hidden = false; window.document.dispatchEvent(new window.Event("visibilitychange"));
    assert.equal(parts(), "12:00:00:00");
    time = NEXT_MATCH_AT; tick();
    assert.equal(releases, 2);
    assert.equal(parts(), "14:00:00:00");
    assert.equal(root.dataset.countdownState, "running");
    assert.equal(label.textContent, nextLabel);
    assert.match(clock.getAttribute("aria-label"), /^14 days,.*until the next matches\.$/);
    assert.equal(timers.size, 1, "the timer continues toward the December deadline");
    assert.deepEqual([...clock.querySelectorAll(".countdown-digit")], digits, "the November transition preserves the animation elements");
    hidden = true; window.document.dispatchEvent(new window.Event("visibilitychange"));
    time = NEXT_MATCH_AT + 3 * 86400000;
    hidden = false; window.document.dispatchEvent(new window.Event("visibilitychange"));
    assert.equal(parts(), "11:00:00:00");
    time = FINAL_MATCH_AT; tick();
    assert.equal(releases, 3);
    assert.equal(parts(), "24:00:00:00");
    assert.equal(root.dataset.countdownState, "running");
    assert.equal(label.textContent, nextLabel);
    assert.match(clock.getAttribute("aria-label"), /^24 days,.*until the next matches\.$/);
    assert.equal(timers.size, 1);
    time += 86400000; window.dispatchEvent(new window.Event("pageshow"));
    assert.equal(parts(), "23:00:00:00");
    assert.equal(releases, 3, "restoring in the same round does not refresh matches twice");
    time = Date.parse("2026-12-15T00:00:00Z"); tick();
    assert.equal(releases, 3);
    assert.equal(parts(), "10:00:00:00");
    time = ROUND_FOUR_AT; tick();
    assert.equal(releases, 4);
    assert.equal(parts(), "14:00:00:00");
    hidden = true; window.document.dispatchEvent(new window.Event("visibilitychange"));
    time = ROUND_FOUR_AT + 43 * 86400000;
    hidden = false; window.document.dispatchEvent(new window.Event("visibilitychange"));
    assert.equal(parts(), "13:00:00:00");
    assert.equal(releases, 5, "one refresh catches up after multiple missed rounds");
    assert.equal(timers.size, 1);
    countdown.destroy();
    time -= 60000; window.dispatchEvent(new window.Event("pageshow"));
    assert.equal(timers.size, 0);
    if (path === "../index.html") assert.equal(root.closest("main > section"), null, "the banner stays visible across sign-in, onboarding, and dashboard views");
  }
});

test("fresh visits and older cached HTML start on the correct next-drop label and deadline", async t => {
  for (const [path, nextLabel] of pages) {
    for (const [time, expected] of [
      [FIRST_MATCH_AT, [15, 0, 0, 0]],
      [FIRST_MATCH_AT + 2 * 86400000, [13, 0, 0, 0]],
      [NEXT_MATCH_AT - 1, [0, 0, 0, 1]],
      [NEXT_MATCH_AT, [14, 0, 0, 0]],
      [NEXT_MATCH_AT + 1000, [13, 23, 59, 59]],
      [FINAL_MATCH_AT, [24, 0, 0, 0]],
      [FINAL_MATCH_AT + 1000, [23, 23, 59, 59]],
      [ROUND_FOUR_AT - 1, [0, 0, 0, 1]],
      [ROUND_FOUR_AT, [14, 0, 0, 0]],
      [Date.parse("2026-12-29T00:00:00Z"), [10, 0, 0, 0]],
    ]) {
      const window = new Window({ settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true, enableJavaScriptEvaluation: false } });
      t.after(() => window.happyDOM.close());
      window.document.write(await readFile(new URL(path, import.meta.url), "utf8"));
      const root = window.document.querySelector("[data-match-countdown]");
      const label = root.querySelector("[data-countdown-label]");
      label.removeAttribute("data-countdown-label"); // Previous HTML has the same stable class/ID.
      label.textContent = "Next match in: 🦌🦓";
      const countdown = startMatchCountdown({ document: window.document, window, now: () => time });
      t.after(() => countdown.destroy());
      assert.equal(label.textContent, nextLabel);
      assert.equal(root.dataset.countdownPhase, "next");
      assert.deepEqual([...root.querySelectorAll(".countdown-value")].map(node => Number(node.textContent)), expected);
    }
  }
});
