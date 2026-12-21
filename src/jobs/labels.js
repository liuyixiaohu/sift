// Card labeling: badges, border colors, filter logic, auto-skip side-effect.

import {
  BADGE_DISPLAY,
  BADGE_COLORS,
  BADGE_RED,
  BADGE_TOOLTIP,
  getBorderReason,
} from "./constants.js";
import { state } from "./state.js";
import {
  cardHasAppliedText,
  cardHasRepostedText,
  clearCardTextCache,
  getCardJobId,
  getCompanyName,
  getJobCards,
  getJobKey,
  getJobTitle,
  getLastVisibleEl,
  getVisibleEl,
} from "./dom.js";
import { getCachedReasons, putCachedReasons } from "./cache.js";
import { incrementStat, saveValue } from "./storage.js";
import { addUnique, containsWordOf } from "../shared/lists.js";

// ==================== Skip-list checks ====================
// Both checks use whole-word matching (containsWordOf) so a skip term matches
// when it appears as a complete word in the company name or job title — not
// when it's a strict equal nor when it's just a substring of another word.
//
//   skippedCompanies: ["Apple"]
//     matches "Apple", "Apple Inc", "Apple Computer"     — yes
//     matches "Pineapple"                                — no
//
//   skippedTitleKeywords: ["intern"]
//     matches "Software Intern", "Intern – Frontend"     — yes
//     matches "Internship Coordinator", "Internal Tools" — no
export function isSkippedCompany(card) {
  const name = getCompanyName(card);
  if (!name) return false;
  return containsWordOf(name, state.skippedCompanies);
}

export function isSkippedTitle(card) {
  if (state.skippedTitleKeywords.length === 0) return false;
  const title = getJobTitle(card);
  if (!title) return false;
  return containsWordOf(title, state.skippedTitleKeywords);
}

// ==================== Label / badge rendering ====================
export function labelCard(card, reason) {
  // Pause short-circuit: no badges, no border, no incrementStat. The
  // popup advertises "All filtering suspended" so any Sift-painted
  // decoration on cards would contradict that. On unpause, the storage
  // onChanged handler resets state.processedCards so cards re-evaluate
  // and badges come back.
  if (state.siftPaused) return false;

  const existing = card.dataset.ljReasons ? card.dataset.ljReasons.split(",") : [];
  if (existing.includes(reason)) return false;

  existing.push(reason);
  card.dataset.ljReasons = existing.join(",");
  card.dataset.ljFiltered = getBorderReason(existing);

  // Store in memory so badges can be restored after LinkedIn replaces the DOM.
  const key = getJobKey(card);
  if (key) {
    if (!state.labeledJobs.has(key)) state.labeledJobs.set(key, new Set());
    state.labeledJobs.get(key).add(reason);
  }

  // Persist the latest full reason set to chrome.storage so badges survive
  // tab reloads and navigation. Only cards with a resolvable LinkedIn jobId
  // get cached — title/company/location composite keys aren't reliable across
  // the deduped DOM and would collide for similarly-named roles.
  const jobId = getCardJobId(card);
  if (jobId) putCachedReasons(jobId, existing);

  applyBadges(card);
  incrementStat("jobsFlagged");
  return true;
}

export function clearBadges(card) {
  const target = getVisibleEl(card);
  const badgeTarget = getLastVisibleEl(card);
  target.classList.remove("lj-card-hidden", "lj-card-dimmed");
  card.querySelectorAll(".lj-badges").forEach((b) => b.remove());
  for (const el of [target, badgeTarget]) {
    el.classList.remove("lj-card-marked");
    el.style.removeProperty("--lj-border");
  }
}

