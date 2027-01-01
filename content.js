(() => {
  // src/jobs/state.js
  var state = {
    // Settings (mirrors keys in src/shared/defaults.js, refreshed from chrome.storage).
    // siftPaused is mirrored from storage so labelCard etc. can short-circuit
    // without re-reading storage on every card evaluation.
    siftPaused: false,
    skippedCompanies: [],
    skippedTitleKeywords: [],
    sponsorCheckEnabled: true,
    unpaidCheckEnabled: true,
    autoSkipDetected: false,
    keepTitleKeywords: [],
    autoSkipAsk: false,
    autoSkippedCompanies: [],
    jobHintsEnabled: false,
    allowedLocations: [],
    allowRemoteAnywhere: true,
    repostedRedFlag: true,
    cardsDimmed: false,
    cardsHidden: false,
    // Cards already evaluated by filterJobCards (avoid re-scanning content-stable text).
    processedCards: /* @__PURE__ */ new WeakSet(),
    // Last detail-panel fingerprint observed by checkDetailPanel (skip duplicate work).
    lastDetailText: "",
    // jobKey → Set<reason>. Survives LinkedIn DOM replacements so badges can be restored.
    labeledJobs: /* @__PURE__ */ new Map(),
    // jobKey → Map<reason, explanation>. In-memory only (not persisted), feeds
    // the badge hover tooltip with the exact sentence that matched.
    reasonDetails: /* @__PURE__ */ new Map(),
    // Lower-cased company names already offered via the "Skip company?" toast
    // this page session (autoSkipAsk), so a scan doesn't re-ask per listing.
    autoSkipOffered: /* @__PURE__ */ new Set(),
    // Set when that toast was just shown, so the generic "Flagged:" toast for
    // the same click doesn't immediately replace it.
    autoSkipToastShown: false,
    // Auto-scan state.
    scannedCards: /* @__PURE__ */ new WeakSet(),
    scanning: false,
    scanAbort: false,
    // UI element references (set by createUI).
    ui: {},
    hasSeenIntro: false,
    panelPosition: null,
    // Stats batching — accumulates increments and flushes in one storage write.
    pendingStats: {},
    flushTimer: null,
    // Route detection.
    lastUrl: typeof location !== "undefined" ? location.href : "",
    // Jobs MutationObserver + debounce timers.
    filterTimer: null,
    detailTimer: null,
    badgeTimer: null,
    jobsObserver: null
  };
  function isSearchPage() {
    return /\/jobs\/search-results\//.test(location.href);
  }

  // src/shared/stats.js
  function submitStats(batch, pending) {
    if (!Object.keys(batch).length) return;
    chrome.runtime.sendMessage({ type: "SIFT_STATS", batch }, (saved) => {
      if (!chrome.runtime.lastError && saved) return;
      const current = pending();
      for (const [key, count] of Object.entries(batch)) {
        current[key] = (current[key] || 0) + count;
      }
    });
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

  // src/jobs/storage.js
  var _defaults = SIFT_DEFAULTS;
  function jobsSettingDefaults() {
    return {
      siftPaused: _defaults.siftPaused ?? false,
      skippedCompanies: _defaults.skippedCompanies || [],
      skippedTitleKeywords: _defaults.skippedTitleKeywords || [],
      keepTitleKeywords: _defaults.keepTitleKeywords || [],
      sponsorCheckEnabled: _defaults.sponsorCheckEnabled ?? true,
      unpaidCheckEnabled: _defaults.unpaidCheckEnabled ?? true,
      autoSkipDetected: _defaults.autoSkipDetected ?? false,
      autoSkipAsk: _defaults.autoSkipAsk ?? false,
      autoSkippedCompanies: _defaults.autoSkippedCompanies || [],
      jobHintsEnabled: _defaults.jobHintsEnabled ?? false,
      allowedLocations: _defaults.allowedLocations || [],
      allowRemoteAnywhere: _defaults.allowRemoteAnywhere ?? true,
      repostedRedFlag: _defaults.repostedRedFlag ?? true,
      dimFiltered: _defaults.dimFiltered ?? false,
      hideFiltered: _defaults.hideFiltered ?? false
    };
  }
  function applyJobsSettings(data) {
    const active = !data.siftPaused;
    state.siftPaused = !!data.siftPaused;
    state.skippedCompanies = data.skippedCompanies;
    state.skippedTitleKeywords = data.skippedTitleKeywords;
    state.keepTitleKeywords = data.keepTitleKeywords;
    state.sponsorCheckEnabled = data.sponsorCheckEnabled;
    state.unpaidCheckEnabled = data.unpaidCheckEnabled;
    state.autoSkipDetected = active && data.autoSkipDetected;
    state.autoSkipAsk = !!data.autoSkipAsk;
    state.autoSkippedCompanies = data.autoSkippedCompanies;
    state.jobHintsEnabled = !!data.jobHintsEnabled;
    state.allowedLocations = data.allowedLocations;
    state.allowRemoteAnywhere = data.allowRemoteAnywhere !== false;
    state.repostedRedFlag = data.repostedRedFlag !== false;
    state.cardsDimmed = active && data.dimFiltered;
    state.cardsHidden = active && data.hideFiltered;
  }
  async function loadSettings() {
    const data = await chrome.storage.local.get({
      ...jobsSettingDefaults(),
      hasSeenIntro: false,
      panelPosition: null
    });
    applyJobsSettings(data);
    state.hasSeenIntro = data.hasSeenIntro;
    state.panelPosition = data.panelPosition;
  }
  function saveValue(key, value) {
    chrome.storage.local.set({ [key]: value });
  }
  function incrementStat(key, amount = 1) {
    state.pendingStats[key] = (state.pendingStats[key] || 0) + amount;
    if (!state.flushTimer) {
      state.flushTimer = setTimeout(flushStats, 500);
    }
  }
  function flushStats() {
    state.flushTimer = null;
    const batch = state.pendingStats;
    state.pendingStats = {};
    submitStats(batch, () => state.pendingStats);
  }

  // src/shared/lists.js
  function containsCi(list, item) {
    if (!list || typeof item !== "string") return false;
    const lower = item.toLowerCase();
    return list.some((x) => typeof x === "string" && x.toLowerCase() === lower);
  }
  function parseListInput(raw) {
    if (typeof raw !== "string") return [];
    return raw.split(/[,\n]+/).map((s) => s.trim()).filter(Boolean);
  }
  function addUnique(list, item) {
    if (containsCi(list, item)) return false;
    list.push(item);
    return true;
  }
  function removeCi(list, item) {
    if (!list || typeof item !== "string") return 0;
    const lower = item.toLowerCase();
    const before = list.length;
    for (let i = list.length - 1; i >= 0; i--) {
      if (typeof list[i] === "string" && list[i].toLowerCase() === lower) {
        list.splice(i, 1);
      }
    }
    return before - list.length;
  }
  function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  function matchesWholeWord(haystack, needle) {
    if (typeof haystack !== "string" || typeof needle !== "string") return false;
    if (haystack.length === 0 || needle.length === 0) return false;
    return new RegExp(`(?<!\\w)${escapeRegex(needle)}(?!\\w)`, "i").test(haystack);
  }
  function findWordMatch(text, list) {
    if (!list || list.length === 0) return null;
    if (typeof text !== "string" || text.length === 0) return null;
    for (const item of list) {
      if (matchesWholeWord(text, item)) return item;
    }
    return null;
  }

  // src/shared/matching.js
  function keywordsToRegex(keywords) {
    return new RegExp(keywords.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "i");
  }

  // src/jobs/hints.js
  var SNIPPET_RADIUS = 60;
  function snippetAround(text, index, length, radius = SNIPPET_RADIUS) {
    if (typeof text !== "string" || index < 0) return "";
    const start = Math.max(0, index - radius);
    const end = Math.min(text.length, index + length + radius);
    const body = text.slice(start, end).replace(/\s+/g, " ").trim();
    return (start > 0 ? "\u2026" : "") + body + (end < text.length ? "\u2026" : "");
  }
  function explainMatch(re, text) {
    if (typeof text !== "string" || !text) return null;
    const m = re.exec(text);
    if (!m) return null;
    return `Matched \u201C${m[0]}\u201D in: ${snippetAround(text, m.index, m[0].length)}`;
  }
  var YEAR = "20\\d{2}";
  var HINT_RULES = [
    {
      reason: "hintSummer",
      re: new RegExp(
        [
          `\\bsummer\\s+(?:${YEAR}\\s+)?(?:intern(?:ship)?s?|program|co-?op)\\b`,
          `\\b(?:intern(?:ship)?|co-?op)\\s*[-\u2013,(]?\\s*summer\\b`,
          `\\bsummer\\s+${YEAR}\\b`,
          `\\b(?:10|11|12)[-\\s]weeks?\\s+(?:paid\\s+)?(?:summer\\s+)?(?:internship|program)\\b`
        ].join("|"),
        "i"
      )
    },
    {
      reason: "hintFullTime",
      re: /\b40\+?\s*(?:hours|hrs)\s*(?:per|a|\/|each)?\s*week\b|\bfull[-\s]time\s+(?:summer\s+)?(?:internship|intern|co-?op)\b|\bfull[- ]time,?[ \t]+(?:(?:hybrid|on-?site|in-?person|remote)[ \t]+)?(?:position|role)\b/i,
      // "convert to a full-time position", "may lead to a full-time role after
      // graduation": that's about a job offer later, not this internship's hours.
      reject: (text, m) => /\bfull[- ]time,?[ \t]+(?:(?:hybrid|on-?site|in-?person|remote)[ \t]+)?(?:position|role)\b/i.test(
        m[0]
      ) && (/\b(?:convert\w*|conversion|lead\s+to|leading\s+to|transition\w*|offer|pathway|path\s+to|potential|opportunit\w+\s+for)\b[^.]{0,40}$/i.test(
        text.slice(Math.max(0, m.index - 60), m.index)
      ) || /^[^.]{0,30}\b(?:upon|after|following)\s+(?:graduation|completion)\b/i.test(
        text.slice(m.index + m[0].length, m.index + m[0].length + 50)
      ))
    },
    {
      reason: "hintUndergrad",
      re: /\b(?:pursuing|enrolled\s+in|working\s+towards?|candidate\s+for)\s+(?:a|an|your)?\s*(?:bachelor'?s|undergraduate|B\.?S\.?|B\.?A\.?)(?=[\s,.;)]|$)|\brising\s+(?:sophomore|junior|senior)s?\b|\bundergraduate\s+students?\s+only\b/i,
      // "pursuing a Bachelor's or Master's degree" is open to grad students.
      reject: (text, m) => /master|mba|graduate|ph\.?\s?d/i.test(
        text.slice(m.index + m[0].length, m.index + m[0].length + 60)
      )
    },
    {
      reason: "hintReturnToSchool",
      re: /\breturn(?:ing)?\s+to\s+(?:school|campus|(?:your|an?|their)\s+(?:academic\s+)?(?:program|studies|degree(?:\s+program)?))\b|\bcontinu(?:e|ing)\s+(?:your\s+|their\s+)?(?:studies|education|enrollment)\s+(?:after|following)\b/i
    },
    {
      reason: "hintPartTime",
      re: /\bpart[-\s]time\b|\b(?:[1-2]\d)(?:\s*(?:-|–|to)\s*[1-2]\d)?\s*(?:hours|hrs)\s*(?:per|a|\/|each)\s*week\b/i,
      // Benefits boilerplate: "available to full-time and part-time employees".
      reject: (text, m) => /^part[-\s]time$/i.test(m[0]) && (/\bfull[-\s]time\s*(?:and|or|&|\/)\s*$/i.test(
        text.slice(Math.max(0, m.index - 20), m.index)
      ) || /^\s+(?:\S+\s+)?(?:employees|workers|staff|team\s+members|associates|colleagues)\b/i.test(
        text.slice(m.index + m[0].length, m.index + m[0].length + 40)
      ))
    },
    {
      reason: "hintRemote",
      re: /\b(?:fully|100%)\s+remote\b|\bremote\s+(?:option|eligible|friendly|work|role|position|internship|during)\b|\bwork(?:ing)?\s+remotely\b|\bmay\s+be\s+(?:fully\s+)?remote\b/i,
      // Negation a few words before: "not open to remote work", "no remote option".
      reject: (text, m) => /\b(?:not|no|non|never|without|cannot|can't|isn't|aren't|won't)\b(?:[\s-]+\S+){0,3}[\s-]+$/i.test(
        text.slice(Math.max(0, m.index - 40), m.index)
      )
    },
    {
      reason: "hintSpring",
      re: new RegExp(`\\bspring\\s+(?:${YEAR}|semester|term|quarter|internship|co-?op)\\b`, "i"),
      // A graduation date, not a spring role: "expected Spring 2027 graduation",
      // "graduating in Spring 2027".
      reject: (text, m) => /^\s*(?:\S+\s+)?graduat/i.test(
        text.slice(m.index + m[0].length, m.index + m[0].length + 30)
      ) || /\bgraduat\w*\s+(?:\S+\s+){0,2}$/i.test(text.slice(Math.max(0, m.index - 40), m.index))
    }
  ];
  var HINT_REASONS = [...HINT_RULES.map((r) => r.reason), "hintTypeConflict"];
  function detectJobHints(text) {
    if (typeof text !== "string" || !text) return [];
    const out = [];
    for (const rule of HINT_RULES) {
      const re = new RegExp(rule.re.source, "gi");
      let m;
      while ((m = re.exec(text)) !== null) {
        if (!rule.reject || !rule.reject(text, m)) {
          out.push({
            reason: rule.reason,
            detail: `Matched \u201C${m[0]}\u201D in: ${snippetAround(text, m.index, m[0].length)}`
          });
          break;
        }
        if (m[0].length === 0) re.lastIndex++;
      }
    }
    return out;
  }

  // src/jobs/constants.js
  var NO_SPONSOR_KEYWORDS = [
    "does not sponsor",
    "do not sponsor",
    "not sponsor",
    "no sponsorship",
    "unable to sponsor",
    "will not sponsor",
    "cannot sponsor",
    "won't sponsor",
    "can't sponsor",
    "doesn't sponsor",
    "not able to sponsor",
    "without sponsorship",
    "sponsorship is not available",
    "not offer sponsorship",
    "not provide sponsorship",
    "sponsorship not available",
    "not eligible for sponsorship",
    "no visa sponsorship",
    "not offering sponsorship",
    "unable to provide sponsorship",
    "we are unable to sponsor",
    "we do not offer sponsorship",
    "without the need for sponsorship",
    "without requiring sponsorship"
  ];
  var NO_SPONSOR_RE = keywordsToRegex(NO_SPONSOR_KEYWORDS);
  var UNPAID_KEYWORDS = [
    "unpaid",
    "unpaid internship",
    "unpaid position",
    "no compensation",
    "without compensation",
    "uncompensated",
    "volunteer position",
    "volunteer opportunity",
    "volunteer role",
    "pro bono",
    "this is a volunteer"
  ];
  var UNPAID_RE = keywordsToRegex(UNPAID_KEYWORDS);
  var GOOD_MATCH_RE = /match the required qualifications well/i;
  var BADGE_DISPLAY = {
    reposted: "Reposted",
    applied: "Applied",
    noSponsor: "No Sponsor",
    skippedCompany: "Skipped Co.",
    skippedTitle: "Skipped Title",
    outsideArea: "Outside area",
    unpaid: "Unpaid",
    goodMatch: "Good Match",
    // Opt-in job-description hints (jobHintsEnabled). Never dim or hide.
    hintSummer: "Summer",
    hintFullTime: "Full-time",
    hintUndergrad: "Undergrad",
    hintReturnToSchool: "Return to school",
    hintPartTime: "Part-time",
    hintSpring: "Spring",
    hintRemote: "Remote option",
    hintTypeConflict: "Type unclear"
  };
  var BADGE_RED = "#D9797B";
  var BADGE_GREEN = "#5a8a6e";
  var BADGE_AMBER = "#B8893B";
  var BADGE_COLORS = {
    reposted: BADGE_RED,
    applied: BADGE_RED,
    noSponsor: BADGE_RED,
    skippedCompany: BADGE_RED,
    skippedTitle: BADGE_RED,
    outsideArea: BADGE_RED,
    unpaid: BADGE_RED,
    goodMatch: BADGE_GREEN,
    hintSummer: BADGE_AMBER,
    hintFullTime: BADGE_AMBER,
    hintUndergrad: BADGE_AMBER,
    hintReturnToSchool: BADGE_AMBER,
    hintPartTime: BADGE_GREEN,
    hintSpring: BADGE_GREEN,
    hintRemote: BADGE_GREEN,
    hintTypeConflict: BADGE_AMBER
  };
  var BADGE_TOOLTIP = {
    goodMatch: "Job match is high, review match details",
    reposted: "LinkedIn marks this listing as reposted",
    applied: "LinkedIn shows you already applied",
    noSponsor: "The job description mentions no visa sponsorship",
    unpaid: "The job description suggests the role is unpaid",
    skippedCompany: "Company is on your Skip Company list",
    skippedTitle: "Title matches one of your Skip Title keywords",
    outsideArea: "Listed location is outside your areas",
    hintSummer: "Job description mentions a summer internship",
    hintFullTime: "Job description mentions full-time or 40 hours a week",
    hintUndergrad: "Job description asks for current undergraduate students",
    hintReturnToSchool: "Job description asks you to return to school afterwards",
    hintPartTime: "Job description mentions part-time hours",
    hintSpring: "Job description mentions a spring term",
    hintRemote: "Job description mentions remote work",
    hintTypeConflict: "LinkedIn's job type and the job description disagree"
  };
  var NON_FILTERING_REASONS = /* @__PURE__ */ new Set(["goodMatch", ...HINT_REASONS]);
  function isFilteringReason(reason) {
    return !NON_FILTERING_REASONS.has(reason);
  }
  var BORDER_PRIORITY = [
    "noSponsor",
    "reposted",
    "skippedCompany",
    "skippedTitle",
    "outsideArea",
    "applied",
    "unpaid",
    "hintSummer",
    "hintFullTime",
    "hintUndergrad",
    "hintReturnToSchool",
    "hintTypeConflict",
    "goodMatch",
    "hintPartTime",
    "hintSpring",
    "hintRemote"
  ];
  function getBorderReason(reasons) {
    for (const r of BORDER_PRIORITY) {
      if (reasons.includes(r)) return r;
    }
    return reasons[0];
  }
  var SCAN_DELAY_MS = 1500;

  // src/jobs/location.js
  var WORKPLACE_TYPES = ["On-site", "Hybrid", "Remote"];
  var JOB_TYPES = ["Full-time", "Part-time", "Internship", "Contract", "Temporary"];
  var LOCATION_SHAPE = /\((?:On-site|Hybrid|Remote)\)\s*$|^Remote\b|,\s*[A-Z]{2}\b|\b(?:Area|Metropolitan|United States|County)\b|,\s*[A-Z][a-z]+/;
  function looksLikeLocation(line) {
    return typeof line === "string" && line.length > 0 && line.length < 120 && LOCATION_SHAPE.test(line);
  }
  function parseLocationLine(line) {
    if (typeof line !== "string") return { place: "", workplace: "" };
    const m = line.match(/^(.*?)\s*\((On-site|Hybrid|Remote)\)\s*$/);
    if (m) return { place: m[1].trim(), workplace: m[2] };
    if (/^Remote\b/i.test(line.trim())) return { place: line.trim(), workplace: "Remote" };
    return { place: line.trim(), workplace: "" };
  }
  function outsideAreaMatch(locationLine, allowedAreas, { allowRemote = true } = {}) {
    if (!Array.isArray(allowedAreas) || allowedAreas.length === 0) return "";
    if (!looksLikeLocation(locationLine)) return null;
    const { place, workplace } = parseLocationLine(locationLine);
    if (allowRemote && workplace === "Remote") return "";
    if (findWordMatch(place, allowedAreas)) return "";
    return locationLine.trim();
  }
  function pickJobChips(texts) {
    const wanted = /* @__PURE__ */ new Set([...WORKPLACE_TYPES, ...JOB_TYPES]);
    const out = [];
    for (const t of texts || []) {
      const s = typeof t === "string" ? t.trim() : "";
      if (wanted.has(s) && !out.includes(s)) out.push(s);
    }
    return out;
  }
  function jobTypeHint(chips, jdHints) {
    const type = (chips || []).find((c) => c === "Full-time" || c === "Part-time");
    if (!type) return null;
    const jdPart = jdHints.includes("hintPartTime");
    const jdFull = jdHints.includes("hintFullTime");
    if (type === "Full-time" && jdPart && !jdFull) {
      return {
        reason: "hintTypeConflict",
        detail: "LinkedIn lists this job as Full-time, but the description mentions part-time hours"
      };
    }
    if (type === "Part-time" && jdFull && !jdPart) {
      return {
        reason: "hintTypeConflict",
        detail: "LinkedIn lists this job as Part-time, but the description mentions full-time hours"
      };
    }
    if (type === "Full-time" && !jdFull && !jdPart) {
      return {
        reason: "hintFullTime",
        detail: "LinkedIn lists this job as Full-time; the description doesn't state hours"
      };
    }
    if (type === "Part-time" && !jdPart && !jdFull) {
      return {
        reason: "hintPartTime",
        detail: "LinkedIn lists this job as Part-time; the description doesn't state hours"
      };
    }
    return null;
  }

  // src/jobs/dom.js
  function getJobCards() {
    const dismissBtns = document.querySelectorAll('button[aria-label*="Dismiss"]');
    if (dismissBtns.length < 2) return [];
    const cards = [];
    const seen = /* @__PURE__ */ new WeakSet();
    dismissBtns.forEach((btn) => {
      let e = btn.parentElement;
      for (let i = 0; i < 12; i++) {
        if (!e || !e.parentElement) break;
        const parentDismissCount = e.parentElement.querySelectorAll(
          'button[aria-label*="Dismiss"]'
        ).length;
        if (parentDismissCount > 1) {
          if (!seen.has(e)) {
            seen.add(e);
            cards.push(e);
          }
          break;
        }
        e = e.parentElement;
      }
    });
    return cards;
  }
  function getVisibleEl(card) {
    if (getComputedStyle(card).display !== "contents") return card;
    for (const child of card.children) {
      const d = getComputedStyle(child).display;
      if (d !== "contents" && d !== "none") return child;
    }
    for (const child of card.children) {
      for (const gc of child.children) {
        const d = getComputedStyle(gc).display;
        if (d !== "contents" && d !== "none") return gc;
      }
    }
    return card;
  }
  function getLastVisibleEl(card) {
    if (getComputedStyle(card).display !== "contents") return card;
    const children = [...card.children];
    for (let i = children.length - 1; i >= 0; i--) {
      const d = getComputedStyle(children[i]).display;
      if (d !== "contents" && d !== "none") return children[i];
    }
    return getVisibleEl(card);
  }
  function getCardJobId(card) {
    const links = card.querySelectorAll("a");
    for (const link of links) {
      const viewMatch = link.href.match(/\/jobs\/view\/(\d+)/);
      if (viewMatch) return viewMatch[1];
      try {
        const u = new URL(link.href);
        const id = u.searchParams.get("currentJobId");
        if (id) return id;
      } catch {
      }
    }
    return null;
  }
  function getJobKey(card) {
    const id = getCardJobId(card);
    if (id) return "id:" + id;
    return [getJobTitle(card), getCompanyName(card), cardLocation(card)].join("|");
  }
  function cardLocation(card) {
    const lines = getCardTextLines(card);
    const index = lines.indexOf(getCompanyName(card));
    if (index < 0) return "";
    return (lines[index + 1] || "").replace(/\s*\((Remote|Hybrid|On-site)\)$/i, "").trim();
  }
  function titleFromDismissButton(card) {
    const btn = card.querySelector('button[aria-label*="Dismiss"]');
    if (!btn) return "";
    const m = (btn.getAttribute("aria-label") || "").match(/^Dismiss\s+(.+?)\s+job$/);
    return m ? m[1] : "";
  }
  function getJobTitle(card) {
    const fromDismiss = titleFromDismissButton(card);
    if (fromDismiss) return fromDismiss;
    const lines = getCardTextLines(card);
    return lines[1] || lines[0] || "";
  }
  function getCompanyName(card) {
    const lines = getCardTextLines(card);
    const title = titleFromDismissButton(card);
    if (title) {
      const idx = lines.lastIndexOf(title);
      if (idx >= 0 && idx + 1 < lines.length) return lines[idx + 1];
    }
    if (lines.length >= 3) {
      if (lines[0].includes("(Verified")) return lines[2] || "";
      return lines[1] || "";
    }
    return lines.length >= 2 ? lines[1] : "";
  }
  function getJobLocation(card) {
    const lines = getCardTextLines(card);
    const company = getCompanyName(card);
    if (!company) return "";
    const title = titleFromDismissButton(card);
    let idx = title ? lines.lastIndexOf(title) : -1;
    idx = idx >= 0 ? lines.indexOf(company, idx + 1) : lines.indexOf(company);
    return idx >= 0 && idx + 1 < lines.length ? lines[idx + 1] : "";
  }
  function getDetailHeaderTexts(panel = getDetailPanel()) {
    if (!panel) return [];
    const out = [];
    for (const node of panel.querySelectorAll("span, li, button, div, strong, p")) {
      if (node.matches("h2") || node.textContent.trim() === "About the job") break;
      if (node.children.length > 0 || node.closest("#lj-filter-panel, .lj-badges")) continue;
      const t = node.textContent.trim();
      if (t && t.length <= 20) out.push(t);
    }
    return out;
  }
  var BADGE_TEXTS = new Set(Object.values(BADGE_DISPLAY));
  var cardTextLinesCache = /* @__PURE__ */ new WeakMap();
  function clearCardTextCache() {
    cardTextLinesCache = /* @__PURE__ */ new WeakMap();
  }
  function getCardTextLines(card) {
    if (cardTextLinesCache.has(card)) return cardTextLinesCache.get(card);
    const lines = card.innerText.split("\n").map((l) => l.trim()).filter((l) => l && l !== "\xB7" && !BADGE_TEXTS.has(l));
    cardTextLinesCache.set(card, lines);
    return lines;
  }
  function cardHasRepostedText(card) {
    for (const el2 of card.querySelectorAll("strong, span, li, time, p")) {
      if (el2.children.length > 0 || el2.closest(".lj-badges")) continue;
      if (/^reposted(?:\s|$)/i.test(el2.textContent.trim())) return true;
    }
    return false;
  }
  function cardHasAppliedText(card) {
    for (const el2 of card.querySelectorAll("span, li, time, p")) {
      if (el2.children.length === 0 && el2.textContent.trim() === "Applied" && !el2.closest(".lj-badges")) {
        return true;
      }
    }
    return false;
  }
  function findTitleLink(panel) {
    const direct = [...panel.querySelectorAll('a[href*="/jobs/view/"]')].find(
      (a) => a.textContent.trim()
    );
    if (direct) return direct;
    const links = panel.querySelectorAll('a, [role="link"], h1');
    if (!links.length) return null;
    const titles = new Set(
      [...document.querySelectorAll('button[aria-label^="Dismiss "][aria-label$=" job"]')].map(
        (btn) => btn.getAttribute("aria-label").slice(8, -4)
      )
    );
    return [...links].find((link) => titles.has(link.textContent.trim()));
  }
  function getDetailPanel() {
    const panel = document.querySelector(".jobs-details") || document.querySelector("main article") || document.querySelector('main [class*="job-details"]');
    if (panel && findTitleLink(panel)) return panel;
    for (const heading of document.querySelectorAll('h2, [role="heading"]')) {
      if (heading.textContent.trim() !== "About the job") continue;
      for (let el2 = heading.parentElement; el2 && el2 !== document.body; el2 = el2.parentElement) {
        if (el2.querySelector('button[aria-label^="Dismiss "][aria-label$=" job"]')) break;
        if (findTitleLink(el2)) return el2;
      }
    }
    return panel;
  }
  function jobIdFromLink(link) {
    if (!link?.href) return null;
    const viewMatch = link.href.match(/\/jobs\/view\/(\d+)/);
    if (viewMatch) return viewMatch[1];
    try {
      return new URL(link.href, location.href).searchParams.get("currentJobId");
    } catch {
      return null;
    }
  }
  function readDetail() {
    const panel = getDetailPanel();
    const link = panel && findTitleLink(panel);
    const id = jobIdFromLink(link);
    const title = link?.textContent.trim() || "";
    const text = panel ? getDetailText() : "";
    const fingerprint = [id, title, text.trim().slice(0, 200)].filter(Boolean).join("|");
    return { panel, id, title, text, fingerprint };
  }
  function detailMatchesCard(card, detail = readDetail()) {
    const cardId = getCardJobId(card);
    const { panel, id: detailId } = detail;
    if (cardId && detailId) return cardId === detailId;
    const detailTitle = detail.title.toLowerCase();
    const cardTitle = getJobTitle(card).toLowerCase();
    if (!detailTitle || detailTitle !== cardTitle) return false;
    const matches = getJobCards().filter((item) => getJobTitle(item).toLowerCase() === cardTitle);
    if (matches.length < 2) return true;
    const header = (panel.innerText || "").split("About the job")[0].slice(0, 500);
    const located = matches.filter((item) => {
      const place = cardLocation(item);
      return place && header.split("\n").some((line) => line.split(/[·•]/)[0].trim() === place);
    });
    return located.length === 1 && located[0] === card;
  }
  function detailPanelHasReposted(detail = getDetailPanel()) {
    if (!detail) return false;
    const header = (detail.innerText || "").split("About the job")[0].slice(0, 500);
    if (/[·•]\s*reposted\s+\d+\s+\w+\s+ago\b/i.test(header)) return true;
    for (const node of detail.querySelectorAll("strong, span, time, p, h2")) {
      if (node.matches("h2") && node.textContent.trim() === "About the job") break;
      if (node.closest("#lj-filter-panel, .lj-badges")) continue;
      const t = node.textContent.trim();
      if (t.length < 300 && /(?:^|[·•]\s*)reposted\s+\d+\s+\w+\s+ago\b/i.test(t)) return true;
      if (!node.children.length && /^reposted$/i.test(t)) return true;
    }
    return false;
  }
  function getDetailText() {
    const headings = document.querySelectorAll("h2");
    for (const h of headings) {
      if (h.textContent.includes("About the job")) {
        const wrapper = h.parentElement;
        let text = "";
        let sibling = wrapper?.nextElementSibling;
        let sibCount = 0;
        const MAX_SIBLINGS = 15;
        while (sibling && sibCount < MAX_SIBLINGS) {
          text += " " + sibling.textContent;
          sibling = sibling.nextElementSibling;
          sibCount++;
          if (sibling && sibling.querySelector && sibling.querySelector("h2")) break;
        }
        if (text.length > 0) return text;
      }
    }
    const article = document.querySelector("article");
    return article ? article.textContent : "";
  }
  function detailHasNoSponsorship(text) {
    return NO_SPONSOR_RE.test(text);
  }
  function detailHasUnpaid(text) {
    return UNPAID_RE.test(text);
  }
  function detailHasGoodMatch() {
    const ps = document.querySelectorAll("main p, article p");
    for (const p of ps) {
      if (p.children.length > 0) continue;
      const t = p.textContent;
      if (t.length < 30) continue;
      if (GOOD_MATCH_RE.test(t)) return true;
    }
    return false;
  }

  // src/jobs/cache.js
  var CACHE_KEY = "siftJobCache";
  var CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1e3;
  var CACHE_MAX_ENTRIES = 2e3;
  var PERSIST_DEBOUNCE_MS = 500;
  var cache = /* @__PURE__ */ new Map();
  var cacheLoaded = false;
  var cacheDirty = false;
  var saveTimer = null;
  function normalizeReasons(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = /* @__PURE__ */ new Set();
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
  async function loadCache() {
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
  function hasCachedScan(jobId) {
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
  function getCachedReasons(jobId) {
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
  function putCachedReasons(jobId, reasons) {
    if (!jobId) return;
    const id = String(jobId);
    cache.set(id, { reasons: normalizeReasons(reasons), ts: Date.now() });
    pruneToMaxEntries();
    schedulePersist();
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
  async function persistNow() {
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

  // src/jobs/labels.js
  function skippedCompanyMatch(card) {
    const name = getCompanyName(card);
    if (!name) return null;
    return findWordMatch(name, state.skippedCompanies) || "";
  }
  function skippedTitleMatch(card) {
    if (state.skippedTitleKeywords.length === 0) return "";
    const title = getJobTitle(card);
    if (!title) return null;
    const hit = findWordMatch(title, state.skippedTitleKeywords);
    if (!hit) return "";
    if (findWordMatch(title, state.keepTitleKeywords)) return "";
    return hit;
  }
  function outsideAreaForCard(card) {
    if (state.allowedLocations.length === 0) return "";
    return outsideAreaMatch(getJobLocation(card), state.allowedLocations, {
      allowRemote: state.allowRemoteAnywhere
    });
  }
  function rememberDetail(card, reason, detail) {
    if (!detail) return;
    const key = getJobKey(card);
    if (!key) return;
    if (!state.reasonDetails.has(key)) state.reasonDetails.set(key, /* @__PURE__ */ new Map());
    state.reasonDetails.get(key).set(reason, detail);
  }
  function explainReason(card, reason) {
    try {
      if (reason === "skippedTitle") {
        const hit = skippedTitleMatch(card);
        if (hit) return `Title matches your Skip Title keyword \u201C${hit}\u201D`;
      } else if (reason === "skippedCompany") {
        const hit = skippedCompanyMatch(card);
        if (hit) {
          const auto = containsCi(state.autoSkippedCompanies, hit) ? " (added automatically after a No Sponsor or Unpaid flag)" : "";
          return `Company matches \u201C${hit}\u201D on your Skip Company list${auto}`;
        }
      } else if (reason === "outsideArea") {
        const hit = outsideAreaForCard(card);
        if (hit) return `Listed as \u201C${hit}\u201D, which isn't in your areas`;
      } else {
        const key = getJobKey(card);
        const detail = key && state.reasonDetails.get(key)?.get(reason);
        if (detail) return detail;
      }
    } catch {
    }
    return BADGE_TOOLTIP[reason] || "";
  }
  function isHint(reason) {
    return HINT_REASONS.includes(reason);
  }
  var BADGE_NEUTRAL = "#8A8F98";
  function isRedFlag(reason) {
    if (reason === "reposted" && !state.repostedRedFlag) return false;
    return isFilteringReason(reason);
  }
  function drawnKey(reasons) {
    return reasons.join(",") + (state.repostedRedFlag ? "" : "|reposted-neutral");
  }
  function badgeColor(reason) {
    if (reason === "reposted" && !state.repostedRedFlag) return BADGE_NEUTRAL;
    return BADGE_COLORS[reason] || BADGE_RED;
  }
  function borderReasonFor(reasons) {
    const red = reasons.filter(isRedFlag);
    if (red.length) return getBorderReason(red);
    const rest = reasons.filter((r) => r !== "reposted");
    return rest.length ? getBorderReason(rest) : reasons[0];
  }
  function visibleReasons(reasons) {
    return state.jobHintsEnabled ? reasons : reasons.filter((r) => !isHint(r));
  }
  function labelCard(card, reason, detail) {
    if (state.siftPaused) return false;
    rememberDetail(card, reason, detail);
    const existing = card.dataset.ljReasons ? card.dataset.ljReasons.split(",") : [];
    if (existing.includes(reason)) {
      if (detail) applyBadges(card);
      return false;
    }
    existing.push(reason);
    card.dataset.ljReasons = existing.join(",");
    card.dataset.ljFiltered = getBorderReason(existing);
    const key = getJobKey(card);
    if (key) {
      if (!state.labeledJobs.has(key)) state.labeledJobs.set(key, /* @__PURE__ */ new Set());
      state.labeledJobs.get(key).add(reason);
    }
    const jobId = getCardJobId(card);
    if (jobId) putCachedReasons(jobId, existing);
    applyBadges(card);
    if (!isHint(reason)) incrementStat("jobsFlagged");
    return true;
  }
  function unlabelCard(card, reason) {
    if (!card.dataset.ljReasons) return false;
    const reasons = card.dataset.ljReasons.split(",");
    const idx = reasons.indexOf(reason);
    if (idx === -1) return false;
    reasons.splice(idx, 1);
    const key = getJobKey(card);
    if (key && state.labeledJobs.has(key)) state.labeledJobs.get(key).delete(reason);
    const jobId = getCardJobId(card);
    if (jobId) putCachedReasons(jobId, reasons);
    if (reasons.length === 0) {
      delete card.dataset.ljReasons;
      delete card.dataset.ljFiltered;
      if (key) state.labeledJobs.delete(key);
      clearBadges(card);
    } else {
      card.dataset.ljReasons = reasons.join(",");
      card.dataset.ljFiltered = getBorderReason(reasons);
      applyBadges(card);
    }
    return true;
  }
  function clearBadges(card) {
    const target = getVisibleEl(card);
    const badgeTarget = getLastVisibleEl(card);
    target.classList.remove("lj-card-hidden", "lj-card-dimmed");
    card.querySelectorAll(".lj-badges").forEach((b) => b.remove());
    for (const el2 of [target, badgeTarget]) {
      el2.classList.remove("lj-card-marked");
      el2.style.removeProperty("--lj-border");
    }
  }
  function applyBadges(card) {
    const allReasons = card.dataset.ljReasons ? card.dataset.ljReasons.split(",") : [];
    if (allReasons.length === 0 || state.siftPaused) return;
    const reasons = visibleReasons(allReasons);
    if (reasons.length === 0) {
      clearBadges(card);
      delete card.dataset.ljFiltered;
      return;
    }
    card.dataset.ljFiltered = getBorderReason(reasons);
    const target = getVisibleEl(card);
    const badgeTarget = getLastVisibleEl(card);
    const drawn = drawnKey(reasons);
    const existing = badgeTarget.querySelector(".lj-badges");
    if (existing && existing.dataset.r === drawn) {
      existing.querySelectorAll(".lj-badge").forEach((badge) => {
        const tip = explainReason(card, badge.dataset.reason);
        if (tip) badge.title = tip;
      });
      updateVisibility(target, reasons);
      return;
    }
    clearBadges(card);
    const borderReason = borderReasonFor(reasons);
    const borderColor = badgeColor(borderReason);
    for (const el2 of [target, badgeTarget]) {
      el2.classList.add("lj-card-marked");
      el2.style.setProperty("--lj-border", borderColor);
    }
    const container = document.createElement("div");
    container.className = "lj-badges";
    container.dataset.r = drawn;
    reasons.forEach((reason) => {
      const badge = document.createElement("span");
      badge.className = "lj-badge";
      badge.dataset.reason = reason;
      badge.textContent = BADGE_DISPLAY[reason] || reason;
      badge.style.background = badgeColor(reason);
      const tip = explainReason(card, reason);
      if (tip) badge.title = tip;
      container.appendChild(badge);
    });
    badgeTarget.appendChild(container);
    updateVisibility(target, reasons);
  }
  function updateVisibility(target, reasons) {
    const filterable = reasons.some(isRedFlag);
    target.classList.toggle("lj-card-hidden", filterable && state.cardsHidden);
    target.classList.toggle("lj-card-dimmed", filterable && !state.cardsHidden && state.cardsDimmed);
  }
  function syncCardDisplay() {
    document.querySelectorAll("[data-lj-reasons]").forEach((card) => {
      if (state.siftPaused) {
        clearBadges(card);
        delete card.dataset.ljFiltered;
      } else {
        applyBadges(card);
      }
    });
  }
  function refreshBadges() {
    if (state.siftPaused) return;
    clearCardTextCache();
    document.querySelectorAll("[data-lj-reasons]").forEach((card) => {
      const badgeTarget = getLastVisibleEl(card);
      const existing = badgeTarget.querySelector(".lj-badges");
      if (!existing || existing.dataset.r !== drawnKey(visibleReasons(card.dataset.ljReasons.split(",")))) {
        applyBadges(card);
      }
    });
    getJobCards().forEach((card) => {
      if (card.dataset.ljReasons) return;
      const key = getJobKey(card);
      let arr = null;
      const inMemory = state.labeledJobs.get(key);
      if (inMemory && inMemory.size > 0) {
        arr = [...inMemory];
      } else {
        const jobId = getCardJobId(card);
        const cached = jobId ? getCachedReasons(jobId) : null;
        if (cached && cached.length > 0) {
          arr = [...cached];
          if (key) state.labeledJobs.set(key, new Set(arr));
        }
      }
      if (!arr || arr.length === 0) return;
      card.dataset.ljReasons = arr.join(",");
      card.dataset.ljFiltered = getBorderReason(arr);
      applyBadges(card);
      state.processedCards.add(card);
    });
  }
  function filterJobCards() {
    clearCardTextCache();
    const cards = getJobCards();
    cards.forEach((card) => {
      if (!card.dataset.ljReasons?.includes("applied") && cardHasAppliedText(card)) {
        labelCard(card, "applied");
      }
      syncSkipReason(card, "skippedCompany", skippedCompanyMatch(card));
      syncSkipReason(card, "skippedTitle", skippedTitleMatch(card));
      syncSkipReason(card, "outsideArea", outsideAreaForCard(card));
      if (state.processedCards.has(card)) return;
      state.processedCards.add(card);
      if (cardHasRepostedText(card)) labelCard(card, "reposted");
    });
  }
  function refilterAll() {
    clearCardTextCache();
    const cards = getJobCards();
    cards.forEach((card) => {
      syncSkipReason(card, "skippedCompany", skippedCompanyMatch(card));
      syncSkipReason(card, "skippedTitle", skippedTitleMatch(card));
      syncSkipReason(card, "outsideArea", outsideAreaForCard(card));
    });
  }
  function syncSkipReason(card, reason, match) {
    if (state.siftPaused || match === null) return;
    const has = !!card.dataset.ljReasons?.split(",").includes(reason);
    if (match && !has) labelCard(card, reason);
    else if (!match && has) unlabelCard(card, reason);
  }
  function autoSkipCompany(card, triggerReason, { renderLists: renderLists2, showToast: showToast2 }) {
    const name = getCompanyName(card);
    if (!name) return;
    if (containsCi(state.skippedCompanies, name)) return;
    const label = BADGE_DISPLAY[triggerReason] || triggerReason;
    if (state.autoSkipAsk) {
      const lower = name.toLowerCase();
      if (state.scanning || state.autoSkipOffered.has(lower)) return;
      state.autoSkipOffered.add(lower);
      state.autoSkipToastShown = true;
      showToast2(name + " flagged " + label, {
        action: {
          label: "Skip company",
          onClick: () => commitAutoSkip(name, label, { renderLists: renderLists2, showToast: showToast2 })
        }
      });
      return;
    }
    commitAutoSkip(name, label, { renderLists: renderLists2, showToast: showToast2 });
  }
  function commitAutoSkip(name, label, { renderLists: renderLists2, showToast: showToast2 }) {
    if (!addUnique(state.skippedCompanies, name)) return;
    saveValue("skippedCompanies", state.skippedCompanies);
    if (addUnique(state.autoSkippedCompanies, name)) {
      saveValue("autoSkippedCompanies", state.autoSkippedCompanies);
    }
    renderLists2();
    refilterAll();
    showToast2("Auto-skipped: " + name + " (" + label + ")");
  }

  // src/jobs/toast.js
  var TOAST_ID = "lj-toast";
  var TOAST_VISIBLE_MS = 2e3;
  var TOAST_UNDO_VISIBLE_MS = 5e3;
  var TOAST_FADE_MS = 300;
  function showToast(message, options = {}) {
    const existing = document.getElementById(TOAST_ID);
    if (existing) existing.remove();
    const toast = document.createElement("div");
    toast.id = TOAST_ID;
    Object.assign(toast.style, {
      position: "fixed",
      bottom: "30px",
      left: "50%",
      transform: "translateX(-50%)",
      background: "#1F2328",
      color: "#FAF7F2",
      padding: "10px 24px",
      borderRadius: "8px",
      fontFamily: "'EB Garamond',Garamond,serif",
      fontSize: "14px",
      fontWeight: "600",
      zIndex: "99999",
      boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
      transition: "opacity 0.3s",
      display: "flex",
      alignItems: "center",
      gap: "12px"
    });
    const messageEl = document.createElement("span");
    messageEl.textContent = message;
    toast.appendChild(messageEl);
    let timer;
    const dismiss = () => {
      clearTimeout(timer);
      toast.style.opacity = "0";
      setTimeout(() => toast.remove(), TOAST_FADE_MS);
    };
    const action = typeof options.undo === "function" ? { label: "Undo", onClick: options.undo } : options.action && typeof options.action.onClick === "function" ? options.action : null;
    if (action) {
      const undoBtn = document.createElement("button");
      undoBtn.textContent = action.label;
      Object.assign(undoBtn.style, {
        background: "none",
        border: "1px solid rgba(250, 247, 242, 0.5)",
        color: "#FAF7F2",
        cursor: "pointer",
        fontFamily: "'EB Garamond',Garamond,serif",
        fontSize: "13px",
        fontWeight: "600",
        padding: "2px 10px",
        borderRadius: "4px"
      });
      undoBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        try {
          action.onClick();
          dismiss();
        } catch (err) {
          console.error("[Sift] Toast undo callback threw:", err);
          dismiss();
          setTimeout(() => {
            showToast(
              action.label === "Undo" ? "Undo failed \u2014 your skip list may be out of sync" : "That didn't work \u2014 your skip list may be out of sync"
            );
          }, 0);
        }
      });
      toast.appendChild(undoBtn);
    }
    document.body.appendChild(toast);
    const visibleMs = action ? TOAST_UNDO_VISIBLE_MS : TOAST_VISIBLE_MS;
    timer = setTimeout(dismiss, visibleMs);
  }

  // src/jobs/active.js
  function getActiveCard(detail = readDetail()) {
    clearCardTextCache();
    const cards = getJobCards();
    if (cards.length === 0) return null;
    const detailJobId = detail.id;
    if (detailJobId) {
      for (const card of cards) {
        if (getCardJobId(card) === detailJobId) return card;
      }
    }
    const title = detail.title.toLowerCase();
    if (title) {
      return cards.find(
        (card) => getJobTitle(card).toLowerCase() === title && detailMatchesCard(card, detail)
      ) || null;
    }
    const urlMatch = location.href.match(/currentJobId=(\d+)/);
    if (urlMatch) {
      const jobId = urlMatch[1];
      for (const card of cards) {
        if (getCardJobId(card) === jobId) return card;
      }
    }
    return null;
  }
  function clickCard(card) {
    if (!card) return;
    const target = pickClickTarget(card);
    if (!target) return;
    target.click();
    target.focus();
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        bubbles: true,
        cancelable: true
      })
    );
    target.dispatchEvent(
      new KeyboardEvent("keyup", {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        bubbles: true,
        cancelable: true
      })
    );
  }
  function pickClickTarget(card) {
    if (!card) return null;
    for (const link of card.querySelectorAll("a")) {
      if (isJobPermalink(link)) return link;
    }
    const roleBtn = card.querySelector('div[role="button"]');
    if (roleBtn && !isHelpLabel(roleBtn.getAttribute("aria-label"))) return roleBtn;
    const visible = getVisibleEl(card);
    return visible !== card ? visible : card;
  }
  function isJobPermalink(link) {
    if (!link || !link.href) return false;
    let url;
    try {
      url = new URL(link.href, "https://www.linkedin.com");
    } catch {
      return false;
    }
    if (url.hostname && url.hostname !== "www.linkedin.com" && url.hostname !== "linkedin.com") {
      return false;
    }
    const path = url.pathname || "";
    if (/^\/(help|learning|redir|licensing|legal)\b/i.test(path)) return false;
    if (/\/jobs\/view\/\d+/.test(path)) return true;
    if (url.searchParams.get("currentJobId")) return true;
    return false;
  }
  function isHelpLabel(label) {
    if (!label) return false;
    return /help|learn more|how (ai|this|it) works/i.test(label);
  }
  function checkDetailForCard(card, { renderLists: renderLists2 }, detail = readDetail()) {
    if (!detailMatchesCard(card, detail)) return false;
    let labeled = false;
    if (detailPanelHasReposted(detail.panel)) {
      labeled = labelCard(card, "reposted") || labeled;
    }
    if (state.sponsorCheckEnabled && detailHasNoSponsorship(detail.text)) {
      labeled = labelCard(card, "noSponsor", explainMatch(NO_SPONSOR_RE, detail.text)) || labeled;
      if (state.autoSkipDetected) autoSkipCompany(card, "noSponsor", { renderLists: renderLists2, showToast });
    }
    if (state.unpaidCheckEnabled && detailHasUnpaid(detail.text)) {
      labeled = labelCard(card, "unpaid", explainMatch(UNPAID_RE, detail.text)) || labeled;
      if (state.autoSkipDetected) autoSkipCompany(card, "unpaid", { renderLists: renderLists2, showToast });
    }
    if (detailHasGoodMatch()) {
      labeled = labelCard(card, "goodMatch") || labeled;
    }
    if (state.jobHintsEnabled) {
      const hints = detectJobHints(detail.text);
      const typeHint = jobTypeHint(
        pickJobChips(getDetailHeaderTexts(detail.panel)),
        hints.map((h) => h.reason)
      );
      if (typeHint && !hints.some((h) => h.reason === typeHint.reason)) hints.push(typeHint);
      for (const hint of hints) {
        labeled = labelCard(card, hint.reason, hint.detail) || labeled;
      }
    }
    return labeled;
  }
  function checkDetailPanel({ renderLists: renderLists2 }) {
    const detail = readDetail();
    const { fingerprint } = detail;
    if (!fingerprint) return;
    const activeCard = getActiveCard(detail);
    if (!activeCard) return;
    if (fingerprint !== state.lastDetailText) {
      state.lastDetailText = fingerprint;
      const labeled = checkDetailForCard(activeCard, { renderLists: renderLists2 }, detail);
      const asked = state.autoSkipToastShown;
      state.autoSkipToastShown = false;
      if (labeled && !state.scanning && !asked) {
        const reasons2 = (activeCard.dataset.ljReasons || "").split(",");
        showToast("Flagged: " + reasons2.map((r) => BADGE_DISPLAY[r] || r).join(", "));
      }
      return;
    }
    const reasons = (activeCard.dataset.ljReasons || "").split(",");
    if (!reasons.includes("goodMatch") && detailHasGoodMatch() && detailMatchesCard(activeCard, detail)) {
      labelCard(activeCard, "goodMatch");
      if (!state.scanning) showToast("Flagged: " + BADGE_DISPLAY.goodMatch);
    }
  }

  // src/jobs/scan.js
  var DETAIL_LOAD_WAIT_MS = 5e3;
  var POST_LOAD_SETTLE_MS = 500;
  var POST_SCAN_REFRESH_MS = 500;
  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }
  function waitForDetailChange(card, oldFingerprint, timeoutMs = DETAIL_LOAD_WAIT_MS) {
    return new Promise((resolve) => {
      const detailContainer = document.querySelector("main") || document.body;
      let settled = false;
      function settle() {
        if (settled) return;
        settled = true;
        observer.disconnect();
        clearTimeout(timeout);
        resolve();
      }
      function check() {
        const detail = readDetail();
        if (detail.fingerprint && detail.fingerprint !== oldFingerprint && detailMatchesCard(card, detail))
          settle();
      }
      const observer = new MutationObserver(check);
      observer.observe(detailContainer, { childList: true, subtree: true, characterData: true });
      const timeout = setTimeout(settle, timeoutMs);
      check();
    });
  }
  var incomplete = /* @__PURE__ */ new WeakSet();
  function needsScan(card) {
    if (state.scannedCards.has(card)) return false;
    if (card.dataset.ljReasons && card.dataset.ljReasons.split(",").some(isRedFlag)) {
      return false;
    }
    const jobId = getCardJobId(card);
    if (jobId && hasCachedScan(jobId)) return false;
    if (incomplete.has(card)) return true;
    return true;
  }
  async function autoScanCards({ renderLists: renderLists2 }) {
    if (state.siftPaused) {
      showToast("Resume Sift to scan jobs");
      return;
    }
    if (state.scanning) {
      state.scanAbort = true;
      return;
    }
    let checked = 0;
    state.scanning = true;
    state.scanAbort = false;
    try {
      const cards = getJobCards();
      const toScan = cards.filter(needsScan);
      const total = toScan.length;
      updateScanButton("Scanning 0/" + total + "...", 0);
      for (let i = 0; i < toScan.length; i++) {
        if (state.scanAbort) break;
        const card = toScan[i];
        if (!needsScan(card)) continue;
        updateScanButton("Scanning " + (i + 1) + "/" + total + "...", (i + 1) / total * 100);
        const oldFp = readDetail().fingerprint;
        incomplete.add(card);
        clickCard(card);
        await waitForDetailChange(card, oldFp);
        await sleep(POST_LOAD_SETTLE_MS);
        if (state.scanAbort) break;
        const detail = readDetail();
        if (detailMatchesCard(card, detail)) {
          checkDetailForCard(card, { renderLists: renderLists2 }, detail);
          incomplete.delete(card);
          state.scannedCards.add(card);
          checked++;
          const jobId = getCardJobId(card);
          if (jobId && !hasCachedScan(jobId)) {
            putCachedReasons(jobId, []);
          }
        }
        if (i < toScan.length - 1 && !state.scanAbort) {
          await sleep(SCAN_DELAY_MS);
        }
      }
    } catch (err) {
      console.error("[Sift] Scan error:", err);
      showToast("Scan error: " + err.message);
    }
    state.scanning = false;
    state.scanAbort = false;
    setTimeout(refreshBadges, POST_SCAN_REFRESH_MS);
    showScanDone(getJobCards());
    if (checked) incrementStat("jobsScanned", checked);
  }
  function updateScanButton(text, progress) {
    const btn = state.ui.scanBtn;
    if (!btn) return;
    btn.classList.remove("scan-done");
    if (state.scanning && !state.scanAbort) {
      btn.textContent = text || "Stop Scan";
      btn.classList.add("scanning");
      let bar = btn.querySelector(".lj-scan-progress");
      if (!bar) {
        bar = document.createElement("div");
        bar.className = "lj-scan-progress";
        btn.appendChild(bar);
      }
      bar.style.width = (progress || 0) + "%";
    } else {
      btn.textContent = "Scan Jobs";
      btn.classList.remove("scanning");
      const bar = btn.querySelector(".lj-scan-progress");
      if (bar) bar.remove();
    }
  }
  function showScanDone(cards) {
    const btn = state.ui.scanBtn;
    if (!btn) return;
    const unchecked = cards.filter(needsScan).length;
    if (!cards.length || unchecked) {
      updateScanButton();
      if (unchecked) btn.textContent = `Retry scan \u2014 ${unchecked} unchecked`;
      return;
    }
    btn.classList.remove("scanning");
    btn.classList.add("scan-done");
    const bar = btn.querySelector(".lj-scan-progress");
    if (bar) bar.remove();
    btn.textContent = "Scan complete \u2713";
  }

  // src/jobs/panel.js
  function el(tag, attrs, children) {
    const e = document.createElement(tag);
    if (attrs) {
      Object.entries(attrs).forEach(([k, v]) => {
        if (k === "className") e.className = v;
        else if (k === "textContent") e.textContent = v;
        else if (k.startsWith("on") && k.length > 2 && k[2] === k[2].toUpperCase()) {
          e.addEventListener(k.slice(2).toLowerCase(), v);
        } else {
          e.setAttribute(k, v);
        }
      });
    }
    if (children) {
      (Array.isArray(children) ? children : [children]).forEach((child) => {
        if (typeof child === "string") e.appendChild(document.createTextNode(child));
        else if (child) e.appendChild(child);
      });
    }
    return e;
  }
  function injectStyles() {
    if (document.getElementById("lj-filter-styles")) return;
    if (!document.getElementById("lj-font-link") && !document.querySelector('link[href*="EB+Garamond"]')) {
      const link = document.createElement("link");
      link.id = "lj-font-link";
      link.rel = "stylesheet";
      link.href = "https://fonts.googleapis.com/css2?family=EB+Garamond:wght@400;500;600;700&display=swap";
      document.head.appendChild(link);
    }
    const style = document.createElement("style");
    style.id = "lj-filter-styles";
    style.textContent = [
      // Panel (frosted cream)
      "#lj-filter-panel{position:fixed;top:70px;left:20px;z-index:99999;background:rgba(250,247,242,0.82);-webkit-backdrop-filter:blur(16px) saturate(180%);backdrop-filter:blur(16px) saturate(180%);color:#1F2328;border-radius:12px;box-shadow:0 4px 24px rgba(0,0,0,0.08);border:1px solid #E4DDD2;font-family:'EB Garamond',Garamond,'Times New Roman',serif;font-size:13px;width:clamp(200px,20vw,280px);transition:width 0.2s}",
      "#lj-filter-panel.collapsed{width:auto}",
      "#lj-filter-panel.collapsed .lj-body{display:none}",
      ".lj-header{background:rgba(243,239,231,0.7);padding:10px 14px;border-radius:12px 12px 0 0;display:flex;justify-content:space-between;align-items:center;cursor:grab;user-select:none}",
      ".lj-header:active{cursor:grabbing}",
      "#lj-filter-panel.collapsed .lj-header{border-radius:12px}",
      ".lj-header h3{margin:0;font-size:14px;font-weight:600;color:#1F2328}",
      ".lj-body{padding:12px 14px;max-height:clamp(200px,55vh,70vh);overflow-y:auto}",
      // Scan button
      ".lj-scan-btn{position:relative;overflow:hidden;background:#1F2328;color:#FAF7F2;border:none;border-radius:6px;padding:7px 0;cursor:pointer;font-weight:600;font-size:12px;font-family:'EB Garamond',Garamond,serif;width:100%;margin-top:12px;transition:opacity 0.2s}",
      ".lj-scan-progress{position:absolute;bottom:0;left:0;height:2px;background:rgba(255,255,255,0.4);transition:width 0.3s}",
      ".lj-scan-btn:hover{opacity:0.8}",
      ".lj-scan-btn.scanning{background:#D9797B;color:#fff}",
      ".lj-scan-btn.scan-done{background:#5a8a6e;color:#fff}",
      // Sections
      ".lj-section{margin-bottom:12px;border-top:1px solid #E4DDD2;padding-top:10px}",
      ".lj-section:first-of-type{border-top:none;padding-top:0}",
      ".lj-label{font-size:11px;color:#5A636B;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:6px;font-weight:600}",
      ".lj-label-row{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}",
      ".lj-label-row .lj-label{margin-bottom:0}",
      // Recent item display (replaces full list in floating panel)
      ".lj-recent{display:flex;align-items:center;gap:6px;padding:4px 0;font-size:11px;color:#5A636B}",
      ".lj-recent-hint{font-style:italic;color:#8A939B}",
      ".lj-recent-count{color:#8A939B;flex-shrink:0}",
      ".lj-recent-last{color:#1F2328;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0}",
      ".lj-x{background:none;border:none;color:#D9797B;cursor:pointer;font-size:16px;padding:0 2px;line-height:1;flex-shrink:0}",
      ".lj-x:hover{color:#9a6868}",
      // Input + button
      ".lj-add{display:flex;gap:6px}",
      ".lj-add input{flex:1;background:#fff;border:1px solid #E4DDD2;border-radius:6px;color:#1F2328;padding:6px 10px;font-size:12px;font-family:'EB Garamond',Garamond,serif;outline:none}",
      ".lj-add input:focus{border-color:#5A636B}",
      ".lj-add button{background:#1F2328;color:#FAF7F2;border:none;border-radius:6px;padding:6px 12px;cursor:pointer;font-weight:600;font-size:12px;font-family:'EB Garamond',Garamond,serif;white-space:nowrap}",
      ".lj-add button:hover{opacity:0.8}",
      ".lj-toggle{background:none;border:none;color:#5A636B;cursor:pointer;font-size:18px;padding:0;line-height:1}",
      ".lj-empty{color:#8A939B;font-size:11px;padding:4px 0;font-style:italic}",
      // Quick skip button
      ".lj-quick-skip{margin-top:8px;padding-top:8px;border-top:1px solid #E4DDD2}",
      ".lj-quick-skip-btn{background:#F3EFE7;color:#9a6868;border:1px solid #E4DDD2;border-radius:6px;padding:6px 10px;cursor:pointer;font-size:11px;font-family:'EB Garamond',Garamond,serif;width:100%;text-align:center}",
      ".lj-quick-skip-btn:hover{background:#E4DDD2}",
      // Footer link
      ".lj-feedback{display:block;text-align:center;margin-top:10px;font-size:11px;color:#8A939B;text-decoration:none;letter-spacing:0.3px}",
      ".lj-feedback:hover{color:#5A636B}",
      // Dimmed / hidden card styles
      ".lj-card-dimmed{opacity:0.35 !important;transition:opacity 0.2s}",
      ".lj-card-hidden{display:none !important}",
      ".lj-card-marked{position:relative;overflow:visible;border-left:3px solid var(--lj-border)}",
      ".lj-card-dimmed:hover{opacity:0.7 !important}",
      // Card flagged: ensure positioning context for the badge container.
      // Border color is set inline per-reason in applyBadges (red for negative, green for goodMatch).
      "[data-lj-filtered]{position:relative !important;overflow:visible !important}",
      // Badge container
      // Bottom-right corner: on LinkedIn's /jobs/search-results/ cards the
      // bottom-left holds the connections line and Viewed/Applied, which a
      // left-anchored stack covered. The right side under the dismiss button is empty.
      ".lj-badges{position:absolute !important;left:auto !important;right:8px !important;bottom:4px !important;z-index:10 !important;display:flex !important;flex-direction:column !important;align-items:flex-end !important;gap:2px !important;pointer-events:none !important}",
      ".lj-badge{pointer-events:auto !important;cursor:help !important;font-size:9px !important;font-weight:700 !important;padding:1px 6px !important;border-radius:8px !important;color:#fff !important;white-space:nowrap !important;line-height:1.4 !important;letter-spacing:0.3px !important}",
      // Responsive breakpoints
      "@media(max-width:1024px){#lj-filter-panel{font-size:12.5px}.lj-header h3{font-size:13.5px}}",
      "@media(max-width:768px){#lj-filter-panel{font-size:12px}.lj-header h3{font-size:13px}.lj-body{padding:10px 12px;max-height:clamp(200px,50vh,60vh)}.lj-add button{padding:6px 8px;font-size:11px}}",
      "@media(max-width:600px){#lj-filter-panel{font-size:11.5px}.lj-header h3{font-size:12px}.lj-body{padding:8px 10px;max-height:clamp(180px,45vh,50vh)}}"
    ].join("\n");
    document.head.appendChild(style);
  }
  function clampPosition({ left, top, width }, { vw, vh }) {
    const MARGIN = 10;
    const MIN_VISIBLE = 60;
    if (width + 2 * MARGIN <= vw) {
      if (left + width > vw - MARGIN) left = vw - MARGIN - width;
      if (left < MARGIN) left = MARGIN;
    } else {
      if (left + MIN_VISIBLE > vw) left = vw - MIN_VISIBLE;
      if (left < MARGIN - width + MIN_VISIBLE) left = MARGIN;
    }
    if (top < MARGIN) top = MARGIN;
    if (top > vh - 40) top = vh - 50;
    return { left, top };
  }
  function clampPanelPosition(panel) {
    const rect = panel.getBoundingClientRect();
    const { left, top } = clampPosition(
      { left: rect.left, top: rect.top, width: rect.width },
      { vw: window.innerWidth, vh: window.innerHeight }
    );
    panel.style.left = left + "px";
    panel.style.top = top + "px";
    return { left, top };
  }
  function createUI() {
    if (document.getElementById("lj-filter-panel")) return;
    injectStyles();
    const panel = el("div", { id: "lj-filter-panel" });
    const togBtn = el("button", { className: "lj-toggle", textContent: "\u2212" });
    const header = el("div", { className: "lj-header" }, [el("h3", { textContent: "Sift" }), togBtn]);
    let dragState = null;
    header.addEventListener("mousedown", (e) => {
      if (e.target === togBtn) return;
      const rect = panel.getBoundingClientRect();
      dragState = {
        startX: e.clientX,
        startY: e.clientY,
        origLeft: rect.left,
        origTop: rect.top,
        dragged: false
      };
      e.preventDefault();
    });
    document.addEventListener("mousemove", (e) => {
      if (!dragState) return;
      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;
      if (!dragState.dragged && Math.abs(dx) + Math.abs(dy) > 4) dragState.dragged = true;
      if (dragState.dragged) {
        panel.style.left = dragState.origLeft + dx + "px";
        panel.style.top = dragState.origTop + dy + "px";
      }
    });
    document.addEventListener("mouseup", () => {
      if (dragState && dragState.dragged) {
        state.panelPosition = clampPanelPosition(panel);
        saveValue("panelPosition", state.panelPosition);
      } else if (dragState && !dragState.dragged) {
        panel.classList.toggle("collapsed");
        togBtn.textContent = panel.classList.contains("collapsed") ? "+" : "\u2212";
      }
      dragState = null;
    });
    const body = el("div", { className: "lj-body" });
    state.ui.scanBtn = el("button", {
      className: "lj-scan-btn",
      id: "lj-scan-btn",
      textContent: "Scan Jobs",
      onClick: () => {
        if (state.scanning) {
          state.scanAbort = true;
        } else {
          autoScanCards({ renderLists });
        }
      }
    });
    function batchAdd(raw, list, storageKey) {
      const items = parseListInput(raw);
      let added = 0;
      items.forEach((name) => {
        if (addUnique(list, name)) added++;
      });
      if (added > 0) {
        saveValue(storageKey, list);
        renderLists();
        refilterAll();
        if (added > 1) showToast("Added " + added + " items");
      }
    }
    state.ui.companyRecent = el("div", { className: "lj-recent" });
    const companyInput = el("input", { type: "text", placeholder: "Company name..." });
    const companyAddBtn = el("button", {
      textContent: "Add",
      onClick: () => {
        const raw = companyInput.value.trim();
        if (!raw) return;
        batchAdd(raw, state.skippedCompanies, "skippedCompanies");
        companyInput.value = "";
      }
    });
    companyInput.addEventListener("keypress", (e) => {
      if (e.key === "Enter") companyAddBtn.click();
    });
    const skipCurrentBtn = el("button", {
      className: "lj-quick-skip-btn",
      textContent: "Skip Current Company",
      onClick: skipCurrentCompany
    });
    const companySection = el("div", { className: "lj-section" }, [
      el("span", { className: "lj-label", textContent: "Skipped Companies" }),
      state.ui.companyRecent,
      el("div", { className: "lj-add" }, [companyInput, companyAddBtn]),
      el("div", { className: "lj-quick-skip" }, [skipCurrentBtn])
    ]);
    state.ui.titleRecent = el("div", { className: "lj-recent" });
    const titleInput = el("input", { type: "text", placeholder: "Keyword..." });
    const titleAddBtn = el("button", {
      textContent: "Add",
      onClick: () => {
        const raw = titleInput.value.trim();
        if (!raw) return;
        batchAdd(raw, state.skippedTitleKeywords, "skippedTitleKeywords");
        titleInput.value = "";
      }
    });
    titleInput.addEventListener("keypress", (e) => {
      if (e.key === "Enter") titleAddBtn.click();
    });
    const titleSection = el("div", { className: "lj-section" }, [
      el("span", { className: "lj-label", textContent: "Skipped Title Keywords" }),
      state.ui.titleRecent,
      el("div", { className: "lj-add" }, [titleInput, titleAddBtn])
    ]);
    const feedbackLink = el("a", {
      className: "lj-feedback",
      textContent: "Shape Sift \u2192",
      href: "https://kunli.co/joblens",
      target: "_blank"
    });
    body.appendChild(companySection);
    body.appendChild(titleSection);
    body.appendChild(state.ui.scanBtn);
    body.appendChild(feedbackLink);
    panel.appendChild(header);
    panel.appendChild(body);
    document.body.appendChild(panel);
    if (state.panelPosition) {
      panel.style.left = state.panelPosition.left + "px";
      panel.style.top = state.panelPosition.top + "px";
      clampPanelPosition(panel);
    }
    let resizeTimer = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const p = document.getElementById("lj-filter-panel");
        if (!p) return;
        state.panelPosition = clampPanelPosition(p);
        saveValue("panelPosition", state.panelPosition);
      }, 150);
    });
    renderLists();
  }
  function skipCurrentCompany() {
    const activeCard = getActiveCard();
    if (!activeCard) {
      showToast("No active job selected");
      return;
    }
    const name = getCompanyName(activeCard);
    if (!name) {
      showToast("Could not detect company name");
      return;
    }
    if (containsCi(state.skippedCompanies, name)) {
      showToast("\u201C" + name + "\u201D already skipped");
      return;
    }
    state.skippedCompanies.push(name);
    saveValue("skippedCompanies", state.skippedCompanies);
    renderLists();
    refilterAll();
    showToast("Skipped: " + name, {
      undo: () => {
        const idx = state.skippedCompanies.lastIndexOf(name);
        if (idx === -1) return;
        removeFromList("company", idx);
      }
    });
  }
  function renderLists() {
    renderRecent(state.ui.companyRecent, state.skippedCompanies, "company");
    renderRecent(state.ui.titleRecent, state.skippedTitleKeywords, "title");
  }
  function renderRecent(container, items, type) {
    if (!container) return;
    while (container.firstChild) container.removeChild(container.firstChild);
    if (items.length === 0) {
      container.appendChild(el("span", { className: "lj-recent-hint", textContent: "None yet" }));
      return;
    }
    const last = items[items.length - 1];
    const lastIdx = items.length - 1;
    const countText = items.length + " total";
    const removeBtn = el("button", {
      className: "lj-x",
      textContent: "\xD7",
      title: "Remove \u201C" + last + "\u201D",
      onClick: (e) => {
        e.stopPropagation();
        removeFromList(type, lastIdx);
      }
    });
    container.appendChild(el("span", { className: "lj-recent-count", textContent: countText }));
    container.appendChild(el("span", { className: "lj-recent-last", textContent: "Last: " + last }));
    container.appendChild(removeBtn);
  }
  function removeFromList(type, index) {
    const list = type === "company" ? state.skippedCompanies : state.skippedTitleKeywords;
    const key = type === "company" ? "skippedCompanies" : "skippedTitleKeywords";
    const reason = type === "company" ? "skippedCompany" : "skippedTitle";
    const [removed] = list.splice(index, 1);
    saveValue(key, list);
    if (type === "company" && removeCi(state.autoSkippedCompanies, removed) > 0) {
      saveValue("autoSkippedCompanies", state.autoSkippedCompanies);
    }
    renderLists();
    document.querySelectorAll("[data-lj-reasons]").forEach((card) => {
      unlabelCard(card, reason);
      state.processedCards.delete(card);
    });
    filterJobCards();
  }

  // src/jobs/observer.js
  var URL_POLL_INTERVAL_MS = 1e3;
  var ROUTE_INIT_DELAY_MS = 2e3;
  var FILTER_DEBOUNCE_MS = 200;
  var DETAIL_DEBOUNCE_MS = 600;
  var BADGE_DEBOUNCE_MS = 1e3;
  var BOOT_POLL_INTERVAL_MS = 500;
  var BOOT_POLL_MAX_TICKS = 15;
  function attachRouteHandlers({ init, renderLists: renderLists2 }) {
    function handleRouteChange() {
      if (location.href === state.lastUrl) return;
      state.lastUrl = location.href;
      const onSearch = isSearchPage();
      if (onSearch && !state.scanning) {
        state.processedCards = /* @__PURE__ */ new WeakSet();
        state.scannedCards = /* @__PURE__ */ new WeakSet();
        state.labeledJobs.clear();
        state.scanAbort = false;
        state.lastDetailText = "";
        updateScanButton();
        setTimeout(() => {
          if (!document.getElementById("lj-filter-panel")) init();
          else filterJobCards();
          attachJobsObserver({ renderLists: renderLists2 });
        }, ROUTE_INIT_DELAY_MS);
      } else if (!onSearch) {
        const panel = document.getElementById("lj-filter-panel");
        if (panel) panel.remove();
      }
    }
    window.addEventListener("popstate", handleRouteChange);
    const origPushState = history.pushState;
    const origReplaceState = history.replaceState;
    history.pushState = function() {
      origPushState.apply(this, arguments);
      handleRouteChange();
    };
    history.replaceState = function() {
      origReplaceState.apply(this, arguments);
      handleRouteChange();
    };
    setInterval(() => {
      if (location.href !== state.lastUrl) handleRouteChange();
    }, URL_POLL_INTERVAL_MS);
  }
  function onJobsMutation({ renderLists: renderLists2 }) {
    if (!isSearchPage()) return;
    clearTimeout(state.filterTimer);
    state.filterTimer = setTimeout(filterJobCards, FILTER_DEBOUNCE_MS);
    clearTimeout(state.detailTimer);
    state.detailTimer = setTimeout(() => checkDetailPanel({ renderLists: renderLists2 }), DETAIL_DEBOUNCE_MS);
    clearTimeout(state.badgeTimer);
    state.badgeTimer = setTimeout(refreshBadges, BADGE_DEBOUNCE_MS);
  }
  function attachJobsObserver({ renderLists: renderLists2 }) {
    if (state.jobsObserver) state.jobsObserver.disconnect();
    state.jobsObserver = new MutationObserver(() => onJobsMutation({ renderLists: renderLists2 }));
    const container = document.querySelector(".jobs-search-results-list") || document.querySelector("main");
    if (!container) return;
    state.jobsObserver.observe(container, { childList: true, subtree: true });
    if (container.classList.contains("jobs-search-results-list")) {
      const main = document.querySelector("main");
      if (main && main !== container) {
        state.jobsObserver.observe(main, { childList: true, subtree: true });
      }
    }
  }
  function bootstrapJobsObserver({ renderLists: renderLists2 }) {
    if (document.querySelector("main") || document.querySelector(".jobs-search-results-list")) {
      attachJobsObserver({ renderLists: renderLists2 });
      return;
    }
    let bootTicks = 0;
    const bootPoll = setInterval(() => {
      if (document.querySelector("main") || document.querySelector(".jobs-search-results-list")) {
        clearInterval(bootPoll);
        attachJobsObserver({ renderLists: renderLists2 });
      } else if (++bootTicks >= BOOT_POLL_MAX_TICKS) {
        clearInterval(bootPoll);
      }
    }, BOOT_POLL_INTERVAL_MS);
  }

  // src/shared/setting-keys.js
  var JOBS_PAGE_SETTING_KEYS = /* @__PURE__ */ new Set([
    "siftPaused",
    "skippedCompanies",
    "skippedTitleKeywords",
    "sponsorCheckEnabled",
    "unpaidCheckEnabled",
    "autoSkipDetected",
    "dimFiltered",
    "hideFiltered",
    "keepTitleKeywords",
    "autoSkipAsk",
    "autoSkippedCompanies",
    "jobHintsEnabled",
    "allowedLocations",
    "allowRemoteAnywhere",
    "repostedRedFlag"
  ]);

  // src/jobs/export.js
  var WORKPLACE_EXACT_RE = /^(on-site|hybrid|remote)$/i;
  var WORKPLACE_CANONICAL = {
    "on-site": "On-site",
    hybrid: "Hybrid",
    remote: "Remote"
  };
  var POSTED_TIME_RE = /^(?:reposted\s+)?(?:\d+\s+(?:second|minute|hour|day|week|month|year)s?\s+ago|\d+\s*(?:s|m|min|mins|h|hr|hrs|d|w|wk|wks|mo|mos|y|yr|yrs)\s+ago|just now|today|yesterday)$/i;
  function isHiddenByStyle(el2) {
    if (!el2) return false;
    if (el2.hidden) return true;
    if (typeof getComputedStyle !== "function") return false;
    const style = getComputedStyle(el2);
    return style?.display === "none" || style?.visibility === "hidden";
  }
  function isCardVisibleForExport(card) {
    if (!card) return false;
    if (card.classList?.contains("lj-card-hidden") || card.querySelector?.(".lj-card-hidden")) {
      return false;
    }
    const visibleEl = getVisibleEl(card);
    if (visibleEl.classList?.contains("lj-card-hidden")) return false;
    const stopAt = typeof document !== "undefined" ? document.body : null;
    for (let node = visibleEl; node && node !== stopAt; node = node.parentElement) {
      if (isHiddenByStyle(node)) return false;
    }
    return true;
  }
  var COMPONENT_KEY_RE = /^job-card-component-ref-(\d+)$/;
  function getJobUrl(card) {
    const baseHref = typeof location !== "undefined" ? location.href : "https://www.linkedin.com/";
    const links = card.querySelectorAll("a");
    let fallbackJobId = null;
    for (const link of links) {
      const rawHref = link.getAttribute?.("href") || link.href || "";
      if (!rawHref) continue;
      try {
        const parsed = new URL(rawHref, baseHref);
        const viewMatch = parsed.pathname.match(/\/jobs\/view\/(\d+)/);
        if (viewMatch) {
          return `${parsed.origin}/jobs/view/${viewMatch[1]}/`;
        }
        if (!fallbackJobId) {
          const paramId = parsed.searchParams.get("currentJobId");
          if (paramId && /^\d+$/.test(paramId)) {
            fallbackJobId = `${parsed.origin}/jobs/view/${paramId}/`;
          }
        }
      } catch {
      }
    }
    if (fallbackJobId) return fallbackJobId;
    const jobId = getCardJobId(card);
    if (jobId && /^\d+$/.test(jobId)) {
      return `https://www.linkedin.com/jobs/view/${jobId}/`;
    }
    const keyEls = [
      ...card.matches?.('[componentkey^="job-card-component-ref-"]') ? [card] : [],
      ...card.querySelectorAll?.('[componentkey^="job-card-component-ref-"]') || []
    ];
    for (const el2 of keyEls) {
      const key = el2.getAttribute?.("componentkey") || "";
      const match = key.match(COMPONENT_KEY_RE);
      if (match) {
        return `https://www.linkedin.com/jobs/view/${match[1]}/`;
      }
    }
    return "";
  }
  function getWorkplaceType(card, parsedWorkplace) {
    if (parsedWorkplace) return parsedWorkplace;
    for (const el2 of card.querySelectorAll("span, li, div, p")) {
      if (el2.children.length > 0 || el2.closest(".lj-badges")) continue;
      const text = el2.textContent.trim();
      const match = text.match(WORKPLACE_EXACT_RE);
      if (match) return WORKPLACE_CANONICAL[match[1].toLowerCase()] || "";
    }
    return "";
  }
  function matchPostedTimeSegment(text) {
    if (!text) return "";
    for (const part of text.split(/[·•]/)) {
      const trimmed = part.trim();
      if (POSTED_TIME_RE.test(trimmed)) return trimmed;
    }
    return "";
  }
  function getJobPostedTime(card) {
    for (const timeEl of card.querySelectorAll("time")) {
      if (timeEl.closest(".lj-badges")) continue;
      const match = matchPostedTimeSegment(timeEl.textContent.trim());
      if (match) return match;
    }
    for (const el2 of card.querySelectorAll("span, li, p, strong")) {
      if (el2.children.length > 0 || el2.closest(".lj-badges")) continue;
      const match = matchPostedTimeSegment(el2.textContent.trim());
      if (match) return match;
    }
    return "";
  }
  function isCardDimmed(card) {
    return !!(card?.classList?.contains("lj-card-dimmed") || card?.querySelector?.(".lj-card-dimmed"));
  }
  function collectVisibleJobs() {
    clearCardTextCache();
    const cards = getJobCards();
    const jobs = [];
    for (const card of cards) {
      if (!isCardVisibleForExport(card)) continue;
      const title = getJobTitle(card);
      const company = getCompanyName(card);
      const url = getJobUrl(card);
      if (!title && !company && !url) continue;
      const rawLocation = getJobLocation(card);
      const hasLocation = looksLikeLocation(rawLocation);
      const parsedLocation = hasLocation ? parseLocationLine(rawLocation) : { place: "", workplace: "" };
      jobs.push({
        title,
        company,
        location: parsedLocation.place,
        workplaceType: getWorkplaceType(card, parsedLocation.workplace),
        postedTime: getJobPostedTime(card),
        url,
        siftFlag: isCardDimmed(card) ? "dimmed" : ""
      });
    }
    return jobs;
  }

  // src/content.js
  if (chrome.runtime?.id && !window.__ljContentLoaded) {
    window.__ljContentLoaded = true;
    const INIT_DELAY_MS = 1500;
    async function init() {
      if (!isSearchPage()) return;
      try {
        await loadSettings();
        await loadCache();
        createUI();
        filterJobCards();
        refreshBadges();
        checkDetailPanel({ renderLists });
        if (!state.hasSeenIntro) {
          showToast("Scan Jobs checks listings you haven\u2019t viewed");
          state.hasSeenIntro = true;
          saveValue("hasSeenIntro", true);
        }
      } catch (err) {
        console.error("[Sift] Jobs init failed:", err);
        try {
          showToast("Sift failed to load on this page \u2014 check the console");
        } catch {
        }
      }
    }
    if (document.readyState === "complete") {
      setTimeout(init, INIT_DELAY_MS);
    } else {
      window.addEventListener("load", () => setTimeout(init, INIT_DELAY_MS));
    }
    attachRouteHandlers({ init, renderLists });
    bootstrapJobsObserver({ renderLists });
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg?.type === "SIFT_JOBS_CHECK") {
        sendResponse({ isJobsSearch: isSearchPage() });
        return false;
      }
      if (msg?.type === "SIFT_EXPORT_JOBS") {
        if (!isSearchPage()) {
          sendResponse({ jobs: [] });
          return false;
        }
        try {
          sendResponse({ jobs: collectVisibleJobs() });
        } catch (err) {
          console.warn("[Sift] collectVisibleJobs threw:", err);
          sendResponse({ error: err?.message || String(err) });
        }
        return false;
      }
      return false;
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (!Object.keys(changes).some((k) => JOBS_PAGE_SETTING_KEYS.has(k))) return;
      chrome.storage.local.get(
        jobsSettingDefaults(),
        (data) => {
          if (chrome.runtime.lastError) {
            console.warn(
              "[Sift] storage.get in onChanged failed:",
              chrome.runtime.lastError.message
            );
            return;
          }
          applyJobsSettings(data);
          renderLists();
          if ("siftPaused" in changes || "dimFiltered" in changes || "hideFiltered" in changes || "jobHintsEnabled" in changes || "repostedRedFlag" in changes) {
            if (state.siftPaused && state.scanning) state.scanAbort = true;
            syncCardDisplay();
          }
          state.processedCards = /* @__PURE__ */ new WeakSet();
          filterJobCards();
        }
      );
    });
  }
})();
