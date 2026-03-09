import { describe, expect, it } from "vitest";
import {
  buildDomainPresetFromPlacement,
  resolveDomainPlacementPreset,
  upsertDomainPreset,
} from "../../src/shared/domain-placement-presets";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";
import type { PanelPlacement } from "../../src/shared/types";

describe("domain placement presets", () => {
  it("prefers user preset over built-in preset for the same page", () => {
    const prefs = {
      ...DEFAULT_PREFERENCES,
      domainPlacementPresets: [
        {
          hostnamePattern: "www.google.com",
          pathPrefix: "/search",
          panelXPercent: 60,
          panelYPercent: 22,
          panelWidthPercent: 26,
          panelHeightPercent: 48,
          enabled: true,
        },
      ],
    };

    const result = resolveDomainPlacementPreset(prefs, "www.google.com", "/search");

    expect(result.source).toBe("user");
    expect(result.preset?.panelXPercent).toBe(60);
  });

  it("builds a viewport-relative preset from the current placement", () => {
    const placement: PanelPlacement = {
      id: "primary",
      mode: "panel",
      panelX: 960,
      panelY: 180,
      panelWidth: 320,
      panelHeight: 420,
    };

    const preset = buildDomainPresetFromPlacement(
      "www.example.com",
      "/docs",
      placement,
      1440,
      900,
    );

    expect(preset.hostnamePattern).toBe("www.example.com");
    expect(preset.pathPrefix).toBe("/docs");
    expect(preset.panelWidthPercent).toBe(22);
    expect(preset.panelHeightPercent).toBe(47);
  });

  it("replaces an existing preset for the same host and path", () => {
    const presets = upsertDomainPreset(
      [
        {
          hostnamePattern: "www.example.com",
          pathPrefix: "/docs",
          panelXPercent: 60,
          panelYPercent: 20,
          panelWidthPercent: 24,
          panelHeightPercent: 50,
          enabled: true,
        },
      ],
      {
        hostnamePattern: "www.example.com",
        pathPrefix: "/docs",
        panelXPercent: 55,
        panelYPercent: 18,
        panelWidthPercent: 20,
        panelHeightPercent: 44,
        enabled: true,
      },
    );

    expect(presets).toHaveLength(1);
    expect(presets[0]?.panelXPercent).toBe(55);
  });

  it("resolves YouTube watch preset with path prefix", () => {
    const result = resolveDomainPlacementPreset(
      DEFAULT_PREFERENCES,
      "www.youtube.com",
      "/watch",
    );
    expect(result.source).toBe("system");
    expect(result.preset).not.toBeNull();
    expect(result.preset!.pathPrefix).toBe("/watch");
  });

  it("resolves GitHub repo preset without path prefix", () => {
    const result = resolveDomainPlacementPreset(
      DEFAULT_PREFERENCES,
      "github.com",
      "/anthropics/claude-code",
    );
    expect(result.source).toBe("system");
    expect(result.preset).not.toBeNull();
  });

  it("does not resolve preset for unknown domain", () => {
    const result = resolveDomainPlacementPreset(
      DEFAULT_PREFERENCES,
      "www.randomsite123.com",
      "/page",
    );
    expect(result.source).toBe("none");
    expect(result.preset).toBeNull();
  });

  it("resolves Wikipedia article preset", () => {
    const result = resolveDomainPlacementPreset(
      DEFAULT_PREFERENCES,
      "en.wikipedia.org",
      "/wiki/TypeScript",
    );
    expect(result.source).toBe("system");
    expect(result.preset).not.toBeNull();
  });
});
