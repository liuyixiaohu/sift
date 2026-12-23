// Active-card orchestration: identify which card the user is viewing,
// click into a card, run detail-panel detectors, dispatch events.

import { BADGE_DISPLAY, NO_SPONSOR_RE, UNPAID_RE } from "./constants.js";
import { detectJobHints, explainMatch } from "./hints.js";
import { jobTypeHint, pickJobChips } from "./location.js";
import { state } from "./state.js";
import {
  clearCardTextCache,
  detailHasGoodMatch,
  detailHasNoSponsorship,
  detailHasUnpaid,
  detailMatchesCard,
  detailPanelHasReposted,
  getDetailHeaderTexts,
  getCardJobId,
  readDetail,
  getJobCards,
  getJobTitle,
  getVisibleEl,
} from "./dom.js";
import { autoSkipCompany, labelCard } from "./labels.js";
import { showToast } from "./toast.js";

// ==================== Get Currently Active Card ====================
export function getActiveCard(detail = readDetail()) {
  // New tick — invalidate the per-tick cache before the per-card title scan
  // below so a card whose title just changed isn't matched against stale text.
  clearCardTextCache();
  const cards = getJobCards();
  if (cards.length === 0) return null;

  // Prefer the identity rendered inside the detail panel. LinkedIn updates the
  // URL before replacing the old detail DOM, so URL-first matching can assign
  // the previous job's flags to the newly-clicked card.
  const detailJobId = detail.id;
  if (detailJobId) {
    for (const card of cards) {
      if (getCardJobId(card) === detailJobId) return card;
    }
  }

  // Use the same identity checks for manual actions and scans.
  const title = detail.title.toLowerCase();
  if (title) {
    return (
      cards.find(
        (card) => getJobTitle(card).toLowerCase() === title && detailMatchesCard(card, detail)
      ) || null
    );
  }

  // URL is a final fallback only when the rendered detail panel exposes no
  // usable identity. It remains useful during initial page hydration.
  const urlMatch = location.href.match(/currentJobId=(\d+)/);
  if (urlMatch) {
    const jobId = urlMatch[1];
    for (const card of cards) {
      if (getCardJobId(card) === jobId) return card;
    }
  }

  return null;
}

// ==================== Click Card (multi-strategy) ====================
// Priority: safe job-permalink link > card's own role=button wrapper > visible
// child > card itself. The old "first <a>" fallback accidentally hit
// LinkedIn's inline help links (e.g. "How AI search works") that LinkedIn
// now injects into some job-card layouts, opening a new tab mid-scan. We
// restrict link targets to the job's own permalink shapes.
// display:contents elements have no layout box, so direct click() may not work.
export function clickCard(card) {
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
      cancelable: true,
    })
  );
  target.dispatchEvent(
    new KeyboardEvent("keyup", {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      bubbles: true,
      cancelable: true,
    })
  );
}

// Safe click target: prefer links whose href is clearly a LinkedIn job
// permalink. Falls back to the card's own role=button wrapper, then the first
// visible child, then the card. Never follows /help/, /learning/, or any
// cross-origin link — those exist inside job cards on some cohorts (e.g. the
// "How AI search works" help link) and would open a new tab mid-scan.
export function pickClickTarget(card) {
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
  // Reject cross-origin anchors even when the path looks job-like — the host
  // is the invariant. A LinkedIn job is only ever on linkedin.com.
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

// ==================== Detail Panel Checks ====================
// Scan path passes card reference directly (100% accurate); passive detection uses getActiveCard().
// `renderLists` is injected so labels.js can poke the panel UI without depending on it.
export function checkDetailForCard(card, { renderLists }, detail = readDetail()) {
  // The caller may hold the intended card while LinkedIn is still showing the
  // previous card's details. Do not classify until both identities agree.
  if (!detailMatchesCard(card, detail)) return false;
  let labeled = false;
  if (detailPanelHasReposted(detail.panel)) {
    labeled = labelCard(card, "reposted") || labeled;
  }
  if (state.sponsorCheckEnabled && detailHasNoSponsorship(detail.text)) {
    labeled = labelCard(card, "noSponsor", explainMatch(NO_SPONSOR_RE, detail.text)) || labeled;
    if (state.autoSkipDetected) autoSkipCompany(card, "noSponsor", { renderLists, showToast });
  }
  if (state.unpaidCheckEnabled && detailHasUnpaid(detail.text)) {
    labeled = labelCard(card, "unpaid", explainMatch(UNPAID_RE, detail.text)) || labeled;
    if (state.autoSkipDetected) autoSkipCompany(card, "unpaid", { renderLists, showToast });
  }
  if (detailHasGoodMatch()) {
    labeled = labelCard(card, "goodMatch") || labeled;
  }
  // Opt-in hints: informational only (never dim/hide, never auto-skip).
  if (state.jobHintsEnabled) {
    const hints = detectJobHints(detail.text);
    // LinkedIn's job-type chip, cross-checked with the description. Never a
    // red flag: validation showed the chip is often vague ("Internship").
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

// Triggered when the user clicks a card — runs the full detection pass on
// fingerprint change, and re-evaluates only goodMatch on stable fingerprints
// (Premium "Assessing your job match" loads asynchronously after click).
export function checkDetailPanel({ renderLists }) {
  const detail = readDetail();
  const { fingerprint } = detail;
  if (!fingerprint) return;

  const activeCard = getActiveCard(detail);
  if (!activeCard) return;

  if (fingerprint !== state.lastDetailText) {
    state.lastDetailText = fingerprint;
    const labeled = checkDetailForCard(activeCard, { renderLists }, detail);
    // Don't cover an "ask before auto-skip" toast with the generic one.
    const asked = state.autoSkipToastShown;
    state.autoSkipToastShown = false;
    if (labeled && !state.scanning && !asked) {
      const reasons = (activeCard.dataset.ljReasons || "").split(",");
      showToast("Flagged: " + reasons.map((r) => BADGE_DISPLAY[r] || r).join(", "));
    }
    return;
  }

  // Same job still selected — re-check only goodMatch (cheap, async-loading).
  const reasons = (activeCard.dataset.ljReasons || "").split(",");
  if (
    !reasons.includes("goodMatch") &&
    detailHasGoodMatch() &&
    detailMatchesCard(activeCard, detail)
  ) {
    labelCard(activeCard, "goodMatch");
    if (!state.scanning) showToast("Flagged: " + BADGE_DISPLAY.goodMatch);
  }
}
