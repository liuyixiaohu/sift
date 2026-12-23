// Sift jobs page — static configuration.
// Pure data + a small pure function (getBorderReason). No DOM, no chrome APIs.

import { keywordsToRegex } from "../shared/matching.js";
import { HINT_REASONS } from "./hints.js";

// Detail-text keyword lists for the No Sponsor / Unpaid detectors.
export const NO_SPONSOR_KEYWORDS = [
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
  "without requiring sponsorship",
];
export const NO_SPONSOR_RE = keywordsToRegex(NO_SPONSOR_KEYWORDS);

export const UNPAID_KEYWORDS = [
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
  "this is a volunteer",
];
export const UNPAID_RE = keywordsToRegex(UNPAID_KEYWORDS);

// LinkedIn Premium "Assessing your job match" — HIGH tier verbiage.
// See learning_verify_dom_before_fix memory + PR #30 for the live-DOM verification.
export const GOOD_MATCH_RE = /match the required qualifications well/i;

// Badge display names (rendered text on each pill).
export const BADGE_DISPLAY = {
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
  hintTypeConflict: "Type unclear",
};

// Per-reason colors. Negative signals share the brand rose; positive signals (goodMatch) use brand green.
export const BADGE_RED = "#D9797B";
export const BADGE_GREEN = "#5a8a6e";
// Caution hints (timing / level signals worth a look, not red flags).
export const BADGE_AMBER = "#B8893B";
export const BADGE_COLORS = {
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
  hintTypeConflict: BADGE_AMBER,
};

// Fallback hover tooltip per reason. labels.js prefers a specific
// explanation (which keyword, company, or sentence matched) when it has one.
export const BADGE_TOOLTIP = {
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
  hintTypeConflict: "LinkedIn's job type and the job description disagree",
};

// Reasons that label a card without counting as a red flag: they never
// dim or hide it, and never stop Scan Jobs from opening it.
export const NON_FILTERING_REASONS = new Set(["goodMatch", ...HINT_REASONS]);
export function isFilteringReason(reason) {
  return !NON_FILTERING_REASONS.has(reason);
}

// Border color priority — first matching reason determines the card's left-border color.
// goodMatch is at the end so any negative signal still owns the border.
export const BORDER_PRIORITY = [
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
  "hintRemote",
];

export function getBorderReason(reasons) {
  for (const r of BORDER_PRIORITY) {
    if (reasons.includes(r)) return r;
  }
  return reasons[0];
}

// Auto-scan delay between cards (ms). LinkedIn rate-limits parallel detail loads.
export const SCAN_DELAY_MS = 1500;
