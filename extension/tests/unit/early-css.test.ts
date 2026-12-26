import { describe, expect, it } from "vitest";
import {
  buildEarlyCssCache,
  chooseEarlyCssEntry,
  compileLayoutEarlyCss,
  isEditFullyCoveredByEarlyCss,
  isSafeEarlySelector,
  readEarlySelectors,
} from "../../src/shared/early-css";
import { earlySelectorFor } from "../../src/content/layout-dom";
import type { LayoutEntry } from "../../src/shared/layout-store";
import { createLayoutContribution } from "../../src/shared/layout-contribution";
import { readLayout, type LayoutAnchor } from "../../src/shared/layout-authoring";

const mainAnchor: LayoutAnchor = { tag: "main", signature: "11111111.22222222" };
const sideAnchor: LayoutAnchor = { tag: "div", signature: "33333333.44444444" };

function entry(patch: Partial<LayoutEntry> = {}): LayoutEntry {
  return {
    id: "altview_layout:11111111-1111-4111-8111-111111111111",
    url: "https://www.reddit.com/r/BMAD_Method/comments/1qepz7w/so_many_methodologies/",
    domain: "reddit.com",
    appliesTo: "similar",
    enabled: true,
    savedAt: 100,
    match: { kind: "post", template: "/r/*/comments/*/*" },
    layout: {
      version: 1,
      name: "Wide post",
      edits: [
        { kind: "style", target: mainAnchor, preset: { width: "wide", spacing: "roomy" } },
        { kind: "hide", target: sideAnchor },
        { kind: "page", theme: "dark" },
      ],
      earlySelectors: {
        [mainAnchor.signature]: "main#main-content",
        [sideAnchor.signature]: "div#right-sidebar-container",
      },
    },
    ...patch,
  };
}

describe("early CSS validation and compilation", () => {
  it("accepts safe structural selectors and rejects CSS injection patterns", () => {
    expect(isSafeEarlySelector("main#main-content")).toBe(true);
    expect(isSafeEarlySelector("div#subgrid-container > div.main-container")).toBe(true);
    expect(isSafeEarlySelector("shreddit-feed")).toBe(true);
    expect(isSafeEarlySelector("div.feed--compact")).toBe(true);
    for (const bad of [
      "",
      "div { color: red }",
      "div;color:red",
      "div:has(.x)",
      "div:nth-child(2)",
      "div::before",
      "div, span",
      "> div",
      "div >",
      "/* comment */ div",
      "a".repeat(161),
    ]) {
      expect(isSafeEarlySelector(bad), bad).toBe(false);
    }
  });

  it("keeps only valid selectors for anchors in the layout and omits them from contributions", () => {
    const edits = [{ kind: "hide" as const, target: sideAnchor }];
    expect(readEarlySelectors({
      [sideAnchor.signature]: "div#right-sidebar-container",
      "99999999.00000000": "div#other",
      [mainAnchor.signature]: "bad;selector",
    }, edits)).toEqual({ [sideAnchor.signature]: "div#right-sidebar-container" });

    const saved = readLayout({
      version: 1,
      name: "Hide side",
      edits,
      earlySelectors: { [sideAnchor.signature]: "div#right-sidebar-container" },
    })!;
    expect(saved.earlySelectors).toEqual({ [sideAnchor.signature]: "div#right-sidebar-container" });
    const contribution = createLayoutContribution("https://www.reddit.com/", "Shared", saved)!;
    expect(contribution.layout.earlySelectors).toBeUndefined();
  });

  it("scopes similar Reddit post rules to shreddit-app[pagetype=post_detail]", () => {
    const css = compileLayoutEarlyCss(entry());
    expect(css).toContain('shreddit-app[pagetype="post_detail"] main#main-content{max-width:none !important;width:100% !important;box-sizing:border-box !important;line-height:1.8 !important;}');
    expect(css).toContain('shreddit-app[pagetype="post_detail"] div#right-sidebar-container{display:none !important;}');
    expect(css).toContain('html:has(shreddit-app[pagetype="post_detail"]){filter:invert(1) hue-rotate(180deg) !important;}');
  });

  it("skips textSize, sepia, reader, and rebound anchors from full early coverage", () => {
    const selectors = { [mainAnchor.signature]: "main#main-content" };
    expect(isEditFullyCoveredByEarlyCss({ kind: "hide", target: mainAnchor }, selectors)).toBe(true);
    expect(isEditFullyCoveredByEarlyCss({ kind: "hide", target: mainAnchor }, selectors, new Set([mainAnchor.signature]))).toBe(false);
    expect(isEditFullyCoveredByEarlyCss({ kind: "style", target: mainAnchor, preset: { width: "wide" } }, selectors)).toBe(true);
    expect(isEditFullyCoveredByEarlyCss({ kind: "style", target: mainAnchor, preset: { width: "wide", textSize: 1 } }, selectors)).toBe(false);
    expect(isEditFullyCoveredByEarlyCss({ kind: "page", theme: "dark" }, selectors)).toBe(true);
    expect(isEditFullyCoveredByEarlyCss({ kind: "page", theme: "sepia" }, selectors)).toBe(false);
    expect(isEditFullyCoveredByEarlyCss({ kind: "page", reader: true, theme: "dark" }, selectors)).toBe(false);
  });

  it("builds cache and picks winning entry respecting pause and page kind", () => {
    const post = entry();
    const feed = entry({
      id: "altview_layout:22222222-2222-4222-8222-222222222222",
      url: "https://www.reddit.com/",
      match: { kind: "feed", template: "/" },
    });
    const cache = buildEarlyCssCache([post, feed]);
    expect(chooseEarlyCssEntry(cache, "https://www.reddit.com/", null, null, null)?.id).toBe(feed.id);
    expect(chooseEarlyCssEntry(cache, "https://www.reddit.com/r/x/comments/abc/t/", null, null, null)?.id).toBe(post.id);
    expect(chooseEarlyCssEntry(cache, "https://www.reddit.com/", null, null, { choice: "custom", paused: true })).toBeNull();
    expect(chooseEarlyCssEntry(cache, "https://www.reddit.com/", null, null, { choice: "built-in", paused: false })).toBeNull();
  });

  it("builds unique safe selectors for id'd, aria-labeled, and nested shell elements", () => {
    document.body.innerHTML = '<div id="subgrid-container"><div class="main-container"><main id="main-content"></main>' +
      '<div id="right-sidebar-container"><div id="pdp-right-rail-after-answers">' +
      '<aside aria-label="Related Posts Section"></aside><aside aria-label="Community information"></aside>' +
      '</div></div></div></div>';
    expect(earlySelectorFor(document.getElementById("main-content")!)).toBe("main#main-content");
    expect(earlySelectorFor(document.querySelector<HTMLElement>(".main-container")!)).toBe("div.main-container");
    expect(earlySelectorFor(document.querySelector<HTMLElement>('aside[aria-label="Related Posts Section"]')!))
      .toBe('aside[aria-label="Related Posts Section"]');
    expect(earlySelectorFor(document.querySelector<HTMLElement>('aside[aria-label="Community information"]')!))
      .toBe('aside[aria-label="Community information"]');
  });
});
