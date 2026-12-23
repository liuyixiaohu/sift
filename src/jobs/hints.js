// Job-description hints and match explanations. Pure functions: no DOM, no
// chrome APIs, no state — so they are cheap to unit-test.
//
// Two jobs:
//   1. explainMatch(): turn a regex hit in the "About the job" text into a
//      short human-readable reason ("matched “without sponsorship” in …").
//      Used for the hover tooltip on red badges.
//   2. detectJobHints(): opt-in, hint-only badges for common timing / level
//      signals (Summer, Full-time, Undergrad, Return to school, Part-time,
//      Spring). Hints never dim or hide a card — they only add a pill.

const SNIPPET_RADIUS = 60;

/**
 * Short excerpt of `text` around [index, index + length), whitespace
 * collapsed, with ellipses where it was cut.
 */
export function snippetAround(text, index, length, radius = SNIPPET_RADIUS) {
  if (typeof text !== "string" || index < 0) return "";
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + length + radius);
  const body = text.slice(start, end).replace(/\s+/g, " ").trim();
  return (start > 0 ? "…" : "") + body + (end < text.length ? "…" : "");
}

/**
 * Run `re` against `text` and describe the first hit, or return null.
 * `re` must not be global/sticky (lastIndex would make results stateful).
 */
export function explainMatch(re, text) {
  if (typeof text !== "string" || !text) return null;
  const m = re.exec(text);
  if (!m) return null;
  return `Matched “${m[0]}” in: ${snippetAround(text, m.index, m[0].length)}`;
}

// ==================== Hint detectors ====================
// Each entry: reason id, regex, optional reject(text, match) to drop a hit
// that is really something else. Regexes are deliberately conservative —
// these are hints, and the product principle is to avoid ruling out
// opportunities on ambiguous wording.

const YEAR = "20\\d{2}";

export const HINT_RULES = [
  {
    reason: "hintSummer",
    re: new RegExp(
      [
        `\\bsummer\\s+(?:${YEAR}\\s+)?(?:intern(?:ship)?s?|program|co-?op)\\b`,
        `\\b(?:intern(?:ship)?|co-?op)\\s*[-–,(]?\\s*summer\\b`,
        `\\bsummer\\s+${YEAR}\\b`,
        `\\b(?:10|11|12)[-\\s]weeks?\\s+(?:paid\\s+)?(?:summer\\s+)?(?:internship|program)\\b`,
      ].join("|"),
      "i"
    ),
  },
  {
    reason: "hintFullTime",
    re: /\b40\+?\s*(?:hours|hrs)\s*(?:per|a|\/|each)?\s*week\b|\bfull[-\s]time\s+(?:summer\s+)?(?:internship|intern|co-?op)\b/i,
  },
  {
    reason: "hintUndergrad",
    re: /\b(?:pursuing|enrolled\s+in|working\s+towards?|candidate\s+for)\s+(?:a|an|your)?\s*(?:bachelor'?s|undergraduate|B\.?S\.?|B\.?A\.?)(?=[\s,.;)]|$)|\brising\s+(?:sophomore|junior|senior)s?\b|\bundergraduate\s+students?\s+only\b/i,
    // "pursuing a Bachelor's or Master's degree" is open to grad students.
    reject: (text, m) =>
      /master|mba|graduate|ph\.?\s?d/i.test(
        text.slice(m.index + m[0].length, m.index + m[0].length + 60)
      ),
  },
  {
    reason: "hintReturnToSchool",
    re: /\breturn(?:ing)?\s+to\s+(?:school|campus|(?:your|an?|their)\s+(?:academic\s+)?(?:program|studies|degree(?:\s+program)?))\b|\bcontinu(?:e|ing)\s+(?:your\s+|their\s+)?(?:studies|education|enrollment)\s+(?:after|following)\b/i,
  },
  {
    reason: "hintPartTime",
    re: /\bpart[-\s]time\b|\b(?:[1-2]\d)(?:\s*(?:-|–|to)\s*[1-2]\d)?\s*(?:hours|hrs)\s*(?:per|a|\/|each)\s*week\b/i,
  },
  {
    reason: "hintRemote",
    re: /\b(?:fully|100%)\s+remote\b|\bremote\s+(?:option|eligible|friendly|work|role|position|internship|during)\b|\bwork(?:ing)?\s+remotely\b|\bmay\s+be\s+(?:fully\s+)?remote\b/i,
  },
  {
    reason: "hintSpring",
    re: new RegExp(`\\bspring\\s+(?:${YEAR}|semester|term|quarter|internship|co-?op)\\b`, "i"),
  },
];

// hintTypeConflict comes from location.js#jobTypeHint (LinkedIn's job type vs
// the description), not from a description regex, but it is a hint all the same.
export const HINT_REASONS = [...HINT_RULES.map((r) => r.reason), "hintTypeConflict"];

/**
 * Scan job-description text for hint signals.
 * Returns [{ reason, detail }] in HINT_RULES order, at most one per reason.
 */
export function detectJobHints(text) {
  if (typeof text !== "string" || !text) return [];
  const out = [];
  for (const rule of HINT_RULES) {
    const re = new RegExp(rule.re.source, "gi");
    let m;
    while ((m = re.exec(text)) !== null) {
      if (!rule.reject || !rule.reject(text, m)) {
        out.push({
          reason: rule.reason,
          detail: `Matched “${m[0]}” in: ${snippetAround(text, m.index, m[0].length)}`,
        });
        break;
      }
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  return out;
}
