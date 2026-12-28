import { describe, expect, it, vi } from "vitest";
import { domainOriginPatterns, ensureSiteAccess, siteOriginPattern } from "../../src/shared/site-permissions";

describe("siteOriginPattern", () => {
  it("formats scheme and hostname without path or port", () => {
    expect(siteOriginPattern(new URL("https://example.com/foo/bar?q=1"))).toBe("https://example.com/*");
    expect(siteOriginPattern(new URL("http://localhost:3000/app"))).toBe("http://localhost/*");
  });
});

describe("domainOriginPatterns", () => {
  it("includes http, https, and wildcard subdomains for normal domains", () => {
    expect(domainOriginPatterns("Example.COM")).toEqual([
      "https://example.com/*",
      "http://example.com/*",
      "https://*.example.com/*",
      "http://*.example.com/*",
    ]);
  });

  it("omits wildcard subdomains for localhost", () => {
    expect(domainOriginPatterns("localhost")).toEqual([
      "https://localhost/*",
      "http://localhost/*",
    ]);
  });

  it("returns empty array for blank domains", () => {
    expect(domainOriginPatterns("   ")).toEqual([]);
  });
});

describe("ensureSiteAccess", () => {
  it("returns true without prompting when permission is already granted", async () => {
    const contains = vi.fn(async () => true);
    const request = vi.fn(async () => true);
    expect(await ensureSiteAccess(["https://example.com/*"], { contains, request })).toBe(true);
    expect(contains).toHaveBeenCalledWith({ origins: ["https://example.com/*"] });
    expect(request).not.toHaveBeenCalled();
  });

  it("prompts via permissions.request when not yet granted and returns the user choice", async () => {
    const contains = vi.fn(async () => false);
    const request = vi.fn(async () => true);
    expect(await ensureSiteAccess(["https://example.com/*"], { contains, request })).toBe(true);
    expect(request).toHaveBeenCalledWith({ origins: ["https://example.com/*"] });

    request.mockResolvedValueOnce(false);
    expect(await ensureSiteAccess(["https://example.com/*"], { contains, request })).toBe(false);
  });

  it("returns false when permissions API throws or origins are empty", async () => {
    const contains = vi.fn(async () => { throw new Error("Invalid origin"); });
    const request = vi.fn(async () => true);
    expect(await ensureSiteAccess(["https://example.com/*"], { contains, request })).toBe(false);
    expect(await ensureSiteAccess([], { contains, request })).toBe(false);
  });
});
