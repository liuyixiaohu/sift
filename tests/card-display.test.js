import { afterEach, expect, it, vi } from "vitest";
import { parseHTML } from "linkedom";
import { syncCardDisplay, refreshBadges } from "../src/jobs/labels.js";
import { state } from "../src/jobs/state.js";

afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(state, {
    siftPaused: false,
    cardsHidden: false,
    cardsDimmed: false,
    repostedRedFlag: true,
  });
});

it("updates existing badges and restores them after pause without counting a new scan", () => {
  const { document } = parseHTML(
    '<div data-lj-reasons="reposted,noSponsor" style="position:absolute"></div>'
  );
  vi.stubGlobal("document", document);
  vi.stubGlobal("getComputedStyle", () => ({ display: "block" }));
  const card = document.querySelector("div");
  state.cardsDimmed = true;
  syncCardDisplay();
  expect(card.classList.contains("lj-card-dimmed")).toBe(true);
  state.cardsHidden = true;
  syncCardDisplay();
  expect(card.classList.contains("lj-card-hidden")).toBe(true);
  expect(card.classList.contains("lj-card-dimmed")).toBe(false);
  state.siftPaused = true;
  syncCardDisplay();
  refreshBadges();
  expect(card.querySelector(".lj-badges")).toBeNull();
  expect(card.classList.contains("lj-card-hidden")).toBe(false);
  expect(card.style.position).toBe("absolute");
  state.siftPaused = false;
  syncCardDisplay();
  expect(card.querySelectorAll(".lj-badge")).toHaveLength(2);
  expect(card.dataset.ljFiltered).toBe("noSponsor");
  expect(state.pendingStats).toEqual({});
});

it.each(["cardsHidden", "cardsDimmed"])("exempts Good Match alone from %s", (mode) => {
  const { document } = parseHTML('<div data-lj-reasons="goodMatch"></div>');
  vi.stubGlobal("document", document);
  vi.stubGlobal("getComputedStyle", () => ({ display: "block" }));
  const card = document.querySelector("div");
  state[mode] = true;
  const filtered = () => card.matches(".lj-card-hidden, .lj-card-dimmed");
  syncCardDisplay();
  expect(filtered()).toBe(false);
  expect(card.textContent).toBe("Good Match");
  card.dataset.ljReasons = "goodMatch,reposted";
  syncCardDisplay();
  expect(filtered()).toBe(true);
  card.dataset.ljReasons = "goodMatch";
  syncCardDisplay();
  expect(filtered()).toBe(false);
});

it("keeps Reposted as a gray label that never dims when it isn't counted as a red flag", () => {
  const { document } = parseHTML('<div data-lj-reasons="reposted"></div>');
  vi.stubGlobal("document", document);
  vi.stubGlobal("getComputedStyle", () => ({ display: "block" }));
  const card = document.querySelector("div");
  state.cardsDimmed = true;
  syncCardDisplay();
  expect(card.classList.contains("lj-card-dimmed")).toBe(true);
  state.repostedRedFlag = false;
  syncCardDisplay();
  expect(card.classList.contains("lj-card-dimmed")).toBe(false);
  expect(card.textContent).toBe("Reposted");
  expect(card.querySelector(".lj-badge").style.background).toMatch(/8a8f98|138, 143, 152/i);
  // Another red flag still dims the card.
  card.dataset.ljReasons = "reposted,noSponsor";
  syncCardDisplay();
  expect(card.classList.contains("lj-card-dimmed")).toBe(true);
});
