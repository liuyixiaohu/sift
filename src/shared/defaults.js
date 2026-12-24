// Sift — shared default settings (single source of truth)

export const SIFT_DEFAULTS = {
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
  postAgeLimit: 0, // 0 = off, days threshold: 1, 3, 7, 14, 30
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
  repostedRedFlag: true,
};

export const SIFT_STATS_DEFAULTS = {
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
    jobsScanned: 0,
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
    jobsScanned: 0,
  },
};
