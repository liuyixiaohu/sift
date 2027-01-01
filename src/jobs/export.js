// Read-only extraction of currently visible (non-hidden) LinkedIn job cards
// for CSV export. Never paginates, scrolls, fetches, or mutates the DOM.

import {
  clearCardTextCache,
  getCardJobId,
  getCompanyName,
  getJobCards,
  getJobLocation,
  getJobTitle,
  getVisibleEl,
} from "./dom.js";
import { looksLikeLocation, parseLocationLine } from "./location.js";

const WORKPLACE_EXACT_RE = /^(on-site|hybrid|remote)$/i;
const WORKPLACE_CANONICAL = {
  "on-site": "On-site",
  hybrid: "Hybrid",
  remote: "Remote",
};

const POSTED_TIME_RE =
  /^(?:reposted\s+)?(?:\d+\s+(?:second|minute|hour|day|week|month|year)s?\s+ago|\d+\s*(?:s|m|min|mins|h|hr|hrs|d|w|wk|wks|mo|mos|y|yr|yrs)\s+ago|just now|today|yesterday)$/i;

function isHiddenByStyle(el) {
  if (!el) return false;
  if (el.hidden) return true;
  if (typeof getComputedStyle !== "function") return false;
  const style = getComputedStyle(el);
  return style?.display === "none" || style?.visibility === "hidden";
}

/**
 * Returns true when a job card is visible and not hidden by Sift.
 * Dimmed cards (lj-card-dimmed) remain visible and are included.
 */
export function isCardVisibleForExport(card) {
  if (!card) return false;
  // Sift applies lj-card-hidden to getVisibleEl(card). On display:contents
  // cards, checking querySelector also catches the case where hiding the sole
  // visible child causes getVisibleEl() to fall back to the card wrapper.
  if (card.classList?.contains("lj-card-hidden") || card.querySelector?.(".lj-card-hidden")) {
    return false;
  }

  const visibleEl = getVisibleEl(card);
  if (visibleEl.classList?.contains("lj-card-hidden")) return false;

  // Walk up from visibleEl to catch hidden cards or hidden containers.
  const stopAt = typeof document !== "undefined" ? document.body : null;
  for (let node = visibleEl; node && node !== stopAt; node = node.parentElement) {
    if (isHiddenByStyle(node)) return false;
  }
  return true;
}

const COMPONENT_KEY_RE = /^job-card-component-ref-(\d+)$/;

/**
 * Extracts a canonical LinkedIn job URL from the card when a job ID link or
 * componentkey="job-card-component-ref-<id>" attribute is present. Leaves
 * blank if no numeric job ID can be read from the card.
 */
export function getJobUrl(card) {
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
      // Malformed href — try next link.
    }
  }
  if (fallbackJobId) return fallbackJobId;
  const jobId = getCardJobId(card);
  if (jobId && /^\d+$/.test(jobId)) {
    return `https://www.linkedin.com/jobs/view/${jobId}/`;
  }
  const keyEls = [
    ...(card.matches?.('[componentkey^="job-card-component-ref-"]') ? [card] : []),
    ...(card.querySelectorAll?.('[componentkey^="job-card-component-ref-"]') || []),
  ];
  for (const el of keyEls) {
    const key = el.getAttribute?.("componentkey") || "";
    const match = key.match(COMPONENT_KEY_RE);
    if (match) {
      return `https://www.linkedin.com/jobs/view/${match[1]}/`;
    }
  }
  return "";
}

function getWorkplaceType(card, parsedWorkplace) {
  if (parsedWorkplace) return parsedWorkplace;
  for (const el of card.querySelectorAll("span, li, div, p")) {
    if (el.children.length > 0 || el.closest(".lj-badges")) continue;
    const text = el.textContent.trim();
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

/**
 * Reads posted time from <time> or leaf metadata text if explicitly shown.
 * Returns "" when absent rather than guessing.
 */
export function getJobPostedTime(card) {
  for (const timeEl of card.querySelectorAll("time")) {
    if (timeEl.closest(".lj-badges")) continue;
    const match = matchPostedTimeSegment(timeEl.textContent.trim());
    if (match) return match;
  }
  for (const el of card.querySelectorAll("span, li, p, strong")) {
    if (el.children.length > 0 || el.closest(".lj-badges")) continue;
    const match = matchPostedTimeSegment(el.textContent.trim());
    if (match) return match;
  }
  return "";
}

function isCardDimmed(card) {
  return !!(
    card?.classList?.contains("lj-card-dimmed") || card?.querySelector?.(".lj-card-dimmed")
  );
}

/**
 * Collects currently visible, non-hidden job cards from the live DOM.
 */
export function collectVisibleJobs() {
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
    const parsedLocation = hasLocation
      ? parseLocationLine(rawLocation)
      : { place: "", workplace: "" };

    jobs.push({
      title,
      company,
      location: parsedLocation.place,
      workplaceType: getWorkplaceType(card, parsedLocation.workplace),
      postedTime: getJobPostedTime(card),
      url,
      siftFlag: isCardDimmed(card) ? "dimmed" : "",
    });
  }

  return jobs;
}
