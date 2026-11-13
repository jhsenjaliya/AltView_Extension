import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SitePreferencesController } from "../../src/settings/site-preferences";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";

describe("Google layout configuration", () => {
  it.each(["config.html", "options.html"])("retains the side choice across site changes in %s", async (surface) => {
    const html = readFileSync(resolve(process.cwd(), surface), "utf8");
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    const controller = new SitePreferencesController(() => {});
    controller.load(DEFAULT_PREFERENCES, "google.com");
    const side = document.getElementById("googleSearchAiOverviewSide") as HTMLSelectElement;
    expect(side.value).toBe("left");
    expect(side.disabled).toBe(false);
    side.value = "right";
    side.dispatchEvent(new Event("change"));
    // A catalog refresh must not discard the unsaved layout choice.
    await Promise.resolve();
    await Promise.resolve();
    expect(side.value).toBe("right");
    expect(controller.getAiOverviewSide()).toBe("right");

    const toggle = document.getElementById("siteAlternateViewEnabled") as HTMLInputElement;
    toggle.checked = false;
    toggle.dispatchEvent(new Event("change"));
    expect(side.disabled).toBe(true);
    const input = document.getElementById("newSiteDomain") as HTMLInputElement;
    input.value = "youtube.com";
    document.getElementById("confirmAddSite")!.click();
    expect(document.getElementById("googleSearchLayout")!.hidden).toBe(true);
    const selector = document.getElementById("siteDomain") as HTMLSelectElement;
    selector.value = "google.com";
    selector.dispatchEvent(new Event("change"));
    expect(document.getElementById("googleSearchLayout")!.hidden).toBe(false);
    expect(side.value).toBe("right");
    expect(controller.getDomainSettings()["google.com"].alternateViewEnabled).toBe(false);
  });

  it("persists googleSearchAiOverviewSide immediately to user preferences on change", async () => {
    const html = readFileSync(resolve(process.cwd(), "config.html"), "utf8");
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    let lastStatus = "";
    const controller = new SitePreferencesController((msg) => { lastStatus = msg; });
    controller.load(DEFAULT_PREFERENCES, "google.com");
    const side = document.getElementById("googleSearchAiOverviewSide") as HTMLSelectElement;
    side.value = "right";
    side.dispatchEvent(new Event("change"));
    await Promise.resolve();
    expect(controller.getAiOverviewSide()).toBe("right");
    expect(lastStatus).toContain("AI Overview on right");
  });
});

describe("Google module placement controls", () => {
  it.each(["config.html", "options.html"])("persists supported module choices and density in %s", async (surface) => {
    const html = readFileSync(resolve(process.cwd(), surface), "utf8");
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    const controller = new SitePreferencesController(() => {});
    controller.load(DEFAULT_PREFERENCES, "google.com");
    for (const [id, value] of [
      ["googleSearchVideosPlacement", "results"],
      ["googleSearchPeopleAlsoAskPlacement", "results"],
      ["googleSearchRelatedSearchesPlacement", "right-when-available"],
      ["googleSearchHideAiSourceCards", "native"],
      ["googleSearchResultDensity", "native"],
    ]) {
      const select = document.getElementById(id) as HTMLSelectElement;
      expect(select.disabled).toBe(false);
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    }
    expect(controller.getGoogleLayoutPreferences()).toEqual({
      googleSearchVideosPlacement: "results", googleSearchPeopleAlsoAskPlacement: "results",
      googleSearchRelatedSearchesPlacement: "right-when-available",
      googleSearchHideAiSourceCards: false, googleSearchResultDensity: "native",
    });
    const toggle = document.getElementById("siteAlternateViewEnabled") as HTMLInputElement;
    toggle.checked = false;
    toggle.dispatchEvent(new Event("change"));
    expect((document.getElementById("googleSearchVideosPlacement") as HTMLSelectElement).disabled).toBe(true);
    expect(controller.getGoogleLayoutPreferences().googleSearchVideosPlacement).toBe("results");
  });
});
