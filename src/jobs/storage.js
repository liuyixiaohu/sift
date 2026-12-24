import { submitStats } from "../shared/stats.js";
// chrome.storage I/O for jobs page settings + batched stat counters.

import { SIFT_DEFAULTS } from "../shared/defaults.js";
import { state } from "./state.js";

const _defaults = SIFT_DEFAULTS;

// Storage keys (with defaults) the jobs page mirrors into `state`. Shared by
// the initial load and the popup ↔ page live sync in content.js so the two
// can't drift.
export function jobsSettingDefaults() {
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
    hideFiltered: _defaults.hideFiltered ?? false,
  };
}

// Copy a storage snapshot (shape of jobsSettingDefaults) into `state`.
export function applyJobsSettings(data) {
  const active = !data.siftPaused;
  state.siftPaused = !!data.siftPaused;
  state.skippedCompanies = data.skippedCompanies;
  state.skippedTitleKeywords = data.skippedTitleKeywords;
  state.keepTitleKeywords = data.keepTitleKeywords;
  state.sponsorCheckEnabled = data.sponsorCheckEnabled;
  state.unpaidCheckEnabled = data.unpaidCheckEnabled;
  // Pause gates auto-skip too — otherwise the popup row "All filtering
  // suspended" silently lies and the user's skip list keeps growing.
  state.autoSkipDetected = active && data.autoSkipDetected;
  state.autoSkipAsk = !!data.autoSkipAsk;
  state.autoSkippedCompanies = data.autoSkippedCompanies;
  state.jobHintsEnabled = !!data.jobHintsEnabled;
  state.allowedLocations = data.allowedLocations;
  state.allowRemoteAnywhere = data.allowRemoteAnywhere !== false;
  state.repostedRedFlag = data.repostedRedFlag !== false;
  // Pause suppresses the visual filter; labelCard short-circuits entirely
  // when state.siftPaused is true so no badges + no border + no
  // dim/hide. That's the honest pause semantic.
  state.cardsDimmed = active && data.dimFiltered;
  state.cardsHidden = active && data.hideFiltered;
}

export async function loadSettings() {
  // chrome.storage.local.get can reject in rare cases (corrupted storage,
  // quota issues mid-Chrome-update). Let the caller decide whether to
  // toast or fall back to defaults — we just don't want an unhandled
  // promise rejection silently turning Sift into a no-op on the jobs page
  // (which would look like "extension uninstalled" to the user).
  const data = await chrome.storage.local.get({
    ...jobsSettingDefaults(),
    hasSeenIntro: false,
    panelPosition: null,
  });
  applyJobsSettings(data);
  state.hasSeenIntro = data.hasSeenIntro;
  state.panelPosition = data.panelPosition;
}

export function saveValue(key, value) {
  chrome.storage.local.set({ [key]: value });
}

// Accumulate stat increments and flush in a single storage write — avoids
// per-card I/O during scans.
export function incrementStat(key, amount = 1) {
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
