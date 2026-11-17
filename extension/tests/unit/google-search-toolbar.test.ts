import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { attachGoogleToolbarControl, canPlaceGoogleToolbar } from "../../src/content/adapters/google-search-toolbar";

describe("Google Tools row controls", () => {
  let dispose: Array<() => void>;
  let originalWidth: number;
  beforeEach(() => {
    dispose = [];
    originalWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    document.body.innerHTML = '<div id="top_nav" style="height:0"><nav><a id="all" role="tab">All</a><button id="tools">Tools</button></nav></div>';
    document.getElementById("all")!.getBoundingClientRect = () => new DOMRect(180, 180, 30, 40);
    document.getElementById("tools")!.getBoundingClientRect = () => new DOMRect(700, 180, 50, 40);
  });
  afterEach(() => {
    dispose.forEach((release) => release());
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
  });
  const add = (id: string, order: number) => {
    const host = document.createElement("div");
    host.id = id;
    host.innerHTML = `<button>${id}</button>`;
    return { host, order };
  };

  it("uses one right-aligned row, preserves native navigation and keeps keyboard order consistent", () => {
    const native = document.getElementById("top_nav")!.outerHTML;
    for (const { host, order } of [add("time", 40), add("videos", 20), add("questions", 10), add("related", 30)]) {
      dispose.push(attachGoogleToolbarControl(document, host, order));
    }
    const toolbar = document.getElementById("myspace-google-search-options")!;
    toolbar.getBoundingClientRect = () => new DOMRect(1016, 184, 400, 32);
    window.dispatchEvent(new Event("resize"));
    expect(Array.from(toolbar.children, (node) => node.id)).toEqual(["questions", "videos", "related", "time"]);
    expect(toolbar.style.position).toBe("absolute");
    expect(toolbar.style.right).toBe("24px");
    expect(toolbar.style.top).toBe("184px");
    expect(toolbar.style.maxWidth).toBe("650px");
    expect(document.getElementById("top_nav")!.outerHTML).toBe(native);
    expect(document.querySelectorAll("#myspace-google-search-options")).toHaveLength(1);
    dispose.shift()!();
    expect(toolbar.isConnected).toBe(true);
    dispose.forEach((release) => release());
    expect(toolbar.isConnected).toBe(false);
    expect(canPlaceGoogleToolbar(document)).toBe(true);
  });

  it("constrains overflowing controls to spare row space instead of overlapping native tabs", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1100 });
    document.getElementById("tools")!.getBoundingClientRect = () => new DOMRect(850, 180, 80, 40);
    const { host, order } = add("videos", 20);
    dispose.push(attachGoogleToolbarControl(document, host, order));
    const toolbar = host.parentElement!;
    expect(toolbar.style.maxWidth).toBe("130px");
    expect(toolbar.style.overflowX).toBe("auto");
    expect(canPlaceGoogleToolbar(document)).toBe(true);
    document.getElementById("tools")!.getBoundingClientRect = () => new DOMRect(1000, 180, 80, 40);
    window.dispatchEvent(new Event("resize"));
    expect(canPlaceGoogleToolbar(document)).toBe(false);
    expect(toolbar.style.visibility).toBe("hidden");
  });

  it("uses the visible Tools control when Google's old navigation containers are hidden", () => {
    document.body.innerHTML = '<div id="top_nav" hidden><div id="hdtb"></div></div><div id="new-navigation"><a>All</a><div role="button" id="hdtb-tls">Tools</div></div>';
    document.body.getBoundingClientRect = () => new DOMRect(0, 0, 1440, 900);
    const tools = document.getElementById("hdtb-tls")!;
    tools.getBoundingClientRect = () => new DOMRect(700, 180, 80, 40);
    expect(canPlaceGoogleToolbar(document)).toBe(true);
    const { host, order } = add("questions", 10);
    dispose.push(attachGoogleToolbarControl(document, host, order));
    expect(host.parentElement!.style.visibility).toBe("visible");
    expect(host.parentElement!.style.maxWidth).toBe("620px");
    tools.getBoundingClientRect = () => new DOMRect(1300, 180, 100, 40);
    window.dispatchEvent(new Event("resize"));
    expect(canPlaceGoogleToolbar(document)).toBe(false);
    expect(host.parentElement!.style.visibility).toBe("hidden");
  });

  it("repositions on scroll and removes the toolbar after the last control leaves", () => {
    const { host, order } = add("videos", 20);
    const release = attachGoogleToolbarControl(document, host, order);
    dispose.push(release);
    const toolbar = host.parentElement!;
    document.getElementById("all")!.getBoundingClientRect = () => new DOMRect(180, 100, 30, 40);
    document.getElementById("tools")!.getBoundingClientRect = () => new DOMRect(700, 100, 50, 40);
    window.dispatchEvent(new Event("scroll"));
    expect(toolbar.style.top).toBe("120px");
    release();
    document.getElementById("all")!.getBoundingClientRect = () => new DOMRect(180, 200, 30, 40);
    window.dispatchEvent(new Event("scroll"));
    expect(toolbar.style.top).toBe("120px");
    expect(document.getElementById("myspace-google-search-options")).toBeNull();
  });

  it("reserves space for native navigation controls that load later", async () => {
    const { host, order } = add("videos", 20);
    dispose.push(attachGoogleToolbarControl(document, host, order));
    const toolbar = host.parentElement!;
    const extra = document.createElement("button");
    extra.textContent = "More tools";
    extra.getBoundingClientRect = () => new DOMRect(900, 180, 80, 40);
    document.querySelector("#top_nav nav")!.appendChild(extra);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(toolbar.style.maxWidth).toBe("420px");
  });

  it("stays anchored in document coordinates when the page scrolls rather than floating in the viewport", () => {
    const originalScrollY = window.scrollY;
    const { host, order } = add("videos", 20);
    dispose.push(attachGoogleToolbarControl(document, host, order));
    const toolbar = host.parentElement!;
    toolbar.getBoundingClientRect = () => new DOMRect(1016, 184, 400, 32);
    window.dispatchEvent(new Event("resize"));
    expect(toolbar.style.position).toBe("absolute");
    expect(toolbar.style.top).toBe("184px");
    expect(toolbar.style.visibility).toBe("visible");

    Object.defineProperty(window, "scrollY", { configurable: true, value: 120 });
    document.getElementById("all")!.getBoundingClientRect = () => new DOMRect(180, 60, 30, 40);
    document.getElementById("tools")!.getBoundingClientRect = () => new DOMRect(700, 60, 50, 40);
    window.dispatchEvent(new Event("scroll"));
    expect(toolbar.style.top).toBe("184px");
    expect(toolbar.style.visibility).toBe("visible");
    Object.defineProperty(window, "scrollY", { configurable: true, value: originalScrollY });
  });

  it("layers the toolbar above Google's full-width nav wrapper and below #searchform", () => {
    document.body.innerHTML =
      '<div id="searchform" style="position:relative;z-index:128"></div>' +
      '<div class="Fgyi2e" style="position:relative;z-index:126"><div role="navigation"><a id="all" role="tab">All</a><button id="tools">Tools</button></div></div>';
    document.getElementById("all")!.getBoundingClientRect = () => new DOMRect(180, 88, 30, 48);
    document.getElementById("tools")!.getBoundingClientRect = () => new DOMRect(700, 88, 74, 48);
    const { host, order } = add("time", 40);
    dispose.push(attachGoogleToolbarControl(document, host, order));
    const toolbar = host.parentElement!;
    expect(Number(toolbar.style.zIndex)).toBeGreaterThan(126);
    expect(Number(toolbar.style.zIndex)).toBeLessThan(128);
  });
});