// Badges and borders are inserted into the visible child (getVisibleEl) to
// avoid display:contents invisibility. Multiple badges stack vertically.
export function applyBadges(card) {
  const reasons = card.dataset.ljReasons ? card.dataset.ljReasons.split(",") : [];
  if (reasons.length === 0 || state.siftPaused) return;
  card.dataset.ljFiltered = getBorderReason(reasons);

  const target = getVisibleEl(card);
  const badgeTarget = getLastVisibleEl(card);

  // Already has correct badges → skip (cheap idempotency guard).
  const existing = badgeTarget.querySelector(".lj-badges");
  if (existing && existing.dataset.r === card.dataset.ljReasons) {
    updateVisibility(target, reasons);
    return;
  }

  clearBadges(card);

  // Border color follows the highest-priority reason (negative wins over goodMatch).
  const borderReason = getBorderReason(reasons);
  const borderColor = BADGE_COLORS[borderReason] || BADGE_RED;

  for (const el of [target, badgeTarget]) {
    el.classList.add("lj-card-marked");
    el.style.setProperty("--lj-border", borderColor);
  }

  const container = document.createElement("div");
  container.className = "lj-badges";
  container.dataset.r = card.dataset.ljReasons;

  reasons.forEach((reason) => {
    const badge = document.createElement("span");
    badge.className = "lj-badge";
    badge.textContent = BADGE_DISPLAY[reason] || reason;
    badge.style.background = BADGE_COLORS[reason] || BADGE_RED;
    const tip = BADGE_TOOLTIP[reason];
    if (tip) badge.title = tip;
    container.appendChild(badge);
  });

  badgeTarget.appendChild(container);

  updateVisibility(target, reasons);
}

function updateVisibility(target, reasons) {
  const filterable = reasons.some((reason) => reason !== "goodMatch");
  target.classList.toggle("lj-card-hidden", filterable && state.cardsHidden);
  target.classList.toggle("lj-card-dimmed", filterable && !state.cardsHidden && state.cardsDimmed);
}

export function syncCardDisplay() {
  document.querySelectorAll("[data-lj-reasons]").forEach((card) => {
    if (state.siftPaused) {
      clearBadges(card);
      delete card.dataset.ljFiltered;
    } else {
      applyBadges(card);
    }
  });
}

// Restore badges that LinkedIn DOM-replaced.
export function refreshBadges() {
  if (state.siftPaused) return;
  // Reset per-tick text cache: getJobKey below calls getJobTitle/getCompanyName,
  // and we want those to reflect any DOM replacement that triggered this pass.
  clearCardTextCache();
  // 1. data attribute present but badge DOM missing → re-insert.
  document.querySelectorAll("[data-lj-reasons]").forEach((card) => {
    const badgeTarget = getLastVisibleEl(card);
    const existing = badgeTarget.querySelector(".lj-badges");
    if (!existing || existing.dataset.r !== card.dataset.ljReasons) {
      applyBadges(card);
    }
  });

  // 2. data attribute also lost (DOM element fully replaced) → restore from
  //    memory first, then fall back to persistent chrome.storage cache so
  //    badges come back on tab reload / SPA navigation even before any scan.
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
    state.processedCards.add(card); // prevent filterJobCards from re-labeling
  });
}

// ==================== Filtering passes ====================
export function filterJobCards() {
  // Reset the per-tick getCardTextLines cache so any DOM changes since the
  // last pass are picked up; cache hits within this tick avoid repeat innerText reads.
  clearCardTextCache();
  const cards = getJobCards();
  cards.forEach((card) => {
    // These checks bypass processedCards — text may render late or settings may change.
    if (!card.dataset.ljReasons?.includes("applied") && cardHasAppliedText(card)) {
      labelCard(card, "applied");
    }
    if (!card.dataset.ljReasons?.includes("skippedCompany") && isSkippedCompany(card)) {
      labelCard(card, "skippedCompany");
    }
    if (!card.dataset.ljReasons?.includes("skippedTitle") && isSkippedTitle(card)) {
      labelCard(card, "skippedTitle");
    }

    if (state.processedCards.has(card)) return;
    state.processedCards.add(card);

    if (cardHasRepostedText(card)) labelCard(card, "reposted");
  });
}

export function refilterAll() {
  clearCardTextCache();
  const cards = getJobCards();
  cards.forEach((card) => {
    if (isSkippedCompany(card)) labelCard(card, "skippedCompany");
    if (isSkippedTitle(card)) labelCard(card, "skippedTitle");
  });
}

// Auto-add a company to skippedCompanies (on detection of noSponsor / unpaid
// when the toggle is on). De-dupes case-insensitively, persists, re-filters,
// and toasts. The renderLists/showToast callers come from panel.js and are
// passed in to break the dom→labels→panel cycle.
export function autoSkipCompany(card, triggerReason, { renderLists, showToast }) {
  const name = getCompanyName(card);
  if (!name) return;
  if (!addUnique(state.skippedCompanies, name)) return;
  saveValue("skippedCompanies", state.skippedCompanies);
  renderLists();
  refilterAll();
  showToast("Auto-skipped: " + name + " (" + (BADGE_DISPLAY[triggerReason] || triggerReason) + ")");
}
