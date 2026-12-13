import { describe, expect, it } from "vitest";
import type { SavedLayout } from "../../src/shared/layout-authoring";
import {
  chooseLayout, effectivePageView, indexEntryFor, isDeletedPage, layoutApplies, listLayoutEntries, MIGRATION_KEY, pageContext, planMigration,
  planPageMigration, readLayoutRecord, readSiteIndex, shouldInjectAuthoring, siteIndexKey, MAX_LAYOUTS_PER_SITE, upsertIndexEntry, withoutGhostIds, type LayoutEntry, type LayoutRecord,
} from "../../src/shared/layout-store";

const layout = (name: string, structure?: string): SavedLayout => ({
  version: 1, name, edits: [{ kind: "enhance", target: null, enhancement: { kind: "headings" } }],
  ...(structure ? { structure } : {}),
});
const pageA = "altview_url_layout:" + "a".repeat(64);
const pageB = "altview_url_layout:" + "b".repeat(64);
const pageC = "altview_url_layout:" + "c".repeat(64);
const pageD = "altview_url_layout:" + "d".repeat(64);
const pageE = "altview_url_layout:" + "e".repeat(64);

function entry(id: string, patch: Partial<LayoutRecord> = {}): LayoutEntry {
  return {
    id: "altview_layout:" + id, layout: layout(id), url: "https://example.com/a", domain: "example.com",
    appliesTo: "page", enabled: true, savedAt: 1, pageKey: pageA, ...patch,
  };
}

function ctx(pageKey = pageA, similar: string[] = [], url = "https://example.com/a?x=1#y") {
  return pageContext(url, pageKey, null, (candidate) => similar.includes(candidate.id))!;
}

describe("which layout a page shows", () => {
  it("prefers this page, then pages like it, then the whole site, then the newest", () => {
    const entries = [
      entry("site", { appliesTo: "site", savedAt: 9 }),
      entry("similar", { appliesTo: "similar", pageKey: pageB, savedAt: 5 }),
      entry("page", { savedAt: 1 }),
      entry("newer-page", { savedAt: 3 }),
    ];
    const shown = chooseLayout(entries, null, ctx(pageA, ["altview_layout:similar"]));
    expect(shown.ordered.map((item) => item.id.slice(15))).toEqual(["newer-page", "page", "similar", "site"]);
    expect(shown).toMatchObject({ choice: "layout", entry: { id: "altview_layout:newer-page" } });
  });

  it("covers only the pages each choice names", () => {
    const here = ctx(pageB, [], "https://example.com/other");
    expect(layoutApplies(entry("page"), here)).toBe(false);
    expect(layoutApplies(entry("site", { appliesTo: "site" }), here)).toBe(true);
    expect(layoutApplies(entry("site", { appliesTo: "site", domain: "other.com" }), here)).toBe(false);
    const similar = entry("similar", { appliesTo: "similar" });
    expect(layoutApplies(similar, here)).toBe(false);
    expect(layoutApplies(similar, ctx(pageB, ["altview_layout:similar"], "https://example.com/other"))).toBe(true);
    // The same structure on another website never counts.
    expect(layoutApplies(similar, pageContext("https://elsewhere.org/", pageB, null, () => true)!)).toBe(false);
    expect(layoutApplies(similar, ctx(pageA))).toBe(true);
  });

  it("lets the page's own choice win, and honors original and built-in", () => {
    const entries = [entry("page"), entry("site", { appliesTo: "site", pageKey: undefined })];
    const picked = chooseLayout(entries, { choice: "custom", paused: false, layout: "altview_layout:site" }, ctx());
    expect(picked.entry?.id).toBe("altview_layout:site");
    expect(picked.ordered.map((item) => item.id)).toEqual(["altview_layout:site", "altview_layout:page"]);
    expect(chooseLayout(entries, { choice: "custom", paused: true }, ctx())).toMatchObject({ choice: "original", entry: null });
    expect(chooseLayout(entries, { choice: "built-in", paused: false }, ctx())).toMatchObject({ choice: "built-in", entry: null });
    // A layout that no longer exists or is paused is ignored.
    const gone = chooseLayout(entries, { choice: "custom", paused: false, layout: "altview_layout:gone" }, ctx());
    expect(gone.entry?.id).toBe("altview_layout:page");
    const paused = [entry("page", { enabled: false })];
    expect(chooseLayout(paused, null, ctx())).toMatchObject({ choice: "none", ordered: [] });
  });

  it("matches older Reddit feed layouts by feed", () => {
    const old = entry("reddit", { appliesTo: "similar", pageKey: undefined, legacyKey: "altview_reddit_layout:webdev" });
    const page = (feed: string | null) => pageContext("https://example.com/", pageB, feed)!;
    expect(layoutApplies(old, page("altview_reddit_layout:webdev"))).toBe(true);
    expect(layoutApplies(old, page("altview_reddit_layout:other"))).toBe(false);
  });
});

