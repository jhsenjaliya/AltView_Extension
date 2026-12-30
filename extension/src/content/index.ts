import { isLayoutEditorActive, watchLayoutEditor } from "./layout-editor-state";
import { normalizeSiteDomain } from "../shared/domain-settings";
import { authoringUrl, pageLayoutKey } from "../shared/layout-authoring";
import { effectivePageView, isDeletedPage, readSiteIndex, siteIndexKey, type SiteIndexEntry } from "../shared/layout-store";
import { PAGE_VIEW_SUFFIX, readPageView, type PageView } from "../shared/saved-layouts";
import { detectWhitespaceCandidates, panelRectIsClear } from "./detector";
import { getContentMap, invalidateContentMap } from "./content-map";
import { extractPageContext } from "./context-extractor";
import { PanelInjector, type ManualResizePayload } from "./injector";
import { DetectionObservers } from "./observers";
import { SiteAdapterRegistry } from "./adapters/registry";
import { GoogleSearchAdapter } from "./adapters/google-search-adapter";
import { resolveGoogleSearchTabFromUrl } from "../shared/google-search-tab";
import { GoogleHeal } from "./adapters/google-heal";
import { HealRuntime } from "./heal-runtime";
import { chooseCandidate } from "./repair-model";
import {
  createPanelRectForCandidate,
  decidePlacement,
  deriveSizingModel,
} from "./placement-engine";
import { evaluatePlacementFit } from "./placement-fit";
import { derivePageStyle } from "./page-style";
import {
  buildDomainPresetFromPlacement,
  resolveDomainPlacementPreset,
  upsertDomainPreset,
} from "../shared/domain-placement-presets";
import { isContentBoxAllowed } from "../shared/domain-rules";
import {
  DEFAULT_PREFERENCES,
  FLEX_MIN_PANEL_HEIGHT,
  FLEX_MIN_PANEL_WIDTH,
  HELD_PLACEMENT_MIN_CLEARANCE_PX,
  MIN_CONTENT_CLEARANCE_PX,
  SAFE_VIEWPORT_MARGIN,
} from "../shared/constants";
import { selectRotatingContentType } from "../shared/content-rotation";
import { buildLocalAssistCard } from "../shared/local-content";
import {
  getPagePanelOverride,
  getUserPreferences,
  preferencesFromStoredValue,
  savePagePanelOverride,
  saveUserPreferences,
  STORAGE_KEYS,
} from "../shared/storage";
import { sendTelemetryError, sendTelemetryUsage } from "../shared/telemetry";
import type {
  AssistContentCard,
  ContentType,
  ContentRequestPayload,
  DomainPlacementPreset,
  FallbackMode,
  PageStyleProfile,
  PanelPlacement,
  PanelSidePreference,
  PagePanelOverride,
  PlacementDecision,
  PlacementFit,
  UserPreferences,
  ViewportSnapshot,
  WhitespaceCandidate,
  SiteAdapter,
} from "../shared/types";

declare const __MYSPACE_ACCEPTANCE__: boolean;

const MIN_CYCLE_GAP_MS = 100;

export function isUnsupportedPageSurface(document: Document): boolean {
  if (document.fullscreenElement) {
    return true;
  }

  const view = document.defaultView;
  const viewportWidth = Math.max(1, view?.innerWidth ?? window.innerWidth);
  const viewportHeight = Math.max(1, view?.innerHeight ?? window.innerHeight);
  const viewportArea = viewportWidth * viewportHeight;
  const surfaces = document.querySelectorAll<HTMLElement>(
    "canvas, video, iframe, object, embed",
  );

  return Array.from(surfaces).some((surface) => {
    const style = view?.getComputedStyle(surface);
    if (
      style?.display === "none" ||
      style?.visibility === "hidden" ||
      Number.parseFloat(style?.opacity || "1") === 0
    ) {
      return false;
    }

    const rect = surface.getBoundingClientRect();
    const width = Math.max(
      0,
      Math.min(viewportWidth, rect.right) - Math.max(0, rect.left),
    );
    const height = Math.max(
      0,
      Math.min(viewportHeight, rect.bottom) - Math.max(0, rect.top),
    );
    return width * height >= viewportArea * 0.9;
  });
}

function toAbsolutePlacement(placement: PanelPlacement): PanelPlacement {
  return {
    ...placement,
    panelX: placement.panelX + window.scrollX,
    panelY: placement.panelY + window.scrollY,
  };
}

function panelFromDecision(decision: PlacementDecision): PanelPlacement | null {
  if (
    decision.mode === "hidden" ||
    decision.panelX === null ||
    decision.panelY === null ||
    decision.panelWidth === null ||
    decision.panelHeight === null
  ) {
    return null;
  }

  return {
    id: "primary",
    mode: decision.mode,
    panelX: decision.panelX,
    panelY: decision.panelY,
    panelWidth: decision.panelWidth,
    panelHeight: decision.panelHeight,
  };
}

/**
 * True when a sync-storage change only rewrote domainPlacementPresets to what this runtime
 * already holds, i.e. the echo of its own drag save, which needs no refresh.
 */
function isOwnPresetWrite(change: chrome.storage.StorageChange, prefs: UserPreferences | null): boolean {
  const before = (change.oldValue ?? {}) as Record<string, unknown>;
  const after = (change.newValue ?? {}) as Record<string, unknown>;
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  );
  return (
    changed.length > 0 &&
    changed.every((key) => key === "domainPlacementPresets") &&
    JSON.stringify(after.domainPlacementPresets) === JSON.stringify(prefs?.domainPlacementPresets)
  );
}

function intersectionRatio(a: PanelPlacement, b: PanelPlacement): number {
  const left = Math.max(a.panelX, b.panelX);
  const top = Math.max(a.panelY, b.panelY);
  const right = Math.min(a.panelX + a.panelWidth, b.panelX + b.panelWidth);
  const bottom = Math.min(a.panelY + a.panelHeight, b.panelY + b.panelHeight);

  if (right <= left || bottom <= top) {
    return 0;
  }

  const overlap = (right - left) * (bottom - top);
  const minArea = Math.max(
    1,
    Math.min(a.panelWidth * a.panelHeight, b.panelWidth * b.panelHeight),
  );

  return overlap / minArea;
}

function clampViewportPosition(value: number, size: number, viewportSize: number): number {
  return Math.max(
    SAFE_VIEWPORT_MARGIN,
    Math.min(value, Math.max(SAFE_VIEWPORT_MARGIN, viewportSize - size - SAFE_VIEWPORT_MARGIN)),
  );
}

function isPlacementClearInViewport(
  placement: PanelPlacement,
  clearancePx = HELD_PLACEMENT_MIN_CLEARANCE_PX,
): boolean {
  return panelRectIsClear(
    {
      x: placement.panelX - window.scrollX,
      y: placement.panelY - window.scrollY,
      width: placement.panelWidth,
      height: placement.panelHeight,
    },
    clearancePx,
  );
}

/** The fit verdict only describes the primary box when that box is the one just decided. */
function fitForRenderedPrimary(
  decision: PlacementDecision | null,
  primary: PanelPlacement | undefined,
): PlacementFit | undefined {
  if (!decision?.fit || !primary) {
    return undefined;
  }
  const sameRect =
    Math.round(primary.panelX - window.scrollX) === Math.round(decision.panelX ?? Number.NaN) &&
    Math.round(primary.panelY - window.scrollY) === Math.round(decision.panelY ?? Number.NaN) &&
    primary.panelWidth === decision.panelWidth &&
    primary.panelHeight === decision.panelHeight;
  return sameRect ? decision.fit : undefined;
}

