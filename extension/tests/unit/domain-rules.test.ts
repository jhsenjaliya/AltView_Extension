import { describe, expect, it } from "vitest";
import { isContentBoxAllowed, validateUrlPatterns } from "../../src/shared/domain-rules";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

describe("Content Box rules", () => {
  it("requires explicit allow rules, including on fresh installs", () => {
    expect(isContentBoxAllowed("https://example.com/", DEFAULT_PREFERENCES)).toBe(false);
  });

  it("blocks exact and subdomain matches", () => {
    const prefs = {
      ...DEFAULT_PREFERENCES,
      blockedDomains: ["example.com"],
      allowedUrlPatterns: [".*"],
    };

    expect(isContentBoxAllowed("https://example.com/", prefs)).toBe(false);
    expect(isContentBoxAllowed("https://shop.example.com/", prefs)).toBe(false);
    expect(isContentBoxAllowed("https://another.com/", prefs)).toBe(true);
  });

  it("enforces allowlist mode when allowedDomains are configured", () => {
    const prefs = {
      ...DEFAULT_PREFERENCES,
      allowedDomains: [" WWW.Allowed.COM "],
    };

    expect(isContentBoxAllowed("https://allowed.com/", prefs)).toBe(true);
    expect(isContentBoxAllowed("https://docs.allowed.com/", prefs)).toBe(true);
    expect(isContentBoxAllowed("https://denied.com/", prefs)).toBe(false);
    expect(isContentBoxAllowed("https://notallowed.com/", prefs)).toBe(false);
    expect(isContentBoxAllowed("https://allowed.com.evil.test/", prefs)).toBe(false);
  });

  it("gives blocklist matches precedence over allowlist matches", () => {
    const prefs = {
      ...DEFAULT_PREFERENCES,
      blockedDomains: ["example.com"],
      allowedDomains: ["example.com", "allowed.com"],
    };

    expect(isContentBoxAllowed("https://example.com/", prefs)).toBe(false);
    expect(isContentBoxAllowed("https://shop.example.com/", prefs)).toBe(false);
    expect(isContentBoxAllowed("https://allowed.com/", prefs)).toBe(true);
  });

  it("allows case-sensitive full URL regex matches independently of domain allows", () => {
    const prefs = {
      ...DEFAULT_PREFERENCES,
      allowedDomains: ["other.test"],
      allowedUrlPatterns: ["^https://docs[.]example[.]com/Guide[?]mode=read$"],
    };
    expect(isContentBoxAllowed("https://docs.example.com/Guide?mode=read", prefs)).toBe(true);
    expect(isContentBoxAllowed("https://docs.example.com/guide?mode=read", prefs)).toBe(false);
    expect(isContentBoxAllowed("https://docs.example.com/Guide?mode=edit", prefs)).toBe(false);
    expect(isContentBoxAllowed("https://other.test/", prefs)).toBe(true);
  });

  it("ignores invalid and blank stored regex rules and rejects non-web URLs", () => {
    const prefs = { ...DEFAULT_PREFERENCES, allowedUrlPatterns: ["[", "", " "] };
    expect(isContentBoxAllowed("https://example.com/", prefs)).toBe(false);
    for (const url of ["invalid", "file:///tmp/example", "chrome://settings", "javascript:void(0)"]) {
      expect(isContentBoxAllowed(url, { ...prefs, allowedUrlPatterns: [".*"] })).toBe(false);
    }
  });

  it("keeps Content Boxes independent of Site Views and respects the master switch", () => {
    const prefs = {
      ...DEFAULT_PREFERENCES,
      allowedDomains: ["example.com"],
      siteRestructuringEnabled: false,
      siteViewsExcludedDomains: ["example.com"],
    };
    expect(isContentBoxAllowed("https://example.com/", prefs)).toBe(true);
    expect(isContentBoxAllowed("https://example.com/", { ...prefs, enabled: false })).toBe(false);
  });
});

describe("URL regex validation", () => {
  it("accepts empty lists and valid patterns and identifies the invalid rule", () => {
    expect(validateUrlPatterns([])).toBeNull();
    expect(validateUrlPatterns(["^https://example[.]com/", "[?]q=test$"])).toBeNull();
    expect(validateUrlPatterns(["valid", "["])).toContain("rule 2 is invalid");
    expect(validateUrlPatterns([" "])).toContain("must not be empty");
  });
});
