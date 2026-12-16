import { beforeEach, expect, it, vi } from "vitest";
import { SCHEMA_VERSION } from "../src/shared/schema.js";

const { chrome } = globalThis;
let install, click, message;

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  chrome.contextMenus = {
    create: vi.fn(),
    onClicked: { addListener: (fn) => (click = fn) },
  };
  chrome.runtime.onInstalled = { addListener: (fn) => (install = fn) };
  chrome.runtime.onMessage = { addListener: (fn) => (message = fn) };
  await import("../src/background.js");
});

it("leaves fresh installs on the default keyword mode", () => {
  install({ reason: "install" });
  expect(chrome.storage.local.set).toHaveBeenCalledWith({ schemaVersion: SCHEMA_VERSION });
  expect(chrome.contextMenus.create).toHaveBeenCalledWith(
    expect.objectContaining({
      contexts: ["selection"],
      documentUrlPatterns: ["https://www.linkedin.com/*"],
    })
  );
});

it("preserves legacy substring matching on upgrade", () => {
  chrome.storage.local.get.mockImplementationOnce((_, cb) => cb({ feedKeywords: ["data"] }));
  install({ reason: "update" });
  expect(chrome.storage.local.set).toHaveBeenCalledWith(
    expect.objectContaining({ feedKeywordMatchMode: "substring", feedKeywords: ["data"] })
  );
});

it("mutes trimmed selections once, enables filtering, and ignores unrelated menus", () => {
  const selection = { menuItemId: "sift-mute-keyword", selectionText: "  Data  " };
  chrome.storage.local.get.mockImplementationOnce((_, cb) => cb({ feedKeywords: [] }));
  click(selection);
  expect(chrome.storage.local.set).toHaveBeenCalledWith({
    feedKeywords: ["Data"],
    feedKeywordFilterEnabled: true,
  });
  chrome.storage.local.get.mockImplementationOnce((_, cb) => cb({ feedKeywords: ["DATA"] }));
  click(selection);
  click({ ...selection, menuItemId: "other" });
  click({ ...selection, selectionText: " " });
  expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
});

it("serializes concurrent Feed and Jobs updates and survives a failed write", async () => {
  let data = { stats: { today: "2000-01-01", jobsScanned: 9 }, statsAllTime: { jobsScanned: 11 } };
  chrome.storage.local.get.mockImplementation(async () => structuredClone(data));
  chrome.storage.local.set
    .mockRejectedValueOnce(new Error("busy"))
    .mockImplementation(async (next) => {
      data = next;
    });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const send = (batch) =>
    new Promise((reply) => {
      expect(message({ type: "SIFT_STATS", batch }, {}, reply)).toBe(true);
    });
  try {
    expect(
      await Promise.all([send({ adsHidden: 99 }), send({ adsHidden: 2 }), send({ jobsScanned: 3 })])
    ).toEqual([false, true, true]);
    expect(data.stats).toMatchObject({ adsHidden: 2, jobsScanned: 3 });
    expect(data.statsAllTime).toMatchObject({ adsHidden: 2, jobsScanned: 14 });
  } finally {
    warn.mockRestore();
  }
});