function isPlacementInVisibleViewport(placement: PanelPlacement): boolean {
  const vpY = placement.panelY - window.scrollY;
  const vpX = placement.panelX - window.scrollX;
  return (
    vpY + placement.panelHeight > 0 &&
    vpY < window.innerHeight &&
    vpX + placement.panelWidth > 0 &&
    vpX < window.innerWidth
  );
}

function isPlacementNearCurrentViewport(placement: PanelPlacement): boolean {
  const viewportTop = window.scrollY;
  const viewportBottom = window.scrollY + window.innerHeight;
  const margin = Math.floor(window.innerHeight * 0.4);
  const placementTop = placement.panelY;
  const placementBottom = placement.panelY + placement.panelHeight;

  return (
    placementBottom >= viewportTop - margin &&
    placementTop <= viewportBottom + margin
  );
}

function buildDecisionFromPreset(preset: DomainPlacementPreset): PlacementDecision | null {
  const viewportWidth = Math.max(1, window.innerWidth);
  const viewportHeight = Math.max(1, window.innerHeight);
  const baseWidth = Math.max(
    FLEX_MIN_PANEL_WIDTH,
    Math.round((viewportWidth * preset.panelWidthPercent) / 100),
  );
  const baseHeight = Math.max(
    FLEX_MIN_PANEL_HEIGHT,
    Math.round((viewportHeight * preset.panelHeightPercent) / 100),
  );

  if (
    baseWidth > viewportWidth - SAFE_VIEWPORT_MARGIN * 2 ||
    baseHeight > viewportHeight - SAFE_VIEWPORT_MARGIN * 2
  ) {
    return null;
  }

  const baseX = clampViewportPosition(
    Math.round((viewportWidth * preset.panelXPercent) / 100),
    baseWidth,
    viewportWidth,
  );
  const baseY = clampViewportPosition(
    Math.round((viewportHeight * preset.panelYPercent) / 100),
    baseHeight,
    viewportHeight,
  );

  for (const shrink of [1, 0.94, 0.88]) {
    const width = Math.max(FLEX_MIN_PANEL_WIDTH, Math.round(baseWidth * shrink));
    const height = Math.max(FLEX_MIN_PANEL_HEIGHT, Math.round(baseHeight * shrink));
    const panelX = clampViewportPosition(
      baseX + Math.round((baseWidth - width) / 2),
      width,
      viewportWidth,
    );
    const panelY = clampViewportPosition(
      baseY + Math.round((baseHeight - height) / 2),
      height,
      viewportHeight,
    );

    if (
      panelRectIsClear(
        {
          x: panelX,
          y: panelY,
          width,
          height,
        },
        HELD_PLACEMENT_MIN_CLEARANCE_PX,
      )
    ) {
      return {
        mode: "panel",
        selectedCandidateId: `preset:${preset.hostnamePattern}`,
        panelX,
        panelY,
        panelWidth: width,
        panelHeight: height,
        reasonCode: "SUCCESS",
      };
    }
  }

  return null;
}

function buildViewportSnapshot(): ViewportSnapshot {
  return {
    timestamp: new Date().toISOString(),
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    whitespaceRatio: 0,
    candidateRects: [],
  };
}

type LocalFallbackMode =
  | "calendar"
  | "reminder"
  | "image"
  | "reddit"
  | "google_news"
  | "x_news"
  | "joke"
  | "quote";
const LOCAL_FALLBACK_ORDER: LocalFallbackMode[] = [
  "calendar",
  "reminder",
  "image",
  "reddit",
  "google_news",
  "x_news",
  "joke",
  "quote",
];

function fallbackModesFromPreferences(prefs: UserPreferences | null): FallbackMode[] {
  const enabled = new Set<ContentType>(prefs?.enabledContentTypes ?? ["calendar"]);
  const localModes = LOCAL_FALLBACK_ORDER.filter((mode) => enabled.has(mode));
  return localModes.length > 0 ? localModes : ["none"];
}

function sidePriority(
  candidate: WhitespaceCandidate,
  preference: PanelSidePreference,
): number {
  if (candidate.edgeAffinity === preference) {
    return 2;
  }
  if (candidate.edgeAffinity === "center") {
    return 1;
  }
  return 0;
}

function rankCandidatesForSide(
  candidates: WhitespaceCandidate[],
  preference: PanelSidePreference,
): WhitespaceCandidate[] {
  return [...candidates].sort((a, b) => {
    const sideDelta = sidePriority(b, preference) - sidePriority(a, preference);
    if (sideDelta !== 0) {
      return sideDelta;
    }
    return b.area - a.area || b.finalScore - a.finalScore;
  });
}

type PageSelection = {
  key: string; indexKey: string | null; stored: PageView | null; index: SiteIndexEntry[]; view: PageView | null;
  /** An older build's tombstone: a feed layout was deleted on exactly this page. */
  deleted: boolean;
} | null;
type StartupState = [UserPreferences, PagePanelOverride | null, PageSelection];

async function loadPageSelection(href: string): Promise<PageSelection> {
  if (!authoringUrl(href) || !globalThis.crypto?.subtle || !globalThis.chrome?.storage?.local) return null;
  try {
    const key = await pageLayoutKey(href);
    const domain = normalizeSiteDomain(new URL(href).hostname);
    const indexKey = domain && siteIndexKey(domain);
    const values = await chrome.storage.local.get(indexKey ? [key, key + PAGE_VIEW_SUFFIX, indexKey] : [key, key + PAGE_VIEW_SUFFIX]);
    const stored = readPageView(values[key + PAGE_VIEW_SUFFIX]);
    const index = indexKey ? readSiteIndex(values[indexKey]) : [];
    const deleted = isDeletedPage(values, key);
    return { key, indexKey: indexKey || null, stored, index, view: effectivePageView(stored, index, key, deleted), deleted };
  } catch {
    return null;
  }
}

function loadStartupState(href: string): Promise<StartupState> {
  return Promise.all([getUserPreferences(), getPagePanelOverride(href), loadPageSelection(href)]);
}

/**
 * Starts reading the settings while the page still parses, instead of after DOMContentLoaded.
 * The read is taken when the runtime starts; a setting saved in between, or a URL change, makes
 * it stale, so it is read again then.
 */
/** Self-healing for the built-in Google layout of this page's site; null without extension storage or a site name. */
function createGoogleHeal(): GoogleHeal | null {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return null;
  const domain = normalizeSiteDomain(window.location.hostname);
  if (!domain) return null;
  let version = "0";
  try {
    version = chrome.runtime?.getManifest?.().version ?? "0";
  } catch {
    // An extension context that is going away; the version only scopes a give-up.
  }
  return new GoogleHeal(new HealRuntime(chrome.storage.local, Date.now, version), domain, chooseCandidate);
}

/** On a Google search, starts reading the learned locators at document_start, next to the settings read. */
function prefetchGoogleHeal(): GoogleHeal | null {
  try {
    const url = new URL(window.location.href);
    if (!new GoogleSearchAdapter().matches(url) || resolveGoogleSearchTabFromUrl(url) !== "all") return null;
  } catch {
    return null;
  }
  const heal = createGoogleHeal();
  void heal?.load().catch(() => undefined);
  return heal;
}

function prefetchStartupState(): () => Promise<StartupState> {
  const href = window.location.href;
  const changes = typeof chrome !== "undefined" ? chrome.storage?.onChanged : undefined;
  let stale = false;
  const markStale = (): void => {
    stale = true;
  };
  changes?.addListener(markStale);
  const early = loadStartupState(href);
  // The runtime awaits (and reports) this read; an unused early read must not reject unhandled.
  early.catch(() => undefined);
  return () => {
    changes?.removeListener(markStale);
    return stale || window.location.href !== href ? loadStartupState(window.location.href) : early;
  };
}

