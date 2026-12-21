// Persistent cache of scan results, keyed by LinkedIn jobId, stored in
// chrome.storage.local. Survives tab reloads and SPA navigation so cards
// LinkedIn marked "Viewed" after a scan don't lose their Sift badges and so
// Scan Jobs can honestly skip cards it already evaluated — not just cards it
// scanned in the current tab's memory.
//
// Shape persisted under CACHE_KEY:
//   { "<jobId>": { reasons: string[], ts: number }, ... }
//
// An empty `reasons` array is a legitimate state — "we scanned this job and
// found no flags" — which is why `hasCachedScan` returns true for entries
// with no reasons: the whole point is to skip re-scanning them.
//
// Bounded two ways so chrome.storage.local doesn't grow forever:
//   - TTL: entries older than CACHE_TTL_MS are dropped on load and on access.
//   - Max entries: oldest entries evicted first once CACHE_MAX_ENTRIES exceeded.

export const CACHE_KEY = "siftJobCache";
export const CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
export const CACHE_MAX_ENTRIES = 2000;
const PERSIST_DEBOUNCE_MS = 500;

const cache = new Map(); // jobId (string) -> { reasons: string[], ts: number }
let cacheLoaded = false;
let cacheDirty = false;
let saveTimer = null;

function normalizeReasons(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const r of raw) {
    if (typeof r !== "string" || !r) continue;
    if (seen.has(r)) continue;
    seen.add(r);
    out.push(r);
  }
  return out;
}

function isExpired(entry, now = Date.now()) {
  return !entry || typeof entry.ts !== "number" || now - entry.ts > CACHE_TTL_MS;
}

// Load (or return already-loaded) cache map. Idempotent. Resolves even if
// chrome.storage rejects — a corrupted cache shouldn't take the jobs page down.
export async function loadCache() {
  if (cacheLoaded) return cache;
  cacheLoaded = true;
  try {
    const data = await chrome.storage.local.get({ [CACHE_KEY]: {} });
    const raw = data[CACHE_KEY] || {};
    const now = Date.now();
    let dropped = 0;
    for (const [id, entry] of Object.entries(raw)) {
      if (!id || typeof id !== "string") continue;
      if (isExpired(entry, now)) {
        dropped++;
        continue;
      }
      cache.set(id, { reasons: normalizeReasons(entry.reasons), ts: entry.ts });
    }
    if (dropped > 0) schedulePersist();
    pruneToMaxEntries();
  } catch (err) {
    console.warn("[Sift] loadCache failed:", err);
  }
  return cache;
}

export function hasCachedScan(jobId) {
  if (!jobId) return false;
  const entry = cache.get(String(jobId));
  if (!entry) return false;
  if (isExpired(entry)) {
    cache.delete(String(jobId));
    schedulePersist();
    return false;
  }
  return true;
}

export function getCachedReasons(jobId) {
  if (!jobId) return null;
  const entry = cache.get(String(jobId));
  if (!entry) return null;
  if (isExpired(entry)) {
    cache.delete(String(jobId));
    schedulePersist();
    return null;
  }
  return entry.reasons;
}

// Overwrite the cache entry for `jobId`. `reasons` may be empty (scanned-clean
// marker). ts is refreshed to now, which doubles as an LRU-style signal for
// pruneToMaxEntries so recently-seen jobs survive eviction.
export function putCachedReasons(jobId, reasons) {
  if (!jobId) return;
  const id = String(jobId);
  cache.set(id, { reasons: normalizeReasons(reasons), ts: Date.now() });
  pruneToMaxEntries();
  schedulePersist();
}

export function removeCached(jobId) {
  if (!jobId) return;
  if (cache.delete(String(jobId))) schedulePersist();
}

function pruneToMaxEntries() {
  if (cache.size <= CACHE_MAX_ENTRIES) return;
  const sorted = [...cache.entries()].sort((a, b) => a[1].ts - b[1].ts);
  const toRemove = sorted.length - CACHE_MAX_ENTRIES;
  for (let i = 0; i < toRemove; i++) cache.delete(sorted[i][0]);
}

function schedulePersist() {
  cacheDirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(persistNow, PERSIST_DEBOUNCE_MS);
}

export async function persistNow() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!cacheDirty) return;
  cacheDirty = false;
  const data = {};
  for (const [id, entry] of cache) data[id] = entry;
  try {
    await chrome.storage.local.set({ [CACHE_KEY]: { ...data } });
  } catch (err) {
    console.warn("[Sift] persist cache failed:", err);
    cacheDirty = true;
  }
}

// Returns all current cache entries as [id, reasons, ts] triples. Used by
// tests to inspect state without reaching into the private Map directly.
export function getAllCachedEntries() {
  return [...cache.entries()].map(([id, entry]) => [id, entry.reasons, entry.ts]);
}

// Test-only hook. Not re-exported from any barrel; tests import by name.
export function _resetCacheForTests() {
  cache.clear();
  cacheLoaded = false;
  cacheDirty = false;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}
