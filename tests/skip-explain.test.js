import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseHTML } from "linkedom";
import {
  autoSkipCompany,
  explainReason,
  labelCard,
  skippedTitleMatch,
  syncCardDisplay,
  unlabelCard,
} from "../src/jobs/labels.js";
import { state } from "../src/jobs/state.js";
import { findWordMatch } from "../src/shared/lists.js";
import { BADGE_TOOLTIP } from "../src/jobs/constants.js";

const BASE = {
  siftPaused: false,
  cardsHidden: false,
  cardsDimmed: false,
  skippedCompanies: [],
  skippedTitleKeywords: [],
  keepTitleKeywords: [],
  autoSkippedCompanies: [],
  autoSkipAsk: false,
  jobHintsEnabled: false,
  scanning: false,
};

function makeCard(title, company = "Teradata") {
  const { document } = parseHTML(
    `<div class="card"><button aria-label="Dismiss ${title} job"></button><span>${title}</span></div>`
  );
  vi.stubGlobal("document", document);
  vi.stubGlobal("getComputedStyle", () => ({ display: "block" }));
  const card = document.querySelector(".card");
  Object.defineProperty(card, "innerText", {
    get: () => [title, company, "San Francisco Bay Area (Hybrid)"].join("\n"),
  });
  return card;
}

beforeEach(() => {
  Object.assign(state, structuredClone(BASE), {
    labeledJobs: new Map(),
    reasonDetails: new Map(),
    autoSkipOffered: new Set(),
    pendingStats: {},
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("findWordMatch", () => {
  it("returns the list entry that matched, as stored", () => {
    expect(
      findWordMatch("Product Manager Intern - Agentic Developer Platform", ["Summer", "Developer"])
    ).toBe("Developer");
    expect(findWordMatch("Product Manager Intern", ["Developer"])).toBeNull();
    expect(findWordMatch("", ["Developer"])).toBeNull();
    expect(findWordMatch("Developer", [])).toBeNull();
  });
});

describe("Never Skip Titles With (keepTitleKeywords)", () => {
  const title = "Product Manager Intern - Agentic Developer Platform";

  it("keeps existing behavior when the keep list is empty", () => {
    state.skippedTitleKeywords = ["Developer"];
    expect(skippedTitleMatch(makeCard(title))).toBe("Developer");
  });

  it("overrides a skip keyword when a keep keyword also matches", () => {
    state.skippedTitleKeywords = ["Developer"];
    state.keepTitleKeywords = ["Product"];
    expect(skippedTitleMatch(makeCard(title))).toBe("");
    expect(skippedTitleMatch(makeCard("Developer Advocate Intern"))).toBe("Developer");
  });
});

describe("badge explanations", () => {
  it("names the title keyword that caused Skipped Title", () => {
    state.skippedTitleKeywords = ["Summer", "Developer"];
    const card = makeCard("Product Manager Intern - Agentic Developer Platform");
    expect(explainReason(card, "skippedTitle")).toBe(
      "Title matches your Skip Title keyword “Developer”"
    );
  });

  it("names the skip-list entry and whether auto-skip added it", () => {
    const card = makeCard("Product Intern", "Samsung Electronics America");
    state.skippedCompanies = ["Samsung"];
    expect(explainReason(card, "skippedCompany")).toBe(
      "Company matches “Samsung” on your Skip Company list"
    );
    state.autoSkippedCompanies = ["samsung"];
    expect(explainReason(card, "skippedCompany")).toMatch(/added automatically/);
  });

  it("uses the captured sentence for detail-panel reasons and falls back otherwise", () => {
    const card = makeCard("Product Intern");
    expect(explainReason(card, "noSponsor")).toBe(BADGE_TOOLTIP.noSponsor);
    labelCard(card, "noSponsor", "Matched “will not sponsor” in: …we will not sponsor…");
    expect(explainReason(card, "noSponsor")).toMatch(/will not sponsor/);
    expect(card.querySelector(".lj-badge").title).toMatch(/will not sponsor/);
  });
});

describe("hint badges", () => {
  it("never dim or hide a card on their own", () => {
    state.jobHintsEnabled = true;
    state.cardsDimmed = true;
    const card = makeCard("Product Intern");
    labelCard(card, "hintSummer", "Matched “summer 2027”");
    labelCard(card, "hintPartTime");
    expect(card.classList.contains("lj-card-dimmed")).toBe(false);
    expect(card.querySelectorAll(".lj-badge")).toHaveLength(2);
    labelCard(card, "noSponsor");
    expect(card.classList.contains("lj-card-dimmed")).toBe(true);
  });

  it("are not counted as flagged jobs", () => {
    state.jobHintsEnabled = true;
    labelCard(makeCard("Product Intern"), "hintSpring");
    expect(state.pendingStats.jobsFlagged).toBeUndefined();
  });

  it("disappear when the hints toggle is turned off", () => {
    state.jobHintsEnabled = true;
    const card = makeCard("Product Intern");
    labelCard(card, "hintSpring");
    expect(card.querySelectorAll(".lj-badge")).toHaveLength(1);
    state.jobHintsEnabled = false;
    syncCardDisplay();
    expect(card.querySelectorAll(".lj-badge")).toHaveLength(0);
    expect(card.dataset.ljReasons).toBe("hintSpring");
  });
});

describe("unlabelCard", () => {
  it("drops one reason and keeps the rest", () => {
    state.cardsDimmed = true;
    const card = makeCard("Product Intern");
    labelCard(card, "skippedTitle");
    labelCard(card, "goodMatch");
    expect(card.classList.contains("lj-card-dimmed")).toBe(true);
    expect(unlabelCard(card, "skippedTitle")).toBe(true);
    expect(card.dataset.ljReasons).toBe("goodMatch");
    expect(card.classList.contains("lj-card-dimmed")).toBe(false);
    expect(unlabelCard(card, "skippedTitle")).toBe(false);
  });
});

describe("autoSkipCompany", () => {
  const deps = () => ({ renderLists: vi.fn(), showToast: vi.fn() });

  it("adds the company and records it as auto-added by default (existing behavior)", () => {
    const card = makeCard("Product Intern", "Altria");
    const d = deps();
    autoSkipCompany(card, "noSponsor", d);
    expect(state.skippedCompanies).toEqual(["Altria"]);
    expect(state.autoSkippedCompanies).toEqual(["Altria"]);
    expect(d.showToast).toHaveBeenCalledWith("Auto-skipped: Altria (No Sponsor)");
  });

  it("asks once instead of adding when autoSkipAsk is on", () => {
    state.autoSkipAsk = true;
    const card = makeCard("Product Intern", "Altria");
    const d = deps();
    autoSkipCompany(card, "noSponsor", d);
    autoSkipCompany(card, "noSponsor", d);
    expect(state.skippedCompanies).toEqual([]);
    expect(d.showToast).toHaveBeenCalledTimes(1);
    const [, opts] = d.showToast.mock.calls[0];
    expect(opts.action.label).toBe("Skip company");
    opts.action.onClick();
    expect(state.skippedCompanies).toEqual(["Altria"]);
    expect(state.autoSkippedCompanies).toEqual(["Altria"]);
  });

  it("does not interrupt a scan with questions when autoSkipAsk is on", () => {
    state.autoSkipAsk = true;
    state.scanning = true;
    const d = deps();
    autoSkipCompany(makeCard("Product Intern", "Altria"), "unpaid", d);
    expect(d.showToast).not.toHaveBeenCalled();
    expect(state.skippedCompanies).toEqual([]);
  });
});
