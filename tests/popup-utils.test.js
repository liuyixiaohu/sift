import { describe, it, expect } from "vitest";

import { formatNumber, getTodayString } from "../src/shared/stats.js";

it("groups stats by local calendar day at both ends of the day", () => {
  for (const hour of [0, 23]) {
    expect(getTodayString(new Date(2026, 0, 2, hour, 30))).toBe("2026-01-02");
  }
});

describe("formatNumber", () => {
  it("returns plain integer for values under 1000", () => {
    expect(formatNumber(0)).toBe("0");
    expect(formatNumber(1)).toBe("1");
    expect(formatNumber(999)).toBe("999");
  });

  it("shows one decimal in 1.0k..9.9k", () => {
    expect(formatNumber(1000)).toBe("1.0k");
    expect(formatNumber(1500)).toBe("1.5k");
    expect(formatNumber(8400)).toBe("8.4k");
    expect(formatNumber(9949)).toBe("9.9k");
  });

  it("drops the decimal at 9950 and above", () => {
    expect(formatNumber(9950)).toBe("10k");
    expect(formatNumber(10000)).toBe("10k");
    expect(formatNumber(14267)).toBe("14k");
    expect(formatNumber(999499)).toBe("999k");
  });

  it("transitions to M cleanly at 999500, no '1000k' artifact", () => {
    expect(formatNumber(999500)).toBe("1.0M");
    expect(formatNumber(1000000)).toBe("1.0M");
    expect(formatNumber(1500000)).toBe("1.5M");
    expect(formatNumber(9949000)).toBe("9.9M");
  });

  it("drops the decimal at 9.95M and above", () => {
    expect(formatNumber(9950000)).toBe("10M");
    expect(formatNumber(15000000)).toBe("15M");
  });

  it("clamps negatives, NaN, and Infinity to '0'", () => {
    expect(formatNumber(-5)).toBe("0");
    expect(formatNumber(NaN)).toBe("0");
    expect(formatNumber(Infinity)).toBe("0");
  });
});
