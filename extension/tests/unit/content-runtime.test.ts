import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";
import type { AssistContentCard, PanelPlacement, UserPreferences } from "../../src/shared/types";
import type { SiteAdapterRegistry } from "../../src/content/adapters/registry";

// These tests exercise my content boxes, which are off by default behind a master switch.
const MY_CONTENT_ON = { ...DEFAULT_PREFERENCES, myContentEnabled: true };

interface RuntimeContract {
  runCycle(): void;
  contentCard: AssistContentCard | null;
  prefs: UserPreferences;
  started: boolean;
  destroy(): void;
  stablePrimaryPlacement: PanelPlacement | null;
  stablePlacements: PanelPlacement[];
  adapterRegistry: SiteAdapterRegistry;
}

function installChrome(sendMessage: Mock): void {
  vi.stubGlobal("chrome", {
    runtime: {
      sendMessage,
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    storage: {
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      sync: {
        get: vi.fn((_keys: unknown, cb?: (res: Record<string, unknown>) => void) =>
          cb ? cb({}) : Promise.resolve({}),
        ),
        set: vi.fn((_val: unknown, cb?: () => void) =>
          cb ? cb() : Promise.resolve(),
        ),
      },
      local: {
        get: vi.fn((_keys: unknown, cb?: (res: Record<string, unknown>) => void) =>
          cb ? cb({}) : Promise.resolve({}),
        ),
        set: vi.fn((_val: unknown, cb?: () => void) =>
          cb ? cb() : Promise.resolve(),
        ),
      },
    },
  } as unknown as typeof chrome);
}

beforeEach(() => {
  vi.resetModules();
  document.body.innerHTML = "";
  Object.defineProperty(document, "readyState", {
    configurable: true,
    value: "loading",
  });
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 1440,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: 900,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("ContentRuntime Site View safety flow", () => {
  const start = async (sendMessage: Mock = vi.fn()) => {
    installChrome(sendMessage);
    const { ContentRuntime } = await import("../../src/content/index");
    const runtime = new ContentRuntime() as unknown as RuntimeContract;
    runtime.prefs = { ...MY_CONTENT_ON };
    runtime.started = true;
    return runtime;
  };
  const target = document.createElement("div");

  it("adds late modules through amend while a layout is active, without applying again", async () => {
    const runtime = await start();
    const adapter = {
      id: "google-search-ai-overview", version: 1, matches: () => true,
      probe: vi.fn(() => ({ status: "eligible", reason: "transformed", target } as const)),
      apply: vi.fn(() => true), restore: vi.fn(), isTransformed: () => true, amend: vi.fn(),
    };
    vi.spyOn(runtime.adapterRegistry, "findMatchingAdapter").mockReturnValue(adapter);
    runtime.runCycle();
    expect(adapter.amend).toHaveBeenCalledOnce();
    expect(adapter.apply).not.toHaveBeenCalled();
    runtime.destroy();
  });

  it("answers an invalidated plan with a planned restore and a new plan in the same cycle", async () => {
    const runtime = await start();
    let transformed = true;
    const calls: string[] = [];
    const adapter = {
      id: "google-search-ai-overview", version: 1, matches: () => true,
      probe: vi.fn(() => {
        calls.push("probe");
        return transformed
          ? ({ status: "ineligible", reason: "target-invalidated" } as const)
          : ({ status: "eligible", reason: "transformed", target } as const);
      }),
      apply: vi.fn(() => { calls.push("apply"); transformed = true; return true; }),
      restore: vi.fn(() => { calls.push("restore"); transformed = false; }),
      isTransformed: () => transformed,
    };
    vi.spyOn(runtime.adapterRegistry, "findMatchingAdapter").mockReturnValue(adapter);
    runtime.runCycle();
    expect(calls).toEqual(["probe", "restore", "probe", "apply"]);
    adapter.restore.mockClear();
    runtime.destroy();
  });

  it("restores without evaluating again when the page left the supported surface", async () => {
    const runtime = await start();
    let transformed = true;
    const adapter = {
      id: "google-search-ai-overview", version: 1, matches: () => true,
      probe: vi.fn(() => ({ status: "ineligible", reason: "destination-unsafe" } as const)),
      apply: vi.fn(() => true),
      restore: vi.fn(() => { transformed = false; }),
      isTransformed: () => transformed,
    };
    vi.spyOn(runtime.adapterRegistry, "findMatchingAdapter").mockReturnValue(adapter);
    runtime.runCycle();
    expect(adapter.restore).toHaveBeenCalledOnce();
    expect(adapter.probe).toHaveBeenCalledOnce();
    expect(adapter.apply).not.toHaveBeenCalled();
    runtime.destroy();
  });

  it("reports a latched adapter once, with the state name and reason code only", async () => {
    const sendMessage = vi.fn(() => Promise.resolve());
    const runtime = await start(sendMessage);
    let status = { state: "idle", reason: null as string | null };
    const adapter = {
      id: "google-search-ai-overview", version: 1, matches: () => true,
      probe: () => ({ status: "ineligible", reason: "disabled" } as const),
      apply: () => false, restore: vi.fn(), isTransformed: () => false,
      safetyStatus: () => status,
    };
    vi.spyOn(runtime.adapterRegistry, "findMatchingAdapter").mockReturnValue(adapter);
    const safetyMessages = () => sendMessage.mock.calls
      .map((call) => (call as unknown[])[0] as { type?: string })
      .filter((message) => message?.type === "MYSPACE_ASSIST_ADAPTER_SAFETY");
    runtime.runCycle();
    expect(safetyMessages()).toHaveLength(0);
    status = { state: "disabled", reason: "POST_APPLY_OVERLAP" };
    runtime.runCycle();
    runtime.runCycle();
    expect(safetyMessages()).toEqual([
      { type: "MYSPACE_ASSIST_ADAPTER_SAFETY", state: "disabled", reason: "POST_APPLY_OVERLAP" },
    ]);
    runtime.destroy();
  });

  it("does not inject the generic assistant when the adapter is latched", async () => {
    const runtime = await start();
    const adapter = {
      id: "google-search-ai-overview", version: 1, matches: () => true,
      probe: () => ({ status: "ineligible", reason: "disabled" } as const),
      apply: () => false, restore: vi.fn(), isTransformed: () => false,
      safetyStatus: () => ({ state: "disabled", reason: "POST_APPLY_OVERLAP" }),
    };
    vi.spyOn(runtime.adapterRegistry, "findMatchingAdapter").mockReturnValue(adapter);
    runtime.runCycle();
    expect(runtime.stablePlacements).toEqual([]);
    expect(document.querySelector("[data-myspace-assist-root], #myspace-assist-root")).toBeNull();
    runtime.destroy();
  });
});

describe("ContentRuntime request ordering", () => {
  it("configures a Site View from saved preferences before its first probe", async () => {
    installChrome(vi.fn());
    const { ContentRuntime } = await import("../../src/content/index");
    const runtime = new ContentRuntime() as unknown as RuntimeContract;
    const configure = vi.fn();
    const adapter = {
      id: "google-search-ai-overview", version: 1, matches: () => true,
      configure,
      probe: vi.fn(() => {
        expect(configure).toHaveBeenCalledWith(runtime.prefs);
        return { status: "ineligible", reason: "target-missing" } as const;
      }),
      apply: () => false, restore: vi.fn(), isTransformed: () => false,
    };
    vi.spyOn(runtime.adapterRegistry, "findMatchingAdapter").mockReturnValue(adapter);
    runtime.prefs = { ...MY_CONTENT_ON, googleSearchAiOverviewSide: "right" };
    runtime.started = true;
    runtime.runCycle();
    expect(configure).toHaveBeenCalledWith(runtime.prefs);
    expect(adapter.probe).toHaveBeenCalled();
    runtime.destroy();
  });

  it("restores a Site View when its domain is excluded before relocation", async () => {
    installChrome(vi.fn());
    const { ContentRuntime } = await import("../../src/content/index");
    const runtime = new ContentRuntime() as unknown as RuntimeContract;
    const adapter = {
      id: "google-search-ai-overview",
      version: 1,
      matches: () => true,
      probe: () => ({ status: "ineligible", reason: "target-missing" } as const),
      apply: () => false,
      restore: vi.fn(),
      isTransformed: () => false,
    };
    vi.spyOn(runtime.adapterRegistry, "findMatchingAdapter").mockReturnValue(adapter);
    runtime.prefs = { ...MY_CONTENT_ON };
    runtime.started = true;
    runtime.runCycle();
    runtime.prefs = { ...runtime.prefs, siteViewsExcludedDomains: ["localhost"] };
    runtime.runCycle();
    expect(adapter.restore).toHaveBeenCalledOnce();
    runtime.destroy();
  });

  it("does not detect, render, or request remote content without an explicit allow rule", async () => {
    const sendMessage = vi.fn();
    installChrome(sendMessage);
    const { ContentRuntime } = await import("../../src/content/index");
    const runtime = new ContentRuntime() as unknown as RuntimeContract;
    runtime.prefs = {
      ...MY_CONTENT_ON,
      enabledContentTypes: ["remote"],
      contentSource: "remote",
      remoteEndpoint: "https://provider.example/cards",
      domainPlacementPresets: [{
        hostnamePattern: "localhost",
        panelXPercent: 70,
        panelYPercent: 10,
        panelWidthPercent: 25,
        panelHeightPercent: 60,
        enabled: true,
      }],
    };
    runtime.started = true;
    runtime.runCycle();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(runtime.stablePlacements).toEqual([]);
    expect(document.getElementById("myspace-assist-host")).toBeNull();
    runtime.destroy();
  });

  it("does not request content when no safe placement exists", async () => {
    const sendMessage = vi.fn();
    installChrome(sendMessage);
    const blocker = document.createElement("canvas");
    Object.defineProperty(blocker, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 1440,
        bottom: 900,
        width: 1440,
        height: 900,
        toJSON: () => ({}),
      }),
    });
    document.body.appendChild(blocker);

    // Dynamic import is required to hold this side-effect module at readyState=loading.
    const { ContentRuntime } = await import("../../src/content/index");
    const runtime = new ContentRuntime() as unknown as RuntimeContract;
    runtime.prefs = {
      ...MY_CONTENT_ON,
      allowedDomains: ["localhost"],
      enabledContentTypes: ["remote"],
      contentSource: "remote",
      remoteEndpoint: "https://provider.example/cards",
      providerRecommendationsEnabled: true,
    };
    runtime.started = true;

    runtime.runCycle();

    expect(sendMessage).not.toHaveBeenCalled();
    expect(document.getElementById("myspace-assist-host")).toBeNull();
    runtime.destroy();
  });

  it("turns a malformed runtime response into one local card", async () => {
    const sendMessage = vi.fn().mockResolvedValue({ ok: true, response: {} });
    installChrome(sendMessage);
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => [],
    });

    // Dynamic import is required to hold this side-effect module at readyState=loading.
    const { ContentRuntime } = await import("../../src/content/index");
    const runtime = new ContentRuntime() as unknown as RuntimeContract;
    runtime.prefs = {
      ...MY_CONTENT_ON,
      allowedDomains: ["localhost"],
      enabledContentTypes: ["remote"],
      contentSource: "remote",
      remoteEndpoint: "https://provider.example/cards",
      providerRecommendationsEnabled: true,
      preferDomainPlacementPresets: true,
      domainPlacementPresets: [
        {
          hostnamePattern: "localhost",
          pathPrefix: "/",
          panelXPercent: 70,
          panelYPercent: 10,
          panelWidthPercent: 25,
          panelHeightPercent: 60,
          enabled: true,
        },
      ],
    };
    runtime.started = true;

    runtime.runCycle();
    await vi.waitFor(() => {
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(runtime.contentCard?.source).toBe("local");
    });

    runtime.destroy();
  });
});

