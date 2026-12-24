import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseHTML } from "linkedom";
import {
  jobTypeHint,
  looksLikeLocation,
  outsideAreaMatch,
  parseLocationLine,
  pickJobChips,
} from "../src/jobs/location.js";
import { detectJobHints } from "../src/jobs/hints.js";
import { explainReason, outsideAreaForCard } from "../src/jobs/labels.js";
import { state } from "../src/jobs/state.js";

const BAY_AREA = ["San Francisco Bay Area", "San Francisco", "Oakland", "Berkeley", "Milpitas"];

// Location lines as they appeared on 25 real "Spring Intern" cards (Dec 2026).
const SAMPLE = [
  ["Berkeley, CA", ""],
  ["Needham, MA", "Needham, MA"],
  ["Austin, TX (Hybrid)", "Austin, TX (Hybrid)"],
  ["Houston, TX", "Houston, TX"],
  ["Oakland, CA (On-site)", ""],
  ["San Francisco Bay Area (Hybrid)", ""],
  ["Plano, TX (On-site)", "Plano, TX (On-site)"],
  ["McLean, VA (On-site)", "McLean, VA (On-site)"],
  ["Boston, MA (On-site)", "Boston, MA (On-site)"],
  ["Cincinnati, OH (On-site)", "Cincinnati, OH (On-site)"],
  ["Beverly Hills, CA", "Beverly Hills, CA"],
  ["San Diego, CA (Hybrid)", "San Diego, CA (Hybrid)"],
  ["Quincy, MA", "Quincy, MA"],
  ["Seattle, WA", "Seattle, WA"],
  ["Springville, UT (On-site)", "Springville, UT (On-site)"],
  ["New York City Metropolitan Area", "New York City Metropolitan Area"],
  ["Los Angeles, CA (On-site)", "Los Angeles, CA (On-site)"],
  ["Henderson, NV", "Henderson, NV"],
  ["Sunnyvale, CA", "Sunnyvale, CA"],
  ["San Francisco, CA (Hybrid)", ""],
  ["Canton, OH", "Canton, OH"],
  ["Dallas, TX", "Dallas, TX"],
  ["Newtown Square, PA (Hybrid)", "Newtown Square, PA (Hybrid)"],
  ["Milpitas, CA", ""],
  ["Alexandria, VA (On-site)", "Alexandria, VA (On-site)"],
];

describe("parseLocationLine", () => {
  it.each([
    ["Plano, TX (On-site)", "Plano, TX", "On-site"],
    ["San Francisco Bay Area (Hybrid)", "San Francisco Bay Area", "Hybrid"],
    ["United States (Remote)", "United States", "Remote"],
    ["Remote", "Remote", "Remote"],
    ["Berkeley, CA", "Berkeley, CA", ""],
  ])("%j", (line, place, workplace) => {
    expect(parseLocationLine(line)).toEqual({ place, workplace });
  });
});

describe("looksLikeLocation", () => {
  it("accepts real location lines and rejects card metadata", () => {
    for (const [line] of SAMPLE) expect(looksLikeLocation(line), line).toBe(true);
    for (const line of ["Medical, +1 benefit", "$49/hr", "Viewed", "3 connections work here", ""]) {
      expect(looksLikeLocation(line), line).toBe(false);
    }
  });
});

describe("outsideAreaMatch", () => {
  it("is off when no areas are set (existing behavior)", () => {
    expect(outsideAreaMatch("Plano, TX (On-site)", [])).toBe("");
  });

  it.each(SAMPLE)("flags %j correctly for a Bay Area list", (line, expected) => {
    expect(outsideAreaMatch(line, BAY_AREA)).toBe(expected);
  });

  it("lets remote listings through unless the user turns that off", () => {
    expect(outsideAreaMatch("United States (Remote)", BAY_AREA)).toBe("");
    expect(outsideAreaMatch("United States (Remote)", BAY_AREA, { allowRemote: false })).toBe(
      "United States (Remote)"
    );
  });

  it("returns null when the line isn't a location, so callers leave the card alone", () => {
    expect(outsideAreaMatch("Medical, +1 benefit", BAY_AREA)).toBeNull();
    expect(outsideAreaMatch("", BAY_AREA)).toBeNull();
  });
});

describe("job type cross-check", () => {
  const hintsOf = (text) => detectJobHints(text).map((h) => h.reason);

  it("reads only known chips", () => {
    expect(pickJobChips(["Apply", "Hybrid", "Internship", "Save", "Hybrid"])).toEqual([
      "Hybrid",
      "Internship",
    ]);
  });

  it("looks past an Internship chip to a Part-time chip", () => {
    expect(
      jobTypeHint(["Internship", "Part-time"], hintsOf("This is a full-time, hybrid position."))
    ).toMatchObject({ reason: "hintTypeConflict" });
  });

  it("says nothing for an Internship chip (it doesn't describe hours)", () => {
    expect(jobTypeHint(["On-site", "Internship"], hintsOf("part time spring intern"))).toBeNull();
  });

  it("flags a Full-time chip that the description contradicts", () => {
    expect(jobTypeHint(["Full-time"], hintsOf("This is a part-time role."))?.reason).toBe(
      "hintTypeConflict"
    );
  });

  it("keeps a Full-time chip as an amber hint when the description is silent", () => {
    expect(jobTypeHint(["Full-time"], hintsOf("We build data tools."))).toMatchObject({
      reason: "hintFullTime",
    });
  });

  it("stays quiet when the description supports the chip or covers both", () => {
    expect(jobTypeHint(["Full-time"], hintsOf("40 hours per week"))).toBeNull();
    const teradata =
      "Must be able to work part-time from January-May/June during the school year and full-time over the summer, 40 hours per week.";
    expect(jobTypeHint(["Hybrid", "Part-time"], hintsOf(teradata))).toBeNull();
  });
});

describe("area filter on cards", () => {
  function makeCard(title, company, location) {
    const { document } = parseHTML(
      `<div class="card"><button aria-label="Dismiss ${title} job"></button></div>`
    );
    vi.stubGlobal("document", document);
    vi.stubGlobal("getComputedStyle", () => ({ display: "block" }));
    const card = document.querySelector(".card");
    Object.defineProperty(card, "innerText", {
      get: () => [`${title} (Verified job)`, title, company, location, "Viewed"].join("\n"),
    });
    return card;
  }

  beforeEach(() => {
    Object.assign(state, {
      siftPaused: false,
      allowedLocations: [...BAY_AREA],
      allowRemoteAnywhere: true,
      skippedCompanies: [],
      skippedTitleKeywords: [],
      keepTitleKeywords: [],
      labeledJobs: new Map(),
      reasonDetails: new Map(),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    state.allowedLocations = [];
  });

  it("reads the location line after the company and explains the flag", () => {
    const card = makeCard("Product Manager Intern", "Appian", "McLean, VA (On-site)");
    expect(outsideAreaForCard(card)).toBe("McLean, VA (On-site)");
    expect(explainReason(card, "outsideArea")).toBe(
      "Listed as “McLean, VA (On-site)”, which isn't in your areas"
    );
  });

  it("passes in-area cards and does nothing when the filter is off", () => {
    expect(
      outsideAreaForCard(makeCard("PM Intern", "Teradata", "San Francisco Bay Area (Hybrid)"))
    ).toBe("");
    state.allowedLocations = [];
    expect(outsideAreaForCard(makeCard("PM Intern", "Appian", "McLean, VA (On-site)"))).toBe("");
  });
});
