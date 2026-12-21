import { afterEach, expect, it, vi } from "vitest";
import { parseHTML } from "linkedom";
import { autoScanCards, needsScan, showScanDone } from "../src/jobs/scan.js";
import { state } from "../src/jobs/state.js";
import { _resetCacheForTests, putCachedReasons } from "../src/jobs/cache.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete state.ui.scanBtn;
  state.scannedCards = new WeakSet();
  _resetCacheForTests();
});

it("only reports completion after every unflagged card has been checked", () => {
  const { document } = parseHTML("<button></button><div></div><div></div>");
  const btn = document.querySelector("button");
  state.ui.scanBtn = btn;
  const cards = [...document.querySelectorAll("div")];
  state.scannedCards.add(cards[0]);
  showScanDone(cards);
  expect(btn.textContent).toBe("Retry scan — 1 unchecked");
  state.scannedCards.add(cards[1]);
  showScanDone(cards);
  expect(btn.textContent).toBe("Scan complete ✓");
  cards[1].dataset.ljReasons = "reposted";
  showScanDone(cards);
  expect(btn.textContent).toBe("Scan complete ✓");
});

it("scans every un-cached card, including Viewed ones (so pre-Sift history still gets evaluated)", () => {
  // Pre-3.3.1, cards LinkedIn marked Viewed were skipped unconditionally.
  // That meant a card viewed before Sift was installed, or a card the user
  // refreshed away from, could never get a Reposted / No Sponsor / Unpaid
  // badge. Cache now gates the skip (see scan-cache.test.js), so Viewed-
  // without-cache cards are first-class scan targets.
  const { document } = parseHTML(`<main>
    <div><span>Viewed</span></div><div><p>Viewed · Easy Apply</p></div>
    <div><span>Viewed Analytics Intern</span></div>
    <div><span class="lj-badges">Viewed</span></div>
    <div><span>Posted 3 days ago</span></div>
  </main>`);
  const cards = [...document.querySelectorAll("div")];
  expect(cards.map(needsScan)).toEqual([true, true, true, true, true]);
  state.ui.scanBtn = document.createElement("button");
  showScanDone([]);
  expect(state.ui.scanBtn.textContent).toBe("Scan Jobs");
});

it("retries a timed-out click even if LinkedIn immediately marks the card Viewed", async () => {
  vi.useFakeTimers();
  // "old" pre-seeded in the persistent cache — stays skipped (the retry
  // behavior being tested is about "fresh" which times out mid-scan and
  // becomes Viewed via LinkedIn's eager marker).
  putCachedReasons("999", []);
  const { document, window } = parseHTML(`<main>
    <div id="new"><button aria-label="Dismiss Engineer job"></button><span>Posted today</span></div>
    <div id="old"><button aria-label="Dismiss Designer job"></button><a href="/jobs/view/999">Designer</a><span>Viewed</span></div>
  </main>`);
  vi.stubGlobal("document", document);
  vi.stubGlobal("getComputedStyle", () => ({ display: "block" }));
  vi.stubGlobal("KeyboardEvent", window.Event);
  vi.stubGlobal("MutationObserver", window.MutationObserver);
  state.ui.scanBtn = document.createElement("button");
  const fresh = document.querySelector("#new");
  const old = document.querySelector("#old");
  const oldClick = vi.fn();
  old.addEventListener("click", oldClick);
  fresh.addEventListener("click", () => {
    fresh.querySelector("span").textContent = "Viewed";
  });
  const run = autoScanCards({ renderLists() {} });
  await vi.advanceTimersByTimeAsync(5600);
  await run;
  expect(oldClick).not.toHaveBeenCalled();
  expect(fresh.querySelector("span").textContent).toBe("Viewed");
  expect(needsScan(fresh)).toBe(true);
  expect(state.ui.scanBtn.textContent).toBe("Retry scan — 1 unchecked");
});

it("keeps unviewed Good Match cards eligible for detail checks", () => {
  const { document } = parseHTML('<div data-lj-reasons="goodMatch"></div>');
  const card = document.querySelector("div");
  expect(needsScan(card)).toBe(true);
  card.dataset.ljReasons = "goodMatch,noSponsor";
  expect(needsScan(card)).toBe(false);
});