describe("ContentRuntime multi-section placement lifecycle", () => {
  it("recycles the single box to a new section when user scrolls > 1.5 viewports away", async () => {
    const sendMessage = vi.fn();
    installChrome(sendMessage);
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => [],
    });

    const { ContentRuntime } = await import("../../src/content/index");
    const runtime = new ContentRuntime() as unknown as RuntimeContract;
    runtime.prefs = {
      ...MY_CONTENT_ON,
      allowedDomains: ["localhost"],
      maxAssistBoxes: 1,
      preferDomainPlacementPresets: true,
      domainPlacementPresets: [
        {
          hostnamePattern: "localhost",
          pathPrefix: "/",
          panelXPercent: 70,
          panelYPercent: 10,
          panelWidthPercent: 25,
          panelHeightPercent: 40,
          enabled: true,
        },
      ],
    };
    runtime.started = true;

    // Initial placement at scrollY = 0
    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    runtime.runCycle();

    expect(runtime.stablePrimaryPlacement).not.toBeNull();
    const initialTop = runtime.stablePrimaryPlacement!.panelY;
    expect(initialTop).toBe(90);

    // Deep scroll to scrollY = 2000 (> 1.5 viewports away)
    Object.defineProperty(window, "scrollY", { configurable: true, value: 2000 });
    runtime.runCycle();

    expect(runtime.stablePrimaryPlacement).not.toBeNull();
    expect(runtime.stablePrimaryPlacement!.panelY).toBe(2090);
    expect(runtime.stablePlacements.length).toBe(1);

    runtime.destroy();
  });

  it("places multiple static boxes across sections when maxAssistBoxes > 1", async () => {
    const sendMessage = vi.fn();
    installChrome(sendMessage);
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => [],
    });

    const { ContentRuntime } = await import("../../src/content/index");
    const runtime = new ContentRuntime() as unknown as RuntimeContract;
    runtime.prefs = {
      ...MY_CONTENT_ON,
      allowedDomains: ["localhost"],
      maxAssistBoxes: 3,
      preferDomainPlacementPresets: true,
      domainPlacementPresets: [
        {
          hostnamePattern: "localhost",
          pathPrefix: "/",
          panelXPercent: 70,
          panelYPercent: 10,
          panelWidthPercent: 25,
          panelHeightPercent: 40,
          enabled: true,
        },
      ],
    };
    runtime.started = true;

    // Section 1 at scrollY = 0
    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    runtime.runCycle();
    expect(runtime.stablePlacements.length).toBe(1);
    expect(runtime.stablePlacements[0].panelY).toBe(90);

    // Section 2 at scrollY = 1600
    Object.defineProperty(window, "scrollY", { configurable: true, value: 1600 });
    runtime.runCycle();
    expect(runtime.stablePlacements.length).toBe(2);
    expect(runtime.stablePlacements[0].panelY).toBe(90);
    expect(runtime.stablePlacements[1].panelY).toBe(1690);

    runtime.destroy();
  });

  it("keeps a held box only while page content stays outside the held clearance", async () => {
    installChrome(vi.fn());
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => [],
    });
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value(this: Range) {
        return [(this.startContainer.parentElement as Element).getBoundingClientRect()];
      },
    });
    let captionTop = 462;
    const caption = document.createElement("p");
    caption.textContent = "Lazy loaded caption";
    Object.defineProperty(caption, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        x: 1008,
        y: captionTop,
        left: 1008,
        top: captionTop,
        width: 360,
        height: 18,
        right: 1368,
        bottom: captionTop + 18,
        toJSON: () => ({}),
      }),
    });
    document.body.appendChild(caption);
    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });

    const { ContentRuntime } = await import("../../src/content/index");
    const { invalidateContentMap } = await import("../../src/content/content-map");
    const runtime = new ContentRuntime() as unknown as RuntimeContract & {
      resolveStablePlacements(
        decision: { mode: "hidden" } & Record<string, unknown>,
        next: PanelPlacement[],
      ): PanelPlacement[];
    };
    runtime.prefs = MY_CONTENT_ON;
    const held: PanelPlacement = {
      id: "primary",
      mode: "panel",
      panelX: 1008,
      panelY: 90,
      panelWidth: 360,
      panelHeight: 360,
    };
    const hidden = {
      mode: "hidden" as const,
      selectedCandidateId: null,
      panelX: null,
      panelY: null,
      panelWidth: null,
      panelHeight: null,
      reasonCode: "NO_SPACE",
    };

    // The box ends at y=450: a caption 12px below is tolerated, one 4px below is not.
    runtime.stablePlacements = [held];
    invalidateContentMap();
    expect(runtime.resolveStablePlacements(hidden, [])).toHaveLength(1);

    captionTop = 454;
    invalidateContentMap();
    expect(runtime.resolveStablePlacements(hidden, [])).toHaveLength(0);

    runtime.destroy();
    delete (Range.prototype as { getClientRects?: unknown }).getClientRects;
  });

  it("unbinds chrome storage and runtime message listeners when destroy() is called", async () => {
    const sendMessage = vi.fn();
    installChrome(sendMessage);

    const { ContentRuntime } = await import("../../src/content/index");
    // Importing into a loading document also starts the early settings read, with its own listener.
    const added = (chrome.storage.onChanged.addListener as Mock).mock.calls.length;
    const runtime = new ContentRuntime();
    await runtime.start();

    expect(chrome.storage.onChanged.addListener).toHaveBeenCalledTimes(added + 1);
    expect(chrome.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);

    runtime.destroy();

    expect(chrome.storage.onChanged.removeListener).toHaveBeenCalledTimes(1);
    expect(chrome.runtime.onMessage.removeListener).toHaveBeenCalledTimes(1);
  });

  it("preserves manually dragged positions on subsequent resolveStablePlacements cycles", async () => {
    const { ContentRuntime } = await import("../../src/content/index");
    const runtime = new ContentRuntime() as unknown as RuntimeContract & {
      handleManualMove(panelId: string, panelX: number, panelY: number): void;
      resolveStablePlacements(
        decision: { mode: "panel" } & Record<string, unknown>,
        next: PanelPlacement[],
      ): PanelPlacement[];
    };
    runtime.prefs = MY_CONTENT_ON;
    const initial: PanelPlacement = {
      id: "primary",
      mode: "panel",
      panelX: 1000,
      panelY: 100,
      panelWidth: 320,
      panelHeight: 400,
    };
    runtime.stablePlacements = [initial];

    // User drags the panel to (700, 150)
    runtime.handleManualMove("primary", 700, 150);
    expect(runtime.stablePlacements[0].panelX).toBe(700);
    expect(runtime.stablePlacements[0].panelY).toBe(150);
    expect(runtime.stablePlacements[0].userMoved).toBe(true);

    // Next cycle produces a candidate at the original 1000 position
    const candidate: PanelPlacement = {
      id: "primary",
      mode: "panel",
      panelX: 1000,
      panelY: 100,
      panelWidth: 320,
      panelHeight: 400,
    };

    const resolved = runtime.resolveStablePlacements(
      {
        mode: "panel",
        selectedCandidateId: "cand-1",
        panelX: 1000,
        panelY: 100,
        panelWidth: 320,
        panelHeight: 400,
        reasonCode: "SUCCESS",
      },
      [candidate],
    );

    // Must preserve the user's manual drag position
    expect(resolved).toHaveLength(1);
    expect(resolved[0].panelX).toBe(700);
    expect(resolved[0].panelY).toBe(150);

    runtime.destroy();
  });

  it("keeps a manual resize, even a small one, on the next resolveStablePlacements cycle", async () => {
    installChrome(vi.fn());
    const { ContentRuntime } = await import("../../src/content/index");
    const runtime = new ContentRuntime() as unknown as RuntimeContract & {
      handleManualResize(payload: {
        panelId: string; panelX: number; panelY: number; panelWidth: number; panelHeight: number;
      }): void;
      resolveStablePlacements(
        decision: { mode: "panel" } & Record<string, unknown>,
        next: PanelPlacement[],
      ): PanelPlacement[];
    };
    runtime.prefs = MY_CONTENT_ON;
    const original = { id: "primary", mode: "panel" as const, panelX: 1000, panelY: 100, panelWidth: 320, panelHeight: 400 };
    runtime.stablePlacements = [{ ...original }];

    // 12px taller from the top handle: below the 32px jitter threshold, and the top moves.
    runtime.handleManualResize({ panelId: "primary", panelX: 1000, panelY: 88, panelWidth: 320, panelHeight: 412 });

    const resolved = runtime.resolveStablePlacements(
      { ...original, selectedCandidateId: "cand-1", reasonCode: "SUCCESS" },
      [{ ...original }],
    );
    expect(resolved[0]).toMatchObject({ panelY: 88, panelHeight: 412, panelWidth: 320 });
    runtime.destroy();
  });

  it("does not refresh preferences for the echo of its own placement-preset save", async () => {
    installChrome(vi.fn());
    const { ContentRuntime } = await import("../../src/content/index");
    const runtime = new ContentRuntime();
    await runtime.start();
    const internals = runtime as unknown as { prefs: UserPreferences; refreshPreferences(): Promise<void> };
    const refresh = vi.spyOn(internals, "refreshPreferences").mockResolvedValue();
    // The runtime's listener is the last one added (the early settings read adds one first).
    const listener = (chrome.storage.onChanged.addListener as Mock).mock.calls.at(-1)![0] as (
      changes: Record<string, chrome.storage.StorageChange>, area: string,
    ) => void;
    const preset = { hostnamePattern: "example.com", pathPrefix: "/" };
    internals.prefs = { ...internals.prefs, domainPlacementPresets: [preset] as never };

    listener({ myspace_user_preferences: { oldValue: { enabled: true }, newValue: { enabled: true, domainPlacementPresets: [preset] } } }, "sync");
    expect(refresh).not.toHaveBeenCalled();

    listener({ myspace_user_preferences: { oldValue: { enabled: true }, newValue: { enabled: false, domainPlacementPresets: [preset] } } }, "sync");
    expect(refresh).toHaveBeenCalledTimes(1);
    runtime.destroy();
  });

  it("automatically saves a domain placement preset when a box is moved manually", async () => {
    const sendMessage = vi.fn();
    installChrome(sendMessage);
    const { ContentRuntime } = await import("../../src/content/index");
    const runtime = new ContentRuntime() as unknown as RuntimeContract & {
      handleManualMove(panelId: string, panelX: number, panelY: number): void;
    };
    runtime.prefs = { ...MY_CONTENT_ON, domainPlacementPresets: [] };
    runtime.stablePlacements = [
      {
        id: "primary",
        mode: "panel",
        panelX: 1000,
        panelY: 100,
        panelWidth: 320,
        panelHeight: 400,
      },
    ];

    runtime.handleManualMove("primary", 720, 180);

    await vi.waitFor(() => {
      expect(chrome.storage.sync.set).toHaveBeenCalledTimes(1);
    });
    expect(runtime.prefs.domainPlacementPresets).toHaveLength(1);
    expect(runtime.prefs.domainPlacementPresets[0]).toMatchObject({
      hostnamePattern: "localhost",
      panelXPercent: 50,
      panelYPercent: 20,
      enabled: true,
    });

    runtime.destroy();
  });
});


