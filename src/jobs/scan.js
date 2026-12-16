// Auto-scan loop. Click each unevaluated card, wait for the detail panel to
// load, run detection, repeat. Sequential (not parallel) because LinkedIn
// throttles concurrent detail-panel loads.

import { SCAN_DELAY_MS } from "./constants.js";
import { state } from "./state.js";
import { cardHasViewedText, detailMatchesCard, readDetail, getJobCards } from "./dom.js";
import { checkDetailForCard, clickCard } from "./active.js";
import { refreshBadges } from "./labels.js";
import { incrementStat } from "./storage.js";
import { showToast } from "./toast.js";

const DETAIL_LOAD_WAIT_MS = 5000;
const POST_LOAD_SETTLE_MS = 500;
const POST_SCAN_REFRESH_MS = 500;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// Resolve when the detail-panel fingerprint changes from `oldFingerprint`,
// or after `timeoutMs`. Uses MutationObserver scoped to <main>.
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
      if (
        detail.fingerprint &&
        detail.fingerprint !== oldFingerprint &&
        detailMatchesCard(card, detail)
      )
        settle();
    }
    const observer = new MutationObserver(check);
    observer.observe(detailContainer, { childList: true, subtree: true, characterData: true });
    const timeout = setTimeout(settle, timeoutMs);
    check();
  });
}

// LinkedIn marks an opened job Viewed before its details finish loading.
// Keep failed attempts retryable for the lifetime of this result card.
const incomplete = new WeakSet();

export function needsScan(card) {
  return (
    !state.scannedCards.has(card) &&
    (!card.dataset.ljReasons || card.dataset.ljReasons === "goodMatch") &&
    (incomplete.has(card) || !cardHasViewedText(card))
  );
}

export async function autoScanCards({ renderLists }) {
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

      updateScanButton("Scanning " + (i + 1) + "/" + total + "...", ((i + 1) / total) * 100);

      const oldFp = readDetail().fingerprint;
      incomplete.add(card);
      clickCard(card);

      await waitForDetailChange(card, oldFp);
      await sleep(POST_LOAD_SETTLE_MS);

      // Detect using card reference directly (bypasses getActiveCard match logic).
      // A timeout can leave the previous job rendered; checkDetailForCard's
      // identity guard makes that a no-op, and we leave the card unscanned so
      // a later run can retry it.
      if (state.scanAbort) break;
      const detail = readDetail();
      if (detailMatchesCard(card, detail)) {
        checkDetailForCard(card, { renderLists }, detail);
        incomplete.delete(card);
        state.scannedCards.add(card);
        checked++;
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

  // Restore lost badges after scan completes (LinkedIn may re-render cards mid-scan).
  setTimeout(refreshBadges, POST_SCAN_REFRESH_MS);

  showScanDone(getJobCards());
  if (checked) incrementStat("jobsScanned", checked);
}

export function updateScanButton(text, progress) {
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

export function showScanDone(cards) {
  const btn = state.ui.scanBtn;
  if (!btn) return;
  const unchecked = cards.filter(needsScan).length;
  if (!cards.length || unchecked) {
    updateScanButton();
    if (unchecked) btn.textContent = `Retry scan — ${unchecked} unchecked`;
    return;
  }
  btn.classList.remove("scanning");
  btn.classList.add("scan-done");
  const bar = btn.querySelector(".lj-scan-progress");
  if (bar) bar.remove();
  btn.textContent = "Scan complete ✓";
}
