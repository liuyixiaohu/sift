// Safe click-target tests for scan.js.
//
// LinkedIn now ships inline help links inside some job-card layouts (the
// reproducible example: a "How AI search works" anchor rendered as the first
// <a> inside a card scope). The old `card.querySelector("a")` fallback hit
// those links during scans, popping new tabs. pickClickTarget() refuses to
// use non-job-permalink links and non-LinkedIn hrefs.

import { afterEach, describe, expect, it } from "vitest";
import { parseHTML } from "linkedom";
import { pickClickTarget } from "../src/jobs/active.js";

function installDom(html) {
  const { document, window } = parseHTML(html);
  globalThis.document = document;
  globalThis.window = window;
  globalThis.getComputedStyle = () => ({ display: "block" });
  return document;
}

afterEach(() => {
  delete globalThis.document;
  delete globalThis.window;
  delete globalThis.getComputedStyle;
});

describe("pickClickTarget", () => {
  it("prefers a /jobs/view/<id> permalink over a sibling help link", () => {
    installDom(`
      <div id="card">
        <a href="https://www.linkedin.com/help/linkedin/answer/ai-search">How AI search works</a>
        <a href="https://www.linkedin.com/jobs/view/4242">Product Manager</a>
      </div>
    `);
    const card = document.querySelector("#card");
    const target = pickClickTarget(card);
    expect(target.getAttribute("href")).toBe("https://www.linkedin.com/jobs/view/4242");
  });

  it("accepts a ?currentJobId=<id> link (search-results layout)", () => {
    installDom(`
      <div id="card">
        <a href="https://www.linkedin.com/learning/path/ai-for-everyone">Learn more</a>
        <a href="https://www.linkedin.com/jobs/search-results/?currentJobId=9999">PM</a>
      </div>
    `);
    const target = pickClickTarget(document.querySelector("#card"));
    expect(target.getAttribute("href")).toContain("currentJobId=9999");
  });

  it("falls back to role=button when no safe link is present", () => {
    installDom(`
      <div id="card">
        <a href="https://www.linkedin.com/help/foo">Help</a>
        <div role="button" aria-label="Open PM in detail panel"></div>
      </div>
    `);
    const target = pickClickTarget(document.querySelector("#card"));
    expect(target.getAttribute("role")).toBe("button");
  });

  it("rejects a role=button whose label is help-sounding", () => {
    installDom(`
      <div id="card">
        <div role="button" aria-label="Learn more about AI search"></div>
        <span>fallback</span>
      </div>
    `);
    const card = document.querySelector("#card");
    const target = pickClickTarget(card);
    expect(target).not.toBe(card.querySelector('[role="button"]'));
    expect(target).toBe(card);
  });

  it("rejects cross-origin hrefs even if path looks job-like", () => {
    installDom(`
      <div id="card">
        <a href="https://evil.example.com/jobs/view/1">Decoy</a>
        <div role="button" aria-label="PM"></div>
      </div>
    `);
    const target = pickClickTarget(document.querySelector("#card"));
    expect(target.getAttribute("role")).toBe("button");
  });

  it("handles a card with neither safe link nor role=button by returning the card", () => {
    installDom(`<div id="card"><span>Just text</span></div>`);
    const card = document.querySelector("#card");
    expect(pickClickTarget(card)).toBe(card);
  });
});