describe("storage v2 reads", () => {
  const good = { layout: layout("Docs"), url: "https://example.com/docs?q=1", domain: "example.com", appliesTo: "site", enabled: true, savedAt: 4, pageKey: pageA };

  it("accepts a valid record and cleans its address", () => {
    expect(readLayoutRecord(good)).toMatchObject({ url: "https://example.com/docs", appliesTo: "site", pageKey: pageA });
  });

  it("rejects anything the layout validation or the record fields refuse", () => {
    const bad = [
      null, "x", { ...good, layout: { version: 1, name: "x", edits: [{ kind: "script", code: "x" }] } },
      { ...good, layout: { ...good.layout, name: "" } },
      { ...good, appliesTo: "everywhere" }, { ...good, enabled: "yes" }, { ...good, savedAt: -1 }, { ...good, savedAt: "now" },
      { ...good, url: "javascript:alert(1)" }, { ...good, domain: "other.com" }, { ...good, url: "https://user:pw@example.com/" },
    ];
    for (const value of bad) expect(readLayoutRecord(value)).toBeNull();
    expect(readLayoutRecord({ ...good, pageKey: "not-a-key" })?.pageKey).toBeUndefined();
  });

  it("lists only valid records under layout ids", () => {
    const values = {
      "altview_layout:one": good, "altview_layout:bad": { ...good, enabled: 1 }, "altview_layout:BAD ID": good, other: good,
    };
    expect(listLayoutEntries(values).map((item) => item.id)).toEqual(["altview_layout:one"]);
  });

  it("reads a site index defensively", () => {
    const index = readSiteIndex([
      { id: "altview_layout:one", appliesTo: "page", enabled: true, pageKey: pageA },
      { id: "altview_layout:one", appliesTo: "site", enabled: true },
      { id: "nope", appliesTo: "site", enabled: true }, { id: "altview_layout:two", appliesTo: "x", enabled: true },
      { id: "altview_layout:three", appliesTo: "site", enabled: "yes" }, null, 4,
      { id: "altview_layout:four", appliesTo: "similar", enabled: false, pageKey: "bad" },
    ]);
    expect(index).toEqual([
      { id: "altview_layout:one", appliesTo: "page", enabled: true, pageKey: pageA },
      { id: "altview_layout:four", appliesTo: "similar", enabled: false },
    ]);
    expect(readSiteIndex("x")).toEqual([]);
  });
});

