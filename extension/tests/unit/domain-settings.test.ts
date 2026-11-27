import { describe, expect, it } from "vitest";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";
import type { UserPreferences } from "../../src/shared/types";
import { isContentBoxAllowed } from "../../src/shared/domain-rules";
import { getDomainPreferences, isAlternateSiteViewEnabled, normalizeSiteDomain } from "../../src/shared/domain-settings";

// These tests exercise my content boxes, which are off by default behind a master switch.
const MY_CONTENT_ON = { ...DEFAULT_PREFERENCES, myContentEnabled: true };

describe("per-domain preferences", () => {
  it("normalizes domains without accepting URLs or unsafe keys", () => {
    expect(normalizeSiteDomain(" WWW.Google.COM. ")).toBe("google.com");
    expect(normalizeSiteDomain("127.0.0.1")).toBe("127.0.0.1");
    for (const value of ["", "https://google.com/", "a..com", "a.com:443", "__proto__", "a b.com"]) {
      expect(normalizeSiteDomain(value)).toBeNull();
    }
  });

  it("changes one permission without changing the other", () => {
    const prefs = { ...MY_CONTENT_ON, allowedDomains: ["example.com"], domainSettings: {
      "example.com": { alternateViewEnabled: false },
    } };
    expect(isContentBoxAllowed("https://example.com/", prefs)).toBe(true);
    expect(isAlternateSiteViewEnabled("example.com", prefs)).toBe(false);
    expect(isContentBoxAllowed("https://unknown.test/", prefs)).toBe(false);
  });

  it("supports specific overrides without resetting legacy disabled views elsewhere", () => {
    const prefs = { ...MY_CONTENT_ON, siteRestructuringEnabled: false, domainSettings: {
      "google.com": { alternateViewEnabled: true },
      "docs.google.com": { alternateViewEnabled: false },
    } };
    expect(isAlternateSiteViewEnabled("www.google.com", prefs)).toBe(true);
    expect(isAlternateSiteViewEnabled("docs.google.com", prefs)).toBe(false);
    expect(isAlternateSiteViewEnabled("google.co.uk", prefs)).toBe(false);
  });

  it("keeps more-specific legacy blocks below a broad new allow", () => {
    const prefs: UserPreferences = { ...MY_CONTENT_ON, blockedDomains: ["private.example.com"], domainSettings: {
      "example.com": { contentBoxesEnabled: true },
    } };
    expect(isContentBoxAllowed("https://example.com/", prefs)).toBe(true);
    expect(isContentBoxAllowed("https://private.example.com/", prefs)).toBe(false);
    prefs.domainSettings["private.example.com"] = { contentBoxesEnabled: true };
    expect(isContentBoxAllowed("https://private.example.com/", prefs)).toBe(true);
  });

  it("honors scoped URL limits and per-domain denies over old global regex grants", () => {
    const prefs = { ...MY_CONTENT_ON, allowedUrlPatterns: [".*"], domainSettings: {
      "example.com": { contentBoxesEnabled: true, contentBoxUrlPatterns: ["/guides/"] },
      "private.example.com": { contentBoxesEnabled: false },
    } };
    expect(isContentBoxAllowed("https://example.com/guides/test", prefs)).toBe(true);
    expect(isContentBoxAllowed("https://example.com/account", prefs)).toBe(false);
    expect(isContentBoxAllowed("https://private.example.com/guides/test", prefs)).toBe(false);
    expect(getDomainPreferences("example.com", prefs).contentBoxUrlPatterns).toEqual(["/guides/"]);
  });

  it("presents legacy regex grants as restricted, without expanding permissions", () => {
    const prefs = { ...MY_CONTENT_ON, allowedUrlPatterns: ["/guides/"] };
    expect(getDomainPreferences("example.com", prefs)).toMatchObject({
      contentBoxesEnabled: true, contentBoxUrlPatterns: ["/guides/"],
    });
    expect(isContentBoxAllowed("https://example.com/account", prefs)).toBe(false);
  });
});
