import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUNDLED_SITE_VIEW_CATALOG, getSiteViewConfiguration, loadSiteViewCatalog,
  supportsAlternateSiteView, validateSiteViewCatalog,
} from "../../src/shared/site-view-catalog";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("site view configuration catalog", () => {
  it("uses domain-specific metadata and does not advertise an unsupported transformation", () => {
    const google = getSiteViewConfiguration("www.google.com", BUNDLED_SITE_VIEW_CATALOG);
    expect(google.alternateView.tags).toEqual(["AI Overview"]);
    expect(supportsAlternateSiteView(google)).toBe(true);
    expect(supportsAlternateSiteView({ ...google, alternateView: {
      ...google.alternateView, adapterIds: ["google-search-ai-overview", "not-packaged-yet"],
    } })).toBe(false);
    const youtube = getSiteViewConfiguration("youtube.com", BUNDLED_SITE_VIEW_CATALOG);
    expect(youtube.alternateView.description).not.toContain("AI");
    expect(supportsAlternateSiteView(youtube)).toBe(false);
    expect(youtube.contentBoxes.description).toContain("whitespace");
  });

  it("validates complete remote payloads before replacing a valid catalog", () => {
    expect(validateSiteViewCatalog({ version: 1, sites: BUNDLED_SITE_VIEW_CATALOG })).toEqual(BUNDLED_SITE_VIEW_CATALOG);
    for (const input of [null, { version: 2, sites: [] }, { version: 1, sites: [{}] },
      { version: 1, sites: [...BUNDLED_SITE_VIEW_CATALOG, ...BUNDLED_SITE_VIEW_CATALOG] },
    ]) expect(validateSiteViewCatalog(input)).toBeNull();
  });

  it("does not fetch without an endpoint or for an insecure endpoint", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    expect(await loadSiteViewCatalog("")).toEqual(BUNDLED_SITE_VIEW_CATALOG);
    expect(await loadSiteViewCatalog("http://catalog.test/views")).toEqual(BUNDLED_SITE_VIEW_CATALOG);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps the last valid cache on malformed responses or network failure", async () => {
    const custom = structuredClone(BUNDLED_SITE_VIEW_CATALOG);
    custom[0].alternateView.description = "Cached Google description";
    vi.stubGlobal("chrome", { storage: { local: {
      get: vi.fn().mockResolvedValue({ myspace_site_view_catalog: { version: 1, sites: custom, checkedAt: 0 } }),
      set: vi.fn().mockResolvedValue(undefined),
    } } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ version: 2, sites: [] }))));
    expect((await loadSiteViewCatalog("https://catalog.test/views"))[0].alternateView.description).toBe("Cached Google description");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect((await loadSiteViewCatalog("https://catalog.test/views"))[0].alternateView.description).toBe("Cached Google description");
  });

  it("caches a valid refresh without touching permission storage and reuses it within the interval", async () => {
    const data: Record<string, unknown> = {};
    const set = vi.fn(async (value: Record<string, unknown>) => { Object.assign(data, value); });
    vi.stubGlobal("chrome", { storage: { local: { get: vi.fn(async () => data), set } } });
    const fetch = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ version: 1, sites: BUNDLED_SITE_VIEW_CATALOG })));
    vi.stubGlobal("fetch", fetch);
    await loadSiteViewCatalog("https://catalog.test/views");
    await loadSiteViewCatalog("https://catalog.test/views");
    expect(fetch).toHaveBeenCalledOnce();
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ myspace_site_view_catalog: expect.any(Object) }));
    expect(data).not.toHaveProperty("myspace_user_preferences");
  });

  it("rejects oversized catalog responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(" ".repeat(40_000))));
    expect(await loadSiteViewCatalog("https://catalog.test/views")).toEqual(BUNDLED_SITE_VIEW_CATALOG);
  });
});
