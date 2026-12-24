// Location, workplace type and job type, read from LinkedIn's own fields.
// Pure functions: no DOM, no chrome APIs, no state.
//
// Validation that shaped this module (25 "Spring Intern" listings, each card
// compared with its detail panel and job description, Dec 2026):
//   - Location: the card's location line matched the detail panel 25/25 and
//     never contradicted the job description. Reliable enough to filter on.
//   - Workplace (On-site / Hybrid / Remote): on the card for 13/25, in the
//     detail panel for 23/25; 1 of 9 descriptions that state it disagreed.
//     Remote listings are let through; LinkedIn's label is shown, not trusted.
//   - Job type (Full-time / Part-time / Internship): "Internship" says
//     nothing about hours, and two postings of the same job carried different
//     types. Only ever used as a hint, cross-checked with the description.

import { findWordMatch } from "../shared/lists.js";

export const WORKPLACE_TYPES = ["On-site", "Hybrid", "Remote"];
export const JOB_TYPES = ["Full-time", "Part-time", "Internship", "Contract", "Temporary"];

// A card line counts as a location only if it looks like one, so a missing
// location line never makes Sift read "Medical, +1 benefit" as a place.
const LOCATION_SHAPE =
  /\((?:On-site|Hybrid|Remote)\)\s*$|^Remote\b|,\s*[A-Z]{2}\b|\b(?:Area|Metropolitan|United States|County)\b|,\s*[A-Z][a-z]+/;

export function looksLikeLocation(line) {
  return (
    typeof line === "string" && line.length > 0 && line.length < 120 && LOCATION_SHAPE.test(line)
  );
}

/**
 * "Plano, TX (On-site)" → { place: "Plano, TX", workplace: "On-site" }
 * "United States (Remote)" → { place: "United States", workplace: "Remote" }
 * "Berkeley, CA" → { place: "Berkeley, CA", workplace: "" }
 */
export function parseLocationLine(line) {
  if (typeof line !== "string") return { place: "", workplace: "" };
  const m = line.match(/^(.*?)\s*\((On-site|Hybrid|Remote)\)\s*$/);
  if (m) return { place: m[1].trim(), workplace: m[2] };
  if (/^Remote\b/i.test(line.trim())) return { place: line.trim(), workplace: "Remote" };
  return { place: line.trim(), workplace: "" };
}

/**
 * Decide whether a listed location is outside the user's areas.
 * Returns:
 *   null  — can't tell (no readable location); callers leave the card alone
 *   ""    — inside an area, remote (when allowed), or the filter is off
 *   text  — the listed location, when it's outside every area
 */
export function outsideAreaMatch(locationLine, allowedAreas, { allowRemote = true } = {}) {
  if (!Array.isArray(allowedAreas) || allowedAreas.length === 0) return "";
  if (!looksLikeLocation(locationLine)) return null;
  const { place, workplace } = parseLocationLine(locationLine);
  if (allowRemote && workplace === "Remote") return "";
  if (findWordMatch(place, allowedAreas)) return "";
  return locationLine.trim();
}

/**
 * Exact-text chips from the detail panel header, e.g. ["Hybrid", "Internship"].
 * `texts` is a list of short leaf texts from the header.
 */
export function pickJobChips(texts) {
  const wanted = new Set([...WORKPLACE_TYPES, ...JOB_TYPES]);
  const out = [];
  for (const t of texts || []) {
    const s = typeof t === "string" ? t.trim() : "";
    if (wanted.has(s) && !out.includes(s)) out.push(s);
  }
  return out;
}

/**
 * Cross-check LinkedIn's job type with what the description says.
 * `jdHints` are reasons from detectJobHints (e.g. ["hintPartTime"]).
 * Returns at most one { reason, detail } hint, or null.
 */
export function jobTypeHint(chips, jdHints) {
  // Only Full-time / Part-time describe hours. An "Internship" chip can sit
  // before them in the header, so skip it rather than stop at it.
  const type = (chips || []).find((c) => c === "Full-time" || c === "Part-time");
  if (!type) return null;
  const jdPart = jdHints.includes("hintPartTime");
  const jdFull = jdHints.includes("hintFullTime");
  if (type === "Full-time" && jdPart && !jdFull) {
    return {
      reason: "hintTypeConflict",
      detail: "LinkedIn lists this job as Full-time, but the description mentions part-time hours",
    };
  }
  if (type === "Part-time" && jdFull && !jdPart) {
    return {
      reason: "hintTypeConflict",
      detail: "LinkedIn lists this job as Part-time, but the description mentions full-time hours",
    };
  }
  if (type === "Full-time" && !jdFull && !jdPart) {
    return {
      reason: "hintFullTime",
      detail: "LinkedIn lists this job as Full-time; the description doesn't state hours",
    };
  }
  if (type === "Part-time" && !jdPart && !jdFull) {
    return {
      reason: "hintPartTime",
      detail: "LinkedIn lists this job as Part-time; the description doesn't state hours",
    };
  }
  return null;
}
