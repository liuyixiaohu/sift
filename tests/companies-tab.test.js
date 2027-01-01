import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { migrate, validateImport } from "../src/shared/schema.js";

// Load popup.html + bundled popup.js into linkedom with a mocked chrome API.
function mountPopup(initialStorage) {
  const store = structuredClone(initialStorage);
  const writes = [];
  const html = readFileSync("popup.html", "utf8");
  const { window, document } = parseHTML(html);

  const chrome = {
    runtime: {
      lastError: null,
      getManifest: () => ({ version: "3.5.1" }),
    },
    tabs: {
      query: (_q, cb) => cb([]),
      sendMessage: (_id, _msg, cb) => cb(null),
    },
    storage: {
      local: {
        get: (defaults, cb) => {
          if (defaults === null) return cb(structuredClone(store));
          if (Array.isArray(defaults)) {
            const out = {};
            for (const k of defaults) {
              if (k in store) out[k] = structuredClone(store[k]);
            }
            return cb(out);
          }
          const out = structuredClone(defaults || {});
          for (const k of Object.keys(out)) {
            if (k in store) out[k] = structuredClone(store[k]);
          }
          return cb(out);
        },
        set: (obj, cb) => {
          writes.push(structuredClone(obj));
          Object.assign(store, structuredClone(obj));
          if (cb) cb();
        },
        clear: (cb) => {
          for (const k of Object.keys(store)) delete store[k];
          if (cb) cb();
        },
        getBytesInUse: (_keys, cb) => cb(JSON.stringify(store).length),
      },
    },
  };

  window.chrome = chrome;
  window.Blob = Blob;
  window.URL = URL;

  const bundle = readFileSync("popup.js", "utf8");
  const fn = new Function(
    "window",
    "document",
    "chrome",
    "setTimeout",
    "clearTimeout",
    "setInterval",
    "clearInterval",
    "Blob",
    "URL",
    bundle
  );
  fn(
    window,
    document,
    chrome,
    () => 0,
    () => {},
    () => 0,
    () => {},
    Blob,
    URL
  );

  return { window, document, store, writes };
}

describe("Companies tab in popup", () => {
  it("lists all 550 skipped companies with count", () => {
    const companies = Array.from({ length: 550 }, (_, i) => `Company ${i + 1}`);
    const { document } = mountPopup({ skippedCompanies: companies });

    const tab = document.getElementById("tab-companies");
    expect(tab.querySelector(".list-count").textContent).toBe("550 companies");
    expect(tab.querySelectorAll(".companies-list .list-item")).toHaveLength(550);
  });

  it("filters live as you type and handles no matches", () => {
    const companies = Array.from({ length: 550 }, (_, i) => `Company ${i + 1}`);
    companies.push("Acme Corp");
    const { document } = mountPopup({ skippedCompanies: companies });

    const tab = document.getElementById("tab-companies");
    const search = tab.querySelector('input[aria-label="Search skipped companies"]');

    search.value = "acme";
    search.dispatchEvent(new document.defaultView.Event("input"));
    expect(tab.querySelector(".list-count").textContent).toBe("1 of 551");
    expect(tab.querySelectorAll(".companies-list .list-item")).toHaveLength(1);
    expect(tab.querySelector(".companies-list .list-item span").textContent).toBe("Acme Corp");

    search.value = "no-such-company";
    search.dispatchEvent(new document.defaultView.Event("input"));
    expect(tab.querySelector(".list-count").textContent).toBe("0 of 551");
    expect(tab.querySelector(".empty-state").textContent).toContain("no-such-company");
  });

  it("adds companies using trim + case-insensitive dedupe and persists immediately", () => {
    const { document, store } = mountPopup({ skippedCompanies: ["Acme"] });

    const tab = document.getElementById("tab-companies");
    const input = tab.querySelector('input[aria-label="Add company to skip list"]');
    const addBtn = tab.querySelector(".list-add-btn");

    // Duplicate (different case + whitespace) should not be added.
    input.value = "  acme  ";
    addBtn.click();
    expect(store.skippedCompanies).toEqual(["Acme"]);

    // Batch add with mixed casing and whitespace.
    input.value = "  Initech , INITECH\nStark Industries  ";
    addBtn.click();
    expect(store.skippedCompanies).toEqual(["Acme", "Initech", "Stark Industries"]);
    expect(tab.querySelector(".list-count").textContent).toBe("3 companies");
  });

  it("removes a company from skippedCompanies and autoSkippedCompanies immediately", () => {
    const { document, store } = mountPopup({
      skippedCompanies: ["Acme", "Initech"],
      autoSkippedCompanies: ["Acme"],
    });

    const tab = document.getElementById("tab-companies");
    const removeAcme = tab.querySelector('button[aria-label="Remove Acme"]');
    removeAcme.click();

    expect(store.skippedCompanies).toEqual(["Initech"]);
    expect(store.autoSkippedCompanies).toEqual([]);
    expect(tab.querySelector(".list-count").textContent).toBe("1 company");
  });

  it("round-trips 550+ companies through old backup validation and migration", () => {
    const oldBackup = {
      skippedCompanies: Array.from({ length: 550 }, (_, i) => `Legacy Co ${i + 1}`),
      hidePromoted: true,
    };
    const validation = validateImport(oldBackup);
    expect(validation.ok).toBe(true);
    const migrated = migrate(validation.data);
    expect(migrated.schemaVersion).toBe(2);
    expect(migrated.feedKeywordMatchMode).toBe("substring");
    expect(migrated.skippedCompanies).toHaveLength(550);

    const { document } = mountPopup(migrated);
    const tab = document.getElementById("tab-companies");
    expect(tab.querySelector(".list-count").textContent).toBe("550 companies");
    expect(tab.querySelectorAll(".companies-list .list-item")).toHaveLength(550);
  });

  it("ignores non-string entries when rendering and searching", () => {
    const { document } = mountPopup({
      skippedCompanies: ["Acme", null, 42, { name: "Bad" }, "Initech"],
    });

    const tab = document.getElementById("tab-companies");
    expect(tab.querySelectorAll(".companies-list .list-item")).toHaveLength(2);

    const search = tab.querySelector('input[aria-label="Search skipped companies"]');
    search.value = "acme";
    search.dispatchEvent(new document.defaultView.Event("input"));
    expect(tab.querySelectorAll(".companies-list .list-item")).toHaveLength(1);
    expect(tab.querySelector(".companies-list .list-item span").textContent).toBe("Acme");
  });
});
