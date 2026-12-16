// Sift — background service worker

import { getTodayString } from "./shared/stats.js";
import { SIFT_DEFAULTS, SIFT_STATS_DEFAULTS } from "./shared/defaults.js";
import { migrate, SCHEMA_VERSION } from "./shared/schema.js";

// === Context menu: "Mute keyword" ===

chrome.runtime.onInstalled.addListener(({ reason }) => {
  chrome.contextMenus.create({
    id: "sift-mute-keyword",
    title: 'Mute "%s" in feed',
    contexts: ["selection"],
    documentUrlPatterns: ["https://www.linkedin.com/*"],
  });

  // A fresh install has no legacy keyword behavior to preserve.
  if (reason === "install") {
    chrome.storage.local.set({ schemaVersion: SCHEMA_VERSION });
    return;
  }

  // Stamp / migrate the schema version on install + on every update so old
  // installs don't have to wait for the popup to open before their stored
  // data is brought up to the current schema. Idempotent.
  chrome.storage.local.get(null, (data) => {
    const before = typeof data.schemaVersion === "number" ? data.schemaVersion : 0;
    if (before >= SCHEMA_VERSION) return;
    const migrated = migrate({ ...data });
    chrome.storage.local.set(migrated);
  });
});

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId !== "sift-mute-keyword") return;
  const keyword = (info.selectionText || "").trim();
  if (!keyword) return;

  chrome.storage.local.get(
    { feedKeywords: SIFT_DEFAULTS.feedKeywords, feedKeywordFilterEnabled: SIFT_DEFAULTS.feedKeywordFilterEnabled },
    (data) => {
      const existing = data.feedKeywords.map((k) => k.toLowerCase());
      if (existing.includes(keyword.toLowerCase())) return; // already muted
      data.feedKeywords.push(keyword);
      // Auto-enable keyword filtering if user is muting a keyword
      chrome.storage.local.set({
        feedKeywords: data.feedKeywords,
        feedKeywordFilterEnabled: true,
      });
    }
  );
});

// Only the worker applies counter increments. Serialize the entire read/update/write
// so two tabs cannot overwrite one another with stale copies of the counters.
let writes = Promise.resolve();

async function applyStats(batch) {
  const { stats, statsAllTime } = await chrome.storage.local.get(SIFT_STATS_DEFAULTS);
  const today = getTodayString();
  const daily = stats.today === today ? { ...stats } : { ...SIFT_STATS_DEFAULTS.stats, today };
  const lifetime = { ...statsAllTime };
  for (const [key, amount] of Object.entries(batch)) {
    if (!Object.hasOwn(SIFT_STATS_DEFAULTS.statsAllTime, key)) continue;
    if (!Number.isSafeInteger(amount) || amount <= 0) continue;
    daily[key] = (daily[key] || 0) + amount;
    lifetime[key] = (lifetime[key] || 0) + amount;
  }
  await chrome.storage.local.set({ stats: daily, statsAllTime: lifetime });
}

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message?.type !== "SIFT_STATS") return false;
  writes = writes.then(() => applyStats(message.batch)).then(
    () => reply(true),
    (error) => {
      console.warn("[Sift] Could not save stats", error);
      reply(false);
    }
  );
  return true;
});
