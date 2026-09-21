import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";
import type { AssistContentCard, PanelPlacement, UserPreferences } from "../../src/shared/types";

interface RuntimeContract {
  runCycle(): void;
  contentCard: AssistContentCard | null;
  prefs: UserPreferences;
  started: boolean;
  destroy(): void;
  stablePrimaryPlacement: PanelPlacement | null;
  stablePlacements: PanelPlacement[];
}

function installChrome(sendMessage: Mock): void {
  vi.stubGlobal("chrome", {
    runtime: {
      sendMessage,
      onMessage: { addListener: vi.fn() },
    },
    storage: {
      onChanged: { addListener: vi.fn() },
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

describe("ContentRuntime request ordering", () => {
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
      ...DEFAULT_PREFERENCES,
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
      ...DEFAULT_PREFERENCES,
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
      ...DEFAULT_PREFERENCES,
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
      ...DEFAULT_PREFERENCES,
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
});