export class ContentRuntime {
  private prefs: UserPreferences | null = null;
  private readonly dismissedPlacementIds = new Set<string>();
  private readonly injector = new PanelInjector(
    (payload) => {
      this.handleManualResize(payload);
    },
    (panelId) => {
      this.handleDismissPanel(panelId);
    },
    (payload) => {
      this.handleManualMove(payload.panelId, payload.panelX, payload.panelY);
    },
  );
  private readonly observers = new DetectionObservers((immediate) => this.requestRunCycle(Boolean(immediate)));
  private readonly adapterRegistry = new SiteAdapterRegistry();
  private reportedAdapterSafety = "";
  private reportedAdapterDecline = "";
  private reportedUsageHref = "";
  private started = false;
  private warmupTimers: number[] = [];
  private cycleTimer: number | null = null;
  private cycleRunning = false;
  private cycleQueued = false;
  private lastCycleAt = 0;
  private destroyed = false;
  private preferencesGeneration = 0;
  private stablePlacements: PanelPlacement[] = [];
  private lastRenderedPlacements: PanelPlacement[] = [];
  private pagePanelOverride: PagePanelOverride | null = null;
  private pageStyle: PageStyleProfile | null = null;
  private layoutSelection: PageSelection = null;
  private layoutRoutePending = false;
  private layoutRouteGeneration = 0;
  private lastUrl = typeof window !== "undefined" ? window.location.href : "";
  /** Self-healing of the built-in Google layout, created the first time the Google adapter runs on this page. */
  private googleHeal: GoogleHeal | null = null;

  get stablePrimaryPlacement(): PanelPlacement | null {
    return this.stablePlacements[0] ?? null;
  }

  private contentCard: AssistContentCard | null = null;
  private contentRequestKey = "";
  private failureLogged = false;
  private storageListener:
    | ((
        changes: { [key: string]: chrome.storage.StorageChange },
        areaName: string,
      ) => void)
    | null = null;
  private messageListener:
    | ((
        message: any,
        sender: chrome.runtime.MessageSender,
        sendResponse: (response?: any) => void,
      ) => boolean | void)
    | null = null;
  private visibilityListener: (() => void) | null = null;
  private focusListener: (() => void) | null = null;

  /** `startup` is a settings read already in flight (see `prefetchStartupState`). */
  async start(startup?: Promise<StartupState>, googleHeal?: GoogleHeal | null): Promise<void> {
    if (this.started) {
      return;
    }

    if (window.top !== window.self) {
      return;
    }

    // Google's learned locators: read since document_start when prefetched. The first cycle does not wait for
    // them; a layout applied before they arrive never judges a pending repair (see GoogleHeal.idle).
    this.prepareGoogleHeal(googleHeal);
    const [prefs, override, selection] = await (startup ?? loadStartupState(window.location.href));
    if (this.destroyed) {
      return;
    }
    this.prefs = prefs;
    this.pagePanelOverride = override;
    this.layoutSelection = selection;
    this.started = true;
    watchLayoutEditor(() => {
      if (isLayoutEditorActive()) {
        this.hideForDisabledPage();
      } else {
        this.requestRunCycle(true);
      }
    });

    if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
      this.storageListener = (changes, areaName) => {
        const selected = this.layoutSelection;
        if (areaName === "local" && selected && (changes[selected.key + PAGE_VIEW_SUFFIX] || changes[selected.key] ||
            (selected.indexKey && changes[selected.indexKey])) && !this.layoutRoutePending &&
            window.location.href === this.lastUrl) {
          this.layoutRouteGeneration++;
          const viewChange = changes[selected.key + PAGE_VIEW_SUFFIX];
          const indexChange = selected.indexKey ? changes[selected.indexKey] : undefined;
          const stored = viewChange ? readPageView(viewChange.newValue) : selected.stored;
          const index = indexChange ? readSiteIndex(indexChange.newValue) : selected.index;
          const deleted = changes[selected.key] ? changes[selected.key].newValue === null : selected.deleted;
          this.layoutSelection = {
            ...selected, stored, index, deleted, view: effectivePageView(stored, index, selected.key, deleted),
          };
          if (this.suppressesBundledLayout()) this.adapterRegistry.restoreActive();
          this.requestRunCycle(true);
          return;
        }
        const change = changes[STORAGE_KEYS.USER_PREFERENCES];
        if (areaName !== "sync" || !change || isOwnPresetWrite(change, this.prefs)) {
          return;
        }
        void this.refreshPreferences({ value: change.newValue });
      };
      chrome.storage.onChanged.addListener(this.storageListener);
    }

