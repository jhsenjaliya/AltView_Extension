import { describe, expect, it } from "vitest";
import { isDomainBlocked } from "../../src/shared/domain-rules";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

describe("isDomainBlocked", () => {
  it("blocks exact and subdomain matches", () => {
    const prefs = {
      ...DEFAULT_PREFERENCES,
      blockedDomains: ["example.com"],
    };

    expect(isDomainBlocked("example.com", prefs)).toBe(true);
    expect(isDomainBlocked("shop.example.com", prefs)).toBe(true);
    expect(isDomainBlocked("another.com", prefs)).toBe(false);
  });

  it("enforces allowlist mode when allowedDomains are configured", () => {
    const prefs = {
      ...DEFAULT_PREFERENCES,
      allowedDomains: ["allowed.com"],
    };

    expect(isDomainBlocked("allowed.com", prefs)).toBe(false);
    expect(isDomainBlocked("docs.allowed.com", prefs)).toBe(false);
    expect(isDomainBlocked("denied.com", prefs)).toBe(true);
  });

  it("gives blocklist matches precedence over allowlist matches", () => {
    const prefs = {
      ...DEFAULT_PREFERENCES,
      blockedDomains: ["example.com"],
      allowedDomains: ["example.com", "allowed.com"],
    };

    expect(isDomainBlocked("example.com", prefs)).toBe(true);
    expect(isDomainBlocked("shop.example.com", prefs)).toBe(true);
    expect(isDomainBlocked("allowed.com", prefs)).toBe(false);
  });
});
