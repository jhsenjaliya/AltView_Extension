import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SitePreferencesController } from "../../src/settings/site-preferences";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

describe("Google layout configuration", () => {
  it.each(["config.html", "options.html"])("retains the side choice across site changes in %s", async (surface) => {
    const html = readFileSync(resolve(process.cwd(), surface), "utf8");
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    const controller = new SitePreferencesController(() => {});
    controller.load(DEFAULT_PREFERENCES, "google.com");
    const side = document.getElementById("googleSearchAiOverviewSide") as HTMLElement;
    const leftBtn = side.querySelector('[data-ai-side="left"]') as HTMLButtonElement;
    const rightBtn = side.querySelector('[data-ai-side="right"]') as HTMLButtonElement;
    expect(side.dataset.value).toBe("right");
    expect(rightBtn.getAttribute("aria-pressed")).toBe("true");
    expect(leftBtn.disabled).toBe(false);

    leftBtn.click();
    // A catalog refresh must not discard the layout choice.
    await Promise.resolve();
    await Promise.resolve();
    expect(side.dataset.value).toBe("left");
    expect(leftBtn.getAttribute("aria-pressed")).toBe("true");
    expect(controller.getAiOverviewSide()).toBe("left");

    const toggle = document.getElementById("siteAlternateViewEnabled") as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    toggle.checked = false;
    toggle.dispatchEvent(new Event("change"));
    expect(leftBtn.disabled).toBe(true);
    expect(rightBtn.disabled).toBe(true);

    // Add site UI and beta content sections are hidden in the DOM so they can be restored later.
    expect((document.getElementById("addSiteButton") as HTMLButtonElement).hidden).toBe(true);
    expect((document.getElementById("addSiteField") as HTMLElement).hidden).toBe(true);
    expect(document.getElementById("siteContentBoxesRow")!.hidden).toBe(true);
    expect(document.getElementById("placementEngineSection")!.hidden).toBe(true);
    expect(document.getElementById("myContentSourcesSection")!.hidden).toBe(true);
    const input = document.getElementById("newSiteDomain") as HTMLInputElement;
    input.value = "youtube.com";
    document.getElementById("confirmAddSite")!.click();
    expect(document.getElementById("googleSearchLayout")!.hidden).toBe(true);
    const selector = document.getElementById("siteDomain") as HTMLSelectElement;
    selector.value = "google.com";
    selector.dispatchEvent(new Event("change"));
    expect(document.getElementById("googleSearchLayout")!.hidden).toBe(false);
    expect(side.dataset.value).toBe("left");
    expect(controller.getDomainSettings()["google.com"].alternateViewEnabled).toBe(false);
  });

  it("persists googleSearchAiOverviewSide immediately to user preferences on toggle click", async () => {
    const html = readFileSync(resolve(process.cwd(), "config.html"), "utf8");
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    let lastStatus = "";
    const controller = new SitePreferencesController((msg) => { lastStatus = msg; });
    controller.load(DEFAULT_PREFERENCES, "google.com");
    const leftBtn = document.querySelector('#googleSearchAiOverviewSide [data-ai-side="left"]') as HTMLButtonElement;
    leftBtn.click();
    await Promise.resolve();
    expect(controller.getAiOverviewSide()).toBe("left");
    expect(lastStatus).toContain("AI Overview on left");
  });

  it("leaves the site selector empty for unlisted sites, hides beta Show my content by default, and reveals Placement Engine only when Show my content is on", () => {
    const html = readFileSync(resolve(process.cwd(), "config.html"), "utf8");
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    const visibilitySpy = vi.fn();
    const controller = new SitePreferencesController(() => {}, visibilitySpy);
    controller.load(DEFAULT_PREFERENCES, "unlisted.example.com");

    const selector = document.getElementById("siteDomain") as HTMLSelectElement;
    expect(selector.value).toBe("");
    expect(Array.from(selector.options).map((o) => o.value)).not.toContain("unlisted.example.com");
    expect((document.getElementById("addSiteButton") as HTMLButtonElement).hidden).toBe(true);
    expect(document.getElementById("siteContentBoxesRow")!.hidden).toBe(true);
    expect(document.getElementById("siteContentBoxesRow")!.dataset.featureStage).toBe("beta");
    expect(document.getElementById("placementEngineSection")!.hidden).toBe(true);
    expect(document.getElementById("placementEngineSection")!.dataset.featureStage).toBe("beta");
    expect(document.getElementById("myContentSourcesSection")!.hidden).toBe(true);
    expect(document.getElementById("myContentSourcesSection")!.dataset.featureStage).toBe("beta");
    expect((document.getElementById("siteAlternateViewEnabled") as HTMLInputElement).disabled).toBe(true);
    expect((document.getElementById("siteContentBoxesEnabled") as HTMLInputElement).disabled).toBe(true);
    expect((document.getElementById("siteContentBoxesEnabled") as HTMLInputElement).checked).toBe(false);
    expect(document.getElementById("placementEngineSection")!.hidden).toBe(true);

    // Selecting google.com keeps Show my content default disabled and Placement Engine hidden.
    selector.value = "google.com";
    selector.dispatchEvent(new Event("change"));
    expect((document.getElementById("siteAlternateViewEnabled") as HTMLInputElement).checked).toBe(true);
    expect((document.getElementById("siteContentBoxesEnabled") as HTMLInputElement).checked).toBe(false);
    expect(document.getElementById("placementEngineSection")!.hidden).toBe(true);

    // While #siteContentBoxesRow is hidden in beta, Placement Engine remains hidden even if toggled programmatically.
    const showContent = document.getElementById("siteContentBoxesEnabled") as HTMLInputElement;
    showContent.checked = true;
    showContent.dispatchEvent(new Event("change"));
    expect(document.getElementById("placementEngineSection")!.hidden).toBe(true);

    // Once #siteContentBoxesRow is unhidden, enabling Show my content reveals Placement Engine.
    document.getElementById("siteContentBoxesRow")!.hidden = false;
    showContent.dispatchEvent(new Event("change"));
    expect(document.getElementById("placementEngineSection")!.hidden).toBe(false);
    expect(visibilitySpy).toHaveBeenLastCalledWith(true);
  });
});