    if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
      this.messageListener = (message, _sender, sendResponse) => {
        if (message?.type === "MYSPACE_ASSIST_TAB_ACTIVATED") {
          void this.refreshPreferences();
          return false;
        }

        if (message?.type === "MYSPACE_ASSIST_CAPTURE_CURRENT_PLACEMENT") {
          sendResponse({
            ok: true,
            preset: this.captureCurrentDomainPreset(),
          });
          return false;
        }

        return false;
      };
      chrome.runtime.onMessage.addListener(this.messageListener);
    }

    if (typeof document !== "undefined") {
      this.visibilityListener = () => {
        if (!document.hidden && this.cycleQueued) {
          this.cycleQueued = false;
          this.requestRunCycle(true);
        }
      };
      document.addEventListener("visibilitychange", this.visibilityListener);
    }

    if (typeof window !== "undefined") {
      this.focusListener = () => {
        if (this.cycleQueued) {
          this.cycleQueued = false;
          this.requestRunCycle(true);
        }
      };
      window.addEventListener("focus", this.focusListener);
    }

    if (this.shouldDisable()) {
      this.hideForDisabledPage();
      return;
    }

    if (typeof document !== "undefined" && document.readyState === "loading") {
      document.addEventListener(
        "DOMContentLoaded",
        () => {
          this.requestRunCycle(true);
        },
        { once: true },
      );
    }

    // Starts the observers and warmup reruns, since nothing is watched yet. The first cycle runs
    // now: a queued one would let the page paint its native layout first.
    this.runCycleNow();
  }

  private suppressesBundledLayout(): boolean {
    const view = this.layoutSelection?.view;
    return isLayoutEditorActive() || Boolean(view && (view.paused || view.choice === "custom"));
  }

  private hasActiveOrMatchingAdapter(): boolean {
    if (!this.prefs || !this.prefs.enabled || this.suppressesBundledLayout()) {
      return false;
    }
    try {
      const url = new URL(window.location.href);
      const adapter = this.adapterRegistry.findMatchingAdapter(url);
      if (
        adapter &&
        this.adapterRegistry.isAdapterEnabled(
          adapter,
          this.prefs,
          url.hostname,
        )
      ) {
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  private shouldDisable(): boolean {
    if (!this.prefs?.enabled || this.layoutRoutePending || isLayoutEditorActive() ||
        this.layoutSelection?.view?.paused) {
      return true;
    }
    return (
      !this.hasActiveOrMatchingAdapter() &&
      !isContentBoxAllowed(window.location.href, this.prefs)
    );
  }

  /**
   * Restores any Site View and hides the box on a page that must show nothing. With the
   * extension off nothing is watched (a settings change re-enables it); when only the URL
   * rules exclude the page, the URL stays watched so a same-document navigation to a
   * matching URL brings the box back.
   */
  private hideForDisabledPage(): void {
    this.clearWarmupTimers();
    if (this.prefs?.enabled) {
      this.observers.watchUrlOnly();
    } else {
      this.observers.stop();
    }
    if (this.adapterRegistry.getActiveAdapter()) {
      this.adapterRegistry.restoreActive();
    } else {
      try {
        this.adapterRegistry.findMatchingAdapter(new URL(window.location.href))?.restore();
      } catch {
        // Ignore invalid URL.
      }
    }
    this.googleHeal?.abort();
    this.stablePlacements = [];
    this.contentCard = null;
    this.contentRequestKey = "";
    this.renderHidden(this.getDisableReason());
  }

  /** Attaches Google's heal (the prefetched one, else a new one) when this page is a Google search. */
  private prepareGoogleHeal(prefetched?: GoogleHeal | null): void {
    try {
      const url = new URL(window.location.href);
      const adapter = this.adapterRegistry.findMatchingAdapter(url);
      if (adapter instanceof GoogleSearchAdapter && resolveGoogleSearchTabFromUrl(url) === "all") {
        this.attachGoogleHeal(adapter, prefetched ?? createGoogleHeal());
      }
    } catch {
      // Not a page the Google adapter handles.
    }
  }

  /**
   * Gives the Google adapter its learned locators and the heal store. Once they are read the cycle runs again,
   * so a page that needed a learned locator is judged with it.
   */
  private attachGoogleHeal(adapter: GoogleSearchAdapter, heal: GoogleHeal | null = createGoogleHeal()): void {
    if (this.googleHeal || !heal) return;
    this.googleHeal = heal;
    adapter.useHeal(heal);
    void heal.load().then(() => {
      if (!this.destroyed && this.started) this.requestRunCycle(true);
    }, () => undefined);
  }

  private getDisableReason(): "BLOCKED_SITE" | "PERMISSION_DISABLED" {
    return !this.prefs?.enabled ? "PERMISSION_DISABLED" : "BLOCKED_SITE";
  }

  /**
   * `stored` is the new value a storage change carried. It is applied in the same task, so the
   * page never paints between undoing the old layout and applying the new one. Without it the
   * preferences (and this page's panel override) are read again.
   */
  private async refreshPreferences(stored?: { value: unknown }): Promise<void> {
    // Overlapping refreshes must not apply older preferences last, nor revive a destroyed runtime.
    const generation = ++this.preferencesGeneration;
    const selectionGeneration = this.layoutRouteGeneration;
    const href = window.location.href;
    let prefs: UserPreferences;
    let override = this.pagePanelOverride;
    let selection: PageSelection | undefined;
    if (stored) {
      prefs = preferencesFromStoredValue(stored.value);
    } else {
      [prefs, override, selection] = await loadStartupState(href);
    }
    if (generation !== this.preferencesGeneration || this.destroyed) {
      return;
    }
    this.prefs = prefs;
    this.pagePanelOverride = override;
    this.contentRequestKey = "";
    this.updateLayoutRoute();
    if (selection !== undefined && selectionGeneration === this.layoutRouteGeneration && href === this.lastUrl) {
      this.layoutSelection = selection;
    }

    const activeAdapter = this.adapterRegistry.getActiveAdapter();
    let matchingAdapter = activeAdapter;
    if (!matchingAdapter) {
      try {
        matchingAdapter = this.adapterRegistry.findMatchingAdapter(new URL(href));
      } catch {
        matchingAdapter = null;
      }
    }
    if (
      matchingAdapter &&
      (!this.prefs.enabled || this.suppressesBundledLayout() ||
        !this.adapterRegistry.isAdapterEnabled(
          matchingAdapter,
          this.prefs,
          window.location.hostname,
        ))
    ) {
      if (activeAdapter) this.adapterRegistry.restoreActive();
      else matchingAdapter.restore();
    } else if (activeAdapter) {
      activeAdapter.configure?.(this.prefs);
    } else if (matchingAdapter) {
      matchingAdapter.configure?.(this.prefs);
    }

    if (this.shouldDisable()) {
      this.hideForDisabledPage();
      return;
    }

    // Restarting running observers would read scroll geometry right after a restore wrote
    // styles, forcing a full layout of the page for nothing.
    if (!this.observers.isRunning) {
      this.observers.start();
    }
    this.scheduleWarmupReruns();
    this.runCycleNow();
  }

  /**
   * Runs the cycle `requestRunCycle(true)` would schedule in this task instead. A Site View that
   * `configure` just restored is then applied again before the page paints its native layout.
   */
  private runCycleNow(): void {
    this.requestRunCycle(true);
    if (this.cycleTimer !== null) {
      window.clearTimeout(this.cycleTimer);
      this.cycleTimer = null;
      this.runCycle();
    }
  }

  private renderHidden(
    reason: PlacementDecision["reasonCode"],
    candidates: WhitespaceCandidate[] = [],
  ): void {
    this.lastRenderedPlacements = [];
    this.injector.render(
      {
        mode: "hidden",
        selectedCandidateId: null,
        panelX: null,
        panelY: null,
        panelWidth: null,
        panelHeight: null,
        reasonCode: reason,
      },
      {
        showAllWhitespace: Boolean(
          this.prefs?.debugShowAllWhitespace && candidates.length > 0,
        ),
        candidates,
        placements: [],
      },
    );
  }

  private applyPagePanelOverride(placements: PanelPlacement[]): PanelPlacement[] {
    if (!this.pagePanelOverride || placements.length === 0) {
      return placements;
    }

    const primary = placements[0];
    if (!primary || primary.mode !== "panel") {
      return placements;
    }

    const width = Math.max(
      FLEX_MIN_PANEL_WIDTH,
      Math.min(
        this.pagePanelOverride.width,
        window.innerWidth - SAFE_VIEWPORT_MARGIN * 2,
      ),
    );
    const height = Math.max(
      FLEX_MIN_PANEL_HEIGHT,
      Math.min(
        this.pagePanelOverride.height,
        window.innerHeight - SAFE_VIEWPORT_MARGIN * 2,
      ),
    );

    const viewportX = primary.panelX - window.scrollX;
    const viewportY = primary.panelY - window.scrollY;
    const anchorRight = viewportX + primary.panelWidth >= window.innerWidth - 64;
    const anchorBottom = viewportY + primary.panelHeight >= window.innerHeight - 64;

    let nextViewportX = anchorRight
      ? viewportX + primary.panelWidth - width
      : viewportX;
    let nextViewportY = anchorBottom
      ? viewportY + primary.panelHeight - height
      : viewportY;

    nextViewportX = clampViewportPosition(nextViewportX, width, window.innerWidth);
    nextViewportY = clampViewportPosition(nextViewportY, height, window.innerHeight);

    const resizedPrimary: PanelPlacement = {
      ...primary,
      panelX: nextViewportX + window.scrollX,
      panelY: nextViewportY + window.scrollY,
      panelWidth: width,
      panelHeight: height,
    };

    if (!isPlacementClearInViewport(resizedPrimary)) {
      return placements;
    }

    return [resizedPrimary, ...placements.slice(1)];
  }

  private updateLayoutRoute(): void {
    const href = window.location.href;
    if (href === this.lastUrl) return;
    this.lastUrl = href;
    this.failureLogged = false;
    this.reportedAdapterSafety = "";
    this.reportedAdapterDecline = "";
    this.reportedUsageHref = "";
    this.adapterRegistry.restoreActive();
    this.dismissedPlacementIds.clear();
    this.stablePlacements = [];
    this.contentCard = null;
    this.contentRequestKey = "";
    this.reloadPagePanelOverride();
    if (!globalThis.crypto?.subtle || !globalThis.chrome?.storage?.local) return;
    const generation = ++this.layoutRouteGeneration;
    this.layoutSelection = null;
    this.layoutRoutePending = true;
    void loadPageSelection(href).then((selection) => {
      if (this.destroyed || generation !== this.layoutRouteGeneration) return;
      this.layoutSelection = selection;
      this.layoutRoutePending = false;
      this.requestRunCycle(true);
    });
  }

  /** Loads the saved panel size for the current URL after a same-document navigation. */
  private reloadPagePanelOverride(): void {
    const href = window.location.href;
    this.pagePanelOverride = null;
    void getPagePanelOverride(href).then((override) => {
      if (this.destroyed || window.location.href !== href || !override) return;
      this.pagePanelOverride = override;
      this.requestRunCycle();
    }).catch(() => undefined);
  }

  private handleManualResize({ panelId, panelX, panelY, panelWidth: width, panelHeight: height }: ManualResizePayload): void {
    // Like a move, a resize pins the panel: resolveStablePlacements keeps userMoved placements as they are.
    for (const placement of [
      this.stablePlacements.find((p) => p.id === panelId),
      this.lastRenderedPlacements.find((p) => p.id === panelId),
    ]) {
      if (!placement) continue;
      Object.assign(placement, { panelX, panelY, panelWidth: width, panelHeight: height, userMoved: true });
    }
    this.pagePanelOverride = {
      pageKey: window.location.href,
      width,
      height,
      updatedAt: new Date().toISOString(),
    };

    void savePagePanelOverride(window.location.href, {
      width,
      height,
    });
  }

  private handleManualMove(panelId: string, panelX: number, panelY: number): void {
    const placement = this.stablePlacements.find((p) => p.id === panelId);
    if (placement) {
      placement.panelX = panelX;
      placement.panelY = panelY;
      placement.userMoved = true;
    }
    const rendered = this.lastRenderedPlacements.find((p) => p.id === panelId);
    if (rendered) {
      rendered.panelX = panelX;
      rendered.panelY = panelY;
      rendered.userMoved = true;
    }

    if (panelId === "primary" || this.stablePlacements[0]?.id === panelId) {
      const target = placement ?? rendered;
      if (target && target.mode === "panel" && window.location.hostname) {
        const preset = buildDomainPresetFromPlacement(
          window.location.hostname,
          window.location.pathname,
          {
            ...target,
            panelX: panelX - window.scrollX,
            panelY: panelY - window.scrollY,
          },
          window.innerWidth,
          window.innerHeight,
        );
        if (preset) {
          const nextPresets = upsertDomainPreset(
            this.prefs?.domainPlacementPresets ?? [],
            preset,
          );
          if (this.prefs) {
            this.prefs = { ...this.prefs, domainPlacementPresets: nextPresets };
          }
          void saveUserPreferences({ domainPlacementPresets: nextPresets });
        }
      }
    }
  }

  private handleDismissPanel(panelId: string): void {
    this.dismissedPlacementIds.add(panelId);
    this.stablePlacements = this.stablePlacements.filter((p) => p.id !== panelId);
    this.lastRenderedPlacements = this.lastRenderedPlacements.filter((p) => p.id !== panelId);

    if (this.stablePlacements.length === 0) {
      this.renderHidden("SUCCESS");
      return;
    }

    const primary = this.stablePlacements[0];
    this.ensureContentCard(primary);
    this.injector.render(
      {
        mode: "panel",
        selectedCandidateId: primary.id,
        panelX: primary.panelX,
        panelY: primary.panelY,
        panelWidth: primary.panelWidth,
        panelHeight: primary.panelHeight,
        reasonCode: "SUCCESS",
      },
      {
        showAllWhitespace: this.prefs?.debugShowAllWhitespace,
        candidates: [],
        placements: this.stablePlacements,
        content: this.contentCard,
        theme: this.prefs?.panelTheme,
        pageStyle: this.pageStyle,
      },
    );
  }

  private resolveDomainPresetDecision(): PlacementDecision | null {
    if (!this.prefs?.preferDomainPlacementPresets) {
      return null;
    }

    const { preset } = resolveDomainPlacementPreset(
      this.prefs,
      window.location.hostname,
      window.location.pathname,
    );

    if (!preset) {
      return null;
    }

    return buildDecisionFromPreset(preset);
  }

  private captureCurrentDomainPreset(): DomainPlacementPreset | null {
    const primary = this.lastRenderedPlacements[0];
    if (!primary || primary.mode !== "panel" || !isPlacementClearInViewport(primary)) {
      return null;
    }

    const viewportPlacement: PanelPlacement = {
      ...primary,
      panelX: primary.panelX - window.scrollX,
      panelY: primary.panelY - window.scrollY,
    };

    return buildDomainPresetFromPlacement(
      window.location.hostname,
      window.location.pathname,
      viewportPlacement,
      window.innerWidth,
      window.innerHeight,
    );
  }

  private clearWarmupTimers(): void {
    this.warmupTimers.forEach((timer) => {
      window.clearTimeout(timer);
    });
    this.warmupTimers = [];
  }

  private scheduleWarmupReruns(): void {
    this.clearWarmupTimers();

    const delays = [450, 1100, 1900];
    for (const delay of delays) {
      const timer = window.setTimeout(() => {
        if (!this.started || this.destroyed) {
          return;
        }
        this.requestRunCycle();
      }, delay);
      this.warmupTimers.push(timer);
    }
  }

  private contentRequestPayload(
    primaryPlacement: PanelPlacement,
  ): ContentRequestPayload {
    const localModes = fallbackModesFromPreferences(this.prefs);
    const enabledTypes = this.prefs?.enabledContentTypes ?? ["calendar"];
    const selectedContentType = selectRotatingContentType(enabledTypes, new Date());
    const fallbackMode: FallbackMode = localModes.includes(selectedContentType)
      ? selectedContentType
      : localModes[0] ?? "calendar";

    return {
      requestId:
        globalThis.crypto?.randomUUID?.() ??
        `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      pageContext: extractPageContext(window.location, document),
      placement: {
        mode: primaryPlacement.mode,
        width: Math.round(primaryPlacement.panelWidth),
        height: Math.round(primaryPlacement.panelHeight),
      },
      preferences: {
        fallbackMode,
        selectedContentType,
        enabledContentTypes: [...enabledTypes],
      },
    };
  }

  private contentKey(payload: ContentRequestPayload): string {
    return JSON.stringify({
      pageContext: payload.pageContext,
      placement: payload.placement,
      preferences: payload.preferences,
    });
  }

  private requestFallbackCard(
    payload: ContentRequestPayload,
  ): AssistContentCard {
    return buildLocalAssistCard({
      pageTitle:
        payload.pageContext.titleTokens.join(" ") || payload.pageContext.domain,
      query: payload.pageContext.queryTokens.join(" "),
      fallbackMode: payload.preferences.fallbackMode,
    });
  }

  private ensureContentCard(primaryPlacement: PanelPlacement): void {
    if (!this.prefs) {
      return;
    }

    const payload = this.contentRequestPayload(primaryPlacement);
    const key = this.contentKey(payload);

    if (key === this.contentRequestKey && this.contentCard) {
      return;
    }

    this.contentRequestKey = key;
    // Content boxes show local cards only; external providers are parked (see git history).
    this.contentCard = this.requestFallbackCard(payload);
  }

  /** Tells the background script when an adapter latched or hit an actionable incompatibility. */
  private reportAdapterSafety(adapter: SiteAdapter): void {
    const status = adapter.safetyStatus?.();
    if (!status) return;
    const terminal = status.state === "disabled" || status.state === "restoration-incomplete";
    const signature = terminal ? `${status.state}:${status.reason ?? ""}` : "";
    if (signature !== this.reportedAdapterSafety) {
      this.reportedAdapterSafety = signature;
      if (terminal) {
        if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
          try {
            // State name and reason code only: no page content leaves the tab.
            void Promise.resolve(chrome.runtime.sendMessage({
              type: "MYSPACE_ASSIST_ADAPTER_SAFETY",
              state: status.state,
              reason: status.reason,
            })).catch(() => {});
          } catch {
            // The extension context can be invalidated while the page is still open.
          }
        }
        sendTelemetryError({
          category: "adapter_safety",
          component: adapter.id === "google-search-ai-overview" ? "google_search_adapter" : "site_adapter",
          adapterId: adapter.id,
          state: status.state,
          reason: status.reason,
          hostname: window.location.hostname,
          viewportWidth: window.innerWidth,
        });
      }
    }

    if (status.state === "declined" && this.isReportableDecline(status.reason)) {
      const declineSignature = `${window.location.href}|${status.reason ?? ""}`;
      if (declineSignature !== this.reportedAdapterDecline) {
        this.reportedAdapterDecline = declineSignature;
        sendTelemetryError({
          category: "adapter_declined",
          component: adapter.id === "google-search-ai-overview" ? "google_search_adapter" : "site_adapter",
          adapterId: adapter.id,
          state: status.state,
          reason: status.reason,
          hostname: window.location.hostname,
          viewportWidth: window.innerWidth,
        });
      }
    }
  }

  private isReportableDecline(reason: string | null): boolean {
    if (!reason) return false;
    if (
      reason === "BASELINE_DRIFT" ||
      reason === "AMBIGUOUS_AI_COMPONENT" ||
      reason === "INSUFFICIENT_LAYOUT_SPACE" ||
      reason === "WAIT_EXPIRED" ||
      reason === "EVALUATION_LIMIT" ||
      reason === "REPLAN_LIMIT"
    ) {
      return true;
    }
    if (reason === "UNSUPPORTED_SURFACE") {
      try {
        const url = new URL(window.location.href);
        const isLtr = document.documentElement.dir !== "rtl";
        return url.pathname === "/search" && resolveGoogleSearchTabFromUrl(url) !== null && isLtr && window.innerWidth >= 1000;
      } catch {
        return false;
      }
    }
    return false;
  }

  private requestRunCycle(immediate = false): void {
    if (!this.started || this.destroyed || !this.prefs) {
      return;
    }

    this.updateLayoutRoute();
    if (this.shouldDisable()) {
      this.hideForDisabledPage();
      return;
    }

    if (!this.observers.isRunning) {
      // Only the URL was watched while the page was disabled; it qualifies again.
      this.observers.start();
      this.scheduleWarmupReruns();
    }

    if (document.hidden) {
      this.cycleQueued = true;
      return;
    }

    if (this.cycleRunning) {
      this.cycleQueued = true;
      return;
    }

    if (this.cycleTimer !== null) {
      if (!immediate) {
        this.cycleQueued = true;
        return;
      }
      window.clearTimeout(this.cycleTimer);
      this.cycleTimer = null;
    }

    const sinceLastCycle = Date.now() - this.lastCycleAt;
    const delay = immediate ? 0 : Math.max(0, MIN_CYCLE_GAP_MS - sinceLastCycle);

    this.cycleTimer = window.setTimeout(() => {
      this.cycleTimer = null;
      this.runCycle();
    }, delay);
  }

  private buildPlacements(
    decision: PlacementDecision,
    snapshot: ViewportSnapshot,
    candidates: WhitespaceCandidate[],
  ): PanelPlacement[] {
    const primary = panelFromDecision(decision);

    if (!primary) {
      return [];
    }

    if (decision.mode !== "panel") {
      return [toAbsolutePlacement(primary)];
    }

    const maxBoxes = Math.max(1, Math.min(5, this.prefs?.maxAssistBoxes ?? 1));
    // When hero-companion strategy placed a box beside a focal element, strictly keep to single-flank to avoid lattice crowding
    if (maxBoxes === 1 || decision.strategyId === "hero-companion") {
      return [toAbsolutePlacement(primary)];
    }

    const sidePreference = this.prefs?.panelSidePreference ?? "right";
    const sizingModel = deriveSizingModel(this.prefs ?? DEFAULT_PREFERENCES);

    const viewportPlacements: PanelPlacement[] = [primary];
    const selectedIds = new Set<string>();
    if (decision.selectedCandidateId) {
      selectedIds.add(decision.selectedCandidateId);
    }

    const rankedCandidates = rankCandidatesForSide(
      candidates.filter((candidate) => !selectedIds.has(candidate.id)),
      sidePreference,
    );

    for (const candidate of rankedCandidates) {
      if (viewportPlacements.length >= maxBoxes) {
        break;
      }

      const rect = createPanelRectForCandidate(
        candidate,
        snapshot,
        FLEX_MIN_PANEL_WIDTH,
        FLEX_MIN_PANEL_HEIGHT,
        sizingModel,
        snapshot.dominantCard,
      );

      if (!rect) {
        continue;
      }

      const fit = evaluatePlacementFit(
        { x: rect.panelX, y: rect.panelY, width: rect.panelWidth, height: rect.panelHeight },
        rect.clearancePx,
        snapshot.pageStyle,
      );
      if (!fit.ok) {
        continue;
      }

      const candidatePlacement: PanelPlacement = {
        id: `panel-${viewportPlacements.length + 1}`,
        mode: "panel",
        panelX: rect.panelX,
        panelY: rect.panelY,
        panelWidth: rect.panelWidth,
        panelHeight: rect.panelHeight,
      };

      const overlapsExisting = viewportPlacements.some(
        (placement) => intersectionRatio(placement, candidatePlacement) >= 0.2,
      );

      if (overlapsExisting) {
        continue;
      }

      viewportPlacements.push(candidatePlacement);
      selectedIds.add(candidate.id);
    }

    return viewportPlacements.map((placement) => toAbsolutePlacement(placement));
  }

  private runCycle(): void {
    if (!this.prefs || this.destroyed) {
      return;
    }

    this.updateLayoutRoute();
    if (this.shouldDisable()) {
      this.hideForDisabledPage();
      return;
    }

    if (this.cycleRunning) {
      this.cycleQueued = true;
      return;
    }

    this.cycleRunning = true;
    this.lastCycleAt = Date.now();
    this.cycleQueued = false;

    try {
      if (isUnsupportedPageSurface(document)) {
        this.stablePlacements = [];
        this.renderHidden("NO_SPACE");
        return;
      }

      // 1. Certified Site Adapter probe and transform (CAP-8, CAP-10)
      const matchingAdapter = this.adapterRegistry.findMatchingAdapter(
        new URL(window.location.href),
      );
      if (matchingAdapter) {
        const isEnabled = !this.suppressesBundledLayout() && this.adapterRegistry.isAdapterEnabled(
          matchingAdapter,
          this.prefs,
          window.location.hostname,
        );
        if (isEnabled) {
          if (matchingAdapter instanceof GoogleSearchAdapter) {
            try {
              if (resolveGoogleSearchTabFromUrl(new URL(window.location.href)) === "all") {
                this.attachGoogleHeal(matchingAdapter);
              }
            } catch {
              // Ignore invalid URL.
            }
          }
          matchingAdapter.configure?.(this.prefs);
          matchingAdapter.setInvalidationHandler?.(() => this.requestRunCycle());
          this.adapterRegistry.setActiveAdapter(matchingAdapter);

          let probe = matchingAdapter.probe(document);
          if (probe.status !== "eligible" && matchingAdapter.isTransformed()) {
            // A planned restore. When the applied plan stopped holding, evaluate once more now
            // so a new plan replaces it without a native frame in between.
            this.adapterRegistry.restoreActive();
            this.adapterRegistry.setActiveAdapter(matchingAdapter);
            if (probe.reason === "target-invalidated") {
              probe = matchingAdapter.probe(document);
            }
          }
          if (probe.status === "eligible") {
            if (matchingAdapter.isTransformed()) {
              matchingAdapter.amend?.(document);
            }
            if (matchingAdapter.isTransformed() || matchingAdapter.apply(document, probe)) {
              if (this.reportedUsageHref !== window.location.href) {
                this.reportedUsageHref = window.location.href;
                sendTelemetryUsage({
                  kind: matchingAdapter.id === "google-search-ai-overview" ? "google" : "adapter",
                  component: matchingAdapter.id === "google-search-ai-overview"
                    ? "google_search_adapter"
                    : "site_adapter",
                  adapterId: matchingAdapter.id,
                  hostname: window.location.hostname,
                });
              }
              this.reportAdapterSafety(matchingAdapter);
              this.stablePlacements = [];
              this.renderHidden("SUCCESS");
              return;
            }
          }
          this.reportAdapterSafety(matchingAdapter);
        } else {
          this.adapterRegistry.restoreActive();
          this.googleHeal?.abort();
        }

        // On routes explicitly owned by a certified adapter (e.g. Google Search),
        // do not fall back to generic whitespace panel injection (site-adapters.md).
        if (matchingAdapter.id === "google-search-ai-overview") {
          this.stablePlacements = [];
          this.renderHidden("NO_SPACE");
          return;
        }
      } else {
        this.adapterRegistry.restoreActive();
      }

      if (!isContentBoxAllowed(window.location.href, this.prefs)) {
        this.stablePlacements = [];
        this.contentCard = null;
        this.contentRequestKey = "";
        this.renderHidden("BLOCKED_SITE");
        return;
      }

      if (!document.body) {
        return;
      }

      // Every check in this cycle reads one fresh inventory of the page's content.
      invalidateContentMap();

      let decision: PlacementDecision | null = null;
      let candidates: WhitespaceCandidate[] = [];
      let stablePlacements: PanelPlacement[] = [];
      let pageStyle: PageStyleProfile | null = null;

      const presetDecision = this.resolveDomainPresetDecision();
      if (presetDecision) {
        const presetPlacements = this.applyPagePanelOverride(
          this.buildPlacements(presetDecision, buildViewportSnapshot(), []),
        );
        const resolvedPresetPlacements = this.resolveStablePlacements(
          presetDecision,
          presetPlacements,
        );
        if (resolvedPresetPlacements.length > 0) {
          decision = presetDecision;
          stablePlacements = resolvedPresetPlacements;
        }
      }

      if (!decision) {
        if (!document.body) {
          return;
        }
        if (__MYSPACE_ACCEPTANCE__) {
          const currentCount = Number(
            document.documentElement.dataset.myspaceDetectorInvocations ?? "0",
          );
          document.documentElement.dataset.myspaceDetectorInvocations = String(
            currentCount + 1,
          );
        }
        const result = detectWhitespaceCandidates(this.prefs);
        candidates = result.candidates;
        pageStyle = result.snapshot.pageStyle ?? null;
        decision = decidePlacement(result.snapshot, candidates, this.prefs);
        const placements = this.applyPagePanelOverride(
          this.buildPlacements(decision, result.snapshot, candidates),
        );
        stablePlacements = this.resolveStablePlacements(decision, placements);
      }

      if (stablePlacements.length === 0) {
        this.renderHidden(
          decision?.reasonCode === "LOW_CONFIDENCE" ? "LOW_CONFIDENCE" : "NO_SPACE",
          candidates,
        );
        return;
      }

      this.pageStyle = pageStyle ?? derivePageStyle(getContentMap());

      const activePlacement =
        stablePlacements.find((p) => isPlacementInVisibleViewport(p)) ??
        stablePlacements[0];

      if (!activePlacement || !isPlacementClearInViewport(activePlacement)) {
        this.stablePlacements = [];
        this.renderHidden("NO_SPACE", candidates);
        return;
      }

      this.ensureContentCard(activePlacement);
      if (!this.contentCard) {
        this.renderHidden("NO_SPACE", candidates);
        return;
      }

      const finalPlacements = stablePlacements.filter((placement) =>
        isPlacementClearInViewport(placement),
      );

      if (finalPlacements.length === 0) {
        this.renderHidden("NO_SPACE", candidates);
        return;
      }

      this.lastRenderedPlacements = finalPlacements;
      if (decision && decision.mode === "hidden" && finalPlacements.length > 0) {
        decision = {
          mode: "panel",
          selectedCandidateId: activePlacement.id,
          panelX: activePlacement.panelX - window.scrollX,
          panelY: activePlacement.panelY - window.scrollY,
          panelWidth: activePlacement.panelWidth,
          panelHeight: activePlacement.panelHeight,
          reasonCode: "SUCCESS",
        };
      }
      this.injector.render(decision, {
        showAllWhitespace: this.prefs.debugShowAllWhitespace,
        candidates,
        placements: finalPlacements,
        content: this.contentCard,
        theme: this.prefs.panelTheme,
        pageStyle: this.pageStyle,
        fit: fitForRenderedPrimary(decision, finalPlacements[0]),
      });
    } catch (error) {
      this.lastRenderedPlacements = [];
      this.stablePlacements = [];
      this.injector.destroy();
      if (!this.failureLogged) {
        console.warn("[myspace-assistant] detection cycle failed", error);
        this.failureLogged = true;
      }
    } finally {
      this.cycleRunning = false;
      if (this.cycleQueued && !this.destroyed) {
        this.requestRunCycle();
      }
    }
  }

  /**
   * Re-sync after the page is restored from the back/forward cache. Content scripts are not
   * re-injected on a bfcache restore, and settings may have changed while the page was frozen.
   */
  resume(): void {
    if (!this.started || this.destroyed) {
      return;
    }
    void this.refreshPreferences();
  }

  destroy(): void {
    this.destroyed = true;
    watchLayoutEditor(undefined);
    this.clearWarmupTimers();
    if (this.cycleTimer !== null) {
      window.clearTimeout(this.cycleTimer);
      this.cycleTimer = null;
    }
    if (this.storageListener && typeof chrome !== "undefined" && chrome.storage?.onChanged) {
      chrome.storage.onChanged.removeListener(this.storageListener);
      this.storageListener = null;
    }
    if (this.messageListener && typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.removeListener(this.messageListener);
      this.messageListener = null;
    }
    if (this.visibilityListener && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.visibilityListener);
      this.visibilityListener = null;
    }
    if (this.focusListener && typeof window !== "undefined") {
      window.removeEventListener("focus", this.focusListener);
      this.focusListener = null;
    }
    this.observers.stop();
    this.injector.destroy();
    this.adapterRegistry.restoreActive();
    this.stablePlacements = [];
    this.dismissedPlacementIds.clear();
  }

  private resolveStablePlacements(
    decision: PlacementDecision,
    nextPlacements: PanelPlacement[],
  ): PanelPlacement[] {
    const maxBoxes = Math.max(1, Math.min(5, this.prefs?.maxAssistBoxes ?? 1));

    // 1. Invalidate any existing placements that were dismissed or are currently obstructed
    this.stablePlacements = this.stablePlacements.filter(
      (placement) =>
        !this.dismissedPlacementIds.has(placement.id) &&
        isPlacementClearInViewport(placement),
    );
    nextPlacements = nextPlacements.filter(
      (placement) => !this.dismissedPlacementIds.has(placement.id),
    );

    if (nextPlacements.length === 0) {
      return this.stablePlacements;
    }

    if (decision.mode !== "panel") {
      // Once placed, consider panels as part of the page: do not collapse them into compact mode on micro-moves
      if (this.stablePlacements.length > 0) {
        return this.stablePlacements;
      }
      this.stablePlacements = nextPlacements;
      return nextPlacements;
    }

    const currentPrimary = nextPlacements[0];
    if (!currentPrimary) {
      return this.stablePlacements;
    }

    // 2. Initialize if we have no existing stable placements
    if (this.stablePlacements.length === 0) {
      if (!isPlacementClearInViewport(currentPrimary)) {
        return [];
      }
      const initialPlacements = nextPlacements
        .filter((p) => isPlacementClearInViewport(p))
        .slice(0, maxBoxes);
      this.stablePlacements = initialPlacements;
      return initialPlacements;
    }

    // 3. Check for existing placements in or near the current viewport
    const nearPlacements = this.stablePlacements.filter((p) =>
      isPlacementNearCurrentViewport(p),
    );

    if (nearPlacements.length > 0) {
      // Existing placement(s) in this section: preserve document anchor, resist jitter on micro page moves
      const adaptedPlacements: PanelPlacement[] = [];

      for (const existing of this.stablePlacements) {
        if (!isPlacementNearCurrentViewport(existing)) {
          adaptedPlacements.push(existing);
          continue;
        }

        if (existing.userMoved) {
          adaptedPlacements.push(existing);
          continue;
        }

        const existingViewportX = existing.panelX - window.scrollX;
        const existingSide =
          existingViewportX > window.innerWidth * 0.5
            ? "right"
            : existingViewportX + existing.panelWidth < window.innerWidth * 0.5
              ? "left"
              : "center";

        const matchingCandidate = nextPlacements.find((candidate) => {
          const candidateSide =
            candidate.panelX - window.scrollX > window.innerWidth * 0.5
              ? "right"
              : candidate.panelX - window.scrollX + candidate.panelWidth < window.innerWidth * 0.5
                ? "left"
                : "center";
          return candidateSide === existingSide;
        }) ?? nextPlacements[0];

        if (matchingCandidate) {
          const widthDelta = Math.abs(existing.panelWidth - matchingCandidate.panelWidth);
          const heightDelta = Math.abs(existing.panelHeight - matchingCandidate.panelHeight);
          const xDelta = Math.abs(existing.panelX - matchingCandidate.panelX);

          // Once placed, consider that as part of the page: do not change on micro page moves (< 32px)
          if (widthDelta < 32 && heightDelta < 32 && xDelta < 32) {
            adaptedPlacements.push(existing);
          } else {
            const adapted: PanelPlacement = {
              ...existing,
              panelX: matchingCandidate.panelX,
              panelWidth: matchingCandidate.panelWidth,
              panelHeight: matchingCandidate.panelHeight,
              // panelY stays strictly locked to the initial static document anchor
              panelY: existing.panelY,
            };

            if (isPlacementClearInViewport(adapted, MIN_CONTENT_CLEARANCE_PX)) {
              adaptedPlacements.push(adapted);
            } else {
              adaptedPlacements.push(existing);
            }
          }
        } else {
          adaptedPlacements.push(existing);
        }
      }

      this.stablePlacements = adaptedPlacements;

      // As page moves and new whitespace becomes available, add new boxes below up to maxBoxes
      if (this.stablePlacements.length < maxBoxes) {
        for (const candidate of nextPlacements) {
          if (this.stablePlacements.length >= maxBoxes) {
            break;
          }
          if (!isPlacementClearInViewport(candidate)) {
            continue;
          }
          const overlaps = this.stablePlacements.some(
            (p) =>
              intersectionRatio(p, candidate) >= 0.1 ||
              Math.abs(p.panelY - candidate.panelY) < 100,
          );
          if (overlaps) {
            continue;
          }
          const id = `panel-section-${Math.round(candidate.panelY)}`;
          this.stablePlacements.push({
            ...candidate,
            id,
          });
        }
      }

      return this.stablePlacements;
    }

    // 4. No existing placement near current viewport (User scrolled into a new section!)
    if (!isPlacementClearInViewport(currentPrimary)) {
      return this.stablePlacements;
    }

    if (this.stablePlacements.length < maxBoxes) {
      for (const candidate of nextPlacements) {
        if (this.stablePlacements.length >= maxBoxes) {
          break;
        }
        if (!isPlacementClearInViewport(candidate)) {
          continue;
        }
        const overlaps = this.stablePlacements.some(
          (p) => intersectionRatio(p, candidate) >= 0.2,
        );
        if (overlaps) {
          continue;
        }
        const hasPrimary = this.stablePlacements.some((p) => p.id === "primary");
        const id = hasPrimary
          ? `panel-section-${Math.round(candidate.panelY)}`
          : "primary";
        this.stablePlacements.push({
          ...candidate,
          id,
        });
      }
      return this.stablePlacements;
    }

    // 5. At capacity: recycle the furthest off-screen placement
    const currentMid = window.scrollY + window.innerHeight / 2;
    let furthestIndex = -1;
    let maxDistance = 0;

    for (let i = 0; i < this.stablePlacements.length; i++) {
      const p = this.stablePlacements[i];
      const dist = Math.abs(p.panelY + p.panelHeight / 2 - currentMid);
      if (dist > maxDistance) {
        maxDistance = dist;
        furthestIndex = i;
      }
    }

    const recycleThreshold =
      maxBoxes === 1
        ? window.innerHeight * 1.0
        : window.innerHeight * 1.8;

    if (furthestIndex !== -1 && maxDistance >= recycleThreshold) {
      const recycledId = this.stablePlacements[furthestIndex].id;
      this.stablePlacements[furthestIndex] = {
        ...currentPrimary,
        id: recycledId,
      };
    }

    return this.stablePlacements;
  }
}

/**
 * Ties the runtime to the page lifecycle. Leaving a page (e.g. submitting "Ask anything" into
 * Google AI Mode) usually puts it in the back/forward cache, and pressing Back restores that same
 * document without re-running content scripts. So the runtime is only destroyed when the page is
 * really discarded, and is resumed on a bfcache restore.
 */
export function installPageLifecycle(
  runtime: Pick<ContentRuntime, "destroy" | "resume">,
  target: Window = window,
): void {
  target.addEventListener("pagehide", (event) => {
    if (!(event as PageTransitionEvent).persisted) {
      runtime.destroy();
    }
  });
  target.addEventListener("pageshow", (event) => {
    if ((event as PageTransitionEvent).persisted) {
      runtime.resume();
    }
  });
}

function bootstrap(startup?: () => Promise<StartupState>, googleHeal?: GoogleHeal | null): void {
  const runtime = new ContentRuntime();
  void runtime.start(startup?.(), googleHeal);
  installPageLifecycle(runtime);
}

if (document.readyState === "loading") {
  // Settings are read while the page parses, so the first cycle can run at DOMContentLoaded.
  const top = window.top === window.self;
  const startup = top ? prefetchStartupState() : undefined;
  const googleHeal = top ? prefetchGoogleHeal() : null;
  document.addEventListener("DOMContentLoaded", () => bootstrap(startup, googleHeal), { once: true });
} else {
  bootstrap();
}
