// Card labeling: badges, border colors, filter logic, auto-skip side-effect.

import {
  BADGE_DISPLAY,
  BADGE_COLORS,
  BADGE_RED,
  BADGE_TOOLTIP,
  getBorderReason,
  isFilteringReason,
} from "./constants.js";
import { HINT_REASONS } from "./hints.js";
import { outsideAreaMatch } from "./location.js";
import { state } from "./state.js";
import {
  cardHasAppliedText,
  cardHasRepostedText,
  clearCardTextCache,
  getCardJobId,
  getCompanyName,
  getJobCards,
  getJobKey,
  getJobLocation,
  getJobTitle,
  getLastVisibleEl,
  getVisibleEl,
} from "./dom.js";
import { getCachedReasons, putCachedReasons } from "./cache.js";
import { incrementStat, saveValue } from "./storage.js";
import { addUnique, containsCi, findWordMatch } from "../shared/lists.js";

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
//
// keepTitleKeywords (opt-in, empty by default) overrides skippedTitleKeywords:
//   skippedTitleKeywords: ["Developer"], keepTitleKeywords: ["Product"]
//     "Product Manager Intern - Agentic Developer Platform" — kept
//     "Developer Advocate"                                 — skipped
//
// The *Match helpers return the list entry that matched, "" when the card
// text is known but nothing matched, or null when the text isn't readable
// yet (LinkedIn hydrates cards lazily) — callers must not un-label on null.
export function skippedCompanyMatch(card) {
  const name = getCompanyName(card);
  if (!name) return null;
  return findWordMatch(name, state.skippedCompanies) || "";
}

export function skippedTitleMatch(card) {
  if (state.skippedTitleKeywords.length === 0) return "";
  const title = getJobTitle(card);
  if (!title) return null;
  const hit = findWordMatch(title, state.skippedTitleKeywords);
  if (!hit) return "";
  if (findWordMatch(title, state.keepTitleKeywords)) return "";
  return hit;
}

// Opt-in area filter (allowedLocations). Same return contract as above.
export function outsideAreaForCard(card) {
  if (state.allowedLocations.length === 0) return "";
  return outsideAreaMatch(getJobLocation(card), state.allowedLocations, {
    allowRemote: state.allowRemoteAnywhere,
  });
}

export function isSkippedCompany(card) {
  return !!skippedCompanyMatch(card);
}

export function isSkippedTitle(card) {
  return !!skippedTitleMatch(card);
}

// ==================== Explanations (badge hover) ====================
function rememberDetail(card, reason, detail) {
  if (!detail) return;
  const key = getJobKey(card);
  if (!key) return;
  if (!state.reasonDetails.has(key)) state.reasonDetails.set(key, new Map());
  state.reasonDetails.get(key).set(reason, detail);
}

// Best available explanation for one badge. Skip-list reasons are recomputed
// from the current lists (always accurate, survives reloads); detail-panel
// reasons use the sentence captured at detection time when we still have it.
export function explainReason(card, reason) {
  try {
    if (reason === "skippedTitle") {
      const hit = skippedTitleMatch(card);
      if (hit) return `Title matches your Skip Title keyword “${hit}”`;
    } else if (reason === "skippedCompany") {
      const hit = skippedCompanyMatch(card);
      if (hit) {
        const auto = containsCi(state.autoSkippedCompanies, hit)
          ? " (added automatically after a No Sponsor or Unpaid flag)"
          : "";
        return `Company matches “${hit}” on your Skip Company list${auto}`;
      }
    } else if (reason === "outsideArea") {
      const hit = outsideAreaForCard(card);
      if (hit) return `Listed as “${hit}”, which isn't in your areas`;
    } else {
      const key = getJobKey(card);
      const detail = key && state.reasonDetails.get(key)?.get(reason);
      if (detail) return detail;
    }
  } catch {
    // Card text unreadable (detached / mid-replacement) — fall back below.
  }
  return BADGE_TOOLTIP[reason] || "";
}

function isHint(reason) {
  return HINT_REASONS.includes(reason);
}

// Gray for a Reposted badge the user chose not to count as a red flag.
export const BADGE_NEUTRAL = "#8A8F98";

// A red flag dims / hides the card and decides it for Scan Jobs. Reposted is
// one unless the user turned "Count Reposted as a red flag" off.
export function isRedFlag(reason) {
  if (reason === "reposted" && !state.repostedRedFlag) return false;
  return isFilteringReason(reason);
}

// Identity of a drawn badge set. Includes the Reposted setting so flipping it
// redraws badge colors.
function drawnKey(reasons) {
  return reasons.join(",") + (state.repostedRedFlag ? "" : "|reposted-neutral");
}

function badgeColor(reason) {
  if (reason === "reposted" && !state.repostedRedFlag) return BADGE_NEUTRAL;
  return BADGE_COLORS[reason] || BADGE_RED;
}

// Border follows the highest-priority red flag; with none, the highest-priority
// label (Good Match, a hint, or a gray Reposted).
function borderReasonFor(reasons) {
  const red = reasons.filter(isRedFlag);
  if (red.length) return getBorderReason(red);
  const rest = reasons.filter((r) => r !== "reposted");
  return rest.length ? getBorderReason(rest) : reasons[0];
}

// Reasons to actually draw. Hint badges stay in the data (and cache) but are
// only shown while jobHintsEnabled is on, so turning the toggle off is clean.
function visibleReasons(reasons) {
  return state.jobHintsEnabled ? reasons : reasons.filter((r) => !isHint(r));
}