describe("deciding from the site index", () => {
  const index = readSiteIndex([
    { id: "altview_layout:a", appliesTo: "page", enabled: true, pageKey: pageA },
    { id: "altview_layout:b", appliesTo: "page", enabled: false, pageKey: pageB },
  ]);

  it("injects the editor script only when a layout could apply", () => {
    expect(shouldInjectAuthoring([], pageA)).toBe(false);
    expect(shouldInjectAuthoring(index, pageA)).toBe(true);
    expect(shouldInjectAuthoring(index, pageB)).toBe(false);
    expect(shouldInjectAuthoring(index, pageC)).toBe(false);
    for (const appliesTo of ["site", "similar"] as const) {
      expect(shouldInjectAuthoring([...index, { id: "altview_layout:c", appliesTo, enabled: true }], pageC)).toBe(true);
      expect(shouldInjectAuthoring([{ id: "altview_layout:c", appliesTo, enabled: false }], pageC)).toBe(false);
    }
  });

  it("treats a layout that could show as a custom choice for other features", () => {
    const site = readSiteIndex([{ id: "altview_layout:s", appliesTo: "site", enabled: true }]);
    expect(effectivePageView(null, site, pageA)).toEqual({ choice: "custom", paused: false });
    expect(effectivePageView(null, [], pageA)).toBeNull();
    expect(effectivePageView({ choice: "custom", paused: false }, [], pageA)).toBeNull();
    expect(effectivePageView({ choice: "custom", paused: true }, [], pageA)).toEqual({ choice: "custom", paused: true });
    expect(effectivePageView({ choice: "built-in", paused: false }, site, pageA)).toEqual({ choice: "built-in", paused: false });
  });
});

