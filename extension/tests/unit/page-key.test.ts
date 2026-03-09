import { describe, it, expect } from "vitest";
import { normalizePageKey } from "../../src/shared/storage";

describe("normalizePageKey", () => {
  it("returns origin + pathname for a simple URL", () => {
    expect(normalizePageKey("https://example.com/page")).toBe(
      "https://example.com/page",
    );
  });

  it("strips query string", () => {
    expect(normalizePageKey("https://example.com/search?q=hello&lang=en")).toBe(
      "https://example.com/search",
    );
  });

  it("strips hash fragment", () => {
    expect(normalizePageKey("https://example.com/page#section")).toBe(
      "https://example.com/page",
    );
  });

  it("strips both query and hash", () => {
    expect(
      normalizePageKey("https://example.com/page?q=test#section"),
    ).toBe("https://example.com/page");
  });

  it("adds trailing slash for root URL", () => {
    expect(normalizePageKey("https://example.com")).toBe(
      "https://example.com/",
    );
  });

  it("preserves pathname segments", () => {
    expect(
      normalizePageKey("https://example.com/a/b/c?x=1"),
    ).toBe("https://example.com/a/b/c");
  });

  it("preserves port in origin", () => {
    expect(normalizePageKey("https://localhost:3000/page?q=1")).toBe(
      "https://localhost:3000/page",
    );
  });

  it("returns trimmed input for invalid URL", () => {
    expect(normalizePageKey("  not-a-url  ")).toBe("not-a-url");
  });

  it("same pathname with different queries produces same key", () => {
    const key1 = normalizePageKey("https://example.com/search?q=foo");
    const key2 = normalizePageKey("https://example.com/search?q=bar");
    expect(key1).toBe(key2);
  });
});
