// Sift jobs page — content script entry.
// Per-page IIFE owns: settings load, init wiring, popup ↔ page sync, route
// detection, observer attachment. All concrete logic lives in src/jobs/*.

import { isSearchPage, state } from "./jobs/state.js";
import { applyJobsSettings, jobsSettingDefaults, loadSettings } from "./jobs/storage.js";
import { syncCardDisplay, filterJobCards, refreshBadges } from "./jobs/labels.js";
import { loadCache } from "./jobs/cache.js";
import { createUI, renderLists } from "./jobs/panel.js";
import { checkDetailPanel } from "./jobs/active.js";
import {
  attachRouteHandlers,
  bootstrapJobsObserver,
} from "./jobs/observer.js";
import { saveValue } from "./jobs/storage.js";
import { showToast } from "./jobs/toast.js";
import { JOBS_PAGE_SETTING_KEYS } from "./shared/setting-keys.js";
import { collectVisibleJobs } from "./jobs/export.js";

if (chrome.runtime?.id && !window.__ljContentLoaded) {
  window.__ljContentLoaded = true;

  const INIT_DELAY_MS = 1500;

  async function init() {
    if (!isSearchPage()) return;
    try {
      await loadSettings();
      // Load the persistent scan cache before the first filter pass so
      // badges for previously-scanned jobs are restored immediately on
      // page load / refresh — no re-scan needed.
      await loadCache();
      createUI();
      filterJobCards();
      refreshBadges();
      checkDetailPanel({ renderLists });

      if (!state.hasSeenIntro) {
        showToast("Scan Jobs checks listings you haven’t viewed");
        state.hasSeenIntro = true;
        saveValue("hasSeenIntro", true);
      }
    } catch (err) {
      // Without this catch the rejection from chrome.storage.get (or a
      // throw inside createUI / filterJobCards) becomes an unhandled
      // promise rejection. The page then looks like vanilla LinkedIn and
      // the user concludes Sift uninstalled itself. Surface it.
      console.error("[Sift] Jobs init failed:", err);
      try {
        showToast("Sift failed to load on this page — check the console");
      } catch {
        // showToast itself depends on document.body being ready; if even
        // that fails, console.error above is the floor we accept.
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

  // ==================== Popup ↔ Page Messages (Jobs Export) ====================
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

  // ==================== Popup ↔ Page Sync ====================
  // Apply popup setting changes live. Ignore stats/statsAllTime keys to avoid
  // an incrementStat → onChanged → filterJobCards → labelCard → incrementStat loop.
  // Source of truth: src/shared/setting-keys.js — keeps feed.js and
  // content.js from drifting when a new setting is added.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (!Object.keys(changes).some((k) => JOBS_PAGE_SETTING_KEYS.has(k))) return;

    chrome.storage.local.get(jobsSettingDefaults(), (data) => {
        if (chrome.runtime.lastError) {
          console.warn(
            "[Sift] storage.get in onChanged failed:",
            chrome.runtime.lastError.message
          );
          return;
        }
        applyJobsSettings(data);
        renderLists();
        if (
          "siftPaused" in changes ||
          "dimFiltered" in changes ||
          "hideFiltered" in changes ||
          "jobHintsEnabled" in changes ||
          "repostedRedFlag" in changes
        ) {
          if (state.siftPaused && state.scanning) state.scanAbort = true;
          syncCardDisplay();
        }
        // Reset processed-cards so all cards get re-evaluated with new settings.
        state.processedCards = new WeakSet();
        filterJobCards();
      }
    );
  });
}
