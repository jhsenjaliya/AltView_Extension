import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SitePreferencesController } from "../../src/settings/site-preferences";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";
import { emptyShape, giveUp, healKey, shapeKey, type HealState, type ShapeState } from "../../src/shared/heal-store";

describe("Google layout configuration", () => {
  it("retains the side choice across site changes", async () => {
    const html = readFileSync(resolve(process.cwd(), "config.html"), "utf8");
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

  it("selects the active unlisted website, hides beta Show my content by default, and reveals Placement Engine only when Show my content is on", () => {
    const html = readFileSync(resolve(process.cwd(), "config.html"), "utf8");
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    const visibilitySpy = vi.fn();
    const controller = new SitePreferencesController(() => {}, visibilitySpy);
    controller.load(DEFAULT_PREFERENCES, "unlisted.example.com");

    const selector = document.getElementById("siteDomain") as HTMLSelectElement;
    expect(selector.value).toBe("unlisted.example.com");
    expect(selector.selectedOptions[0].textContent).toBe("Current page · unlisted.example.com");
    expect((document.getElementById("addSiteButton") as HTMLButtonElement).hidden).toBe(true);
    expect(document.getElementById("siteContentBoxesRow")!.hidden).toBe(true);
    expect(document.getElementById("siteContentBoxesRow")!.dataset.featureStage).toBe("beta");
    expect(document.getElementById("placementEngineSection")!.hidden).toBe(true);
    expect(document.getElementById("placementEngineSection")!.dataset.featureStage).toBe("beta");
    expect(document.getElementById("myContentSourcesSection")!.hidden).toBe(true);
    expect(document.getElementById("myContentSourcesSection")!.dataset.featureStage).toBe("beta");
    expect((document.getElementById("siteAlternateViewEnabled") as HTMLInputElement).disabled).toBe(true);
    expect((document.getElementById("siteContentBoxesEnabled") as HTMLInputElement).disabled).toBe(false);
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
  it("persists supported module choices and density", async () => {
    const html = readFileSync(resolve(process.cwd(), "config.html"), "utf8");
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    const controller = new SitePreferencesController(() => {});
    controller.load(DEFAULT_PREFERENCES, "google.com");

    const edgeBtn = document.querySelector('#googleSearchExtraSections [data-extra-sections="edge"]') as HTMLButtonElement;
    expect(edgeBtn.disabled).toBe(false);
    edgeBtn.click();
    await Promise.resolve();
    expect(edgeBtn.getAttribute("aria-pressed")).toBe("true");
    expect(document.getElementById("googleSearchExtraSections")!.dataset.value).toBe("edge");

    expect(document.getElementById("googleSearchHideAiSourceCards")).toBeNull();
    expect(document.getElementById("builtInLayoutName")!.textContent).toBe("AI Split view");
    expect(document.querySelector<HTMLDetailsElement>("#googleSearchAdvanced")!.open).toBe(false);

    const relatedPopup = document.getElementById("googleSearchRelatedSearchesPopup") as HTMLInputElement;
    expect(relatedPopup.disabled).toBe(false);
    expect(relatedPopup.checked).toBe(true);
    relatedPopup.checked = false;
    relatedPopup.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();

    const timeFilter = document.getElementById("googleSearchTimeFilter") as HTMLInputElement;
    expect(timeFilter.disabled).toBe(false);
    expect(timeFilter.checked).toBe(true);
    timeFilter.checked = false;
    timeFilter.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();

    const autoExpand = document.getElementById("googleSearchAutoExpandAiOverview") as HTMLInputElement;
    expect(autoExpand.disabled).toBe(false);
    expect(autoExpand.checked).toBe(true);
    autoExpand.checked = false;
    autoExpand.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();

    const nativeDensityBtn = document.querySelector('#googleSearchResultDensity [data-result-density="native"]') as HTMLButtonElement;
    expect(nativeDensityBtn.disabled).toBe(false);
    nativeDensityBtn.click();
    await Promise.resolve();
    expect(nativeDensityBtn.getAttribute("aria-pressed")).toBe("true");
    expect(document.getElementById("googleSearchResultDensity")!.dataset.value).toBe("native");

    const maximize = document.getElementById("googleSearchMaximizeContentSpace") as HTMLInputElement;
    expect(maximize.disabled).toBe(false);
    expect(maximize.checked).toBe(false);
    maximize.checked = true;
    maximize.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();

    expect(controller.getGoogleLayoutPreferences()).toEqual({
      googleSearchExtraSections: "edge",
      googleSearchRelatedSearchesPopup: false,
      googleSearchTimeFilter: false,
      googleSearchAutoExpandAiOverview: false,
      googleSearchResultDensity: "native",
      googleSearchMaximizeContentSpace: true,
      googleSearchLocalAiOverview: true,
      googleSearchKnowledgePanelMode: "above",
    });
    const toggle = document.getElementById("siteAlternateViewEnabled") as HTMLInputElement;
    toggle.checked = false;
    toggle.dispatchEvent(new Event("change"));
    expect(edgeBtn.disabled).toBe(true);
    expect(relatedPopup.disabled).toBe(true);
    expect(timeFilter.disabled).toBe(true);
    expect(autoExpand.disabled).toBe(true);
    expect(nativeDensityBtn.disabled).toBe(true);
    expect(maximize.disabled).toBe(true);
    expect(controller.getGoogleLayoutPreferences().googleSearchExtraSections).toBe("edge");
  });
});

describe("Google layout repair state", () => {
  const VERSION = "0.1.0";
  const google = (template = "/search") => shapeKey("google.com", "search", template, "google");
  const line = () => document.getElementById("googleHealStatus") as HTMLElement;
  const tryAgain = () => Array.from(line().querySelectorAll("button")).find((node) => node.textContent === "Try again");

  function open(heal: Record<string, ShapeState> | undefined, hostname = "google.com") {
    const html = readFileSync(resolve(process.cwd(), "config.html"), "utf8");
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    const stored: Record<string, unknown> = {};
    if (heal) stored[healKey("google.com")] = { version: 1, shapes: heal } satisfies HealState;
    const listeners: Array<(changes: Record<string, unknown>, area: string) => void> = [];
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: vi.fn(async (keys: unknown) => Object.fromEntries([keys].flat().map((key) => [key as string, stored[key as string]]))),
          set: vi.fn(async (values: Record<string, unknown>) => { Object.assign(stored, values); }),
        },
        onChanged: { addListener: vi.fn((listener) => listeners.push(listener)) },
      },
      runtime: { getManifest: () => ({ version: VERSION }) },
    });
    const controller = new SitePreferencesController(() => {});
    controller.load(DEFAULT_PREFERENCES, hostname);
    return { stored, listeners, controller };
  }

  afterEach(() => vi.unstubAllGlobals());

  it("shows nothing when the heal store is empty or the shape is not given up", async () => {
    open(undefined);
    await vi.waitFor(() => expect(vi.mocked(chrome.storage.local.get)).toHaveBeenCalled());
    await new Promise((done) => setTimeout(done, 0));
    expect(line().hidden).toBe(true);
    open({ [google()]: emptyShape(), [shapeKey("google.com", "search", "/", "docs")]: giveUp(emptyShape(), 5, VERSION) });
    await new Promise((done) => setTimeout(done, 0));
    expect(line().hidden).toBe(true);
  });

  it("explains that the alternate view is off and resets the budget with Try again", async () => {
    const { stored } = open({ [google()]: giveUp(emptyShape(), 5, VERSION), [google("/x")]: giveUp(emptyShape(), 6, VERSION) });
    await vi.waitFor(() => expect(line().hidden).toBe(false));
    expect(line().textContent).toContain("Google changed its page; the alternate view is off until AltView can match it again");
    // A shape another tab wrote meanwhile is kept as is.
    const mine = shapeKey("google.com", "search", "/y", "docs");
    (stored[healKey("google.com")] as HealState).shapes[mine] = giveUp(emptyShape(), 7, VERSION);
    tryAgain()!.click();
    await vi.waitFor(() => {
      const shapes = (stored[healKey("google.com")] as HealState).shapes;
      expect(shapes[google()].givenUpAt).toBeUndefined();
      expect(shapes[google("/x")].givenUpAt).toBeUndefined();
      expect(shapes[google()].attempts).toBe(0);
      expect(shapes[mine].givenUpAt).toBe(7);
    });
    await vi.waitFor(() => expect(line().hidden).toBe(true));
  });

  it("ignores a give-up from another extension version and appears when a content script writes one", async () => {
    const { stored, listeners } = open({ [google()]: giveUp(emptyShape(), 5, "0.0.9") });
    await new Promise((done) => setTimeout(done, 0));
    expect(line().hidden).toBe(true);
    stored[healKey("google.com")] = { version: 1, shapes: { [google()]: giveUp(emptyShape(), 9, VERSION) } };
    for (const listener of listeners) listener({ [healKey("google.com")]: {} }, "local");
    await vi.waitFor(() => expect(line().hidden).toBe(false));
  });

  it("stays hidden for a site without the Google layout", async () => {
    open({ [google()]: giveUp(emptyShape(), 5, VERSION) }, "unlisted.example.com");
    await new Promise((done) => setTimeout(done, 0));
    expect(line().hidden).toBe(true);
  });
});