describe("page lifecycle (back/forward cache)", () => {
  const pageTransition = (type: "pagehide" | "pageshow", persisted: boolean): Event =>
    Object.assign(new Event(type), { persisted });

  it("keeps the runtime alive when the page enters the back/forward cache and resumes it on restore", async () => {
    // Dynamic import is required to hold this side-effect module at readyState=loading.
    const { installPageLifecycle } = await import("../../src/content/index");
    const target = new EventTarget() as unknown as Window;
    const runtime = { destroy: vi.fn(), resume: vi.fn() };
    installPageLifecycle(runtime, target);

    // Leaving for Google AI Mode: the results page is cached, not discarded
    target.dispatchEvent(pageTransition("pagehide", true));
    expect(runtime.destroy).not.toHaveBeenCalled();

    // Pressing Back restores the same document without re-running content scripts
    target.dispatchEvent(pageTransition("pageshow", true));
    expect(runtime.resume).toHaveBeenCalledTimes(1);
  });

  it("destroys the runtime when the page is really discarded, and ignores a normal first pageshow", async () => {
    const { installPageLifecycle } = await import("../../src/content/index");
    const target = new EventTarget() as unknown as Window;
    const runtime = { destroy: vi.fn(), resume: vi.fn() };
    installPageLifecycle(runtime, target);

    target.dispatchEvent(pageTransition("pageshow", false));
    expect(runtime.resume).not.toHaveBeenCalled();

    target.dispatchEvent(pageTransition("pagehide", false));
    expect(runtime.destroy).toHaveBeenCalledTimes(1);
  });

  it("resume() re-syncs a live runtime but is a no-op once destroyed", async () => {
    installChrome(vi.fn().mockResolvedValue({ ok: true }));
    const { ContentRuntime } = await import("../../src/content/index");
    const runtime = new ContentRuntime() as unknown as RuntimeContract & {
      resume(): void;
      refreshPreferences(): Promise<void>;
    };
    const refresh = vi.spyOn(runtime, "refreshPreferences").mockResolvedValue();
    runtime.started = true;

    runtime.resume();
    expect(refresh).toHaveBeenCalledTimes(1);

    runtime.destroy();
    runtime.resume();
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe("ContentRuntime default-off content box guard", () => {
  it("does not start observers, warmups, or placement on non-adapter pages when content boxes are off", async () => {
    installChrome(vi.fn().mockResolvedValue({ ok: true }));
    window.history.replaceState({}, "", "/article");
    const { ContentRuntime } = await import("../../src/content/index");
    const runtime = new ContentRuntime() as unknown as RuntimeContract & {
      start(): Promise<void>;
      observers: { start(): void; stop(): void };
      scheduleWarmupReruns(): void;
      renderHidden(reason: string): void;
    };
    const obsStart = vi.spyOn(runtime.observers, "start");
    const warmup = vi.spyOn(runtime, "scheduleWarmupReruns");
    const renderHidden = vi.spyOn(runtime, "renderHidden");

    await runtime.start();

    expect(obsStart).not.toHaveBeenCalled();
    expect(warmup).not.toHaveBeenCalled();
    expect(renderHidden).toHaveBeenCalledWith("BLOCKED_SITE");
    runtime.destroy();
  });
});

describe("ContentRuntime URL rules across same-document navigation", () => {
  it("keeps watching the URL on a disabled page and resumes when it navigates to a matching URL", async () => {
    installChrome(vi.fn().mockResolvedValue({ ok: true }));
    window.history.replaceState({}, "", "/article");
    const { ContentRuntime } = await import("../../src/content/index");
    const runtime = new ContentRuntime() as unknown as RuntimeContract & {
      start(): Promise<void>;
      observers: { start(): void; isRunning: boolean };
      renderHidden(reason: string): void;
    };
    const obsStart = vi.spyOn(runtime.observers, "start");
    const renderHidden = vi.spyOn(runtime, "renderHidden");

    await runtime.start();
    expect(obsStart).not.toHaveBeenCalled();

    runtime.prefs = {
      ...runtime.prefs,
      myContentEnabled: true,
      domainSettings: { [window.location.hostname]: { contentBoxesEnabled: true, contentBoxUrlPatterns: ["/allowed$"] } },
    };
    window.history.pushState({}, "", "/allowed");
    expect(obsStart).toHaveBeenCalledTimes(1);
    expect(runtime.observers.isRunning).toBe(true);

    renderHidden.mockClear();
    window.history.pushState({}, "", "/elsewhere");
    expect(runtime.observers.isRunning).toBe(false);
    expect(renderHidden).toHaveBeenCalledWith("BLOCKED_SITE");

    runtime.destroy();
    window.history.replaceState({}, "", "/");
  });
});

// Startup (the early settings read) is covered in content-startup.test.ts: it dispatches
// DOMContentLoaded, which would also start every runtime this file's imports left waiting.
describe("ContentRuntime settings latency", () => {
  type StorageListener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;
  const listeners = (): StorageListener[] =>
    (chrome.storage.onChanged.addListener as Mock).mock.calls.map((call) => call[0] as StorageListener);
  const reads = (): number => (chrome.storage.sync.get as Mock).mock.calls.length;

  it("applies a saved preference change in the same task, without reading storage again", async () => {
    installChrome(vi.fn().mockResolvedValue({ ok: true }));
    const { ContentRuntime } = await import("../../src/content/index");
    const runtime = new ContentRuntime() as unknown as RuntimeContract & { start(): Promise<void> };
    await runtime.start();
    const runCycle = vi.spyOn(runtime, "runCycle");
    const before = reads();
    const host = window.location.hostname;

    listeners().at(-1)!({
      myspace_user_preferences: {
        newValue: { enabled: true, myContentEnabled: true, preferencesVersion: 2, domainSettings: { [host]: { contentBoxesEnabled: true } } },
      },
    }, "sync");

    // No await: a Site View restored by the change is applied again before the page can paint.
    expect(runCycle).toHaveBeenCalledTimes(1);
    expect(runtime.prefs.domainSettings[host]?.contentBoxesEnabled).toBe(true);
    expect(reads()).toBe(before);
    runtime.destroy();
  });
});
