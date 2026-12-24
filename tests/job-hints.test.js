import { describe, expect, it } from "vitest";
import { detectJobHints, explainMatch, HINT_REASONS, snippetAround } from "../src/jobs/hints.js";
import { NO_SPONSOR_RE } from "../src/jobs/constants.js";

const reasonsOf = (text) => detectJobHints(text).map((h) => h.reason);

describe("detectJobHints", () => {
  it("returns nothing for empty or plain text", () => {
    expect(detectJobHints("")).toEqual([]);
    expect(detectJobHints(undefined)).toEqual([]);
    expect(reasonsOf("We build data tools for analysts.")).toEqual([]);
  });

  it.each([
    ["This is a Summer 2027 internship based in Austin.", "hintSummer"],
    ["Join our 12-week summer internship program.", "hintSummer"],
    ["Internship - Summer, June to August.", "hintSummer"],
    ["Interns work 40 hours per week on site.", "hintFullTime"],
    ["This is a full-time internship.", "hintFullTime"],
    ["Must be currently pursuing a Bachelor's degree in CS.", "hintUndergrad"],
    ["Open to rising juniors and seniors.", "hintUndergrad"],
    ["You must return to school after the internship.", "hintReturnToSchool"],
    [
      "Candidates continuing their studies after the internship are preferred.",
      "hintReturnToSchool",
    ],
    ["This is a part-time role during the semester.", "hintPartTime"],
    ["Expect 15-20 hours per week.", "hintPartTime"],
    ["Starts in Spring 2027 and runs through May.", "hintSpring"],
    ["A spring semester co-op on our data team.", "hintSpring"],
  ])("flags %j as %s", (text, reason) => {
    expect(reasonsOf(text)).toContain(reason);
  });

  it("does not treat a degree requirement open to graduate students as undergrad-only", () => {
    expect(reasonsOf("Currently pursuing a Bachelor's or Master's degree.")).not.toContain(
      "hintUndergrad"
    );
    expect(reasonsOf("Pursuing a BS, MS, or MBA in a related field.")).not.toContain(
      "hintUndergrad"
    );
  });

  it("does not read benefits or unrelated numbers as hints", () => {
    const text =
      "We offer 12 weeks of parental leave, a spring cleaning stipend, and 401(k). " +
      "Bachelor's degree required. Over 40 hours of training content.";
    expect(reasonsOf(text)).toEqual([]);
  });

  it("does not call 40 hours a week part-time", () => {
    expect(reasonsOf("40 hours per week")).toEqual(["hintFullTime"]);
  });

  it("reports at most one hit per reason, in a stable order, with the matched text", () => {
    const hints = detectJobHints(
      "Spring 2027, part-time (15 hours per week), then a summer 2027 internship, 40 hours per week."
    );
    expect(hints.map((h) => h.reason)).toEqual([
      "hintSummer",
      "hintFullTime",
      "hintPartTime",
      "hintSpring",
    ]);
    expect(hints[0].detail).toMatch(/^Matched “summer 2027 internship” in: /);
    for (const h of hints) expect(HINT_REASONS).toContain(h.reason);
  });
});

// Wording seen in real LinkedIn job descriptions (Dec 2026 live test). Rule
// matching can't be perfect; these cover the cheap, high-confidence cases.
describe("detectJobHints false positives and misses from live listings", () => {
  it.each([
    [
      "This position is based in Milpitas and is not open to remote work at this time.",
      "hintRemote",
    ],
    ["No remote option is available for this role.", "hintRemote"],
    ["Benefits are available to both full-time and part-time TE employees.", "hintPartTime"],
    ["Medical coverage for part-time employees is prorated.", "hintPartTime"],
    ["Pursuing a degree with an expected Spring 2027 graduation date.", "hintSpring"],
    ["Candidates graduating in Spring 2027 are welcome.", "hintSpring"],
    ["Strong performers may convert to a full-time position upon graduation.", "hintFullTime"],
    ["There is potential for a full-time role after graduation.", "hintFullTime"],
    // Two structured fields on separate lines, not one phrase.
    ["Job Type: Full Time\n\nPosition Type: Intern", "hintFullTime"],
  ])("does not flag %j as %s", (text, reason) => {
    expect(reasonsOf(text)).not.toContain(reason);
  });

  it.each([
    ["This is a full-time, hybrid position based out of the Emeryville office.", "hintFullTime"],
    ["This is a full-time on-site role in Austin.", "hintFullTime"],
    ["The internship may be remote during the academic semester.", "hintRemote"],
    ["This is a paid, part-time position of 25-40 hours per week.", "hintPartTime"],
    ["This program is during Spring 2027 (February 8 to April 30).", "hintSpring"],
  ])("still flags %j as %s", (text, reason) => {
    expect(reasonsOf(text)).toContain(reason);
  });
});

describe("explainMatch / snippetAround", () => {
  it("quotes the matched phrase with surrounding context", () => {
    const text =
      "About the job. " +
      "x".repeat(100) +
      " Applicants must be authorized to work without sponsorship. " +
      "y".repeat(100);
    const out = explainMatch(NO_SPONSOR_RE, text);
    expect(out).toMatch(/^Matched “without sponsorship” in: …/);
    expect(out).toContain("authorized to work without sponsorship.");
    expect(out.endsWith("…")).toBe(true);
  });

  it("returns null when nothing matches", () => {
    expect(explainMatch(NO_SPONSOR_RE, "We sponsor visas.")).toBeNull();
    expect(explainMatch(NO_SPONSOR_RE, "")).toBeNull();
  });

  it("collapses whitespace and omits ellipses when the snippet is the whole text", () => {
    expect(snippetAround("a  b\n\nc", 0, 1)).toBe("a b c");
  });
});