// ==================== Label / badge rendering ====================
export function labelCard(card, reason, detail) {
  // Pause short-circuit: no badges, no border, no incrementStat. The
  // popup advertises "All filtering suspended" so any Sift-painted
  // decoration on cards would contradict that. On unpause, the storage
  // onChanged handler resets state.processedCards so cards re-evaluate
  // and badges come back.
  if (state.siftPaused) return false;

  rememberDetail(card, reason, detail);

  const existing = card.dataset.ljReasons ? card.dataset.ljReasons.split(",") : [];
  if (existing.includes(reason)) {
    // Already labeled; a fresh explanation still updates the tooltip.
    if (detail) applyBadges(card);
    return false;
  }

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
  if (!isHint(reason)) incrementStat("jobsFlagged");
  return true;
}

// Remove one reason from a card (memory, cache, DOM). Used when a skip rule
// no longer applies — a keyword removed, a keep keyword added, an undo.
export function unlabelCard(card, reason) {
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
  const allReasons = card.dataset.ljReasons ? card.dataset.ljReasons.split(",") : [];
  if (allReasons.length === 0 || state.siftPaused) return;
  const reasons = visibleReasons(allReasons);
  if (reasons.length === 0) {
    // Only hint reasons, and hints are switched off: draw nothing.
    clearBadges(card);
    delete card.dataset.ljFiltered;
    return;
  }
  card.dataset.ljFiltered = getBorderReason(reasons);

  const target = getVisibleEl(card);
  const badgeTarget = getLastVisibleEl(card);
  const drawn = drawnKey(reasons);

  // Already has correct badges → skip (cheap idempotency guard), but refresh
  // tooltips: an explanation can arrive after the badge (e.g. the user opens
  // the job and Sift captures the matching sentence).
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

  // Border color follows the highest-priority reason (negative wins over goodMatch).
  const borderReason = borderReasonFor(reasons);
  const borderColor = badgeColor(borderReason);

  for (const el of [target, badgeTarget]) {
    el.classList.add("lj-card-marked");
    el.style.setProperty("--lj-border", borderColor);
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
  // Good Match and hint badges never dim or hide on their own.
  const filterable = reasons.some(isRedFlag);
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
    if (
      !existing ||
      existing.dataset.r !== drawnKey(visibleReasons(card.dataset.ljReasons.split(",")))
    ) {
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
    syncSkipReason(card, "skippedCompany", skippedCompanyMatch(card));
    syncSkipReason(card, "skippedTitle", skippedTitleMatch(card));
    syncSkipReason(card, "outsideArea", outsideAreaForCard(card));

    if (state.processedCards.has(card)) return;
    state.processedCards.add(card);

    if (cardHasRepostedText(card)) labelCard(card, "reposted");
  });
}

export function refilterAll() {
  clearCardTextCache();
  const cards = getJobCards();
  cards.forEach((card) => {
    syncSkipReason(card, "skippedCompany", skippedCompanyMatch(card));
    syncSkipReason(card, "skippedTitle", skippedTitleMatch(card));
    syncSkipReason(card, "outsideArea", outsideAreaForCard(card));
  });
}

// Add or drop a skip-list reason so the card matches the current lists.
// `match` comes from skipped*Match: truthy = matched, "" = known no match
// (drop a stale label, e.g. restored from cache or keyword since removed),
// null = card text not readable yet (leave as is).
function syncSkipReason(card, reason, match) {
  if (state.siftPaused || match === null) return;
  const has = !!card.dataset.ljReasons?.split(",").includes(reason);
  if (match && !has) labelCard(card, reason);
  else if (!match && has) unlabelCard(card, reason);
}

// Auto-add a company to skippedCompanies (on detection of noSponsor / unpaid
// when the toggle is on). De-dupes case-insensitively, persists, re-filters,
// and toasts. The renderLists/showToast callers come from panel.js and are
// passed in to break the dom→labels→panel cycle.
//
// With autoSkipAsk on, nothing is added silently: the flagged job keeps its
// own badge, and (outside a scan, so the toast isn't instantly replaced) a
// toast offers a "Skip company" button. Each company is offered once per page.
// Every company auto-skip adds is also recorded in autoSkippedCompanies so it
// can be told apart from companies the user added by hand.
export function autoSkipCompany(card, triggerReason, { renderLists, showToast }) {
  const name = getCompanyName(card);
  if (!name) return;
  if (containsCi(state.skippedCompanies, name)) return;
  const label = BADGE_DISPLAY[triggerReason] || triggerReason;

  if (state.autoSkipAsk) {
    const lower = name.toLowerCase();
    if (state.scanning || state.autoSkipOffered.has(lower)) return;
    state.autoSkipOffered.add(lower);
    state.autoSkipToastShown = true;
    showToast(name + " flagged " + label, {
      action: {
        label: "Skip company",
        onClick: () => commitAutoSkip(name, label, { renderLists, showToast }),
      },
    });
    return;
  }

  commitAutoSkip(name, label, { renderLists, showToast });
}

function commitAutoSkip(name, label, { renderLists, showToast }) {
  if (!addUnique(state.skippedCompanies, name)) return;
  saveValue("skippedCompanies", state.skippedCompanies);
  if (addUnique(state.autoSkippedCompanies, name)) {
    saveValue("autoSkippedCompanies", state.autoSkippedCompanies);
  }
  renderLists();
  refilterAll();
  showToast("Auto-skipped: " + name + " (" + label + ")");
}
