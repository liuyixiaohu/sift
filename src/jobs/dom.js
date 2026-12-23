// Read-only DOM extraction for the jobs page.
// All functions here READ the DOM — none mutate it. (Mutations live in labels.js.)

import { BADGE_DISPLAY, NO_SPONSOR_RE, UNPAID_RE, GOOD_MATCH_RE } from "./constants.js";

// ==================== Card Detection (Core) ====================
// Returns each card's scope element (may be display:contents, contains full text for detection).
// Badge display uses getVisibleEl() to find a visible child element.
export function getJobCards() {
  const dismissBtns = document.querySelectorAll('button[aria-label*="Dismiss"]');
  if (dismissBtns.length < 2) return [];

  const cards = [];
  const seen = new WeakSet();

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

// Find the card's first visible child element (for badge/border display).
// display:contents elements have no dimensions — find the first descendant with a layout box.
export function getVisibleEl(card) {
  if (getComputedStyle(card).display !== "contents") return card;
  for (const child of card.children) {
    const d = getComputedStyle(child).display;
    if (d !== "contents" && d !== "none") return child;
  }
  // Nested display:contents — go one level deeper.
  for (const child of card.children) {
    for (const gc of child.children) {
      const d = getComputedStyle(gc).display;
      if (d !== "contents" && d !== "none") return gc;
    }
  }
  return card;
}

// Find the LAST visible child — used for badge placement so badges anchor to the
// visual bottom of display:contents cards (where children are laid out independently).
export function getLastVisibleEl(card) {
  if (getComputedStyle(card).display !== "contents") return card;
  const children = [...card.children];
  for (let i = children.length - 1; i >= 0; i--) {
    const d = getComputedStyle(children[i]).display;
    if (d !== "contents" && d !== "none") return children[i];
  }
  return getVisibleEl(card);
}

// ==================== Card Identity ====================
// LinkedIn uses two link formats:
//   1. /jobs/view/12345  (legacy/detail page)
//   2. /jobs/search-results/?currentJobId=12345  (search results page)
export function getCardJobId(card) {
  const links = card.querySelectorAll("a");
  for (const link of links) {
    const viewMatch = link.href.match(/\/jobs\/view\/(\d+)/);
    if (viewMatch) return viewMatch[1];
    try {
      const u = new URL(link.href);
      const id = u.searchParams.get("currentJobId");
      if (id) return id;
    } catch {
      // Malformed URL — silent fallthrough is intentional.
    }
  }
  return null;
}

export function getJobKey(card) {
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

// ==================== Card Title + Company ====================
// Pull the title out of the dismiss button's aria-label ("Dismiss <title> job").
// Most reliable signal in a job card — used as an anchor by both the title and
// company extractors below. Returns "" if not found (non-English locale, format
// change, etc.) so callers can fall back to a heuristic.
export function titleFromDismissButton(card) {
  const btn = card.querySelector('button[aria-label*="Dismiss"]');
  if (!btn) return "";
  const m = (btn.getAttribute("aria-label") || "").match(/^Dismiss\s+(.+?)\s+job$/);
  return m ? m[1] : "";
}

export function getJobTitle(card) {
  const fromDismiss = titleFromDismissButton(card);
  if (fromDismiss) return fromDismiss;
  const lines = getCardTextLines(card);
  return lines[1] || lines[0] || "";
}

// Anchors on the dismiss-button title and returns the line right after it.
// Uses lastIndexOf because LinkedIn renders the title twice in card.innerText
// for Promoted / sponsored listings (a screen-reader span + the visible link),
// so the company is on the line after the *last* title occurrence — not after
// the first. Falls back to a legacy line-index heuristic when the dismiss
// button isn't parseable (e.g. non-English locales).
export function getCompanyName(card) {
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

// The location line sits right after the company line ("Plano, TX (On-site)").
// Returns "" when the card has no readable location; callers must check
// looksLikeLocation before trusting it (location.js does).
export function getJobLocation(card) {
  const lines = getCardTextLines(card);
  const company = getCompanyName(card);
  if (!company) return "";
  const title = titleFromDismissButton(card);
  let idx = title ? lines.lastIndexOf(title) : -1;
  idx = idx >= 0 ? lines.indexOf(company, idx + 1) : lines.indexOf(company);
  return idx >= 0 && idx + 1 < lines.length ? lines[idx + 1] : "";
}

// Short leaf texts from the detail panel header (above "About the job"),
// e.g. "Hybrid", "Internship". Used to read LinkedIn's job-type chips.
export function getDetailHeaderTexts(panel = getDetailPanel()) {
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

// Filter out injected badge text to avoid interfering with title/company detection.
const BADGE_TEXTS = new Set(Object.values(BADGE_DISPLAY));

// Per-tick memo for getCardTextLines. innerText forces a layout, and a single
// filterJobCards / getActiveCard pass invokes getJobTitle + getCompanyName per
// card (often via getJobKey too) — without this cache that's ~3 innerText reads
// per card per tick. Callers that start a new tick (filterJobCards, refilterAll,
// getActiveCard, refreshBadges, scan loop) call clearCardTextCache() first.
let cardTextLinesCache = new WeakMap();

export function clearCardTextCache() {
  cardTextLinesCache = new WeakMap();
}

export function getCardTextLines(card) {
  if (cardTextLinesCache.has(card)) return cardTextLinesCache.get(card);
  const lines = card.innerText
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && l !== "·" && !BADGE_TEXTS.has(l));
  cardTextLinesCache.set(card, lines);
  return lines;
}

// ==================== Card Text Detectors ====================
export function cardHasRepostedText(card) {
  // Only trust LinkedIn's leaf metadata, not arbitrary card text. In
  // particular, labelCard() injects a "Reposted" badge into the card; a broad
  // textContent search would then detect our own badge forever after.
  for (const el of card.querySelectorAll("strong, span, li, time, p")) {
    if (el.children.length > 0 || el.closest(".lj-badges")) continue;
    if (/^reposted(?:\s|$)/i.test(el.textContent.trim())) return true;
  }
  return false;
}

// Match the standalone status, including LinkedIn's compact metadata row.
export function cardHasViewedText(card) {
  return [...card.querySelectorAll("span, li, time, p, strong")].some(
    (el) =>
      !el.children.length &&
      !el.closest(".lj-badges") &&
      /^Viewed(?:\s*[·•]|$)/i.test(el.textContent.trim())
  );
}

export function cardHasAppliedText(card) {
  // LinkedIn renders "Applied" as a leaf <span> or <li> inside job card metadata.
  for (const el of card.querySelectorAll("span, li, time, p")) {
    if (
      el.children.length === 0 &&
      el.textContent.trim() === "Applied" &&
      !el.closest(".lj-badges")
    ) {
      return true;
    }
  }
  return false;
}

// ==================== Detail Panel ====================
// LinkedIn also puts currentJobId on unrelated links such as "Show all".
// Prefer the title permalink. In anonymous layouts, match a visible card title.
function findTitleLink(panel) {
  const direct = [...panel.querySelectorAll('a[href*="/jobs/view/"]')].find((a) =>
    a.textContent.trim()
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

export function getDetailPanel() {
  // Never fall back to document.body. During a two-pane transition the body
  // contains every result card, so one card's native "Reposted" text could be
  // attributed to whichever card the URL already points at.
  const panel =
    document.querySelector(".jobs-details") ||
    document.querySelector("main article") ||
    document.querySelector('main [class*="job-details"]');
  if (panel && findTitleLink(panel)) return panel;

  // Search results can use anonymous wrappers. Find the smallest ancestor
  // containing both the description heading and the rendered job title.
  for (const heading of document.querySelectorAll('h2, [role="heading"]')) {
    if (heading.textContent.trim() !== "About the job") continue;
    for (let el = heading.parentElement; el && el !== document.body; el = el.parentElement) {
      if (el.querySelector('button[aria-label^="Dismiss "][aria-label$=" job"]')) break;
      if (findTitleLink(el)) return el;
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

// A snapshot is only valid for this synchronous pass. Re-read after every
// navigation or await because the detail panel can be replaced at any time.
export function readDetail() {
  const panel = getDetailPanel();
  const link = panel && findTitleLink(panel);
  const id = jobIdFromLink(link);
  const title = link?.textContent.trim() || "";
  const text = panel ? getDetailText() : "";
  const fingerprint = [id, title, text.trim().slice(0, 200)].filter(Boolean).join("|");
  return { panel, id, title, text, fingerprint };
}

export function detailMatchesCard(card, detail = readDetail()) {
  const cardId = getCardJobId(card);
  const { panel, id: detailId } = detail;
  if (cardId && detailId) return cardId === detailId;

  // Identity links are preferred, but retain a conservative title fallback
  // for LinkedIn cohorts that omit the job ID from the detail header.
  const detailTitle = detail.title.toLowerCase();
  const cardTitle = getJobTitle(card).toLowerCase();
  if (!detailTitle || detailTitle !== cardTitle) return false;
  const matches = getJobCards().filter((item) => getJobTitle(item).toLowerCase() === cardTitle);
  if (matches.length < 2) return true;
  // The same role can be listed separately in different locations.
  const header = (panel.innerText || "").split("About the job")[0].slice(0, 500);
  const located = matches.filter((item) => {
    const place = cardLocation(item);
    return place && header.split("\n").some((line) => line.split(/[·•]/)[0].trim() === place);
  });
  return located.length === 1 && located[0] === card;
}

export function detailPanelHasReposted(detail = getDetailPanel()) {
  // "Reposted" appears near the top of the detail panel in a <strong> or <span>.
  if (!detail) return false;
  const header = (detail.innerText || "").split("About the job")[0].slice(0, 500);
  if (/[·•]\s*reposted\s+\d+\s+\w+\s+ago\b/i.test(header)) return true;
  for (const node of detail.querySelectorAll("strong, span, time, p, h2")) {
    if (node.matches("h2") && node.textContent.trim() === "About the job") break;
    if (node.closest("#lj-filter-panel, .lj-badges")) continue;
    const t = node.textContent.trim();
    // LinkedIn may put location, posting age and applicant count in one paragraph.
    if (t.length < 300 && /(?:^|[·•]\s*)reposted\s+\d+\s+\w+\s+ago\b/i.test(t)) return true;
    if (!node.children.length && /^reposted$/i.test(t)) return true;
  }
  return false;
}

export function getDetailText() {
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

export function detailHasNoSponsorship(text) {
  return NO_SPONSOR_RE.test(text);
}
export function detailHasUnpaid(text) {
  return UNPAID_RE.test(text);
}

// LinkedIn Premium's "Assessing your job match" panel announces the match tier
// in a single leaf <p>. We detect the HIGH tier only — the unique substring is
// "match the required qualifications well". The match panel lives outside
// "About the job" (its own <h2>), so getDetailText() can't see it — we scope a
// small <p> scan to <main>/<article>. Note: the Premium panel loads
// asynchronously (~5–8 s) after click, so checkDetailPanel() must re-evaluate
// goodMatch on later mutations even when the panel fingerprint is stable.
export function detailHasGoodMatch() {
  const ps = document.querySelectorAll("main p, article p");
  for (const p of ps) {
    if (p.children.length > 0) continue;
    const t = p.textContent;
    if (t.length < 30) continue;
    if (GOOD_MATCH_RE.test(t)) return true;
  }
  return false;
}
