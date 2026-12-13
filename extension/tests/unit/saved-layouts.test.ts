import { expect, it } from "vitest";
import { createLayoutContribution } from "../../src/shared/layout-contribution";
import { listLayoutEntries, planMigration } from "../../src/shared/layout-store";
import { readPageView, resolveSavedPage } from "../../src/shared/saved-layouts";
import type { SavedLayout } from "../../src/shared/layout-authoring";

const key = "altview_url_layout:" + "a".repeat(64);
const legacy = "altview_reddit_layout:webdev";
const saved: SavedLayout = {
  version: 1, name: "My layout", edits: [
    { kind: "enhance", target: null, enhancement: { kind: "headings" } },
    { kind: "enhance", target: null, enhancement: { kind: "note", text: "Never shared" } },
  ],
};

it("reads legacy layouts and honors exact-page choices and deletion", () => {
  expect(resolveSavedPage({ [legacy]: saved }, key, legacy)).toMatchObject({ layout: saved, customEnabled: true });
  expect(resolveSavedPage({ [legacy]: saved, [key]: null }, key, legacy).layout).toBeNull();
  expect(resolveSavedPage({ [key]: saved, [key + ":view"]: { choice: "built-in", paused: false } }, key, legacy)
    .customEnabled).toBe(false);
  const values = { [legacy]: saved };
  expect(listLayoutEntries({ ...values, ...planMigration(values)!.writes })[0])
    .toMatchObject({ domain: "reddit.com", url: "https://www.reddit.com/r/webdev/" });
});

it("pausing a legacy Reddit layout wins over each page's own view, and resuming restores it", () => {
  const active = { choice: "custom", paused: false };
  const original = { choice: "custom", paused: true };
  const page = (pause: boolean, view: unknown) =>
    resolveSavedPage({ [legacy]: saved, [legacy + ":original"]: pause, [key + ":view"]: view }, key, legacy).customEnabled;
  expect(page(true, active)).toBe(false);
  expect(page(false, active)).toBe(true);
  expect(page(false, original)).toBe(false);
  // Migration carries the pause over, so the card shows the layout as paused.
  const paused = { [legacy]: saved, [legacy + ":original"]: true };
  expect(listLayoutEntries({ ...paused, ...planMigration(paused)!.writes })[0]?.enabled).toBe(false);
  // A layout saved for the exact page is not paused by the legacy flag.
  expect(resolveSavedPage({ [key]: saved, [key + ":view"]: active, [legacy + ":original"]: true }, key, legacy)
    .customEnabled).toBe(true);
});

it("excludes private address details and personal notes from contribution JSON", () => {
  const data = createLayoutContribution("https://example.org/docs?secret=value#private", "Public name", saved);
  expect(data).toEqual({
    url: "https://example.org/docs", omittedNotes: 1, layout: { version: 1, name: "Public name", edits: [saved.edits[0]] },
  });
  expect(createLayoutContribution("https://user:pass@example.org/docs", "Public name", saved)).toBeNull();
  expect(createLayoutContribution("https://example.org/docs", " ", saved)).toBeNull();
  expect(createLayoutContribution("https://example.org/docs", "Public name", { ...saved, edits: saved.edits.slice(1) })).toBeNull();
});

it("reads page views from older and newer builds", () => {
  expect(readPageView({ choice: "custom", paused: false })).toEqual({ choice: "custom", paused: false });
  expect(readPageView({ choice: "custom", paused: false, layout: "altview_layout:abc-1" }))
    .toEqual({ choice: "custom", paused: false, layout: "altview_layout:abc-1" });
  expect(readPageView({ choice: "custom", paused: true, layout: "somewhere else" })).toEqual({ choice: "custom", paused: true });
  expect(readPageView({ choice: "nope", paused: false })).toBeNull();
  expect(readPageView({ choice: "custom" })).toBeNull();
});
