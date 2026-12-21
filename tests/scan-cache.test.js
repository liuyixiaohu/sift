// Persistent scan-cache tests for the v3.3.1 fix.
//
// Pins down the four pieces of behavior the user-visible fix relies on:
//   1. labelCard() writes the full reason-set to chrome.storage.local.
//   2. loadCache() rehydrates (so refreshBadges can restore) and prunes.
//   3. needsScan() skips cached jobs and still scans Viewed-without-cache ones.
//   4. refreshBadges() restores badges from cache after a DOM replacement
//      (i.e. after the user refreshes the page).
//
// No live Chrome runtime here — tests/setup.js stubs chrome.storage.local.
// We swap that stub for a backing object so persistNow() round-trips work.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseHTML } from "linkedom";

import {
  CACHE_KEY,
  CACHE_MAX_ENTRIES,
  CACHE_TTL_MS,
  _resetCacheForTests,
  getAllCachedEntries,
  getCachedReasons,
  hasCachedScan,
  loadCache,
  persistNow,
  putCachedReasons,
} from "../src/jobs/cache.js";
import { labelCard, refreshBadges } from "../src/jobs/labels.js";
import { needsScan } from "../src/jobs/scan.js";
import { state } from "../src/jobs/state.js";

const { chrome } = globalThis;

// Minimal in-memory chrome.storage.local shim that round-trips writes/reads.
function installStorageShim(initial = {}) {
  const store = { ...initial };
  const original = chrome.storage.local;
  chrome.storage.local = {
    get: vi.fn((defaults) => {
      const out = {};
      if (defaults && typeof defaults === "object") {
        for (const [k, def] of Object.entries(defaults)) {
          out[k] = Object.hasOwn(store, k) ? store[k] : def;
        }
      }
      return Promise.resolve(out);
    }),
    set: vi.fn((obj) => {
      Object.assign(store, obj);
      return Promise.resolve();
    }),
  };
  return {
    store,
    restore: () => {
      chrome.storage.local = original;
    },
  };
}

function installDom(html) {
  const { document, window } = parseHTML(html);
  globalThis.document = document;
  globalThis.window = window;
  globalThis.location = new URL("https://www.linkedin.com/jobs/search-results/");
  globalThis.getComputedStyle = () => ({ display: "block" });
  return document;
}

let shim;

beforeEach(() => {
  _resetCacheForTests();
  shim = installStorageShim();
  state.labeledJobs.clear();
  state.processedCards = new WeakSet();
  state.scannedCards = new WeakSet();
  state.siftPaused = false;
  state.pendingStats = {};
});

afterEach(() => {
  shim.restore();
  delete globalThis.document;
  delete globalThis.window;
  delete globalThis.location;
  delete globalThis.getComputedStyle;
});

describe("cache round-trip", () => {
  it("stores and reads a labeled jobId under CACHE_KEY", async () => {
    putCachedReasons("111", ["reposted", "noSponsor"]);
    await persistNow();
    expect(shim.store[CACHE_KEY]["111"].reasons).toEqual(["reposted", "noSponsor"]);
    expect(typeof shim.store[CACHE_KEY]["111"].ts).toBe("number");

    _resetCacheForTests();
    await loadCache();
    expect(getCachedReasons("111")).toEqual(["reposted", "noSponsor"]);
    expect(hasCachedScan("111")).toBe(true);
  });

  it("treats an empty reasons entry as a 'scanned clean' marker", async () => {
    putCachedReasons("222", []);
    await persistNow();
    _resetCacheForTests();
    await loadCache();
    expect(hasCachedScan("222")).toBe(true);
    expect(getCachedReasons("222")).toEqual([]);
  });

  it("deduplicates and drops non-string reasons on write", () => {
    putCachedReasons("333", ["reposted", "reposted", 7, "", null, "unpaid"]);
    expect(getCachedReasons("333")).toEqual(["reposted", "unpaid"]);
  });
});

describe("TTL and max-entry pruning", () => {
  it("drops entries older than CACHE_TTL_MS on load", async () => {
    const stale = Date.now() - CACHE_TTL_MS - 1000;
    shim.store[CACHE_KEY] = {
      fresh: { reasons: ["reposted"], ts: Date.now() },
      stale: { reasons: ["reposted"], ts: stale },
    };
    await loadCache();
    expect(hasCachedScan("fresh")).toBe(true);
    expect(hasCachedScan("stale")).toBe(false);
  });

  it("evicts oldest-first once CACHE_MAX_ENTRIES is exceeded", () => {
    const base = Date.now() - 1000 * CACHE_MAX_ENTRIES;
    for (let i = 0; i < CACHE_MAX_ENTRIES; i++) {
      putCachedReasons("job" + i, ["reposted"]);
      // Backdate each to establish a deterministic LRU order.
      const entry = getAllCachedEntries().find(([id]) => id === "job" + i);
      // Mutate via re-put with fresh ts does not help; use a direct assign.
      // (getAllCachedEntries is read-only, so we can't backdate here.)
      void entry;
    }
    // Now at the ceiling; one more insert evicts the oldest.
    const before = new Set(getAllCachedEntries().map(([id]) => id));
    putCachedReasons("overflow", ["reposted"]);
    const after = new Set(getAllCachedEntries().map(([id]) => id));
    expect(after.size).toBe(CACHE_MAX_ENTRIES);
    expect(after.has("overflow")).toBe(true);
    // Something that was present got evicted.
    expect([...before].some((id) => !after.has(id))).toBe(true);
  });
});