describe("migration from older storage", () => {
  const legacy = (scope: string) => "altview_reddit_layout:" + scope;
  const snapshot = (): Record<string, unknown> => ({
    // Saved for one page, with its address on record and the page still active.
    [pageA]: layout("Docs"), [pageA + ":site"]: "https://example.com/docs", [pageA + ":view"]: { choice: "custom", paused: false },
    // Paused from its card, which older builds stored as the page's view.
    [pageB]: layout("Blog"), [pageB + ":site"]: "https://blog.example.org/post", [pageB + ":view"]: { choice: "custom", paused: true },
    // Never indexed, so its address is unknown until the page is opened.
    [pageC]: layout("Lost address"),
    // Deleted: a tombstone and a leftover view.
    [pageD]: null, [pageD + ":site"]: null, [pageD + ":view"]: { choice: "built-in", paused: false },
    // Damaged.
    [pageE]: { version: 2, name: "Newer than us", edits: [] }, [pageE + ":site"]: "https://example.com/e",
    // Older Reddit feed layouts: one active, one paused, one for the home feed.
    [legacy("webdev")]: layout("Webdev feed", "0123abcd"), [legacy("python")]: layout("Python feed"),
    [legacy("python") + ":original"]: true, [legacy("feed:home")]: layout("Home feed"),
    "myspace_user_preferences": { enabled: true },
  });
  const apply = (values: Record<string, unknown>, writes: Record<string, unknown>) => ({ ...values, ...writes });

  it("keeps every readable layout, its state and its page views, and leaves old keys alone", () => {
    const values = snapshot();
    const plan = planMigration(values)!;
    const after = apply(values, plan.writes);
    const entries = listLayoutEntries(after);
    expect(entries.map((item) => [item.layout.name, item.appliesTo, item.enabled, item.domain])).toEqual([
      ["Blog", "page", false, "blog.example.org"],
      ["Docs", "page", true, "example.com"],
      ["Home feed", "similar", true, "reddit.com"],
      ["Python feed", "similar", false, "reddit.com"],
      ["Webdev feed", "similar", true, "reddit.com"],
    ]);
    expect(entries.find((item) => item.layout.name === "Docs")).toMatchObject({ pageKey: pageA, url: "https://example.com/docs" });
    expect(entries.find((item) => item.layout.name === "Webdev feed")).toMatchObject({
      legacyKey: legacy("webdev"), url: "https://www.reddit.com/r/webdev/",
    });
    expect(entries.find((item) => item.layout.name === "Webdev feed")?.layout.structure).toBe("0123abcd");
    // Old keys, views and tombstones are untouched.
    for (const [key, value] of Object.entries(values)) expect(Object.hasOwn(plan.writes, key)).toBe(false);
    expect(after[pageD]).toBeNull();
    expect(after[pageB + ":view"]).toEqual({ choice: "custom", paused: true });
    // The index lists exactly the migrated layouts of each website.
    expect(readSiteIndex(after[siteIndexKey("reddit.com")]).map((item) => [item.appliesTo, item.enabled]).sort())
      .toEqual([["similar", false], ["similar", true], ["similar", true]]);
    expect(readSiteIndex(after[siteIndexKey("example.com")])).toHaveLength(1);
    expect(plan).toMatchObject({ skipped: [pageC], invalid: [pageE] });
    expect(after[MIGRATION_KEY]).toEqual({ version: 2, skipped: [pageC] });
  });

  it("is idempotent: a second run changes nothing, and an existing record is never overwritten", () => {
    const values = snapshot();
    const once = apply(values, planMigration(values)!.writes);
    expect(planMigration(once)).toBeNull();
    const [edited] = listLayoutEntries(once);
    const id = edited.id;
    once[id] = { ...(once[id] as object), layout: layout("Renamed by the user") };
    delete once[MIGRATION_KEY];
    const again = apply(once, planMigration(once)!.writes);
    expect((again[id] as { layout: SavedLayout }).layout.name).toBe("Renamed by the user");
    expect(listLayoutEntries(again)).toHaveLength(5);
    expect(readSiteIndex(again[siteIndexKey("example.com")])).toHaveLength(1);
  });

  it("migrates a layout without an address when its page is opened, once", () => {
    const values = apply(snapshot(), planMigration(snapshot())!.writes);
    expect(planPageMigration(values, pageA, "https://example.com/docs")).toBeNull();
    expect(planPageMigration(values, pageC, "chrome://settings")).toBeNull();
    const changes = planPageMigration(values, pageC, "https://example.com/lost?x=1")!;
    const after = apply(values, changes);
    expect(listLayoutEntries(after).find((item) => item.layout.name === "Lost address"))
      .toMatchObject({ appliesTo: "page", pageKey: pageC, url: "https://example.com/lost", enabled: true });
    expect(after[MIGRATION_KEY]).toEqual({ version: 2, skipped: [] });
    expect(planPageMigration(after, pageC, "https://example.com/lost")).toBeNull();
  });

  it("reads a pre-migration pause stored without a page view", () => {
    const values = { [pageA]: layout("Docs"), [pageA + ":site"]: "https://example.com/docs", [pageA + ":original"]: true };
    expect(listLayoutEntries(apply(values, planMigration(values)!.writes))[0].enabled).toBe(false);
  });

  it("copes with empty and unreadable storage", () => {
    expect(planMigration({})!.writes).toEqual({ [MIGRATION_KEY]: { version: 2, skipped: [] } });
    const junk = { [pageA]: "text", [pageB]: 4, [legacy("x1")]: [], [pageC + ":site"]: "https://example.com/" };
    const plan = planMigration(junk)!;
    expect(listLayoutEntries(apply(junk, plan.writes))).toEqual([]);
    expect(plan.invalid.sort()).toEqual([pageA, pageB, legacy("x1")].sort());
  });
});

