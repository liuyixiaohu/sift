import { describe, expect, it } from "vitest";
import { SIFT_DEFAULTS } from "../src/shared/defaults.js";
import { FEED_PAGE_SETTING_KEYS, JOBS_PAGE_SETTING_KEYS } from "../src/shared/setting-keys.js";

describe("page setting keys", () => {
  it("watches the global pause setting on both pages", () => {
    const sharedKeys = [...FEED_PAGE_SETTING_KEYS].filter((key) => JOBS_PAGE_SETTING_KEYS.has(key));
    expect(sharedKeys).toEqual(["siftPaused"]);
  });

  it("watches keyword rules on the feed and skip rules on jobs", () => {
    for (const key of ["feedKeywordFilterEnabled", "feedKeywordMatchMode", "feedKeywords"]) {
      expect(FEED_PAGE_SETTING_KEYS.has(key), key).toBe(true);
    }
    for (const key of ["skippedCompanies", "skippedTitleKeywords", "autoSkipDetected"]) {
      expect(JOBS_PAGE_SETTING_KEYS.has(key), key).toBe(true);
    }
  });

  it("has a default for every watched key", () => {
    for (const key of [...FEED_PAGE_SETTING_KEYS, ...JOBS_PAGE_SETTING_KEYS]) {
      expect(Object.hasOwn(SIFT_DEFAULTS, key), key).toBe(true);
    }
  });
});
