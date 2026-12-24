(() => {
  // src/shared/stats.js
  function getTodayString(d = /* @__PURE__ */ new Date()) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  // src/shared/defaults.js
  var SIFT_DEFAULTS = {
    // Storage schema version — bumped via src/shared/schema.js#migrate when
    // the shape of stored data changes. New installs start at the latest.
    schemaVersion: 2,
    // Global master toggle. When true, all filtering / hiding / dimming is
    // suspended across feed, profile, network, and jobs pages. Diagnostic
    // counts still flow so the user can see what Sift WOULD hide if unpaused.
    siftPaused: false,
    // Feed page
    hidePromoted: true,
    hideSuggested: true,
    hideRecommended: true,
    hideNonConnections: false,
    hidePolls: false,
    hideCelebrations: false,
    feedKeywordFilterEnabled: true,
    // Match mode for feedKeywords: "wholeWord" | "substring" | "regex".
    // New installs get "wholeWord" — see src/shared/matching.js for semantics.
    // Existing v1 users are migrated to "substring" to preserve behavior.
    feedKeywordMatchMode: "wholeWord",
    feedKeywords: [],
    postAgeLimit: 0,
    // 0 = off, days threshold: 1, 3, 7, 14, 30
    hasSeenOnboarding: false,
    // Profile page
    hideProfileAnalytics: true,
    hideProfileSuggestions: true,
    // Jobs page
    sponsorCheckEnabled: true,
    unpaidCheckEnabled: true,
    autoSkipDetected: false,
    dimFiltered: false,
    hideFiltered: false,
    skippedCompanies: [],
    skippedTitleKeywords: [],
    // Titles matching any of these never get Skipped Title, even when a skip
    // keyword also matches (e.g. keep "Product" while skipping "Developer").
    // Empty = feature off, existing behavior.
    keepTitleKeywords: [],
    // When true, a No Sponsor / Unpaid detection asks (toast button) before
    // auto-adding the company, instead of adding it silently. Only matters
    // when autoSkipDetected is on. false = existing behavior.
    autoSkipAsk: false,
    // Companies that auto-skip added (as opposed to the user). Bookkeeping only,
    // used to explain Skipped Co. badges and to help clean up the skip list.
    autoSkippedCompanies: [],
    // Opt-in job-description hint badges (Summer, Part-time, Undergrad, ...).
    // Hints never dim or hide a card.
    jobHintsEnabled: false,
    // Opt-in area filter. Jobs whose listed location matches none of these
    // (whole word, e.g. "San Francisco Bay Area", "Oakland", "NY") get an
    // "Outside area" red flag. Empty = feature off, existing behavior.
    allowedLocations: [],
    // With an area list set, listings LinkedIn marks Remote count as in-area.
    allowRemoteAnywhere: true,
    // Reposted counts as a red flag (dims / hides like No Sponsor). Off keeps
    // the Reposted badge as a gray label that never dims. true = existing behavior.
    repostedRedFlag: true
  };
  var SIFT_STATS_DEFAULTS = {
    stats: {
      today: "",
      adsHidden: 0,
      suggestedHidden: 0,
      recommendedHidden: 0,
      strangersHidden: 0,
      pollsHidden: 0,
      celebrationsHidden: 0,
      keywordsHidden: 0,
      jobsFlagged: 0,
      jobsScanned: 0
    },
    statsAllTime: {
      adsHidden: 0,
      suggestedHidden: 0,
      recommendedHidden: 0,
      strangersHidden: 0,
      pollsHidden: 0,
      celebrationsHidden: 0,
      keywordsHidden: 0,
      jobsFlagged: 0,
      jobsScanned: 0
    }
  };

  // src/shared/schema.js
  var SCHEMA_VERSION = 2;
  var STORAGE_QUOTA_BYTES = 10 * 1024 * 1024;
  function migrate(data) {
    const v = typeof data.schemaVersion === "number" ? data.schemaVersion : 0;
    if (v >= SCHEMA_VERSION) return data;
    if (v < 1) {
      data.schemaVersion = 1;
    }
    if (v < 2) {
      if (typeof data.feedKeywordMatchMode !== "string") {
        data.feedKeywordMatchMode = "substring";
      }
      data.schemaVersion = 2;
    }
    return data;
  }

  // src/background.js
  chrome.runtime.onInstalled.addListener(({ reason }) => {
    chrome.contextMenus.create({
      id: "sift-mute-keyword",
      title: 'Mute "%s" in feed',
      contexts: ["selection"],
      documentUrlPatterns: ["https://www.linkedin.com/*"]
    });
    if (reason === "install") {
      chrome.storage.local.set({ schemaVersion: SCHEMA_VERSION });
      return;
    }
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
        if (existing.includes(keyword.toLowerCase())) return;
        data.feedKeywords.push(keyword);
        chrome.storage.local.set({
          feedKeywords: data.feedKeywords,
          feedKeywordFilterEnabled: true
        });
      }
    );
  });
  var writes = Promise.resolve();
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
})();
