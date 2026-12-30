import { afterEach, describe, expect, it, vi } from "vitest";
import { attachGoogleToolbarControl } from "../../src/content/adapters/google-search-toolbar";
import { LocalAiStatusIndicator } from "../../src/content/adapters/local-ai-status-indicator";

describe("LocalAiStatusIndicator", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("places the indicator right before Related searches in the top toolbar and shows progress on hover", () => {
    document.body.innerHTML = `<div id="top_nav"><a role="tab">All</a></div>`;
    const relatedHost = document.createElement("div");
    relatedHost.id = "myspace-google-related";
    const detachRelated = attachGoogleToolbarControl(document, relatedHost, 30);

    const indicator = new LocalAiStatusIndicator(document, { phase: "downloadable" });
    expect(indicator.host.hasAttribute("data-myspace-managed")).toBe(false);
    expect(indicator.host.getAttribute("data-altview-local-ai")).toBe("status");
    const toolbar = document.getElementById("myspace-google-search-options")!;
    const ids = Array.from(toolbar.children).map((el) => el.id);
    expect(ids).toEqual(["altview-local-ai-status", "myspace-google-related"]);

    const onClick = vi.fn();
    indicator.setOnClick(onClick);
    indicator.button.click();
    expect(onClick).toHaveBeenCalledTimes(1);

    // Update with live download progress and hover
    indicator.update({ phase: "downloading", progress: 0.42 });
    indicator.button.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    const tooltip = document.getElementById("altview-local-ai-status-tooltip")!;
    expect(tooltip.style.display).toBe("block");
    expect(tooltip.textContent).toContain("42%");

    indicator.button.dispatchEvent(new MouseEvent("mouseleave", { bubbles: true }));
    expect(tooltip.style.display).toBe("none");

    indicator.destroy();
    expect(document.getElementById("altview-local-ai-status")).toBeNull();
    detachRelated();
  });
});
