import { afterEach, describe, expect, it, vi } from "vitest";
import { TransactionLedger } from "../../src/content/adapters/transaction-ledger";
import { anchorFor, applyEdit, canAdjustGeometry } from "../../src/content/layout-dom";
import { applyGeometry } from "../../src/content/layout-geometry";

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

function setViewport(width: number, height: number, scrollY = 0): void {
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: height, configurable: true });
  Object.defineProperty(window, "scrollY", { value: scrollY, configurable: true });
  Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
  Object.defineProperty(document.documentElement, "scrollWidth", { value: width, configurable: true });
}

describe("layout-geometry clear-space and re-apply invariants", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    setViewport(1440, 900, 0);
  });

  function setupTwoColumnPage(options: { headerPosition: "fixed" | "sticky"; scrollY: number }) {
    setViewport(1440, 900, options.scrollY);
    document.body.innerHTML = `
      <header id="top-bar" style="position:${options.headerPosition};top:0;left:0;width:1440px;height:56px;">
        <a id="header-logo" href="/">Home</a>
        <button id="header-action" type="button">Menu</button>
      </header>
      <div id="left-rail" style="position:fixed;top:56px;left:0;width:240px;height:844px;">
        <a id="nav-link" href="/home">Nav</a>
      </div>
      <div id="shell" style="display:grid;grid-template-columns:720px 300px;gap:24px;">
        <main id="main-pane"><article id="article"><a id="article-link" href="/post">Main content</a></article></main>
        <aside id="side-pane" aria-label="Sidebar"><h2>Details</h2></aside>
      </div>
    `;
    const header = document.getElementById("top-bar")!;
    const headerLogo = document.getElementById("header-logo")!;
    const headerAction = document.getElementById("header-action")!;
    const leftRail = document.getElementById("left-rail")!;
    const navLink = document.getElementById("nav-link")!;
    const shell = document.getElementById("shell")!;
    const main = document.getElementById("main-pane")!;
    const article = document.getElementById("article")!;
    const articleLink = document.getElementById("article-link")!;
    const side = document.getElementById("side-pane")!;

    let sideX = 1044;
    let sideY = 58 - options.scrollY;

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this === header) return makeRect(0, 0, 1440, 56);
      if (this === headerLogo) return makeRect(16, 12, 80, 32);
      if (this === headerAction) return makeRect(1340, 12, 80, 32);
      if (this === leftRail) return makeRect(0, 56, 240, 844);
      if (this === navLink) return makeRect(16, 80, 180, 32);
      if (this === shell) return makeRect(300, 58 - options.scrollY, 1044, 3000);
      if (this === main || this === article || this === articleLink) return makeRect(300, 58 - options.scrollY, 720, 3000);
      if (this === side) return makeRect(sideX, sideY, 300, 3000);
      return makeRect(0, 0, 0, 0);
    });
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(function (this: HTMLElement) {
      const rect = this.getBoundingClientRect();
      return (rect.width > 0 && rect.height > 0 ? [rect] : []) as unknown as DOMRectList;
    });

    const createTrackedLedger = () => {
      const ledger = new TransactionLedger();
      const origSetStyle = ledger.setStyle.bind(ledger);
      vi.spyOn(ledger, "setStyle").mockImplementation((node, prop, val, priority) => {
        origSetStyle(node, prop, val, priority);
        if (node === side && prop === "translate") {
          const [tx = "0", ty = "0"] = val.split(/\s+/);
          sideX = 1044 + (Number.parseFloat(tx) || 0);
          sideY = 58 - options.scrollY + (Number.parseFloat(ty) || 0);
        }
      });
      const origRestore = ledger.restore.bind(ledger);
      vi.spyOn(ledger, "restore").mockImplementation(() => {
        sideX = 1044;
        sideY = 58 - options.scrollY;
        return origRestore();
      });
      return ledger;
    };

    return {
      side,
      setScrollY(nextScrollY: number) {
        options.scrollY = nextScrollY;
        setViewport(1440, 900, nextScrollY);
        sideY = 58 - nextScrollY;
      },
      createTrackedLedger,
    };
  }

  it("allows horizontal geometry move when scrolled underneath a fixed top header", () => {
    const { side, createTrackedLedger } = setupTwoColumnPage({ headerPosition: "fixed", scrollY: 250 });
    const ledger = createTrackedLedger();
    expect(applyGeometry(ledger, side, { x: 80, y: 0, width: 0, height: 0 })).toBe(true);
    expect(side.style.getPropertyValue("translate")).toBe("80px 0px");
    ledger.restore();
  });

  it("allows horizontal geometry move when scrolled underneath a sticky top bar", () => {
    const { side, createTrackedLedger } = setupTwoColumnPage({ headerPosition: "sticky", scrollY: 250 });
    const ledger = createTrackedLedger();
    expect(applyGeometry(ledger, side, { x: 80, y: 0, width: 0, height: 0 })).toBe(true);
    ledger.restore();
  });

  it("still blocks moving a block up into a fixed top header when it did not already overlap it", () => {
    const { side, createTrackedLedger } = setupTwoColumnPage({ headerPosition: "fixed", scrollY: 0 });
    const ledger = createTrackedLedger();
    expect(applyGeometry(ledger, side, { x: 0, y: -30, width: 0, height: 0 })).toBe(false);
    ledger.restore();
  });

  it("still blocks moving a block into a non-overlapping fixed side rail even when scrolled", () => {
    const { side, createTrackedLedger } = setupTwoColumnPage({ headerPosition: "fixed", scrollY: 250 });
    const ledger = createTrackedLedger();
    expect(applyGeometry(ledger, side, { x: -900, y: 0, width: 0, height: 0 })).toBe(false);
    ledger.restore();
  });

  it("still blocks moving a block into normal-flow sibling content when scrolled", () => {
    const { side, createTrackedLedger } = setupTwoColumnPage({ headerPosition: "fixed", scrollY: 250 });
    const ledger = createTrackedLedger();
    expect(applyGeometry(ledger, side, { x: -60, y: 0, width: 0, height: 0 })).toBe(false);
    ledger.restore();
  });

  it("keeps complementary/sidebar landmarks geometry-adjustable when async widgets inject forms, iframes, or dialogs", () => {
    document.body.innerHTML = `
      <aside id="aside-with-ad"><iframe src="about:blank"></iframe></aside>
      <div id="role-comp" role="complementary"><form><input type="text"></form></div>
      <div id="right-sidebar-container"><dialog open>Notice</dialog></div>
      <div id="plain-form-card"><form><input type="email"></form></div>
      <div id="plain-iframe-card"><iframe src="about:blank"></iframe></div>
    `;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(makeRect(100, 100, 300, 400));
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([makeRect(100, 100, 300, 400)] as unknown as DOMRectList);
    expect(canAdjustGeometry(document.getElementById("aside-with-ad")!)).toBe(true);
    expect(canAdjustGeometry(document.getElementById("role-comp")!)).toBe(true);
    expect(canAdjustGeometry(document.getElementById("right-sidebar-container")!)).toBe(true);
    expect(canAdjustGeometry(document.getElementById("plain-form-card")!)).toBe(false);
    expect(canAdjustGeometry(document.getElementById("plain-iframe-card")!)).toBe(false);
  });

  it("survives an idle re-apply cycle after scrolling and late async widget hydration", () => {
    const { side, setScrollY, createTrackedLedger } = setupTwoColumnPage({ headerPosition: "fixed", scrollY: 0 });
    const target = anchorFor(side);
    expect(target).not.toBeNull();
    const edit = { kind: "geometry" as const, target: target!, delta: { x: 80, y: 0, width: 0, height: 0 } };

    // Initial apply at scrollY = 0 succeeds.
    const firstLedger = createTrackedLedger();
    expect(applyEdit(firstLedger, edit)).toBe(side);
    expect(side.style.getPropertyValue("translate")).toBe("80px 0px");

    // User scrolls down and async widgets hydrate an iframe + form inside the sidebar before healIdle runs.
    setScrollY(400);
    const ad = document.createElement("iframe");
    const signup = document.createElement("form");
    side.append(ad, signup);

    // Simulate healIdle: clearApplied restores the node, then re-applies the geometry edit.
    firstLedger.restore();
    expect(side.style.getPropertyValue("translate")).toBe("");

    const idleLedger = createTrackedLedger();
    expect(applyEdit(idleLedger, edit)).toBe(side);
    expect(side.style.getPropertyValue("translate")).toBe("80px 0px");
    idleLedger.restore();
  });
});
