import { describe, expect, it } from "vitest";
import { SiteAdapterRegistry } from "../../src/content/adapters/registry";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

describe("Site Views exclusions", () => {
  const registry = new SiteAdapterRegistry();
  const adapter = registry.findMatchingAdapter(new URL("https://www.google.com/search?q=test"))!;

  it("runs Google AI Overview independently of Content Box allow and block rules", () => {
    expect(registry.isAdapterEnabled(adapter, {
      ...DEFAULT_PREFERENCES,
      allowedDomains: [],
      blockedDomains: ["google.com"],
    }, "www.google.com")).toBe(true);
  });

  it("excludes exact domains and subdomains with normalized matching", () => {
    const prefs = { ...DEFAULT_PREFERENCES, siteViewsExcludedDomains: [" WWW.Google.COM "] };
    expect(registry.isAdapterEnabled(adapter, prefs, "google.com")).toBe(false);
    expect(registry.isAdapterEnabled(adapter, prefs, "www.google.com")).toBe(false);
    expect(registry.isAdapterEnabled(adapter, prefs, "google.co.uk")).toBe(true);
    expect(registry.isAdapterEnabled(adapter, prefs, "notgoogle.com")).toBe(true);
  });

  it("preserves adapter-specific per-host exclusions", () => {
    expect(registry.isAdapterEnabled(adapter, {
      ...DEFAULT_PREFERENCES,
      disabledSiteAdapters: ["google-search-ai-overview:www.google.com"],
    }, "www.google.com")).toBe(false);
  });
});