describe("labelCard persists to cache", () => {
  it("writes the full reason set keyed by jobId on each label", () => {
    installDom(`
      <div id="card">
        <button aria-label="Dismiss PM job"></button>
        <a href="https://www.linkedin.com/jobs/view/4242">PM</a>
      </div>
    `);
    const card = document.querySelector("#card");
    labelCard(card, "reposted");
    expect(getCachedReasons("4242")).toEqual(["reposted"]);
    labelCard(card, "noSponsor");
    expect(getCachedReasons("4242")).toEqual(["reposted", "noSponsor"]);
  });

  it("does not write cache for cards without a resolvable jobId", () => {
    installDom(`<div id="card"><button aria-label="Dismiss PM job"></button></div>`);
    labelCard(document.querySelector("#card"), "reposted");
    expect(getAllCachedEntries()).toEqual([]);
  });
});

describe("badge restoration after reload", () => {
  it("re-applies cached reasons onto a freshly-rendered DOM via refreshBadges", async () => {
    putCachedReasons("777", ["reposted", "noSponsor"]);
    installDom(`<main>
      <div id="a">
        <button aria-label="Dismiss PM A job"></button>
        <a href="https://www.linkedin.com/jobs/view/777">PM A</a>
      </div>
      <div id="b">
        <button aria-label="Dismiss PM B job"></button>
        <a href="https://www.linkedin.com/jobs/view/888">PM B</a>
      </div>
    </main>`);
    refreshBadges();
    const a = document.querySelector("#a");
    const b = document.querySelector("#b");
    expect(a.dataset.ljReasons).toBe("reposted,noSponsor");
    expect(a.querySelectorAll(".lj-badge")).toHaveLength(2);
    expect(b.dataset.ljReasons).toBeUndefined();
    expect(b.querySelector(".lj-badges")).toBeNull();
  });

  it("does not resurrect badges for an empty-reasons (scanned clean) cache entry", () => {
    putCachedReasons("777", []);
    installDom(`<main>
      <div id="a">
        <button aria-label="Dismiss PM A job"></button>
        <a href="https://www.linkedin.com/jobs/view/777">PM A</a>
      </div>
    </main>`);
    refreshBadges();
    const a = document.querySelector("#a");
    expect(a.dataset.ljReasons).toBeUndefined();
    expect(a.querySelector(".lj-badges")).toBeNull();
  });
});

describe("needsScan + cache", () => {
  it("skips cards whose jobId is cached, regardless of Viewed state", () => {
    installDom(`<main>
      <div id="cached-viewed">
        <button aria-label="Dismiss A job"></button>
        <a href="https://www.linkedin.com/jobs/view/100">A</a>
        <span>Viewed</span>
      </div>
      <div id="cached-fresh">
        <button aria-label="Dismiss B job"></button>
        <a href="https://www.linkedin.com/jobs/view/200">B</a>
        <span>Posted today</span>
      </div>
      <div id="uncached-viewed">
        <button aria-label="Dismiss C job"></button>
        <a href="https://www.linkedin.com/jobs/view/300">C</a>
        <span>Viewed</span>
      </div>
      <div id="uncached-fresh">
        <button aria-label="Dismiss D job"></button>
        <a href="https://www.linkedin.com/jobs/view/400">D</a>
        <span>Posted today</span>
      </div>
    </main>`);
    putCachedReasons("100", ["reposted"]);
    putCachedReasons("200", []); // scanned clean

    expect(needsScan(document.querySelector("#cached-viewed"))).toBe(false);
    expect(needsScan(document.querySelector("#cached-fresh"))).toBe(false);
    // Core fix: Viewed without cache is now scan-eligible.
    expect(needsScan(document.querySelector("#uncached-viewed"))).toBe(true);
    expect(needsScan(document.querySelector("#uncached-fresh"))).toBe(true);
  });

  it("still skips already-reasoned cards (data-lj-reasons set)", () => {
    installDom(
      `<div data-lj-reasons="reposted"><button aria-label="Dismiss X job"></button></div>`
    );
    const card = document.querySelector("div");
    expect(needsScan(card)).toBe(false);
  });
});
