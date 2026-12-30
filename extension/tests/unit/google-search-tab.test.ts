import { afterEach, describe, expect, it } from "vitest";
import {
  detectGoogleSearchTab,
  googleSearchTabLabel,
  normalizeGoogleSearchTab,
  resolveGoogleSearchTabFromUrl,
} from "../../src/shared/google-search-tab";

describe("google-search-tab", () => {
  const origUrl = location.href;

  afterEach(() => {
    document.body.innerHTML = "";
    history.replaceState(null, "", origUrl);
  });

  it("resolves all, news, forums, and shopping from URL parameters and rejects unsupported verticals", () => {
    expect(resolveGoogleSearchTabFromUrl(new URL("https://www.google.com/search?q=ai"))).toBe("all");
    expect(resolveGoogleSearchTabFromUrl(new URL("https://www.google.com/search?q=ai&udm=0"))).toBe("all");
    expect(resolveGoogleSearchTabFromUrl(new URL("https://www.google.com/search?q=ai&udm=12"))).toBe("news");
    expect(resolveGoogleSearchTabFromUrl(new URL("https://www.google.com/search?q=ai&tbm=nws"))).toBe("news");
    expect(resolveGoogleSearchTabFromUrl(new URL("https://www.google.com/search?q=ai&udm=18"))).toBe("forums");
    expect(resolveGoogleSearchTabFromUrl(new URL("https://www.google.com/search?q=ai&udm=28"))).toBe("shopping");
    expect(resolveGoogleSearchTabFromUrl(new URL("https://www.google.com/search?q=ai&udm=37"))).toBe("shopping");
    expect(resolveGoogleSearchTabFromUrl(new URL("https://www.google.com/search?q=ai&tbm=shop"))).toBe("shopping");

    for (const udm of ["2", "7", "14", "39", "50"]) {
      expect(resolveGoogleSearchTabFromUrl(new URL(`https://www.google.com/search?q=ai&udm=${udm}`))).toBeNull();
    }
    for (const tbm of ["isch", "vid", "bks"]) {
      expect(resolveGoogleSearchTabFromUrl(new URL(`https://www.google.com/search?q=ai&tbm=${tbm}`))).toBeNull();
    }
  });

  it("detects active tab from DOM when URL omits udm/tbm, and flags AI Mode as unsupported", () => {
    history.replaceState(null, "", "/search?q=headphones");

    document.body.innerHTML = `<div role="tablist"><a role="tab" aria-selected="true">Shopping</a></div>`;
    expect(detectGoogleSearchTab(document)).toBe("shopping");

    document.body.innerHTML = `<nav><a role="link" aria-current="page">Forums</a></nav>`;
    expect(detectGoogleSearchTab(document)).toBe("forums");

    document.body.innerHTML = `<nav><a aria-current="page">News</a></nav>`;
    expect(detectGoogleSearchTab(document)).toBe("news");

    document.body.innerHTML = `<div role="tab" aria-selected="true">Images</div>`;
    expect(detectGoogleSearchTab(document)).toBeNull();

    document.body.innerHTML = `<div role="tab" aria-selected="true">AI Mode</div>`;
    expect(detectGoogleSearchTab(document)).toBeNull();

    document.body.innerHTML = `<div id="rcnt" class="Dylz0d"></div>`;
    expect(detectGoogleSearchTab(document)).toBeNull();
  });

  it("normalizes values and returns display labels", () => {
    expect(normalizeGoogleSearchTab("Shopping")).toBe("shopping");
    expect(normalizeGoogleSearchTab("invalid")).toBe("all");
    expect(googleSearchTabLabel("all")).toBeNull();
    expect(googleSearchTabLabel("news")).toBe("News");
    expect(googleSearchTabLabel("forums")).toBe("Forums");
    expect(googleSearchTabLabel("shopping")).toBe("Shopping");
  });
});