describe("a layout deleted on one page stays deleted there", () => {
  const legacyKey = "altview_reddit_layout:webdev";
  const webdev = (patch: Partial<LayoutRecord> = {}) => entry("webdev-feed", {
    appliesTo: "similar", pageKey: undefined, legacyKey, url: "https://www.reddit.com/r/webdev/", domain: "reddit.com", ...patch,
  });
  // An older build deleted the feed layout on this exact address by writing null under the page's key.
  const stored = { [pageB]: null, [pageB + ":site"]: null };
  const page = (deleted: boolean, structureMatches = false) => pageContext(
    "https://www.reddit.com/r/webdev/new/", pageB, legacyKey, () => structureMatches, deleted,
  )!;

  it("reads an older tombstone, and tells it from a page that never had one", () => {
    expect(isDeletedPage(stored, pageB)).toBe(true);
    expect(isDeletedPage({}, pageB)).toBe(false);
    expect(isDeletedPage({ [pageB]: { version: 1 } }, pageB)).toBe(false);
    expect(isDeletedPage(stored, pageA)).toBe(false);
  });

  it("does not show the migrated feed layout on the deleted page, even when the structure matches", () => {
    const entries = [webdev()];
    expect(chooseLayout(entries, null, page(false)).choice).toBe("layout");
    for (const similar of [false, true]) {
      expect(layoutApplies(entries[0], page(true, similar))).toBe(false);
      expect(chooseLayout(entries, null, page(true, similar))).toMatchObject({ choice: "none", ordered: [] });
    }
  });

  it("still shows it on the other pages of the feed, and shows layouts saved for the deleted page itself", () => {
    const elsewhere = pageContext("https://www.reddit.com/r/webdev/top/", pageC, legacyKey, () => false, false)!;
    expect(layoutApplies(webdev(), elsewhere)).toBe(true);
    const own = entry("own", { pageKey: pageB, url: "https://www.reddit.com/r/webdev/new/", domain: "reddit.com" });
    expect(layoutApplies(own, page(true))).toBe(true);
    expect(layoutApplies(webdev({ pageKey: pageB }), page(true))).toBe(true);
    // Whole-site layouts are unaffected.
    expect(layoutApplies(entry("site", { appliesTo: "site", domain: "reddit.com" }), page(true))).toBe(true);
  });

  it("keeps the built-in view and the editor script away for a page whose only layout was deleted there", () => {
    const index = readSiteIndex([indexEntryFor(webdev({ pageKey: undefined }) as LayoutEntry)]);
    expect(index).toEqual([{ id: "altview_layout:webdev-feed", appliesTo: "similar", enabled: true, legacy: true }]);
    expect(effectivePageView(null, index, pageB)).toEqual({ choice: "custom", paused: false });
    expect(effectivePageView(null, index, pageB, true)).toBeNull();
    expect(shouldInjectAuthoring(index, pageB)).toBe(true);
    expect(shouldInjectAuthoring(index, pageB, true)).toBe(false);
    // Other layouts of the site still count on that page.
    const withSite = [...index, { id: "altview_layout:s", appliesTo: "site" as const, enabled: true }];
    expect(shouldInjectAuthoring(withSite, pageB, true)).toBe(true);
  });
});

describe("index size and repair", () => {
  const ids = Array.from({ length: 60 }, (_, n) => ({ id: "altview_layout:n" + n, appliesTo: "site", enabled: true }));

  it("keeps the newest entries when an index is over the cap, and never grows past it", () => {
    const index = readSiteIndex(ids);
    expect(index).toHaveLength(MAX_LAYOUTS_PER_SITE);
    expect(index[index.length - 1].id).toBe("altview_layout:n59");
    expect(upsertIndexEntry(index, { id: "altview_layout:new", appliesTo: "site", enabled: true })).toHaveLength(MAX_LAYOUTS_PER_SITE);
  });

  it("drops index ids without a record", () => {
    const record = { layout: layout("A"), url: "https://a.com/", domain: "a.com", appliesTo: "site", enabled: true, savedAt: 1 };
    const index = [{ id: "altview_layout:live", appliesTo: "site" as const, enabled: true }, { id: "altview_layout:ghost", appliesTo: "site" as const, enabled: true }];
    expect(withoutGhostIds(index, { "altview_layout:live": record }).map((entry) => entry.id)).toEqual(["altview_layout:live"]);
  });

  it("migration adds an already stored record to a missing index", () => {
    const record = { layout: { version: 1, name: "A", edits: [{ kind: "enhance", target: null, enhancement: { kind: "headings" } }] }, url: "https://a.com/", domain: "a.com", appliesTo: "site", enabled: true, savedAt: 1 };
    const plan = planMigration({ "altview_layout:kept": record });
    expect(plan?.writes[siteIndexKey("a.com")]).toEqual([{ id: "altview_layout:kept", appliesTo: "site", enabled: true }]);
  });
});
