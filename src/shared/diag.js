// Show actual page counts. A zero alone is not evidence of a broken filter.
/**
 * @typedef {Object} DiagPayload
 * @property {string} pageType  "feed" | "profile" | "jobs" | "network" | "other"
 * @property {boolean} paused
 * @property {{promoted:number, suggested:number, recommended:number, nonConnection:number, poll:number, celebration:number, keywordFiltered:number, tooOld:number}} feed
 * @property {{noise:number, analytics:number}} profile
 * @property {{flagged:number}} jobs
 */

/**
 * @typedef {Object} DiagItem
 * @property {string} label
 * @property {number} n
 * @property {"ok" | "userError"} severity
 */

/**
 * @param {DiagPayload} diag
 * @param {Object} settings
 * @returns {DiagItem[]}
 */
export function relevantCountsFor(diag, settings) {
  const items = [];
  const paused = !!diag.paused;

  function push(label, n, enabled) {
    if (enabled && (n > 0 || !paused)) items.push({ label, n, severity: "ok" });
  }

  if (diag.pageType === "feed") {
    push("Ads", diag.feed.promoted, !!settings.hidePromoted);
    push("Suggested", diag.feed.suggested, !!settings.hideSuggested);
    push("Recommended", diag.feed.recommended, !!settings.hideRecommended);
    push("Strangers", diag.feed.nonConnection, !!settings.hideNonConnections);
    push("Polls", diag.feed.poll, !!settings.hidePolls);
    push("Celebrations", diag.feed.celebration, !!settings.hideCelebrations);
    // Keywords gets special handling: if the user is on regex mode and one
    // or more of their keywords doesn't compile, that's why the count is 0
    // — point at the user's input instead of falsely accusing LinkedIn.
    const invalidKw = diag.invalidKeywords || 0;
    if (settings.feedKeywordFilterEnabled) {
      if (diag.feed.keywordFiltered > 0) {
        items.push({ label: "Keywords", n: diag.feed.keywordFiltered, severity: "ok" });
      } else if (invalidKw > 0 && !paused) {
        items.push({ label: "Invalid regex", n: invalidKw, severity: "userError" });
      } else if (!paused) {
        items.push({ label: "Keywords", n: 0, severity: "ok" });
      }
    }
    push("Too old", diag.feed.tooOld, (settings.postAgeLimit || 0) > 0);
    // Same label as the toggle in popup.js ("Hide suggestions & ads")
    // so the chip and the setting line up visually. Covers feed-page
    // sidebar widgets (News / puzzles / ads) here, profile-page widgets
    // (Suggested for you / People you may know / ads) on the profile branch.
    push("Suggestions & ads", diag.profile.noise, !!settings.hideProfileSuggestions);
  } else if (diag.pageType === "profile") {
    push("Analytics", diag.profile.analytics, !!settings.hideProfileAnalytics);
    push("Suggestions & ads", diag.profile.noise, !!settings.hideProfileSuggestions);
  } else if (diag.pageType === "jobs") {
    // Jobs uses a multi-label `data-lj-reasons` so we can't cleanly attribute
    // a zero-count back to a specific toggle. Show the aggregate when there
    // is one; no warning logic.
    if (diag.jobs.flagged > 0) {
      items.push({ label: "Flagged jobs", n: diag.jobs.flagged, severity: "ok" });
    }
  } else if (diag.pageType === "network") {
    // Network page only uses hidePromoted (the game-promo CSS rule) but has
    // no marker count for it. Surface the same "noise" count under
    // hideProfileSuggestions as a proxy — same widget-marker mechanism.
    push("Suggestions & ads", diag.profile.noise, !!settings.hideProfileSuggestions);
  }

  return items;
}
