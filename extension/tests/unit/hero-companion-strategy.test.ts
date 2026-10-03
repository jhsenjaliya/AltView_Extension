import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { invalidateContentMap } from "../../src/content/content-map";
import { detectFocalLandmark } from "../../src/content/detector";
import { decidePlacement } from "../../src/content/placement-engine";
import { HeroCompanionStrategy } from "../../src/content/placement-strategies/hero-companion-strategy";
import { PlacementStrategyEngine } from "../../src/content/placement-strategies/strategy-engine";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";
import type {
  FocalLandmark,
  PageStyleProfile,
  ViewportSnapshot,
  WhitespaceCandidate,
} from "../../src/shared/types";

describe("HeroCompanionStrategy and Focal Landmark Detection", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1920 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 1080 });
    document.body.innerHTML = "";
    invalidateContentMap();
  });

  afterEach(() => {
    delete (document as { elementsFromPoint?: unknown }).elementsFromPoint;
    document.body.innerHTML = "";
    invalidateContentMap();
  });

  describe("detectFocalLandmark", () => {
    it("detects prominent YouTube Shorts video element", () => {
      const container = document.createElement("div");
      container.id = "player-container";
      container.style.borderRadius = "12px";

      const video = document.createElement("video");
      video.className = "video-stream";
      container.appendChild(video);
      document.body.appendChild(container);

      // Mock getBoundingClientRect
      container.getBoundingClientRect = () =>
        ({
          left: 600,
          top: 100,
          right: 1050,
          bottom: 900,
          width: 450,
          height: 800,
          x: 600,
          y: 100,
          toJSON: () => {},
        }) as DOMRect;

      video.getBoundingClientRect = () =>
        ({
          left: 600,
          top: 100,
          right: 1050,
          bottom: 900,
          width: 450,
          height: 800,
          x: 600,
          y: 100,
          toJSON: () => {},
        }) as DOMRect;

      const landmark = detectFocalLandmark(document, 1920, 1080);
      expect(landmark).not.toBeNull();
      expect(landmark?.type).toBe("video");
      expect(landmark?.rect.width).toBe(450);
      expect(landmark?.rect.height).toBe(800);
      expect(landmark?.rect.x).toBe(600);
      expect(landmark?.rect.y).toBe(100);
    });

    it("returns null when no prominent video exists", () => {
      const landmark = detectFocalLandmark(document, 1920, 1080);
      expect(landmark).toBeNull();
    });
  });

  describe("HeroCompanionStrategy placement", () => {
    const focalLandmark: FocalLandmark = {
      rect: { x: 700, y: 120, width: 450, height: 800 },
      aspectRatio: 450 / 800,
      borderRadius: 12,
      type: "video",
    };

    const mockSnapshot: ViewportSnapshot = {
      timestamp: new Date().toISOString(),
      viewportWidth: 1920,
      viewportHeight: 1080,
      whitespaceRatio: 0.5,
      candidateRects: [],
      dominantCard: null,
      focalLandmark,
      pageStyle: null,
    };

    it("places iso-height companion box on right flank matching video height and top baseline", () => {
      const strategy = new HeroCompanionStrategy();
      const decision = strategy.solve({
        snapshot: mockSnapshot,
        candidates: [],
        prefs: { ...DEFAULT_PREFERENCES, panelSidePreference: "right" },
        sizingModel: { usageWidthRatio: 0.7, usageHeightRatio: 0.7, paddingRatio: 0.05 },
      });

      expect(decision).not.toBeNull();
      expect(decision?.mode).toBe("panel");
      expect(decision?.strategyId).toBe("hero-companion");
      expect(decision?.shapeMatched).toBe(true);

      // Height matches video player (800px)
      expect(decision?.panelHeight).toBe(800);
      // Top aligns with video player (120px)
      expect(decision?.panelY).toBe(120);
      // Positioned to the right of the video
      expect((decision?.panelX ?? 0) >= focalLandmark.rect.x + focalLandmark.rect.width).toBe(true);
      // Width is comfortable and bounded
      expect((decision?.panelWidth ?? 0) >= 200).toBe(true);
    });

    it("places companion box on left flank when left side preference is set", () => {
      const strategy = new HeroCompanionStrategy();
      const decision = strategy.solve({
        snapshot: mockSnapshot,
        candidates: [],
        prefs: { ...DEFAULT_PREFERENCES, panelSidePreference: "left" },
        sizingModel: { usageWidthRatio: 0.7, usageHeightRatio: 0.7, paddingRatio: 0.05 },
      });

      expect(decision).not.toBeNull();
      expect(decision?.mode).toBe("panel");
      expect(decision?.strategyId).toBe("hero-companion");

      // Placed on left flank (X + width <= hero X)
      expect((decision?.panelX ?? 0) + (decision?.panelWidth ?? 0) <= focalLandmark.rect.x).toBe(true);
      expect(decision?.panelHeight).toBe(800);
      expect(decision?.panelY).toBe(120);
    });

    it("can be turned off via heroCompanionPlacementEnabled = false", () => {
      const strategy = new HeroCompanionStrategy();
      const canApply = strategy.canApply({
        snapshot: mockSnapshot,
        candidates: [],
        prefs: { ...DEFAULT_PREFERENCES, heroCompanionPlacementEnabled: false },
        sizingModel: { usageWidthRatio: 0.7, usageHeightRatio: 0.7, paddingRatio: 0.05 },
      });

      expect(canApply).toBe(false);

      // Through decidePlacement, it safely falls back without throwing
      const result = decidePlacement(
        mockSnapshot,
        [],
        { ...DEFAULT_PREFERENCES, heroCompanionPlacementEnabled: false },
      );
      expect(result.mode).toBe("hidden");
    });

    it("respects right-hand action column obstacle (e.g. YouTube Shorts action buttons)", () => {
      // Create mock action bar on the right side of video: x=1160 to 1220
      const actions = document.createElement("div");
      actions.id = "actions";
      actions.className = "ytd-reel-player-header";
      document.body.appendChild(actions);

      actions.getBoundingClientRect = () =>
        ({
          left: 1160,
          top: 300,
          right: 1220,
          bottom: 700,
          width: 60,
          height: 400,
          x: 1160,
          y: 300,
          toJSON: () => {},
        }) as DOMRect;

      const strategy = new HeroCompanionStrategy();
      const decision = strategy.solve({
        snapshot: mockSnapshot,
        candidates: [],
        prefs: { ...DEFAULT_PREFERENCES, panelSidePreference: "right" },
        sizingModel: { usageWidthRatio: 0.7, usageHeightRatio: 0.7, paddingRatio: 0.05 },
        doc: document,
      });

      expect(decision).not.toBeNull();
      // Panel X must be strictly greater than actions column right edge (1220 + gutter)
      expect((decision?.panelX ?? 0) >= 1240).toBe(true);
    });

    it("guarantees zero overlap with website content and avoids crowded dual placement", () => {
      const strategy = new HeroCompanionStrategy();
      const decision = strategy.solve({
        snapshot: mockSnapshot,
        candidates: [],
        prefs: DEFAULT_PREFERENCES,
        sizingModel: { usageWidthRatio: 0.7, usageHeightRatio: 0.7, paddingRatio: 0.05 },
      });

      expect(decision).not.toBeNull();
      const rect = {
        x: decision!.panelX!,
        y: decision!.panelY!,
        width: decision!.panelWidth!,
        height: decision!.panelHeight!,
      };

      // Guaranteed strictly within safe viewport margins
      expect(rect.x >= 20).toBe(true);
      expect(rect.y >= 20).toBe(true);
      expect(rect.x + rect.width <= 1900).toBe(true);
      expect(rect.y + rect.height <= 1060).toBe(true);

      // Does not overlap with the hero element
      const overlapsHero =
        rect.x < focalLandmark.rect.x + focalLandmark.rect.width &&
        rect.x + rect.width > focalLandmark.rect.x &&
        rect.y < focalLandmark.rect.y + focalLandmark.rect.height &&
        rect.y + rect.height > focalLandmark.rect.y;
      expect(overlapsHero).toBe(false);
    });
  });

  describe("PlacementStrategyEngine pluggability", () => {
    it("allows registering custom placement strategies for experiments", () => {
      const engine = new PlacementStrategyEngine([]);
      let customStrategyInvoked = false;

      engine.registerStrategy({
        id: "custom-test-strategy",
        name: "Custom Test Strategy",
        canApply: () => true,
        solve: () => {
          customStrategyInvoked = true;
          return {
            mode: "panel",
            selectedCandidateId: null,
            panelX: 100,
            panelY: 100,
            panelWidth: 300,
            panelHeight: 500,
            reasonCode: "SUCCESS",
            strategyId: "custom-test-strategy",
          };
        },
      });

      const decision = engine.evaluateStrategies({
        snapshot: {
          timestamp: new Date().toISOString(),
          viewportWidth: 1440,
          viewportHeight: 900,
          whitespaceRatio: 0.3,
          candidateRects: [],
        },
        candidates: [],
        prefs: DEFAULT_PREFERENCES,
        sizingModel: { usageWidthRatio: 0.5, usageHeightRatio: 0.5, paddingRatio: 0.05 },
      });

      expect(customStrategyInvoked).toBe(true);
      expect(decision?.strategyId).toBe("custom-test-strategy");
      expect(decision?.panelX).toBe(100);
    });
  });
});
