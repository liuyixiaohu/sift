import { describe, expect, it } from "vitest";
import { clampPosition } from "../src/jobs/panel.js";

describe("clampPosition", () => {
  const win = { vw: 1294, vh: 891 };

  it("pulls a panel saved on a wider screen fully back into the window", () => {
    // Live case: panel 259px wide restored at left 1234 in a 1294px window.
    expect(clampPosition({ left: 1234, top: 21, width: 259 }, win)).toEqual({
      left: 1294 - 10 - 259,
      top: 21,
    });
  });

  it("leaves a panel that already fits where it is", () => {
    expect(clampPosition({ left: 20, top: 70, width: 259 }, win)).toEqual({ left: 20, top: 70 });
  });

  it("keeps the left edge inside the margin", () => {
    expect(clampPosition({ left: -100, top: 70, width: 259 }, win).left).toBe(10);
  });

  it("falls back to keeping part visible when the panel is wider than the window", () => {
    expect(clampPosition({ left: 900, top: 70, width: 400 }, { vw: 380, vh: 600 }).left).toBe(320);
  });
});
