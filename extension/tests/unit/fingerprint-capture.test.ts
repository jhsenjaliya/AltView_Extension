import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureFingerprint, captureLayoutFingerprints, capturePageBaseline } from "../../src/content/fingerprint-capture";
import { anchorFor, invalidateAnchorCache, relocationTargets, resolveAnchor, resolveAnchorDetailed, withAnchorCache, type AnchorCacheStats } from "../../src/content/layout-dom";
import { applyGeometry } from "../../src/content/layout-geometry";
import { TransactionLedger } from "../../src/content/adapters/transaction-ledger";
import { readBaseline, readFingerprint } from "../../src/shared/fingerprint";
import type { LayoutEdit } from "../../src/shared/layout-authoring";

function page(html: string): void {
  document.body.innerHTML = html;
}

function byId(id: string): HTMLElement {
  return document.getElementById(id) as HTMLElement;
}

function stubRect(node: HTMLElement, rect: Partial<DOMRect>): void {
  node.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, ...rect }) as DOMRect;
}

beforeEach(() => {
  // jsdom has no layout, and page elements must have client rects.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  Object.defineProperty(window, "innerWidth", { value: 1665, configurable: true });
  page('<main id="content"><div id="search"><div id="rso" class="dURPMd"><h2>Web results</h2>' +
    '<a href="/a">A</a><a href="/b">B</a><img src="x.png"><ul><li>1</li><li>2</li></ul></div></div></main>');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("captureFingerprint", () => {
  it("describes an element without layout reads", () => {
    expect(captureFingerprint(byId("rso"), false)).toEqual({
      tag: "div", role: null, landmark: { tag: "main", role: null, id: "content" }, label: "Web results",
      stableId: "rso", classes: ["dURPMd"], parent: { tag: "div", id: "search" }, siblings: { count: 1, index: 0 },
    });
  });

  it("adds shape and box with geometry", () => {
    const rso = byId("rso");
    stubRect(rso, { left: 226, width: 708, top: 2200, height: 2227 });
    const fingerprint = captureFingerprint(rso, true);
    expect(fingerprint.box).toEqual({ left: 0.136, width: 0.425, top: 2200, height: "xl" });
    expect(fingerprint.shape).toEqual({ links: 2, images: 1, headings: 1, items: 2 });
  });

  it("buckets heights", () => {
    const rso = byId("rso");
    const heights = [99, 100, 399, 400, 1199, 1200].map((height) => {
      stubRect(rso, { height });
      return captureFingerprint(rso, true).box?.height;
    });
    expect(heights).toEqual(["s", "m", "m", "l", "l", "xl"]);
  });

  it("caps shape counts at 50", () => {
    const rso = byId("rso");
    rso.innerHTML = '<a href="/x">x</a>'.repeat(80);
    expect(captureFingerprint(rso, true).shape?.links).toBe(50);
  });

  it("cuts labels to 80 characters and keeps at most 5 classes", () => {
    const rso = byId("rso");
    rso.innerHTML = "<h2>" + "word ".repeat(40) + "</h2>";
    rso.className = "a b c d e f g";
    const fingerprint = captureFingerprint(rso, false);
    expect(fingerprint.label.length).toBeLessThanOrEqual(80);
    expect(fingerprint.classes).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("gives generated ids no stableId", () => {
    const rso = byId("rso");
    for (const id of ["ember12", ":r1:"]) {
      rso.id = id;
      expect(captureFingerprint(rso, false).stableId).toBeNull();
    }
  });

  it("uses implicit and explicit roles", () => {
    page('<nav id="n"></nav><div id="d" role="search"></div><ul id="u"><li id="l"></li></ul>');
    expect(captureFingerprint(byId("n"), false).role).toBe("navigation");
    expect(captureFingerprint(byId("d"), false).role).toBe("search");
    expect(captureFingerprint(byId("u"), false).role).toBe("list");
    expect(captureFingerprint(byId("l"), false).role).toBe("listitem");
  });

  it("counts same-tag siblings and the element's index", () => {
    page('<div id="p"><div id="a"></div><p></p><div id="b"></div><div id="c"></div></div>');
    expect(captureFingerprint(byId("b"), false).siblings).toEqual({ count: 3, index: 1 });
  });

  it("produces values readFingerprint accepts and keeps, even for extreme nodes", () => {
    const rso = byId("rso");
    rso.id = "i".repeat(100);
    rso.className = "c".repeat(120) + " a b c d e f";
    rso.innerHTML = "<h2>" + "é".repeat(200) + "</h2>" + '<a href="/x">x</a>'.repeat(70);
    stubRect(rso, { left: -50, width: 99_999, top: -30, height: 5000 });
    const fingerprint = captureFingerprint(rso, true);
    expect(fingerprint.classes).toEqual(["a", "b", "c", "d", "e"]);
    expect(fingerprint.stableId).toBeNull();
    expect(fingerprint.box).toMatchObject({ left: 0, width: 1, top: 0 });
    expect(readFingerprint(fingerprint)).toEqual(fingerprint);
  });
});

describe("labels", () => {
  it("never include script, style, template or textarea contents", () => {
    page('<div id="x"><script>window.__T="secret"</script><style>.a{}</style><template>tpl</template>' +
      '<textarea>typed</textarea><noscript>ns</noscript><p hidden>gone</p><p aria-hidden="true">gone</p><p>Hi</p></div>');
    expect(captureFingerprint(byId("x"), false).label).toBe("Hi");
  });

  it("applies to headings and the page outline too", () => {
    page('<main><h2 id="h"><script>secret()</script>Title</h2></main>');
    expect(captureFingerprint(byId("h"), false).label).toBe("Title");
    expect(capturePageBaseline(document).outline.map((node) => node.label)).toEqual(["Title", "Title"]);
  });

  it("stops reading once the label is full", () => {
    page('<div id="x">' + "<p>word</p>".repeat(1000) + "</div>");
    expect(captureFingerprint(byId("x"), false).label).toHaveLength(80);
  });
});

describe("capturePageBaseline", () => {
  it("records the kind, viewport and outline", () => {
    const baseline = capturePageBaseline(document);
    expect(baseline.viewportWidth).toBe(1665);
    expect(baseline.outline).toEqual([
      { tag: "main", role: "main", label: "Web results" },
      { tag: "h2", role: null, label: "Web results" },
    ]);
    expect(readBaseline(baseline)).toEqual(baseline);
  });

  it("stops at 40 outline nodes", () => {
    page("<main>" + "<h2>Heading</h2>".repeat(60) + "</main>");
    expect(capturePageBaseline(document).outline).toHaveLength(40);
  });
});

describe("captureLayoutFingerprints", () => {
  function hide(id: string): LayoutEdit {
    return { kind: "enhance", target: anchorFor(byId(id)), enhancement: { kind: "headings" } };
  }

  it("fingerprints every anchor, once, with a baseline", () => {
    page('<main><section id="a"><h2>Alpha</h2></section><section id="b"><h2>Beta</h2></section></main>');
    const edits = [hide("a"), hide("b"), hide("a")];
    const result = captureLayoutFingerprints(edits);
    expect(result).not.toBeNull();
    expect(Object.keys(result!.fingerprints)).toHaveLength(2);
    expect(Object.values(result!.fingerprints).map((f) => f.label).sort()).toEqual(["Alpha", "Beta"]);
    expect(result!.baseline.outline.length).toBeGreaterThan(0);
  });

  it("returns null when an anchor matches two elements", () => {
    page('<main><section id="a"><h2>Alpha</h2></section></main>');
    const edits = [hide("a")];
    byId("a").insertAdjacentHTML("afterend", '<section id="a"><h2>Alpha</h2></section>');
    expect(captureLayoutFingerprints(edits)).toBeNull();
  });

  it("returns null instead of throwing when reading an element fails", () => {
    page('<main><section id="a"><h2>Alpha</h2></section></main>');
    const edits = [hide("a")];
    byId("a").getBoundingClientRect = () => { throw new Error("detached"); };
    expect(captureLayoutFingerprints(edits)).toBeNull();
  });

  it("returns null when an anchor no longer resolves", () => {
    page('<main><section id="a"><h2>Alpha</h2></section></main>');
    const edits = [hide("a")];
    byId("a").remove();
    expect(captureLayoutFingerprints(edits)).toBeNull();
  });
});

describe("resolveAnchorDetailed", () => {
  it("reports none, one and two or more", () => {
    page('<main><section id="a"><h2>Alpha</h2></section></main>');
    const anchor = anchorFor(byId("a"))!;
    expect(resolveAnchorDetailed(anchor)).toEqual({ element: byId("a"), count: 1 });
    expect(resolveAnchor(anchor)).toBe(byId("a"));
    byId("a").insertAdjacentHTML("afterend", '<section id="a"><h2>Alpha</h2></section>');
    expect(resolveAnchorDetailed(anchor)).toEqual({ element: null, count: 2 });
    expect(resolveAnchor(anchor)).toBeNull();
    document.querySelectorAll("section").forEach((node) => node.remove());
    expect(resolveAnchorDetailed(anchor)).toEqual({ element: null, count: 0 });
  });

  it("reports count 0 and no element when the page has too many candidates", () => {
    page('<main><section id="a"><h2>Alpha</h2></section></main>');
    const anchor = anchorFor(byId("a"))!;
    document.body.append(...Array.from({ length: 1300 }, (_, index) => {
      const section = document.createElement("section");
      section.id = "s" + index;
      return section;
    }));
    expect(resolveAnchorDetailed(anchor)).toEqual({ element: null, count: 0 });
    expect(resolveAnchor(anchor)).toBeNull();
  });

  it("caches lookups and tag scans inside withAnchorCache and respects invalidation", () => {
    page('<main><section id="a"><h2>Alpha</h2></section><section id="b"><h2>Beta</h2></section></main>');
    const anchorA = anchorFor(byId("a"))!;
    const anchorB = anchorFor(byId("b"))!;
    const stats: AnchorCacheStats = { lookups: 0, hits: 0, tagScans: 0, skippedOverBudget: 0 };
    withAnchorCache(() => {
      expect(resolveAnchorDetailed(anchorA).element).toBe(byId("a"));
      expect(resolveAnchorDetailed(anchorA).element).toBe(byId("a"));
      expect(resolveAnchorDetailed(anchorB).element).toBe(byId("b"));
      // Visibility-only invalidation clears detailed matches but keeps the tag list warm.
      invalidateAnchorCache(false);
      byId("a").style.display = "none";
      expect(resolveAnchorDetailed(anchorA).element).toBe(byId("a"));
      // Structural invalidation forces a fresh tag scan.
      invalidateAnchorCache(true);
      expect(resolveAnchorDetailed(anchorB).element).toBe(byId("b"));
    }, stats);
    expect(stats.lookups).toBe(5);
    expect(stats.hits).toBe(1);
    expect(stats.tagScans).toBe(2);
    expect(stats.skippedOverBudget).toBe(0);
  });

  it("matches long text identities identically without reading full subtree text", () => {
    const filler = "word ".repeat(500);
    page(`<main><article><p>${filler}</p></article></main>`);
    const article = document.querySelector("article")!;
    const anchor = anchorFor(article)!;
    expect(resolveAnchorDetailed(anchor)).toEqual({ element: article, count: 1 });
  });

  it("resolves non-id and id shell divs on a hydrated Reddit-like feed with over 1200 divs", () => {
    page('<main id="main-content"><shreddit-feed></shreddit-feed></main>' +
      '<div id="right-sidebar-container"><div class="promo-shell"><h2>Popular Communities</h2></div></div>');
    const shell = document.querySelector<HTMLElement>(".promo-shell")!;
    const sidebar = byId("right-sidebar-container");
    const shellAnchor = anchorFor(shell)!;
    const sidebarAnchor = anchorFor(sidebar)!;
    const feed = document.querySelector("shreddit-feed")!;
    const postMarkup = "<div>".repeat(3) + "<span>x</span>" + "</div>".repeat(3);
    for (let i = 0; i < 28; i++) {
      const post = document.createElement("shreddit-post");
      post.innerHTML = postMarkup.repeat(15); // 45 divs per post = 1,260 divs
      feed.append(post);
    }
    expect(document.getElementsByTagName("div").length).toBeGreaterThan(1200);
    expect(resolveAnchorDetailed(shellAnchor)).toEqual({ element: shell, count: 1 });
    // An id'd shell div must be deduplicated, never reported as ambiguous (count: 2).
    expect(resolveAnchorDetailed(sidebarAnchor)).toEqual({ element: sidebar, count: 1 });
  });

  it("distinguishes sibling asides by aria-label and anchors shell wrappers across different posts", () => {
    page('<div id="subgrid-container"><div class="main-container">' +
      '<main id="main-content"><shreddit-post post-id="t3_first"><h1>Post 1</h1></shreddit-post></main>' +
      '<div id="right-sidebar-container"><div id="pdp-right-rail-after-answers">' +
      '<aside aria-label="Related Posts Section"><h3>Related</h3></aside>' +
      '<aside aria-label="Community information"><h3>kafka</h3></aside>' +
      '</div></div></div></div>');
    const shell = document.querySelector<HTMLElement>(".main-container")!;
    const related = document.querySelector<HTMLElement>('aside[aria-label="Related Posts Section"]')!;
    const community = document.querySelector<HTMLElement>('aside[aria-label="Community information"]')!;
    const shellAnchor = anchorFor(shell)!;
    const relatedAnchor = anchorFor(related)!;
    const communityAnchor = anchorFor(community)!;
    expect(shellAnchor).not.toBeNull();
    expect(relatedAnchor).not.toBeNull();
    expect(communityAnchor).not.toBeNull();
    expect(relatedAnchor.signature).not.toBe(communityAnchor.signature);

    // Swap the post inside <main> (simulating navigating from BMAD_Method to kafkalens or home).
    document.querySelector("shreddit-post")!.setAttribute("post-id", "t3_second");
    expect(resolveAnchorDetailed(shellAnchor)).toEqual({ element: shell, count: 1 });
    expect(resolveAnchorDetailed(relatedAnchor)).toEqual({ element: related, count: 1 });
    expect(resolveAnchorDetailed(communityAnchor)).toEqual({ element: community, count: 1 });
  });

  it("finds sibling column relocation targets breadth-first even when main has over 1500 descendants", () => {
    const bulkComments = "<div><span>comment</span></div>".repeat(800);
    page('<div class="main-container">' +
      `<main id="main-content"><section id="card"><h2>Card</h2></section>${bulkComments}</main>` +
      '<div id="right-sidebar-container"><div id="right-sidebar-contents">' +
      '<aside id="other-card"><h3>Other</h3></aside>' +
      '<div id="empty-column"></div>' +
      '</div></div></div>');
    const card = byId("card");
    const emptyCol = byId("empty-column");
    const main = byId("main-content");
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      { left: 0, top: 0, right: 300, bottom: 100, width: 300, height: 100, x: 0, y: 0, toJSON: () => ({}) } as DOMRect,
    );
    expect(main.querySelectorAll("*").length).toBeGreaterThan(1500);
    expect(relocationTargets(card)).toContain(emptyCol);
  });

  it("allows geometry moves on dense >9000-node pages when newly covered strips are clear and rejects real collisions", () => {
    const denseOffStrip = "<div><span>item</span></div>".repeat(4550);
    page(`<div class="shell"><section id="far">${denseOffStrip}</section><main id="main"><a id="link" href="/p">Post</a></main><aside id="side"><h3>Community</h3></aside></div>`);
    expect(document.querySelectorAll("*").length).toBeGreaterThan(9000);
    const far = byId("far");
    const main = byId("main");
    const link = byId("link");
    const side = byId("side");
    const shell = document.querySelector<HTMLElement>(".shell")!;
    Object.defineProperty(document.documentElement, "clientWidth", { value: 1520, configurable: true });
    Object.defineProperty(document.documentElement, "scrollWidth", { value: 1520, configurable: true });
    let sideLeft = 956;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this === shell) return { left: 0, top: 0, right: 1520, bottom: 900, width: 1520, height: 900, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      if (this === far) return { left: 20, top: 50, right: 180, bottom: 850, width: 160, height: 800, x: 20, y: 50, toJSON: () => ({}) } as DOMRect;
      if (this === main || this === link) return { left: 200, top: 50, right: 932, bottom: 850, width: 732, height: 800, x: 200, y: 50, toJSON: () => ({}) } as DOMRect;
      if (this === side) return { left: sideLeft, top: 50, right: sideLeft + 316, bottom: 250, width: 316, height: 200, x: sideLeft, y: 50, toJSON: () => ({}) } as DOMRect;
      return { left: 20, top: 50, right: 180, bottom: 100, width: 160, height: 50, x: 20, y: 50, toJSON: () => ({}) } as DOMRect;
    });

    const ledger = new TransactionLedger();
    vi.spyOn(ledger, "setStyle").mockImplementation((node, prop, val) => {
      node.style.setProperty(prop, val);
      if (node === side && prop === "translate") {
        sideLeft = 956 + (Number.parseFloat(val.split(/\s+/)[0] || "0") || 0);
      }
    });
    expect(applyGeometry(ledger, side, { x: 40, y: 0, width: 0, height: 0 })).toBe(true);
    ledger.restore();
    sideLeft = 956;

    const blockedLedger = new TransactionLedger();
    vi.spyOn(blockedLedger, "setStyle").mockImplementation((node, prop, val) => {
      node.style.setProperty(prop, val);
      if (node === side && prop === "translate") {
        sideLeft = 956 + (Number.parseFloat(val.split(/\s+/)[0] || "0") || 0);
      }
    });
    expect(applyGeometry(blockedLedger, side, { x: -80, y: 0, width: 0, height: 0 })).toBe(false);
    blockedLedger.restore();
  });
});
