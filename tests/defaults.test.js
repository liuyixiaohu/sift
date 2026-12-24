import { describe, expect, it } from "vitest";
import { SIFT_DEFAULTS, SIFT_STATS_DEFAULTS } from "../src/shared/defaults.js";
import { matchesFeedKeyword } from "../src/shared/matching.js";
import { migrate, SCHEMA_VERSION, validateImport } from "../src/shared/schema.js";

describe("shared defaults", () => {
  it("provides valid settings and stats for the current storage schema", () => {
    const defaults = { ...SIFT_DEFAULTS, ...SIFT_STATS_DEFAULTS };
    expect(defaults.schemaVersion).toBe(SCHEMA_VERSION);
    expect(validateImport(defaults)).toEqual({ ok: true, data: defaults });
  });

  it("uses whole-word matching by default and preserves substring matching for legacy settings", () => {
    const keywords = ["ai"];
    const legacy = migrate({ schemaVersion: 1, feedKeywords: keywords });

    expect(matchesFeedKeyword("AI training", keywords, SIFT_DEFAULTS.feedKeywordMatchMode)).toBe(
      "ai"
    );
    expect(matchesFeedKeyword("training", keywords, SIFT_DEFAULTS.feedKeywordMatchMode)).toBeNull();
    expect(matchesFeedKeyword("training", legacy.feedKeywords, legacy.feedKeywordMatchMode)).toBe(
      "ai"
    );
  });

  it("keeps existing users' job-page behavior unless they opt in", () => {
    expect(SIFT_DEFAULTS.repostedRedFlag).toBe(true);
    expect(SIFT_DEFAULTS.jobHintsEnabled).toBe(false);
    expect(SIFT_DEFAULTS.allowedLocations).toEqual([]);
  });
});