describe("Google module placement controls", () => {
  it.each(["config.html", "options.html"])("persists supported module choices and density in %s", async (surface) => {
    const html = readFileSync(resolve(process.cwd(), surface), "utf8");
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    const controller = new SitePreferencesController(() => {});
    controller.load(DEFAULT_PREFERENCES, "google.com");
    for (const [id, value] of [
      ["googleSearchExtraSections", "edge"],
      ["googleSearchHideAiSourceCards", "native"],
      ["googleSearchResultDensity", "native"],
    ]) {
      const select = document.getElementById(id) as HTMLSelectElement;
      expect(select.disabled).toBe(false);
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    }
    const maximize = document.getElementById("googleSearchMaximizeContentSpace") as HTMLInputElement;
    expect(maximize.disabled).toBe(false);
    expect(maximize.checked).toBe(false);
    maximize.checked = true;
    maximize.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
    expect(controller.getGoogleLayoutPreferences()).toEqual({
      googleSearchExtraSections: "edge",
      googleSearchHideAiSourceCards: false,
      googleSearchResultDensity: "native",
      googleSearchMaximizeContentSpace: true,
    });
    const toggle = document.getElementById("siteAlternateViewEnabled") as HTMLInputElement;
    toggle.checked = false;
    toggle.dispatchEvent(new Event("change"));
    expect((document.getElementById("googleSearchExtraSections") as HTMLSelectElement).disabled).toBe(true);
    expect(maximize.disabled).toBe(true);
    expect(controller.getGoogleLayoutPreferences().googleSearchExtraSections).toBe("edge");
  });
});
