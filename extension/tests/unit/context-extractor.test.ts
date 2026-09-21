import { beforeEach, describe, expect, it } from "vitest";
import { extractPageContext } from "../../src/content/context-extractor";

function locationFor(url: string): Location {
  return new URL(url) as unknown as Location;
}

describe("extractPageContext", () => {
  beforeEach(() => {
    document.documentElement.lang = "fr";
    document.title = "Private Desk Search Results";
    document.body.innerHTML = `
      <form><input value="never transmit this form value" /></form>
      <main>Never transmit this body text</main>
    `;
  });

  it("extracts only the first recognized query parameter and bounded title tokens", () => {
    document.title = `${Array.from({ length: 15 }, (_, index) => `Token${index}`).join(" ")} ${"x".repeat(65)}`;
    const context = extractPageContext(
      locationFor("https://Search.Example.com/results?tracking=secret&q=Ergonomic%20Desk&query=ignored#private"),
      document,
    );

    expect(context).toEqual({
      urlClass: "search",
      domain: "search.example.com",
      titleTokens: Array.from({ length: 12 }, (_, index) => `token${index}`),
      queryTokens: ["ergonomic", "desk"],
      language: "fr",
    });
    expect(JSON.stringify(context)).not.toContain("secret");
    expect(JSON.stringify(context)).not.toContain("form value");
    expect(JSON.stringify(context)).not.toContain("body text");
  });

  it.each([
    ["shopping", "https://example.com/products/desk"],
    ["docs", "https://docs.example.com/guide"],
    ["news", "https://example.com/article/launch"],
    ["social", "https://community.example.com/feed"],
    ["social", "https://sub.reddit.com/r/typescript"],
    ["other", "https://example.com/about"],
  ] as const)("classifies %s URLs in the required order", (urlClass, url) => {
    expect(extractPageContext(locationFor(url), document).urlClass).toBe(urlClass);
  });

  it("ignores unrecognized query parameters and fragments", () => {
    const context = extractPageContext(
      locationFor("https://example.com/page?message=private+words#private-fragment"),
      document,
    );

    expect(context.queryTokens).toEqual([]);
    expect(context.urlClass).toBe("other");
  });
});
