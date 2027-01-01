import { getTodayString, formatNumber } from "./shared/stats.js";
import { jobsExportFilename, jobsToCsv } from "./shared/jobs-export.js";
import { SIFT_DEFAULTS, SIFT_STATS_DEFAULTS } from "./shared/defaults.js";
import { relevantCountsFor } from "./shared/diag.js";
import { addUnique, parseListInput, removeCi } from "./shared/lists.js";
import { FEED_KEYWORD_MATCH_MODES, validateKeywords } from "./shared/matching.js";
import {
  estimateBytes,
  formatBytes,
  getStorageUsage,
  migrate,
  SCHEMA_VERSION,
  STORAGE_BLOCK_FRACTION,
  STORAGE_QUOTA_BYTES,
  STORAGE_WARN_FRACTION,
  validateImport,
} from "./shared/schema.js";

(function () {
  "use strict";

  // === Defaults ===

  const CONTROLS_DEFAULTS = SIFT_DEFAULTS;
  const STATS_DEFAULTS = SIFT_STATS_DEFAULTS;

  const STAT_LABELS = {
    adsHidden: "Ads",
    suggestedHidden: "Suggested",
    recommendedHidden: "Recommended",
    strangersHidden: "Strangers",
    pollsHidden: "Polls",
    celebrationsHidden: "Celebrations",
    jobsFlagged: "Jobs flagged",
    keywordsHidden: "Keywords",
    jobsScanned: "Jobs scanned",
  };

  // === Tab switching ===

  const tabBtns = document.querySelectorAll(".tab-btn");
  const tabContents = document.querySelectorAll(".tab-content");

  tabBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      tabBtns.forEach(function (b) { b.classList.remove("active"); });
      tabContents.forEach(function (c) { c.classList.remove("active"); });
      btn.classList.add("active");
      document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
    });
  });

  // === Toast ===

  let toastEl = null;
  let toastTimer = null;

  function showToast(msg) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "toast";
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove("visible");
    }, 1800);
  }

  // === Typed confirmation (used to gate destructive actions) ===

  function matchesPhrase(input, phrase) {
    return input.trim().toLowerCase() === phrase;
  }

  // opts: { phrase, confirmLabel, onConfirm, onCancel }
  function showTypedConfirm(rowEl, opts) {
    rowEl.innerHTML = "";
    rowEl.removeAttribute("style");
    rowEl.className = "typed-confirm";

    let caption = document.createElement("div");
    caption.className = "typed-confirm-caption";
    caption.textContent = 'Type "' + opts.phrase + '" to confirm';

    let input = document.createElement("input");
    input.type = "text";
    input.className = "typed-confirm-input";
    input.placeholder = opts.phrase;
    input.autocomplete = "off";
    input.spellcheck = false;

    let actions = document.createElement("div");
    actions.className = "typed-confirm-actions";

    let cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "typed-confirm-cancel";
    cancelBtn.textContent = "Cancel";

    let confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "data-btn data-btn-reset typed-confirm-confirm";
    confirmBtn.textContent = opts.confirmLabel;
    confirmBtn.disabled = true;

    function refreshValidity() {
      confirmBtn.disabled = !matchesPhrase(input.value, opts.phrase);
    }

    input.addEventListener("input", refreshValidity);
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        if (matchesPhrase(input.value, opts.phrase)) opts.onConfirm();
      } else if (e.key === "Escape") {
        e.preventDefault();
        opts.onCancel();
      }
    });
    cancelBtn.addEventListener("click", function () { opts.onCancel(); });
    confirmBtn.addEventListener("click", function () {
      if (!matchesPhrase(input.value, opts.phrase)) return;
      opts.onConfirm();
    });

    actions.appendChild(cancelBtn);
    actions.appendChild(confirmBtn);
    rowEl.appendChild(caption);
    rowEl.appendChild(input);
    rowEl.appendChild(actions);

    setTimeout(function () { input.focus(); }, 0);
  }

  // === Helper: create toggle row ===

  function createToggle(label, checked, onChange) {
    let row = document.createElement("div");
    row.className = "toggle-row";

    let span = document.createElement("span");
    span.className = "toggle-label";
    span.textContent = label;

    let switchLabel = document.createElement("label");
    switchLabel.className = "toggle-switch";

    let input = document.createElement("input");
    input.type = "checkbox";
    input.checked = checked;
    input.addEventListener("change", function () {
      onChange(input.checked);
    });

    let slider = document.createElement("span");
    slider.className = "toggle-slider";

    switchLabel.appendChild(input);
    switchLabel.appendChild(slider);
    row.appendChild(span);
    row.appendChild(switchLabel);
    return row;
  }

  // === Helper: create list section ===

  const LIST_COLLAPSE_THRESHOLD = 5;

  // === Helper: create sub-group within a page section ===
  // Lets us cluster related controls inside a Feed / Jobs section without
  // splitting the page section itself. Returns the inner element to append to.
  function createSubGroup(parent, label) {
    const wrap = document.createElement("div");
    wrap.className = "sub-group";
    const heading = document.createElement("div");
    heading.className = "sub-group-title";
    heading.textContent = label;
    wrap.appendChild(heading);
    parent.appendChild(wrap);
    return wrap;
  }

  function createListSection(container, label, items, onRemove) {
    let section = document.createElement("div");
    section.className = "list-section";

    // Header
    let header = document.createElement("div");
    header.className = "list-header";
    let labelEl = document.createElement("span");
    labelEl.className = "list-label";
    labelEl.textContent = label;
    let countEl = document.createElement("span");
    countEl.className = "list-count";
    countEl.textContent = items.length > 0 ? items.length + " items" : "";
    header.appendChild(labelEl);
    header.appendChild(countEl);

    // Search input
    let searchRow = document.createElement("div");
    searchRow.className = "list-search-row";
    let searchInput = document.createElement("input");
    searchInput.type = "text";
    searchInput.placeholder = "Search to find & remove\u2026";
    searchInput.className = "list-search-input";
    searchRow.appendChild(searchInput);

    // List container
    let listEl = document.createElement("div");
    listEl.className = "list-items";

    // "Show all" toggle — lives outside the scrollable list
    let toggleBtn = document.createElement("button");
    toggleBtn.className = "list-toggle-btn";
    toggleBtn.style.display = "none";

    section.appendChild(header);
    section.appendChild(searchRow);
    section.appendChild(listEl);
    section.appendChild(toggleBtn);
    container.appendChild(section);

    let expanded = false;
    let currentFilter = "";

    function renderItems(currentItems) {
      listEl.innerHTML = "";
      countEl.textContent = currentItems.length > 0 ? currentItems.length + " items" : "";

      // Hide search when list is small
      searchRow.style.display = currentItems.length > LIST_COLLAPSE_THRESHOLD ? "" : "none";

      if (currentItems.length === 0) {
        let empty = document.createElement("div");
        empty.className = "empty-state";
        empty.textContent = "None added yet";
        listEl.appendChild(empty);
        toggleBtn.style.display = "none";
        return;
      }

      let filtered = currentFilter
        ? currentItems.filter(function (item) { return item.toLowerCase().includes(currentFilter); })
        : currentItems;

      let isCollapsed = !currentFilter && !expanded && filtered.length > LIST_COLLAPSE_THRESHOLD;

      filtered.forEach(function (item, i) {
        let row = document.createElement("div");
        row.className = "list-item";
        if (isCollapsed && i >= LIST_COLLAPSE_THRESHOLD) row.style.display = "none";

        let nameSpan = document.createElement("span");
        nameSpan.textContent = item;
        nameSpan.title = item;

        let removeBtn = document.createElement("button");
        removeBtn.className = "list-item-remove";
        removeBtn.textContent = "\u00d7";
        removeBtn.addEventListener("click", function () {
          onRemove(item);
        });

        row.appendChild(nameSpan);
        row.appendChild(removeBtn);
        listEl.appendChild(row);
      });

      // Show/hide toggle button
      if (!currentFilter && currentItems.length > LIST_COLLAPSE_THRESHOLD) {
        toggleBtn.style.display = "";
        toggleBtn.textContent = expanded ? "Show less" : "Show all " + currentItems.length + " items";
      } else {
        toggleBtn.style.display = "none";
      }
    }

    // State for re-render
    let latestItems = items;

    toggleBtn.addEventListener("click", function () {
      expanded = !expanded;
      renderItems(latestItems);
    });

    searchInput.addEventListener("input", function () {
      currentFilter = searchInput.value.trim().toLowerCase();
      expanded = false;
      renderItems(latestItems);
    });

    function render(newItems) {
      latestItems = newItems;
      renderItems(newItems);
    }

    return render;
  }

  // === Diagnostic panel ===
  // Asks the content script "what does Sift see on this LinkedIn tab right now?"
  // and renders the live counts at the top of Controls. Lets users (and us)
  // spot selector breakage in one glance: if Hide Ads is ON but the panel
  // shows "0 Ads" on a feed page, LinkedIn probably renamed an attribute and
  // we should investigate.

  const DIAG_PAGE_LABELS = {
    feed: "Feed",
    profile: "Profile",
    jobs: "Jobs",
    network: "Network",
    other: "Other",
  };

  // `relevantCountsFor` lives in src/shared/diag.js so the warning logic is
  // unit-testable (see tests/diag.test.js). It now returns items with a
  // `severity` field ("ok" or "warn") — "warn" fires when a toggle is ON,
  // the page type is relevant, but Sift sees ZERO matches. That's the
  // "your selector might have broken" signal.

  function buildDiagnosticPanel(container, initialSettings) {
    // The settings closure was a real footgun (S5 from the review): a
    // user toggling Hide Ads off and then clicking the ↻ button still
    // saw a ⚠ warn-severity chip on Ads=0 because relevantCountsFor()
    // read the OLD toggle value from the closure. Fix by re-reading
    // storage inside refresh() — costs one extra round-trip per click,
    // worth it for honesty. We use `initialSettings` only as a key list
    // for the storage.get default object.
    const settingKeyDefaults = initialSettings;

    const wrap = document.createElement("div");
    wrap.className = "diag-panel";
    wrap.dataset.state = "loading";

    const titleRow = document.createElement("div");
    titleRow.className = "diag-title-row";
    const title = document.createElement("span");
    title.className = "diag-title";
    title.textContent = "On this page";
    const refreshBtn = document.createElement("button");
    refreshBtn.className = "diag-refresh";
    refreshBtn.textContent = "↻"; // ↻
    refreshBtn.title = "Refresh";
    titleRow.appendChild(title);
    titleRow.appendChild(refreshBtn);
    wrap.appendChild(titleRow);

    const body = document.createElement("div");
    body.className = "diag-body";
    wrap.appendChild(body);
    container.appendChild(wrap);

    function renderMessage(state, text) {
      wrap.dataset.state = state;
      body.innerHTML = "";
      const msg = document.createElement("span");
      msg.className = "diag-message";
      msg.textContent = text;
      body.appendChild(msg);
    }

    function renderDiag(diag, currentSettings) {
      wrap.dataset.state = "ok";
      wrap.dataset.paused = diag.paused ? "true" : "false";
      body.innerHTML = "";
      const pill = document.createElement("span");
      pill.className = "diag-page";
      pill.textContent = DIAG_PAGE_LABELS[diag.pageType] || diag.pageType;
      body.appendChild(pill);
      const items = relevantCountsFor(diag, currentSettings);
      if (items.length === 0) {
        const none = document.createElement("span");
        none.className = "diag-message";
        none.textContent = diag.paused
          ? " · paused"
          : " · nothing detected yet";
        body.appendChild(none);
        return;
      }
      const sep = document.createElement("span");
      sep.className = "diag-sep";
      sep.textContent = " · ";
      body.appendChild(sep);
      items.forEach(function (item, i) {
        const chip = document.createElement("span");
        chip.className = "diag-chip";
        chip.dataset.severity = item.severity;
        if (item.severity === "userError") {
          // The user's input is the cause, not LinkedIn. Different tooltip
          // so they fix the right thing.
          chip.textContent = "⚠ " + item.n + " " + item.label;
          chip.title =
            "One or more keywords don't compile as regex. Switch Match Mode " +
            "or fix the patterns to use the Keywords filter.";
        } else {
          chip.textContent = item.n + " " + item.label;
        }
        body.appendChild(chip);
        if (i < items.length - 1) {
          const comma = document.createElement("span");
          comma.className = "diag-sep";
          comma.textContent = ", ";
          body.appendChild(comma);
        }
      });
    }

    function refresh() {
      renderMessage("loading", "Loading…");
      // Re-read settings on EVERY refresh so toggle changes since
      // popup-open are reflected. Defaults supplied as the key list +
      // safe fallbacks if storage returns missing keys.
      chrome.storage.local.get(settingKeyDefaults, function (currentSettings) {
        if (chrome.runtime.lastError) {
          // Don't block the diag fetch on a settings read failure —
          // fall back to the initial snapshot and warn in console.
          console.warn(
            "[Sift] diag settings read failed:",
            chrome.runtime.lastError.message
          );
          currentSettings = settingKeyDefaults;
        }
        chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
          const tab = tabs && tabs[0];
          // Without tabs permission Chrome can omit url even on LinkedIn.
          if (tab?.id == null || (tab.url && !tab.url.startsWith("https://www.linkedin.com/"))) {
            renderMessage("empty", "Open LinkedIn to see what Sift detects");
            return;
          }
          chrome.tabs.sendMessage(tab.id, { type: "SIFT_DIAG" }, function (diag) {
            // Distinguish error modes so the message we show actually maps to
            // the root cause. Three distinct cases:
            //   1. "Could not establish connection" — content script not loaded
            //      on this tab. Reload advice is correct.
            //   2. Any other lastError (e.g. "port closed before response")
            //      — content script likely threw mid-response. Reload won't
            //      help; point the user at the console.
            //   3. Listener returned an `error` field — collectDiagnostics
            //      caught an exception. Same: console-based debugging.
            const err = chrome.runtime.lastError;
            if (err) {
              const msg = err.message || "";
              if (msg.indexOf("Could not establish connection") !== -1) {
                renderMessage("empty", "Open or reload LinkedIn to see diagnostics");
              } else {
                console.warn("[Sift] diag sendMessage error:", msg);
                renderMessage("error", "Diagnostics unavailable — check the console");
              }
              return;
            }
            if (!diag) {
              console.warn("[Sift] diag response was empty");
              renderMessage("error", "Diagnostics unavailable — check the console");
              return;
            }
            if (diag.error) {
              console.warn("[Sift] content-script diag threw:", diag.error);
              renderMessage("error", "Diagnostics error: " + diag.error);
              return;
            }
            renderDiag(diag, currentSettings);
          });
        });
      });
    }

    refreshBtn.addEventListener("click", refresh);
    refresh();
  }

  // === Export visible jobs button (jobs search pages only) ===
  function buildExportJobsButton(container) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "data-btn data-btn-export export-jobs-btn";
    btn.textContent = "Export jobs";
    btn.hidden = true;
    container.appendChild(btn);

    function queryActiveTab(cb) {
      chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
        const tab = tabs && tabs[0];
        if (tab?.id == null || (tab.url && !tab.url.startsWith("https://www.linkedin.com/"))) {
          cb(null);
          return;
        }
        cb(tab);
      });
    }

    queryActiveTab(function (tab) {
      if (!tab) return;
      chrome.tabs.sendMessage(tab.id, { type: "SIFT_JOBS_CHECK" }, function (res) {
        if (chrome.runtime.lastError || !res?.isJobsSearch) return;
        btn.hidden = false;
      });
    });

    let exporting = false;
    btn.addEventListener("click", function () {
      if (exporting) return;
      exporting = true;
      queryActiveTab(function (tab) {
        if (!tab) {
          exporting = false;
          showToast("Open a LinkedIn jobs search page to export");
          return;
        }
        chrome.tabs.sendMessage(tab.id, { type: "SIFT_EXPORT_JOBS" }, function (res) {
          exporting = false;
          if (chrome.runtime.lastError || !res) {
            showToast("Could not read jobs — reload LinkedIn and try again");
            return;
          }
          if (res.error) {
            showToast("Export failed: " + res.error);
            return;
          }
          const jobs = Array.isArray(res.jobs) ? res.jobs : [];
          if (jobs.length === 0) {
            showToast("No visible jobs to export");
            return;
          }
          const today = getTodayString();
          const csv = jobsToCsv(jobs, today);
          const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = jobsExportFilename(today);
          a.click();
          setTimeout(function () {
            URL.revokeObjectURL(url);
          }, 1000);
          showToast("Exported " + jobs.length + " job" + (jobs.length === 1 ? "" : "s"));
        });
      });
    });
  }

  // === Master pause toggle ===
  // Single switch at the top of Controls that suspends all filtering and
  // hiding across feed, profile, network, and jobs pages. Diagnostic counts
  // keep flowing so the user can still see what Sift WOULD hide if unpaused.
  function buildPauseRow(container, paused) {
    const wrap = document.createElement("div");
    wrap.className = "pause-row";


    const label = document.createElement("span");
    label.className = "pause-label";


    const sub = document.createElement("span");
    sub.className = "pause-sub";
    function renderPause(isPaused) {
      wrap.dataset.paused = String(isPaused);
      label.textContent = isPaused ? "Sift is paused" : "Sift is active";
      sub.textContent = isPaused
        ? "All filtering suspended."
        : "Filtering across feed, profile, jobs.";
    }
    renderPause(paused);

    const text = document.createElement("div");
    text.className = "pause-text";
    text.appendChild(label);
    text.appendChild(sub);

    const switchLabel = document.createElement("label");
    switchLabel.className = "toggle-switch";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = !paused; // ON = active (intuitive direction)
    input.addEventListener("change", function () {
      renderPause(!input.checked);
      chrome.storage.local.set({ siftPaused: !input.checked });
    });
    const slider = document.createElement("span");
    slider.className = "toggle-slider";
    switchLabel.appendChild(input);
    switchLabel.appendChild(slider);

    wrap.appendChild(text);
    wrap.appendChild(switchLabel);
    container.appendChild(wrap);
  }

  // === Controls Tab ===

  // Cross-tab renderers kept in sync when skippedCompanies changes.
  let syncCompaniesFromControls = null;
  let syncControlsCompanies = null;

  function buildControlsTab(settings) {
    let container = document.getElementById("tab-controls");
    container.innerHTML = "";

    buildPauseRow(container, !!settings.siftPaused);
    buildDiagnosticPanel(container, settings);
    buildExportJobsButton(container);

    // --- Feed Controls ---
    let feedGroup = document.createElement("div");
    feedGroup.className = "section-group";
    let feedTitle = document.createElement("div");
    feedTitle.className = "section-title";
    feedTitle.textContent = "Feed Page";
    feedGroup.appendChild(feedTitle);

    // Sub-group: post types (ordered by frequency of use — most-used at top)
    const feedTypes = createSubGroup(feedGroup, "Hide post types");
    const postTypeToggles = [
      ["Ads", "hidePromoted"],
      ["Suggested posts", "hideSuggested"],
      ["Recommended posts", "hideRecommended"],
      ["Strangers (non-1st)", "hideNonConnections"],
      ["Polls", "hidePolls"],
      ["Celebrations", "hideCelebrations"],
    ];
    postTypeToggles.forEach(function (pair) {
      feedTypes.appendChild(
        createToggle(pair[0], settings[pair[1]], function (v) {
          var obj = {};
          obj[pair[1]] = v;
          chrome.storage.local.set(obj);
        })
      );
    });

    // Sub-group: filter by rule (age dropdown + keyword filter)
    const feedRules = createSubGroup(feedGroup, "Filter by rule");

    // Post age filter
    let ageRow = document.createElement("div");
    ageRow.className = "toggle-row";
    let ageLabel = document.createElement("span");
    ageLabel.className = "toggle-label";
    ageLabel.textContent = "Hide posts older than";
    let ageSelect = document.createElement("select");
    ageSelect.className = "age-select";
    [
      { value: 0, label: "Off" },
      { value: 1, label: "1 day" },
      { value: 3, label: "3 days" },
      { value: 7, label: "1 week" },
      { value: 14, label: "2 weeks" },
      { value: 30, label: "1 month" },
    ].forEach(function (opt) {
      let option = document.createElement("option");
      option.value = opt.value;
      option.textContent = opt.label;
      if (settings.postAgeLimit === opt.value) option.selected = true;
      ageSelect.appendChild(option);
    });
    ageSelect.addEventListener("change", function () {
      chrome.storage.local.set({ postAgeLimit: parseInt(ageSelect.value, 10) });
    });
    ageRow.appendChild(ageLabel);
    ageRow.appendChild(ageSelect);
    feedRules.appendChild(ageRow);

    // Feed Keyword Filter
    feedRules.appendChild(
      createToggle("Filter by keywords", settings.feedKeywordFilterEnabled, function (v) {
        chrome.storage.local.set({ feedKeywordFilterEnabled: v });
      })
    );

    // Match mode dropdown — controls how each keyword is compared against
    // post text. "Whole word" is the new default; existing users were
    // migrated to "Substring" by schema v1→v2 to preserve behavior.
    // Values come from FEED_KEYWORD_MATCH_MODES (single source of truth);
    // labels are mapped here since they're UI-only.
    const MATCH_MODE_LABELS = {
      wholeWord: "Whole word",
      substring: "Substring",
      regex: "Regex",
    };
    let kwModeRow = document.createElement("div");
    kwModeRow.className = "toggle-row";
    let kwModeLabel = document.createElement("span");
    kwModeLabel.className = "toggle-label";
    kwModeLabel.textContent = "Match mode";
    let kwModeSelect = document.createElement("select");
    kwModeSelect.className = "age-select";
    kwModeSelect.title =
      "Whole word: matches whole words only (avoids 'ai' matching 'training').\n" +
      "Substring: matches any text (legacy default).\n" +
      "Regex: each keyword is a regex pattern.";
    FEED_KEYWORD_MATCH_MODES.forEach(function (value) {
      let option = document.createElement("option");
      option.value = value;
      option.textContent = MATCH_MODE_LABELS[value] || value;
      if ((settings.feedKeywordMatchMode || "substring") === value) {
        option.selected = true;
      }
      kwModeSelect.appendChild(option);
    });
    kwModeSelect.addEventListener("change", function () {
      chrome.storage.local.set({ feedKeywordMatchMode: kwModeSelect.value });
    });
    kwModeRow.appendChild(kwModeLabel);
    kwModeRow.appendChild(kwModeSelect);
    feedRules.appendChild(kwModeRow);

    // Keyword add input
    let kwAddRow = document.createElement("div");
    kwAddRow.className = "list-search-row";
    let kwInput = document.createElement("input");
    kwInput.type = "text";
    kwInput.placeholder = "Add keywords (comma-separated)\u2026";
    kwInput.className = "list-search-input";
    kwInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") addFeedKeywords();
    });
    let kwAddBtn = document.createElement("button");
    kwAddBtn.className = "list-add-btn";
    kwAddBtn.textContent = "+";
    kwAddBtn.addEventListener("click", addFeedKeywords);
    kwAddRow.appendChild(kwInput);
    kwAddRow.appendChild(kwAddBtn);
    feedRules.appendChild(kwAddRow);

    let renderFeedKw = createListSection(
      feedRules,
      "Feed Keywords",
      settings.feedKeywords || [],
      function (kw) {
        settings.feedKeywords = settings.feedKeywords || [];
        removeCi(settings.feedKeywords, kw);
        chrome.storage.local.set({ feedKeywords: settings.feedKeywords });
        renderFeedKw(settings.feedKeywords);
      }
    );
    renderFeedKw(settings.feedKeywords || []);

    function addFeedKeywords() {
      let val = kwInput.value.trim();
      if (!val) return;
      if (!settings.feedKeywords) settings.feedKeywords = [];
      const newKws = val
        .split(",")
        .map(function (s) {
          return s.trim();
        })
        .filter(Boolean);
      // Validate against the active match mode BEFORE writing storage.
      // In regex mode, an unterminated group or bad escape would otherwise be
      // accepted silently and then the diag panel would falsely accuse
      // LinkedIn DOM of having changed (since 0 posts match a regex that
      // doesn't compile).
      const currentMode = settings.feedKeywordMatchMode || "substring";
      const { valid, invalid } = validateKeywords(newKws, currentMode);
      let added = 0;
      valid.forEach(function (kw) {
        if (addUnique(settings.feedKeywords, kw)) added++;
      });
      if (added > 0) {
        chrome.storage.local.set({ feedKeywords: settings.feedKeywords });
        renderFeedKw(settings.feedKeywords);
      }
      // Surface the result. Mixed cases (some added, some rejected) get a
      // combined toast so the user knows exactly what made it in.
      if (invalid.length > 0 && added > 0) {
        showToast(
          added + " added, " + invalid.length + " skipped (invalid regex)"
        );
      } else if (invalid.length > 0) {
        showToast(
          invalid.length === 1
            ? "Skipped invalid regex: " + invalid[0]
            : "Skipped " + invalid.length + " invalid regexes"
        );
      } else if (added > 0) {
        showToast(added + " keyword" + (added > 1 ? "s" : "") + " added");
      }
      kwInput.value = "";
    }

    container.appendChild(feedGroup);

    // --- Profile Controls ---
    let profileGroup = document.createElement("div");
    profileGroup.className = "section-group";
    let profileTitle = document.createElement("div");
    profileTitle.className = "section-title";
    profileTitle.textContent = "Profile Page";
    profileGroup.appendChild(profileTitle);

    profileGroup.appendChild(
      createToggle("Hide Analytics widget", settings.hideProfileAnalytics, function (v) {
        chrome.storage.local.set({ hideProfileAnalytics: v });
      })
    );

    profileGroup.appendChild(
      createToggle(
        "Hide suggestions & ads",
        settings.hideProfileSuggestions,
        function (v) {
          chrome.storage.local.set({ hideProfileSuggestions: v });
        }
      )
    );

    container.appendChild(profileGroup);

    // --- Jobs Controls ---
    let jobsGroup = document.createElement("div");
    jobsGroup.className = "section-group";
    let jobsTitle = document.createElement("div");
    jobsTitle.className = "section-title";
    jobsTitle.textContent = "Jobs Page";
    jobsGroup.appendChild(jobsTitle);

    // Sub-group: detection (badges added to cards matching these signals)
    const jobsDetect = createSubGroup(jobsGroup, "Detect & flag");
    const detectToggles = [
      ["Flag No Sponsor jobs", "sponsorCheckEnabled"],
      ["Flag Unpaid jobs", "unpaidCheckEnabled"],
      ["Count Reposted as a red flag", "repostedRedFlag"],
      ["Auto-skip flagged companies", "autoSkipDetected"],
      ["Ask before auto-skipping a company", "autoSkipAsk"],
      ["Show job detail hints (Summer, Part-time…)", "jobHintsEnabled"],
    ];
    detectToggles.forEach(function (pair) {
      jobsDetect.appendChild(
        createToggle(pair[0], settings[pair[1]], function (v) {
          var obj = {};
          obj[pair[1]] = v;
          chrome.storage.local.set(obj);
        })
      );
    });

    // Sub-group: how flagged cards display
    const jobsDisplay = createSubGroup(jobsGroup, "Display flagged cards");
    const displayToggles = [
      ["Dim cards with red flags", "dimFiltered"],
      ["Hide cards with red flags", "hideFiltered"],
    ];
    displayToggles.forEach(function (pair) {
      jobsDisplay.appendChild(
        createToggle(pair[0], settings[pair[1]], function (v) {
          var obj = {};
          obj[pair[1]] = v;
          chrome.storage.local.set(obj);
        })
      );
    });

    // Sub-group: skip lists (user-managed)
    const jobsLists = createSubGroup(jobsGroup, "Skip lists");

    // Helper: comma / newline / both-separated input → bulk add with dedup.
    // Mirrors the jobs-page panel's batchAdd UX so editing from either place
    // feels the same. Returns added count.
    function addToList(rawText, list, storageKey, render, itemNoun) {
      const incoming = parseListInput(rawText);
      let added = 0;
      incoming.forEach(function (item) {
        if (addUnique(list, item)) added++;
      });
      if (added > 0) {
        var obj = {};
        obj[storageKey] = list;
        chrome.storage.local.set(obj);
        render(list);
        showToast(added + " " + itemNoun + (added > 1 ? "s" : "") + " added");
      }
      return added;
    }

    // Skipped Companies — input row + list
    let companyAddRow = document.createElement("div");
    companyAddRow.className = "list-search-row";
    let companyAddInput = document.createElement("input");
    companyAddInput.type = "text";
    companyAddInput.placeholder = "Add companies (comma-separated)…";
    companyAddInput.className = "list-search-input";
    let companyAddBtn = document.createElement("button");
    companyAddBtn.className = "list-add-btn";
    companyAddBtn.textContent = "+";
    companyAddRow.appendChild(companyAddInput);
    companyAddRow.appendChild(companyAddBtn);
    jobsLists.appendChild(companyAddRow);

    let renderCompanies = createListSection(
      jobsLists,
      "Skipped Companies",
      settings.skippedCompanies,
      function (company) {
        removeCi(settings.skippedCompanies, company);
        removeCi(settings.autoSkippedCompanies, company);
        chrome.storage.local.set({
          skippedCompanies: settings.skippedCompanies,
          autoSkippedCompanies: settings.autoSkippedCompanies,
        });
        renderCompanies(settings.skippedCompanies);
        if (syncCompaniesFromControls) syncCompaniesFromControls(settings.skippedCompanies);
      }
    );
    syncControlsCompanies = renderCompanies;
    renderCompanies(settings.skippedCompanies);

    function submitCompanyAdd() {
      const val = companyAddInput.value.trim();
      if (!val) return;
      const added = addToList(
        val,
        settings.skippedCompanies,
        "skippedCompanies",
        renderCompanies,
        "company"
      );
      if (added > 0 && syncCompaniesFromControls) {
        syncCompaniesFromControls(settings.skippedCompanies);
      }
      companyAddInput.value = "";
    }
    companyAddBtn.addEventListener("click", submitCompanyAdd);
    companyAddInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") submitCompanyAdd();
    });

    // Skipped Title Keywords — input row + list
    let titleAddRow = document.createElement("div");
    titleAddRow.className = "list-search-row";
    let titleAddInput = document.createElement("input");
    titleAddInput.type = "text";
    titleAddInput.placeholder = "Add title keywords (comma-separated)…";
    titleAddInput.className = "list-search-input";
    let titleAddBtn = document.createElement("button");
    titleAddBtn.className = "list-add-btn";
    titleAddBtn.textContent = "+";
    titleAddRow.appendChild(titleAddInput);
    titleAddRow.appendChild(titleAddBtn);
    jobsLists.appendChild(titleAddRow);

    let renderTitleKw = createListSection(
      jobsLists,
      "Skipped Title Keywords",
      settings.skippedTitleKeywords,
      function (kw) {
        removeCi(settings.skippedTitleKeywords, kw);
        chrome.storage.local.set({ skippedTitleKeywords: settings.skippedTitleKeywords });
        renderTitleKw(settings.skippedTitleKeywords);
      }
    );
    renderTitleKw(settings.skippedTitleKeywords);

    function submitTitleKwAdd() {
      const val = titleAddInput.value.trim();
      if (!val) return;
      addToList(
        val,
        settings.skippedTitleKeywords,
        "skippedTitleKeywords",
        renderTitleKw,
        "keyword"
      );
      titleAddInput.value = "";
    }
    titleAddBtn.addEventListener("click", submitTitleKwAdd);
    titleAddInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") submitTitleKwAdd();
    });

    // Never-skip title keywords — overrides Skipped Title Keywords. Empty by
    // default, so existing skip behavior is unchanged until the user adds one.
    let keepAddRow = document.createElement("div");
    keepAddRow.className = "list-search-row";
    let keepAddInput = document.createElement("input");
    keepAddInput.type = "text";
    keepAddInput.placeholder = "Never skip titles with… (comma-separated)";
    keepAddInput.className = "list-search-input";
    let keepAddBtn = document.createElement("button");
    keepAddBtn.className = "list-add-btn";
    keepAddBtn.textContent = "+";
    keepAddRow.appendChild(keepAddInput);
    keepAddRow.appendChild(keepAddBtn);
    jobsLists.appendChild(keepAddRow);

    let renderKeepKw = createListSection(
      jobsLists,
      "Never Skip Titles With",
      settings.keepTitleKeywords,
      function (kw) {
        removeCi(settings.keepTitleKeywords, kw);
        chrome.storage.local.set({ keepTitleKeywords: settings.keepTitleKeywords });
        renderKeepKw(settings.keepTitleKeywords);
      }
    );
    renderKeepKw(settings.keepTitleKeywords);

    function submitKeepKwAdd() {
      const val = keepAddInput.value.trim();
      if (!val) return;
      addToList(val, settings.keepTitleKeywords, "keepTitleKeywords", renderKeepKw, "keyword");
      keepAddInput.value = "";
    }
    keepAddBtn.addEventListener("click", submitKeepKwAdd);
    keepAddInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") submitKeepKwAdd();
    });

    // Sub-group: area filter. Empty list = off, so nothing changes for users
    // who never add an area.
    const jobsAreas = createSubGroup(jobsGroup, "Your areas");
    jobsAreas.appendChild(
      createToggle(
        "Remote jobs count as in your area",
        settings.allowRemoteAnywhere,
        function (v) {
          chrome.storage.local.set({ allowRemoteAnywhere: v });
        }
      )
    );

    let areaAddRow = document.createElement("div");
    areaAddRow.className = "list-search-row";
    let areaAddInput = document.createElement("input");
    areaAddInput.type = "text";
    areaAddInput.placeholder = "Add areas, e.g. San Francisco Bay Area, Oakland";
    areaAddInput.className = "list-search-input";
    let areaAddBtn = document.createElement("button");
    areaAddBtn.className = "list-add-btn";
    areaAddBtn.textContent = "+";
    areaAddRow.appendChild(areaAddInput);
    areaAddRow.appendChild(areaAddBtn);
    jobsAreas.appendChild(areaAddRow);

    let renderAreas = createListSection(
      jobsAreas,
      "Flag jobs outside these areas",
      settings.allowedLocations,
      function (area) {
        removeCi(settings.allowedLocations, area);
        chrome.storage.local.set({ allowedLocations: settings.allowedLocations });
        renderAreas(settings.allowedLocations);
      }
    );
    renderAreas(settings.allowedLocations);

    function submitAreaAdd() {
      const val = areaAddInput.value.trim();
      if (!val) return;
      addToList(val, settings.allowedLocations, "allowedLocations", renderAreas, "area");
      areaAddInput.value = "";
    }
    areaAddBtn.addEventListener("click", submitAreaAdd);
    areaAddInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") submitAreaAdd();
    });

    container.appendChild(jobsGroup);

  }

  // === Companies Tab ===

  function formatCompanyCount(total, shown, filtering) {
    if (filtering) return shown + " of " + total;
    return total + " " + (total === 1 ? "company" : "companies");
  }

  function buildCompaniesTab(settings) {
    let container = document.getElementById("tab-companies");
    if (!container) return;
    container.innerHTML = "";

    let section = document.createElement("div");
    section.className = "section-group";

    // Header with live count
    let header = document.createElement("div");
    header.className = "list-header";
    let labelEl = document.createElement("span");
    labelEl.className = "list-label";
    labelEl.textContent = "Skipped Companies";
    let countEl = document.createElement("span");
    countEl.className = "list-count";
    header.appendChild(labelEl);
    header.appendChild(countEl);

    // Add row (supports single or comma/newline-separated names)
    let addRow = document.createElement("div");
    addRow.className = "companies-add-row";
    let addInput = document.createElement("input");
    addInput.type = "text";
    addInput.className = "list-search-input";
    addInput.placeholder = "Add company (or comma-separated)…";
    addInput.setAttribute("aria-label", "Add company to skip list");
    let addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "list-add-btn";
    addBtn.textContent = "+";
    addBtn.title = "Add company";
    addBtn.setAttribute("aria-label", "Add company");
    addRow.appendChild(addInput);
    addRow.appendChild(addBtn);

    // Search row
    let searchRow = document.createElement("div");
    searchRow.className = "list-search-row";
    let searchInput = document.createElement("input");
    searchInput.type = "text";
    searchInput.className = "list-search-input";
    searchInput.placeholder = "Search skipped companies…";
    searchInput.setAttribute("aria-label", "Search skipped companies");
    searchRow.appendChild(searchInput);

    // Full scrollable list (shows all entries, including 500+)
    let listEl = document.createElement("div");
    listEl.className = "companies-list";

    section.appendChild(header);
    section.appendChild(addRow);
    section.appendChild(searchRow);
    section.appendChild(listEl);
    container.appendChild(section);

    let currentFilter = "";
    let latestItems = settings.skippedCompanies;

    function render(items) {
      latestItems = Array.isArray(items) ? items : [];
      const query = currentFilter;
      const filtered = query
        ? latestItems.filter(function (name) {
            return typeof name === "string" && name.toLowerCase().includes(query);
          })
        : latestItems;

      countEl.textContent = formatCompanyCount(latestItems.length, filtered.length, !!query);
      listEl.innerHTML = "";

      if (latestItems.length === 0) {
        let empty = document.createElement("div");
        empty.className = "empty-state";
        empty.textContent = "No skipped companies yet";
        listEl.appendChild(empty);
        return;
      }

      if (filtered.length === 0) {
        let empty = document.createElement("div");
        empty.className = "empty-state";
        empty.textContent = "No companies match \u201c" + searchInput.value.trim() + "\u201d";
        listEl.appendChild(empty);
        return;
      }

      let frag = document.createDocumentFragment();
      filtered.forEach(function (company) {
        if (typeof company !== "string") return;
        let row = document.createElement("div");
        row.className = "list-item";

        let nameSpan = document.createElement("span");
        nameSpan.textContent = company;
        nameSpan.title = company;

        let removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "list-item-remove";
        removeBtn.textContent = "\u00d7";
        removeBtn.title = "Remove " + company;
        removeBtn.setAttribute("aria-label", "Remove " + company);
        removeBtn.addEventListener("click", function () {
          removeCi(settings.skippedCompanies, company);
          removeCi(settings.autoSkippedCompanies, company);
          chrome.storage.local.set({
            skippedCompanies: settings.skippedCompanies,
            autoSkippedCompanies: settings.autoSkippedCompanies,
          });
          render(settings.skippedCompanies);
          if (syncControlsCompanies) syncControlsCompanies(settings.skippedCompanies);
        });

        row.appendChild(nameSpan);
        row.appendChild(removeBtn);
        frag.appendChild(row);
      });
      listEl.appendChild(frag);
    }

    function submitAdd() {
      const incoming = parseListInput(addInput.value);
      if (incoming.length === 0) return;
      let added = 0;
      incoming.forEach(function (name) {
        if (addUnique(settings.skippedCompanies, name)) added++;
      });
      addInput.value = "";
      if (added === 0) {
        showToast(
          incoming.length === 1
            ? "\u201c" + incoming[0] + "\u201d already skipped"
            : "All already skipped"
        );
        return;
      }
      chrome.storage.local.set({ skippedCompanies: settings.skippedCompanies });
      render(settings.skippedCompanies);
      if (syncControlsCompanies) syncControlsCompanies(settings.skippedCompanies);
      showToast(added + " " + (added === 1 ? "company" : "companies") + " added");
    }

    addBtn.addEventListener("click", submitAdd);
    addInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") submitAdd();
    });

    searchInput.addEventListener("input", function () {
      currentFilter = searchInput.value.trim().toLowerCase();
      render(latestItems);
    });
    searchInput.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && searchInput.value) {
        searchInput.value = "";
        currentFilter = "";
        render(latestItems);
      }
    });

    syncCompaniesFromControls = render;
    render(settings.skippedCompanies);
  }

  // === Stats Tab ===

  function buildStatsTab(stats, statsAllTime) {
    let container = document.getElementById("tab-stats");
    container.innerHTML = "";

    let today = getTodayString();

    // Reset daily stats if date changed
    if (stats.today !== today) {
      stats = Object.assign({}, STATS_DEFAULTS.stats, { today: today });
    }

    // Header: "TODAY · ALL TIME" (Today in accent color)
    let head = document.createElement("div");
    head.className = "stats-head";
    let headToday = document.createElement("span");
    headToday.className = "stats-head-today";
    headToday.textContent = "Today";
    let headSep = document.createElement("span");
    headSep.className = "stats-head-sep";
    headSep.textContent = "·";
    head.appendChild(headToday);
    head.appendChild(headSep);
    head.appendChild(document.createTextNode("All time"));
    container.appendChild(head);

    // Combined grid: one row per metric, today · all-time side by side
    let grid = document.createElement("div");
    grid.className = "stats-grid";
    Object.keys(STAT_LABELS).forEach(function (key) {
      appendStatRow(grid, key, STAT_LABELS[key], stats[key] || 0, statsAllTime[key] || 0);
    });
    container.appendChild(grid);

    // Reset Stats button
    let resetRow = document.createElement("div");
    resetRow.className = "stats-reset-row";
    resetRow.style.cssText = "text-align:center;margin-top:8px;";
    let resetBtn = document.createElement("button");
    resetBtn.className = "data-btn data-btn-reset";
    resetBtn.textContent = "Reset Stats";
    resetBtn.style.cssText = "font-size:12px;padding:4px 14px;";
    resetBtn.addEventListener("click", function () {
      showTypedConfirm(resetRow, {
        phrase: "reset stats",
        confirmLabel: "Reset Stats",
        onCancel: function () {
          buildStatsTab(stats, statsAllTime);
        },
        onConfirm: function () {
          chrome.storage.local.set(STATS_DEFAULTS, function () {
            if (chrome.runtime.lastError) {
              console.error(
                "[Sift] stats reset failed:",
                chrome.runtime.lastError.message
              );
              showToast("Reset failed: " + chrome.runtime.lastError.message);
              return;
            }
            buildStatsTab(STATS_DEFAULTS.stats, STATS_DEFAULTS.statsAllTime);
            showToast("Stats reset");
          });
        },
      });
    });
    resetRow.appendChild(resetBtn);
    container.appendChild(resetRow);
  }

  // Appends 4 grid cells (label, today, separator, all-time) for one metric.
  // data-stat-key + data-stat-period on numeric cells lets the refresh loop
  // update values without rebuilding the DOM.
  function appendStatRow(grid, key, label, todayVal, allVal) {
    let labelEl = document.createElement("div");
    labelEl.className = "stat-label";
    labelEl.textContent = label;
    grid.appendChild(labelEl);

    let todayEl = document.createElement("div");
    todayEl.className = "stat-today";
    todayEl.dataset.statKey = key;
    todayEl.dataset.statPeriod = "today";
    todayEl.dataset.zero = String(todayVal === 0);
    todayEl.textContent = formatNumber(todayVal);
    grid.appendChild(todayEl);

    let sepEl = document.createElement("div");
    sepEl.className = "stat-sep";
    sepEl.textContent = "·";
    grid.appendChild(sepEl);

    let allEl = document.createElement("div");
    allEl.className = "stat-all";
    allEl.dataset.statKey = key;
    allEl.dataset.statPeriod = "all";
    allEl.textContent = formatNumber(allVal);
    grid.appendChild(allEl);
  }

  // Renders a stat count for the row layout. Lowercase k, uppercase M.
  // Single decimal under 10× the unit (1.0k–9.9k, 1.0M–9.9M); no decimal
  // above (10k–999k, 10M+). Boundaries use 9950 / 999500 / 9950000 so the
  // *displayed* value never rounds to "10.0k" or "1000k" — every transition
  // hops to the next-cleaner format. Non-numeric / negative / Infinity → "0".
  let statsInterval = null;

  function startStatsRefresh() {
    if (statsInterval) clearInterval(statsInterval);
    statsInterval = setInterval(function () {
      chrome.storage.local.get(STATS_DEFAULTS, function (data) {
        // Update stat numbers in-place instead of rebuilding the entire DOM
        const cells = document.querySelectorAll("#tab-stats [data-stat-key]");
        const keys = Object.keys(STAT_LABELS);
        if (cells.length === keys.length * 2) {
          const today = getTodayString();
          if (data.stats.today !== today) {
            data.stats = Object.assign({}, STATS_DEFAULTS.stats, { today: today });
          }
          cells.forEach(function (cell) {
            const key = cell.dataset.statKey;
            const period = cell.dataset.statPeriod;
            const value =
              (period === "today" ? data.stats[key] : data.statsAllTime[key]) || 0;
            cell.textContent = formatNumber(value);
            if (period === "today") {
              cell.dataset.zero = String(value === 0);
            }
          });
        } else {
          // DOM structure mismatch — full rebuild as fallback
          buildStatsTab(data.stats, data.statsAllTime);
        }
      });
    }, 2000);
  }

  function stopStatsRefresh() {
    if (statsInterval) {
      clearInterval(statsInterval);
      statsInterval = null;
    }
  }

  // === Data Tab ===

  // Re-render the storage-usage row in place. Called after every successful
  // import/reset so the gauge reflects the new state without a full rebuild.
  async function refreshStorageUsage(usageEl) {
    if (!usageEl) return;
    const bytes = await getStorageUsage();
    const fraction = bytes / STORAGE_QUOTA_BYTES;
    let level = "ok";
    if (fraction >= STORAGE_BLOCK_FRACTION) level = "block";
    else if (fraction >= STORAGE_WARN_FRACTION) level = "warn";
    usageEl.dataset.level = level;
    usageEl.textContent =
      "Storage used: " +
      formatBytes(bytes) +
      " of " +
      formatBytes(STORAGE_QUOTA_BYTES) +
      " (" +
      Math.round(fraction * 100) +
      "%)";
  }

  function buildDataTab() {
    let container = document.getElementById("tab-data");
    container.innerHTML = "";

    let section = document.createElement("div");
    section.className = "data-section";

    // Storage usage indicator (always visible — context for what import will affect).
    let usageEl = document.createElement("div");
    usageEl.className = "data-storage-usage";
    usageEl.dataset.level = "ok";
    refreshStorageUsage(usageEl);

    // Export — adds the current `schemaVersion` if missing so future imports
    // can migrate cleanly. Existing data is otherwise unchanged.
    let exportBtn = document.createElement("button");
    exportBtn.className = "data-btn data-btn-export";
    exportBtn.textContent = "Export Backup";
    exportBtn.addEventListener("click", function () {
      chrome.storage.local.get(null, function (data) {
        if (typeof data.schemaVersion !== "number") data.schemaVersion = SCHEMA_VERSION;
        let json = JSON.stringify(data, null, 2);
        let blob = new Blob([json], { type: "application/json" });
        let url = URL.createObjectURL(blob);
        let a = document.createElement("a");
        a.href = url;
        a.download = "sift-backup-" + getTodayString() + ".json";
        a.click();
        URL.revokeObjectURL(url);
        showToast("Backup exported");
      });
    });

    let exportDesc = document.createElement("div");
    exportDesc.className = "data-description";
    exportDesc.textContent = "Download all settings and stats as JSON";

    // Import — validates payload, migrates schema, pre-flights against quota.
    let fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".json";
    fileInput.className = "data-file-input";

    let importBtn = document.createElement("button");
    importBtn.className = "data-btn data-btn-import";
    importBtn.textContent = "Import Backup";
    importBtn.addEventListener("click", function () {
      fileInput.click();
    });

    fileInput.addEventListener("change", async function () {
      let file = fileInput.files[0];
      if (!file) return;

      // Reset the input early so the same file can be re-selected after a fix.
      const fileName = file.name;
      fileInput.value = "";

      let parsed;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        showToast("Invalid JSON file: " + fileName);
        return;
      }

      const validation = validateImport(parsed);
      if (!validation.ok) {
        // Show the first error — full list goes to console for debugging.
        console.error("[Sift] Import validation failed:", validation.errors);
        showToast("Import rejected: " + validation.errors[0]);
        return;
      }

      const migrated = migrate(validation.data);

      // Pre-flight quota check: refuse imports that would push usage past
      // STORAGE_BLOCK_FRACTION. Note that `set()` overwrites these keys
      // rather than appending, so the relevant comparison is the import
      // size + bytes from any keys we won't be touching.
      const importedBytes = estimateBytes(migrated);
      const importKeys = new Set(Object.keys(migrated));
      const allCurrent = await new Promise((r) =>
        chrome.storage.local.get(null, r)
      );
      const untouchedBytes = estimateBytes(
        Object.fromEntries(
          Object.entries(allCurrent).filter(([k]) => !importKeys.has(k))
        )
      );
      const projected = importedBytes + untouchedBytes;
      if (projected > STORAGE_QUOTA_BYTES * STORAGE_BLOCK_FRACTION) {
        showToast(
          "Import would exceed " +
            Math.round(STORAGE_BLOCK_FRACTION * 100) +
            "% of storage quota (" +
            formatBytes(projected) +
            "). Aborted."
        );
        return;
      }

      chrome.storage.local.set(migrated, function () {
        if (chrome.runtime.lastError) {
          // Without this check, the toast below cheerfully reports
          // "Backup imported successfully" while storage still has the
          // old data. The user reloads and finds nothing changed, files
          // a "import is broken" bug.
          console.error(
            "[Sift] Import write failed:",
            chrome.runtime.lastError.message
          );
          showToast("Import failed: " + chrome.runtime.lastError.message);
          return;
        }
        const warn = projected > STORAGE_QUOTA_BYTES * STORAGE_WARN_FRACTION;
        showToast(
          warn
            ? "Imported, but storage now " + formatBytes(projected) + " — close to quota."
            : "Backup imported successfully"
        );
        refreshStorageUsage(usageEl);
        // Reload the controls tab to reflect new settings.
        loadAndBuild();
      });
    });

    let importDesc = document.createElement("div");
    importDesc.className = "data-description";
    importDesc.textContent =
      "Restore from a previously exported backup. Older backups (no schema version) are auto-migrated.";

    // Reset
    let resetRow = document.createElement("div");
    resetRow.className = "data-reset-row";

    let resetBtn = document.createElement("button");
    resetBtn.className = "data-btn data-btn-reset";
    resetBtn.textContent = "Reset All Data";

    let resetDesc = document.createElement("div");
    resetDesc.className = "data-description";
    resetDesc.textContent = "Clear all settings, lists, and stats";

    resetBtn.addEventListener("click", function () {
      showTypedConfirm(resetRow, {
        phrase: "reset all data",
        confirmLabel: "Reset All Data",
        onCancel: function () { loadAndBuild(); },
        onConfirm: function () {
          chrome.storage.local.clear(function () {
            if (chrome.runtime.lastError) {
              console.error(
                "[Sift] storage.clear failed:",
                chrome.runtime.lastError.message
              );
              showToast("Reset failed: " + chrome.runtime.lastError.message);
              return;
            }
            showToast("All data cleared");
            refreshStorageUsage(usageEl);
            loadAndBuild();
          });
        },
      });
    });

    resetRow.appendChild(resetBtn);
    resetRow.appendChild(resetDesc);

    section.appendChild(usageEl);
    section.appendChild(exportBtn);
    section.appendChild(exportDesc);
    section.appendChild(importBtn);
    section.appendChild(fileInput);
    section.appendChild(importDesc);
    section.appendChild(resetRow);

    container.appendChild(section);
  }

  // === Init ===

  function loadAndBuild() {
    let allKeys = Object.assign({}, CONTROLS_DEFAULTS, STATS_DEFAULTS);
    chrome.storage.local.get(allKeys, function (data) {
      buildControlsTab(data);
      buildCompaniesTab(data);
      buildStatsTab(data.stats, data.statsAllTime);
      buildDataTab();
      startStatsRefresh();
    });
  }

  // Auto-fill version from manifest
  document.getElementById("popup-version").textContent = "v" + chrome.runtime.getManifest().version;

  loadAndBuild();

  // Stop stats refresh when popup closes
  window.addEventListener("unload", stopStatsRefresh);
})();
