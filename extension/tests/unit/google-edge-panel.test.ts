import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleEdgePanel } from "../../src/content/adapters/google-edge-panel";

describe("Google edge panels", () => {
  let video: GoogleEdgePanel;
  let questions: GoogleEdgePanel;
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = "";
    video = new GoogleEdgePanel(document, "test-videos", "Videos", "Videos", 24);
    questions = new GoogleEdgePanel(document, "test-questions", "Questions", "Questions", -24);
  });
  afterEach(() => {
    video.destroy();
    questions.destroy();
    vi.useRealTimers();
  });

  it("opens instantly on hover and waits 500ms to close", () => {
    video.button.dispatchEvent(new MouseEvent("mouseenter"));
    expect(video.panel.style.display).toBe("block");
    video.panel.dispatchEvent(new MouseEvent("mouseleave"));
    vi.advanceTimersByTime(499);
    expect(video.panel.style.display).toBe("block");
    vi.advanceTimersByTime(1);
    expect(video.panel.style.display).toBe("none");
  });

  it("keeps the panel open across the gap and cancels closing on re-entry", () => {
    video.button.dispatchEvent(new MouseEvent("mouseenter"));
    video.button.dispatchEvent(new MouseEvent("mouseleave"));
    vi.advanceTimersByTime(250);
    video.panel.dispatchEvent(new MouseEvent("mouseenter"));
    vi.advanceTimersByTime(1000);
    expect(video.button.getAttribute("aria-expanded")).toBe("true");
  });

  it("opens immediately on click, pins it and closes on a second click", () => {
    video.button.click();
    expect(video.button.getAttribute("aria-pressed")).toBe("true");
    video.panel.dispatchEvent(new MouseEvent("mouseleave"));
    vi.advanceTimersByTime(2000);
    expect(video.button.getAttribute("aria-expanded")).toBe("true");
    video.button.click();
    expect(video.button.getAttribute("aria-expanded")).toBe("false");
  });

  it("pins an existing hover preview instead of toggling it closed", () => {
    video.button.dispatchEvent(new MouseEvent("mouseenter"));
    vi.advanceTimersByTime(250);
    video.button.click();
    expect(video.button.getAttribute("aria-expanded")).toBe("true");
    expect(video.button.getAttribute("aria-pressed")).toBe("true");
  });

  it("supports focus, Escape, focus return and immediate keyboard activation", () => {
    video.button.focus();
    expect(video.button.getAttribute("aria-expanded")).toBe("true");
    video.button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    expect(video.panel.contains(document.activeElement)).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.activeElement).toBe(video.button);
    expect(video.button.getAttribute("aria-expanded")).toBe("false");
    vi.advanceTimersByTime(2000);
    expect(video.button.getAttribute("aria-expanded")).toBe("false");
  });

  it("does not close while focus remains inside the panel", () => {
    video.panel.insertAdjacentHTML("beforeend", '<a id="native-link" href="/watch">Native video</a>');
    video.open();
    document.getElementById("native-link")!.focus();
    video.panel.dispatchEvent(new MouseEvent("mouseleave"));
    vi.advanceTimersByTime(2000);
    expect(video.button.getAttribute("aria-expanded")).toBe("true");
  });

  it("does not replace a pinned panel on incidental hover", () => {
    video.open(true);
    questions.button.dispatchEvent(new MouseEvent("mouseenter"));
    vi.advanceTimersByTime(250);
    expect(video.button.getAttribute("aria-expanded")).toBe("true");
    expect(questions.button.getAttribute("aria-expanded")).toBe("false");
    questions.button.click();
    expect(video.button.getAttribute("aria-expanded")).toBe("false");
    expect(questions.button.getAttribute("aria-expanded")).toBe("true");
  });

  it("native media playback pins the panel", () => {
    video.panel.insertAdjacentHTML("beforeend", "<video></video>");
    video.open();
    video.panel.querySelector("video")!.dispatchEvent(new Event("play"));
    video.panel.dispatchEvent(new MouseEvent("mouseleave"));
    vi.advanceTimersByTime(2000);
    expect(video.button.getAttribute("aria-pressed")).toBe("true");
    expect(video.button.getAttribute("aria-expanded")).toBe("true");
  });

  it("clears inline display:none before native popover opening", () => {
    video.panel.showPopover = vi.fn(() => expect(video.panel.style.display).not.toBe("none"));
    video.panel.hidePopover = vi.fn();
    video.open();
    expect(video.panel.showPopover).toHaveBeenCalledTimes(1);
    video.close();
    video.open();
    expect(video.panel.showPopover).toHaveBeenCalledTimes(2);
  });

  it("falls back when a native popover cannot open", () => {
    video.panel.showPopover = () => { throw new Error("Disconnected popover"); };
    video.open();
    expect(video.panel.style.display).toBe("block");
    expect(video.button.getAttribute("aria-expanded")).toBe("true");
  });

  it("removes timers and global listeners on destruction", () => {
    video.button.dispatchEvent(new MouseEvent("mouseenter"));
    video.destroy();
    vi.advanceTimersByTime(2000);
    video.button.dispatchEvent(new MouseEvent("mouseenter"));
    video.panel.dispatchEvent(new MouseEvent("mouseleave"));
    expect(vi.getTimerCount()).toBe(0);
    expect(document.getElementById("test-videos")).toBeNull();
    expect(video.button.getAttribute("aria-expanded")).toBe("false");
  });

  it("opens below its toolbar button and clamps to the viewport horizontally", () => {
    video.button.getBoundingClientRect = () => new DOMRect(1300, 184, 100, 32);
    const width = window.innerWidth;
    const height = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });
    try {
      video.open();
      expect(video.panel.style.top).toBe("224px");
      expect(video.panel.style.left).toBe("720px");
      expect(video.panel.style.maxHeight).toBe("664px");
      expect(video.host.style.position).toBe("");
      expect(video.host.parentElement?.id).toBe("myspace-google-search-options");
      expect(video.button.style.borderRadius).toBe("4px");
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
    }
  });

  it("keeps a pinned panel visible when its navigation row scrolls out of view", () => {
    document.body.insertAdjacentHTML("afterbegin", '<nav id="top_nav"><a role="tab">All</a></nav>');
    let top = 180;
    document.querySelector("#top_nav a")!.getBoundingClientRect = () => new DOMRect(180, top, 30, 40);
    video.button.getBoundingClientRect = () => new DOMRect(800, top, 90, 32);
    video.open(true);
    top = -60;
    window.dispatchEvent(new Event("scroll"));
    expect(video.host.parentElement!.style.visibility).toBe("hidden");
    expect(video.panel.style.visibility).toBe("visible");
    expect(video.panel.style.top).toBe("12px");
    expect(video.button.getAttribute("aria-expanded")).toBe("true");
  });

  it("matches native tab bar typography, muted resting color and hover/open highlight without background color", () => {
    expect(video.button.style.fontSize).toBe("14px");
    expect(video.button.style.fontWeight).toBe("500");
    expect(video.button.style.color).toBe("rgb(95, 99, 104)");
    expect(video.button.style.backgroundColor).toBe("transparent");

    video.button.dispatchEvent(new MouseEvent("mouseenter"));
    expect(video.button.style.color).toBe("rgb(32, 33, 36)");
    expect(video.button.style.backgroundColor).toBe("transparent");

    video.close();
    expect(video.button.style.color).toBe("rgb(95, 99, 104)");
    expect(video.button.style.backgroundColor).toBe("transparent");
  });

  it("renders Google's native top-bar dropdown arrow icon without popovertarget interference", () => {
    const arrow = video.button.querySelector("span.FXBAof.M5dSnd.z1asCe");
    expect(arrow).not.toBeNull();
    expect(arrow?.getAttribute("style")).toContain("height:16px");
    expect(arrow?.getAttribute("style")).toContain("width:16px");
    const svg = arrow?.querySelector("svg");
    expect(svg?.getAttribute("viewBox")).toBe("0 -960 960 960");
    expect(svg?.querySelector("path")?.getAttribute("d")).toBe("M480-360L280-560H680L480-360Z");
    expect(video.button.hasAttribute("popovertarget")).toBe(false);
  });
});
