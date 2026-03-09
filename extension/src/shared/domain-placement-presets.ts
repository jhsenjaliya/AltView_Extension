import { SYSTEM_DOMAIN_PLACEMENT_PRESETS } from "./constants";
import type {
  DomainPlacementPreset,
  PanelPlacement,
  UserPreferences,
} from "./types";

function normalizePercent(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function normalizePresetHostname(hostname: string): string {
  return hostname.trim().toLowerCase();
}

export function normalizeDomainPlacementPreset(
  preset: Partial<DomainPlacementPreset> | null | undefined,
): DomainPlacementPreset | null {
  if (!preset || typeof preset.hostnamePattern !== "string") {
    return null;
  }

  const hostnamePattern = normalizePresetHostname(preset.hostnamePattern);
  if (!hostnamePattern) {
    return null;
  }

  const pathPrefix =
    typeof preset.pathPrefix === "string" && preset.pathPrefix.trim()
      ? preset.pathPrefix.trim()
      : undefined;

  return {
    hostnamePattern,
    pathPrefix,
    panelXPercent: normalizePercent(preset.panelXPercent ?? 70, 70),
    panelYPercent: normalizePercent(preset.panelYPercent ?? 20, 20),
    panelWidthPercent: Math.max(8, normalizePercent(preset.panelWidthPercent ?? 20, 20)),
    panelHeightPercent: Math.max(8, normalizePercent(preset.panelHeightPercent ?? 42, 42)),
    enabled: preset.enabled !== false,
    ...(preset.floatOnScroll != null ? { floatOnScroll: preset.floatOnScroll } : {}),
  };
}

function hostnameMatches(pattern: string, hostname: string): boolean {
  if (hostname === pattern) {
    return true;
  }

  return hostname.endsWith(`.${pattern}`);
}

function presetMatches(
  preset: DomainPlacementPreset,
  hostname: string,
  pathname: string,
): boolean {
  if (!preset.enabled) {
    return false;
  }
  if (!hostnameMatches(preset.hostnamePattern, hostname)) {
    return false;
  }

  if (preset.pathPrefix && !pathname.startsWith(preset.pathPrefix)) {
    return false;
  }

  return true;
}

export function resolveDomainPlacementPreset(
  prefs: UserPreferences,
  hostname: string,
  pathname: string,
): { preset: DomainPlacementPreset | null; source: "user" | "system" | "none" } {
  const normalizedHost = normalizePresetHostname(hostname);
  const userPreset =
    prefs.preferDomainPlacementPresets
      ? prefs.domainPlacementPresets.find((preset) =>
          presetMatches(preset, normalizedHost, pathname),
        ) ?? null
      : null;

  if (userPreset) {
    return {
      preset: userPreset,
      source: "user",
    };
  }

  const systemPreset =
    prefs.preferDomainPlacementPresets
      ? SYSTEM_DOMAIN_PLACEMENT_PRESETS.find((preset) =>
          presetMatches(preset, normalizedHost, pathname),
        ) ?? null
      : null;

  if (systemPreset) {
    return {
      preset: systemPreset,
      source: "system",
    };
  }

  return {
    preset: null,
    source: "none",
  };
}

export function buildDomainPresetFromPlacement(
  hostname: string,
  pathname: string,
  placement: PanelPlacement,
  viewportWidth: number,
  viewportHeight: number,
): DomainPlacementPreset {
  const safeWidth = Math.max(1, viewportWidth);
  const safeHeight = Math.max(1, viewportHeight);

  return {
    hostnamePattern: normalizePresetHostname(hostname),
    pathPrefix: pathname || "/",
    panelXPercent: normalizePercent((placement.panelX / safeWidth) * 100, 0),
    panelYPercent: normalizePercent((placement.panelY / safeHeight) * 100, 0),
    panelWidthPercent: Math.max(
      8,
      normalizePercent((placement.panelWidth / safeWidth) * 100, 20),
    ),
    panelHeightPercent: Math.max(
      8,
      normalizePercent((placement.panelHeight / safeHeight) * 100, 20),
    ),
    enabled: true,
  };
}

export function upsertDomainPreset(
  presets: DomainPlacementPreset[],
  nextPreset: DomainPlacementPreset,
): DomainPlacementPreset[] {
  const nextKey = `${nextPreset.hostnamePattern}|${nextPreset.pathPrefix ?? ""}`;
  const filtered = presets.filter((preset) => {
    const presetKey = `${preset.hostnamePattern}|${preset.pathPrefix ?? ""}`;
    return presetKey !== nextKey;
  });

  return [nextPreset, ...filtered].slice(0, 24);
}

export function removeDomainPreset(
  presets: DomainPlacementPreset[],
  hostname: string,
  pathname: string,
): DomainPlacementPreset[] {
  const normalizedHost = normalizePresetHostname(hostname);
  const normalizedPath = pathname || "/";

  return presets.filter((preset) => {
    if (preset.hostnamePattern !== normalizedHost) {
      return true;
    }

    return (preset.pathPrefix ?? "/") !== normalizedPath;
  });
}
