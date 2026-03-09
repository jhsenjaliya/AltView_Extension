import { initGoogleReorganizer } from "./google-reorganizer";
import { detectWhitespaceCandidates, panelRectIsClear } from "./detector";
import { PanelInjector } from "./injector";
import { DetectionObservers } from "./observers";
import { AutoLearnTimer } from "./auto-learn";
import { PlacementGate } from "./placement-gate";
import {
  createPanelRectForCandidate,
  decidePlacement,
  deriveSizingModel,
} from "./placement-engine";
import {
  buildDomainPresetFromPlacement,
  resolveDomainPlacementPreset,
} from "../shared/domain-placement-presets";
import { isDomainBlocked } from "../shared/domain-rules";
import {
  DEFAULT_CLOSE_SNOOZE_MINUTES,
  DEFAULT_PREFERENCES,
  FLEX_MIN_PANEL_HEIGHT,
  FLEX_MIN_PANEL_WIDTH,
  SAFE_VIEWPORT_MARGIN,
} from "../shared/constants";
import { selectRotatingContentType } from "../shared/content-rotation";
import { buildLocalAssistCard } from "../shared/local-content";
import { extractPageContext, sanitizeForProvider } from "./context-extractor";
import {
  getDomainRememberedLayout,
  getPageCloseSnooze,
  getPagePanelLayout,
  getPagePanelOverride,
  getUserPreferences,
  migratePagePanelOverrides,
  normalizePageKey,
  saveDomainRememberedLayout,
  savePageCloseSnooze,
  savePagePanelLayout,
  savePagePanelOverride,
  STORAGE_KEYS,
} from "../shared/storage";
import { checkLayoutCompatibility, resolveLayoutRect } from "./manual-layout";
import type { DragResult } from "./panel-drag";
import type {
  AdCreative,
  AdRequestPayload,
  AdResponsePayload,
  PageAdContext,
} from "../shared/ad-types";
import { AdCarouselController } from "./ad-carousel";
import { extractPageAdContext } from "../shared/ai-context";
import type {
  AssistContentCard,
  ContentSourceMode,
  ContentType,
  ContentRequestPayload,
  ContentResponsePayload,
  DomainPlacementPreset,
  DomainRememberedLayout,
  FallbackMode,
  PagePanelLayout,
  PanelPlacement,
  PanelSidePreference,
  PagePanelOverride,
  PlacementDecision,
  UserPreferences,
  ViewportSnapshot,
  WhitespaceCandidate,
} from "../shared/types";

interface ContentApiMessageResponse {
  ok: boolean;
  response?: ContentResponsePayload;
  error?: string;
}

const MIN_CYCLE_GAP_MS = 140;

function readQueryFromUrl(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    return (params.get("q") ?? params.get("query") ?? "").trim();
  } catch {
    return "";
  }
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

function isPlacementClearInViewport(placement: PanelPlacement): boolean {
  return panelRectIsClear({
    x: placement.panelX - window.scrollX,
    y: placement.panelY - window.scrollY,
    width: placement.panelWidth,
    height: placement.panelHeight,
  });
}

function isLikelySideRailPlacement(placement: PanelPlacement): boolean {
  const viewportX = placement.panelX - window.scrollX;
  const nearLeft = viewportX <= 88;
  const nearRight = viewportX + placement.panelWidth >= window.innerWidth - 88;
  const tallEnough = placement.panelHeight >= Math.floor(window.innerHeight * 0.72);

  return tallEnough && (nearLeft || nearRight);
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
      panelRectIsClear({
        x: panelX,
        y: panelY,
        width,
        height,
      })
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
  | "weather"
  | "latest_news"
  | "joke"
  | "quote"
  | "photo_day"
  | "market"
  | "history"
  | "ads";
const LOCAL_FALLBACK_ORDER: LocalFallbackMode[] = [
  "calendar",
  "reminder",
  "image",
  "reddit",
  "google_news",
  "x_news",
  "weather",
  "latest_news",
  "joke",
  "quote",
  "photo_day",
  "market",
  "history",
  "ads",
];

function fallbackModesFromPreferences(prefs: UserPreferences | null): FallbackMode[] {
  const enabled = new Set<ContentType>(prefs?.enabledContentTypes ?? ["calendar"]);
  const localModes = LOCAL_FALLBACK_ORDER.filter((mode) => enabled.has(mode));
  return localModes.length > 0 ? localModes : ["none"];
}

function hashString(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

function pickFallbackMode(url: string, modes: FallbackMode[]): FallbackMode {
  if (modes.length === 0) {
    return "none";
  }
  if (modes.length === 1) {
    return modes[0];
  }
  return modes[hashString(url) % modes.length];
}

function isAsyncBackedContentType(contentType: ContentType): boolean {
  return (
    contentType === "weather" ||
    contentType === "latest_news" ||
    contentType === "joke" ||
    contentType === "quote" ||
    contentType === "photo_day" ||
    contentType === "market" ||
    contentType === "history" ||
    contentType === "ads" ||
    contentType === "remote"
  );
}

function deriveContentSource(
  prefs: UserPreferences | null,
  localModes: FallbackMode[],
): ContentSourceMode {
  const enabled = new Set<ContentType>(prefs?.enabledContentTypes ?? ["calendar"]);
  const hasRemote = enabled.has("remote");
  const hasLocal = localModes.some((mode) => mode !== "none");

  if (hasRemote && hasLocal) {
    return "hybrid";
  }
  if (hasRemote) {
    return "remote";
  }
  return "local";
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

class ContentRuntime {
  private prefs: UserPreferences | null = null;
  private readonly injector = new PanelInjector({
    onManualResize: (payload) => {
      this.handleManualResize(payload.panelWidth, payload.panelHeight);
    },
    onDragEnd: (result: DragResult) => {
      this.handleDragEnd(result);
    },
    onClose: () => {
      this.handleClose();
    },
    onFloatToggle: (floatEnabled: boolean) => {
      this.handleFloatToggle(floatEnabled);
    },
  });
  private readonly observers = new DetectionObservers(
    () => this.requestRunCycle(),
    undefined,
    () => {
      this.placementGate?.resetForSpaNavigation();
      this.handlePathnameChange();
    },
  );
  private placementGate: PlacementGate | null = null;
  private started = false;
  private cycleTimer: number | null = null;
  private cycleRunning = false;
  private cycleQueued = false;
  private lastCycleAt = 0;
  private destroyed = false;
  private stablePrimaryPlacement: PanelPlacement | null = null;
  private stableAnchorScrollX = 0;
  private stableAnchorScrollY = 0;
  private isHoldingStable = false;
  private lastRenderedPlacements: PanelPlacement[] = [];
  private pagePanelOverride: PagePanelOverride | null = null;
  private pagePanelLayout: PagePanelLayout | null = null;
  private lastPathname: string = "";

  private autoLearnTimer: AutoLearnTimer | null = null;
  private closeSnoozedUntil = 0;

  private contentCard: AssistContentCard | null = null;
  private contentRequestKey = "";
  private contentRequestInFlight = false;

  private adCarousel: AdCarouselController | null = null;
  private adCreatives: AdCreative[] = [];
  private adContextCache: PageAdContext | null = null;

  async start(): Promise<void> {
    if (this.started) {
      return;
    }

    if (window.top !== window.self) {
      return;
    }

    this.prefs = await getUserPreferences();
    this.pagePanelOverride = await getPagePanelOverride(window.location.href);
    this.pagePanelLayout = await getPagePanelLayout(window.location.href);
    this.lastPathname = window.location.pathname;
    await migratePagePanelOverrides();
    this.started = true;

    if (this.shouldDisable()) {
      this.renderHidden(this.getDisableReason());
      return;
    }

    this.placementGate = new PlacementGate();
    await this.placementGate.waitForReady();

    this.initAutoLearn();
    this.loadCloseSnoozeFromStorage();
    this.requestRunCycle(true);
    this.observers.start();

    if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== "sync" || !changes[STORAGE_KEYS.USER_PREFERENCES]) {
          return;
        }
        void this.refreshPreferences();
      });
    }

    if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (message?.type === "MYSPACE_ASSIST_TAB_ACTIVATED") {
          this.requestRunCycle();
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
      });
    }
  }

  private shouldDisable(): boolean {
    if (!this.prefs || !this.prefs.enabled) {
      return true;
    }

    return isDomainBlocked(window.location.hostname, this.prefs);
  }

  private getDisableReason(): "BLOCKED_SITE" | "PERMISSION_DISABLED" {
    if (!this.prefs || !this.prefs.enabled) {
      return "PERMISSION_DISABLED";
    }

    return "BLOCKED_SITE";
  }

  private async refreshPreferences(): Promise<void> {
    const wasDisabled = this.shouldDisable();
    this.prefs = await getUserPreferences();
    this.pagePanelOverride = await getPagePanelOverride(window.location.href);
    this.pagePanelLayout = await getPagePanelLayout(window.location.href);
    this.contentRequestKey = "";

    this.adCarousel?.destroy();
    this.adCarousel = null;
    this.adCreatives = [];
    this.adContextCache = null;

    // Reset snooze when extension is re-enabled
    if (wasDisabled && !this.shouldDisable()) {
      this.closeSnoozedUntil = 0;
    }

    if (this.shouldDisable()) {
      this.renderHidden(this.getDisableReason());
      return;
    }

    this.requestRunCycle(true);
  }

  private renderHidden(reason: "BLOCKED_SITE" | "PERMISSION_DISABLED"): void {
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
        showAllWhitespace: false,
        candidates: [],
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

  private handleManualResize(width: number, height: number): void {
    this.autoLearnTimer?.cancel();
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

    // Also save as full PagePanelLayout if we have position info
    const primary = this.lastRenderedPlacements[0];
    if (primary && primary.mode === "panel") {
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      const viewportX = primary.panelX - window.scrollX;
      const viewportY = primary.panelY - window.scrollY;
      const centerX = viewportX + width / 2;
      const centerY = viewportY + height / 2;

      const layout: Omit<PagePanelLayout, "pageKey" | "updatedAt"> = {
        width,
        height,
        panelXPercent: (viewportX / vw) * 100,
        panelYPercent: (viewportY / vh) * 100,
        horizontalAnchor: centerX >= vw / 2 ? "right" : "left",
        verticalAnchor: centerY >= vh / 2 ? "bottom" : "top",
        floatEnabled: this.injector.isFloating(),
      };

      this.pagePanelLayout = {
        ...layout,
        pageKey: normalizePageKey(window.location.href),
        updatedAt: new Date().toISOString(),
      };

      void savePagePanelLayout(window.location.href, layout);
      void saveDomainRememberedLayout(window.location.hostname, layout);
    }
  }

  private handleDragEnd(result: DragResult): void {
    this.autoLearnTimer?.cancel();
    const primary = this.lastRenderedPlacements[0];
    if (!primary || primary.mode !== "panel") return;

    const layout: Omit<PagePanelLayout, "pageKey" | "updatedAt"> = {
      width: primary.panelWidth,
      height: primary.panelHeight,
      panelXPercent: result.xPercent,
      panelYPercent: result.yPercent,
      horizontalAnchor: result.horizontalAnchor,
      verticalAnchor: result.verticalAnchor,
      floatEnabled: this.injector.isFloating(),
    };

    this.pagePanelLayout = {
      ...layout,
      pageKey: normalizePageKey(window.location.href),
      updatedAt: new Date().toISOString(),
    };

    // Update the stable placement to the new drag position
    const host = document.getElementById("myspace-assist-host");
    if (host) {
      const rect = host.getBoundingClientRect();
      this.stablePrimaryPlacement = {
        ...primary,
        panelX: rect.left + window.scrollX,
        panelY: rect.top + window.scrollY,
      };
    }

    void savePagePanelLayout(window.location.href, layout);
    void saveDomainRememberedLayout(window.location.hostname, layout);
  }

  private handleClose(): void {
    this.autoLearnTimer?.cancel();

    // Cancel any pending detection cycles to prevent flickering
    this.cycleQueued = false;
    if (this.cycleTimer !== null) {
      window.clearTimeout(this.cycleTimer);
      this.cycleTimer = null;
    }

    const snoozeMinutes = this.prefs?.closeSnoozeMinutes ?? DEFAULT_CLOSE_SNOOZE_MINUTES;
    const hiddenUntilMs = Date.now() + snoozeMinutes * 60 * 1000;
    const hiddenUntil = new Date(hiddenUntilMs).toISOString();

    // Set synchronous snooze flag so runCycle can check immediately
    this.closeSnoozedUntil = hiddenUntilMs;

    void savePageCloseSnooze(window.location.href, { hiddenUntil });
    this.renderHidden("BLOCKED_SITE");
  }

  private handleFloatToggle(floatEnabled: boolean): void {
    this.autoLearnTimer?.cancel();
    const primary = this.lastRenderedPlacements[0];
    if (!primary || primary.mode !== "panel") return;

    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);

    // Get current host position (after setFloating already moved it)
    const host = document.getElementById("myspace-assist-host");
    if (!host) return;
    const rect = host.getBoundingClientRect();

    const layout: Omit<PagePanelLayout, "pageKey" | "updatedAt"> = {
      width: primary.panelWidth,
      height: primary.panelHeight,
      panelXPercent: (rect.left / vw) * 100,
      panelYPercent: (rect.top / vh) * 100,
      horizontalAnchor: (rect.left + rect.width / 2) >= vw / 2 ? "right" : "left",
      verticalAnchor: (rect.top + rect.height / 2) >= vh / 2 ? "bottom" : "top",
      floatEnabled,
    };

    this.pagePanelLayout = {
      ...layout,
      pageKey: normalizePageKey(window.location.href),
      updatedAt: new Date().toISOString(),
    };

    void savePagePanelLayout(window.location.href, layout);
    void saveDomainRememberedLayout(window.location.hostname, layout);
  }

  private initAutoLearn(): void {
    this.autoLearnTimer = new AutoLearnTimer((placement) => {
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      const centerX = placement.panelX + placement.panelWidth / 2;
      const centerY = placement.panelY + placement.panelHeight / 2;

      const layout = {
        width: placement.panelWidth,
        height: placement.panelHeight,
        panelXPercent: (placement.panelX / vw) * 100,
        panelYPercent: (placement.panelY / vh) * 100,
        horizontalAnchor: (centerX >= vw / 2 ? "right" : "left") as "right" | "left",
        verticalAnchor: (centerY >= vh / 2 ? "bottom" : "top") as "bottom" | "top",
        floatEnabled: false,
      };

      void saveDomainRememberedLayout(window.location.hostname, layout);
    });
  }

  private handlePathnameChange(): void {
    const currentPathname = window.location.pathname;
    if (currentPathname !== this.lastPathname) {
      this.lastPathname = currentPathname;
      // Clear close snooze on pathname change (T044)
      // No need to explicitly clear storage - just reload layout for new page
      void (async () => {
        this.pagePanelLayout = await getPagePanelLayout(window.location.href);
        this.pagePanelOverride = await getPagePanelOverride(window.location.href);
      })();
    }
  }

  private resolveDomainPresetDecision(): { decision: PlacementDecision; floatOnScroll: boolean } | null {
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

    const decision = buildDecisionFromPreset(preset);
    if (!decision) {
      return null;
    }

    return {
      decision,
      floatOnScroll: preset.floatOnScroll ?? false,
    };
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

  private contentRequestPayload(): ContentRequestPayload {
    const localModes = fallbackModesFromPreferences(this.prefs);
    const enabledTypes = this.prefs?.enabledContentTypes ?? ["calendar"];
    const selectedContentType = selectRotatingContentType(enabledTypes, new Date());
    const fallbackMode =
      selectedContentType === "remote"
        ? localModes[0] ?? "quote"
        : (selectedContentType as FallbackMode);
    const contentSource = deriveContentSource(this.prefs, localModes);

    const pageContext = extractPageContext();
    const sanitizedContext = sanitizeForProvider(pageContext);

    return {
      url: window.location.href,
      title: document.title,
      hostname: window.location.hostname,
      query: readQueryFromUrl(),
      sanitizedContext,
      preferences: {
        fallbackMode,
        selectedContentType,
        contentSource,
        remoteEndpoint: this.prefs?.remoteEndpoint ?? "",
        apiAccounts: this.prefs?.apiAccounts ?? DEFAULT_PREFERENCES.apiAccounts,
      },
    };
  }

  private contentKey(payload: ContentRequestPayload): string {
    const localModes = fallbackModesFromPreferences(this.prefs);
    const enabledTypes = [...new Set(this.prefs?.enabledContentTypes ?? ["calendar"])].join(",");

    return [
      payload.url,
      payload.title,
      localModes.join(","),
      enabledTypes,
      payload.preferences.selectedContentType,
      payload.preferences.fallbackMode,
      payload.preferences.contentSource,
      payload.preferences.remoteEndpoint,
      payload.preferences.apiAccounts.weatherLocation,
      payload.preferences.apiAccounts.newsCountryCode,
      payload.preferences.apiAccounts.marketAssetId,
      payload.preferences.apiAccounts.marketCurrency,
    ].join("|");
  }

  private requestFallbackCard(): AssistContentCard {
    const payload = this.contentRequestPayload();
    return buildLocalAssistCard({
      pageTitle: payload.title,
      query: payload.query,
      fallbackMode: payload.preferences.fallbackMode,
    });
  }

  private ensureContentCard(): void {
    if (!this.prefs) {
      return;
    }

    const payload = this.contentRequestPayload();
    const key = this.contentKey(payload);

    if (key === this.contentRequestKey && this.contentCard) {
      return;
    }

    if (this.contentRequestInFlight && key === this.contentRequestKey) {
      return;
    }

    this.contentRequestKey = key;
    const shouldWaitForAsyncContent =
      isAsyncBackedContentType(payload.preferences.selectedContentType);

    this.contentCard = shouldWaitForAsyncContent ? null : this.requestFallbackCard();
    const requestKey = key;

    if (!shouldWaitForAsyncContent) {
      this.contentRequestInFlight = false;
      return;
    }

    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
      if (!this.contentCard) {
        this.contentCard = this.requestFallbackCard();
      }
      return;
    }

    this.contentRequestInFlight = true;

    void chrome.runtime
      .sendMessage({
        type: "MYSPACE_ASSIST_CONTENT_REQUEST",
        payload,
      })
      .then((response) => {
        if (this.contentRequestKey !== requestKey) {
          return;
        }

        const typed = response as ContentApiMessageResponse | undefined;

        if (!typed?.ok || !typed.response?.card) {
          return;
        }

        this.contentCard = typed.response.card;
      })
      .catch(() => {
        if (this.contentRequestKey === requestKey) {
          this.contentCard = this.requestFallbackCard();
        }
      })
      .finally(() => {
        if (this.contentRequestKey === requestKey) {
          this.contentRequestInFlight = false;
          this.requestRunCycle();
        }
      });
  }

  private ensureAdContent(panelWidth: number, panelHeight: number): void {
    if (this.adCreatives.length > 0) {
      return;
    }

    if (this.contentRequestInFlight) {
      return;
    }

    this.contentRequestInFlight = true;

    void (async () => {
      try {
        const context = this.adContextCache ?? await extractPageAdContext();
        this.adContextCache = context;

        if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
          return;
        }

        const payload: AdRequestPayload = {
          context,
          panelSize: { width: panelWidth, height: panelHeight },
          adEndpoint: this.prefs?.adEndpoint ?? "",
          useMockAds: this.prefs?.useMockAds ?? true,
        };

        const response = await chrome.runtime.sendMessage({
          type: "MYSPACE_ASSIST_AD_REQUEST",
          payload,
        });

        const typed = response as { ok: boolean; response?: AdResponsePayload } | undefined;

        if (typed?.ok && typed.response?.ads?.length) {
          this.adCreatives = typed.response.ads;
          this.adCarousel = new AdCarouselController(this.adCreatives, {
            onChange: () => this.requestRunCycle(),
          });
          this.adCarousel.start(this.prefs?.adCarouselIntervalMs ?? 10000);
        }
      } catch (error) {
        console.warn("[myspace-assistant] ad content fetch failed", error);
      } finally {
        this.contentRequestInFlight = false;
        this.requestRunCycle();
      }
    })();
  }

  private requestRunCycle(immediate = false): void {
    if (!this.started || this.destroyed || !this.prefs) {
      return;
    }

    if (this.shouldDisable()) {
      this.renderHidden(this.getDisableReason());
      return;
    }

    if (document.hidden) {
      this.cycleQueued = true;
      return;
    }

    if (this.cycleRunning || this.cycleTimer !== null) {
      this.cycleQueued = true;
      return;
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
    if (maxBoxes === 1) {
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
      );

      if (!rect) {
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

  private buildDecisionFromLayout(
    layout: Pick<PagePanelLayout | DomainRememberedLayout, "width" | "height" | "panelXPercent" | "panelYPercent" | "horizontalAnchor" | "verticalAnchor" | "floatEnabled">,
    sourceLabel: string,
    skipClearCheck = false,
  ): PlacementDecision | null {
    // Skip layouts without position data (migrated entries)
    if (layout.panelXPercent === 50 && layout.panelYPercent === 50) {
      // Only skip if this looks like a migrated default - check both are exactly 50
      // Allow if explicit position was saved at 50/50
    }

    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const compat = checkLayoutCompatibility(
      layout,
      vw,
      vh,
      panelRectIsClear,
      skipClearCheck,
    );

    if (!compat.compatible) {
      return null;
    }

    const adjustedWidth = compat.adjustedWidth ?? layout.width;
    const adjustedHeight = compat.adjustedHeight ?? layout.height;

    const rect = resolveLayoutRect(
      { ...layout, width: adjustedWidth, height: adjustedHeight },
      vw,
      vh,
    );

    return {
      mode: "panel",
      selectedCandidateId: `layout:${sourceLabel}`,
      panelX: rect.x,
      panelY: rect.y,
      panelWidth: adjustedWidth,
      panelHeight: adjustedHeight,
      reasonCode: "SUCCESS",
    };
  }

  private runCycle(): void {
    if (!this.prefs || this.destroyed) {
      return;
    }

    if (this.shouldDisable()) {
      this.renderHidden(this.getDisableReason());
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
      // T043: Check close snooze first (synchronous for flicker-free close)
      if (this.isCloseSnoozed()) {
        this.renderHidden("BLOCKED_SITE");
        return;
      }

      const selectedContentType = selectRotatingContentType(
        this.prefs.enabledContentTypes ?? ["calendar"],
        new Date(),
      );

      if (selectedContentType !== "ads") {
        this.ensureContentCard();
      }

      if (selectedContentType !== "ads" && !this.contentCard) {
        this.lastRenderedPlacements = [];
        this.injector.render(
          {
            mode: "hidden",
            selectedCandidateId: null,
            panelX: null,
            panelY: null,
            panelWidth: null,
            panelHeight: null,
            reasonCode: "NO_SPACE",
          },
          {
            showAllWhitespace: this.prefs.debugShowAllWhitespace,
            candidates: [],
            placements: [],
          },
        );
        return;
      }

      // Short-circuit: if panel is floating with a saved layout, skip re-detection entirely
      if (
        this.injector.isFloating() &&
        this.pagePanelLayout &&
        this.lastRenderedPlacements.length > 0
      ) {
        return;
      }

      // T032: Full layout reuse precedence chain
      // 1. Try page layout
      if (this.pagePanelLayout && this.pagePanelLayout.panelXPercent !== undefined) {
        const layoutDecision = this.buildDecisionFromLayout(this.pagePanelLayout, "page", true);
        if (layoutDecision) {
          const layoutResult = this.renderFromLayoutDecision(layoutDecision, selectedContentType, this.pagePanelLayout.floatEnabled);
          if (layoutResult) return;
        }
      }

      // 2. Try domain presets (existing resolveDomainPresetDecision)
      const presetResult = this.resolveDomainPresetDecision();
      if (presetResult) {
        const { decision: presetDecision, floatOnScroll } = presetResult;
        const presetSnapshot = buildViewportSnapshot();
        const presetPlacements = this.buildPlacements(
          presetDecision,
          presetSnapshot,
          [],
        );
        const resizedPresetPlacements = this.applyPagePanelOverride(presetPlacements);
        const stablePlacements = this.resolveStablePlacements(
          presetDecision,
          resizedPresetPlacements,
        );
        if (stablePlacements.length > 0) {
          this.lastRenderedPlacements = stablePlacements;

          if (selectedContentType === "ads") {
            this.ensureAdContent(
              stablePlacements[0]?.panelWidth ?? 320,
              stablePlacements[0]?.panelHeight ?? 280,
            );

            if (this.adCreatives.length > 0 && this.adCarousel) {
              this.injector.renderAds(presetDecision, this.adCreatives, this.adCarousel.getState().activeIndex, {
                placements: stablePlacements,
                theme: this.prefs.panelTheme,
                onNext: () => this.adCarousel?.next(),
                onPrev: () => this.adCarousel?.prev(),
                onDotClick: (index: number) => this.adCarousel?.goTo(index),
                onPause: () => this.adCarousel?.pause(),
                onResume: () => this.adCarousel?.resume(),
              });
              // Auto-float for floatOnScroll presets
              if (floatOnScroll && !this.injector.isFloating()) {
                this.injector.setFloating(true);
              }
              return;
            }
          }

          const presetDebugCandidates = this.prefs.debugShowAllWhitespace
            ? detectWhitespaceCandidates(this.prefs).candidates
            : [];
          this.injector.render(presetDecision, {
            showAllWhitespace: this.prefs.debugShowAllWhitespace,
            candidates: presetDebugCandidates,
            placements: stablePlacements,
            content: this.contentCard ?? this.requestFallbackCard(),
            showSourceBadge: this.prefs.showSourceBadge,
            theme: this.prefs.panelTheme,
          });

          // Auto-float for floatOnScroll presets
          if (floatOnScroll && !this.injector.isFloating()) {
            this.injector.setFloating(true);
          }
          return;
        }
      }

      // 3. Fresh whitespace detection
      const result = detectWhitespaceCandidates(this.prefs);
      const decision = decidePlacement(result.snapshot, result.candidates, this.prefs);

      const placements = this.buildPlacements(
        decision,
        result.snapshot,
        result.candidates,
      );
      const resizedPlacements = this.applyPagePanelOverride(placements);

      const stablePlacements = this.resolveStablePlacements(decision, resizedPlacements);
      this.lastRenderedPlacements = stablePlacements;

      if (selectedContentType === "ads") {
        this.ensureAdContent(
          stablePlacements[0]?.panelWidth ?? 320,
          stablePlacements[0]?.panelHeight ?? 280,
        );

        if (this.adCreatives.length > 0 && this.adCarousel) {
          this.injector.renderAds(decision, this.adCreatives, this.adCarousel.getState().activeIndex, {
            placements: stablePlacements,
            theme: this.prefs.panelTheme,
            onNext: () => this.adCarousel?.next(),
            onPrev: () => this.adCarousel?.prev(),
            onDotClick: (index: number) => this.adCarousel?.goTo(index),
            onPause: () => this.adCarousel?.pause(),
            onResume: () => this.adCarousel?.resume(),
          });
          return;
        }
      }

      this.injector.render(decision, {
        showAllWhitespace: this.prefs.debugShowAllWhitespace,
        candidates: result.candidates,
        placements: stablePlacements,
        content: this.contentCard ?? this.requestFallbackCard(),
        showSourceBadge: this.prefs.showSourceBadge,
        theme: this.prefs.panelTheme,
      });

      // Auto-learn: start timer for fresh-detection panel placements only
      if (
        stablePlacements.length > 0 &&
        stablePlacements[0].mode === "panel" &&
        !this.pagePanelLayout
      ) {
        this.autoLearnTimer?.start({
          panelX: stablePlacements[0].panelX,
          panelY: stablePlacements[0].panelY,
          panelWidth: stablePlacements[0].panelWidth,
          panelHeight: stablePlacements[0].panelHeight,
        });
      }
    } catch (error) {
      console.warn("[myspace-assistant] detection cycle failed", error);
    } finally {
      this.cycleRunning = false;
      if (this.cycleQueued && !this.destroyed) {
        this.requestRunCycle();
      }
    }
  }

  private renderFromLayoutDecision(
    decision: PlacementDecision,
    selectedContentType: ContentType,
    floatEnabled: boolean,
  ): boolean {
    if (!this.prefs) return false;

    const snapshot = buildViewportSnapshot();
    const placements = this.buildPlacements(decision, snapshot, []);
    const resizedPlacements = this.applyPagePanelOverride(placements);
    const stablePlacements = this.resolveStablePlacements(decision, resizedPlacements);

    if (stablePlacements.length === 0) return false;

    this.lastRenderedPlacements = stablePlacements;

    // T038: Restore float state
    if (floatEnabled && !this.injector.isFloating()) {
      // Render first, then set floating
      this.renderWithDecision(decision, stablePlacements, selectedContentType);
      this.injector.setFloating(true);
      return true;
    }

    this.renderWithDecision(decision, stablePlacements, selectedContentType);
    return true;
  }

  private renderWithDecision(
    decision: PlacementDecision,
    stablePlacements: PanelPlacement[],
    selectedContentType: ContentType,
  ): void {
    if (!this.prefs) return;

    // In dev mode, always run detection to show all candidate overlays
    const debugCandidates = this.prefs.debugShowAllWhitespace
      ? detectWhitespaceCandidates(this.prefs).candidates
      : [];

    if (selectedContentType === "ads") {
      this.ensureAdContent(
        stablePlacements[0]?.panelWidth ?? 320,
        stablePlacements[0]?.panelHeight ?? 280,
      );

      if (this.adCreatives.length > 0 && this.adCarousel) {
        this.injector.renderAds(decision, this.adCreatives, this.adCarousel.getState().activeIndex, {
          placements: stablePlacements,
          theme: this.prefs.panelTheme,
          onNext: () => this.adCarousel?.next(),
          onPrev: () => this.adCarousel?.prev(),
          onDotClick: (index: number) => this.adCarousel?.goTo(index),
          onPause: () => this.adCarousel?.pause(),
          onResume: () => this.adCarousel?.resume(),
        });
        return;
      }
    }

    this.injector.render(decision, {
      showAllWhitespace: this.prefs.debugShowAllWhitespace,
      candidates: debugCandidates,
      placements: stablePlacements,
      content: this.contentCard ?? this.requestFallbackCard(),
      showSourceBadge: this.prefs.showSourceBadge,
      theme: this.prefs.panelTheme,
    });
  }

  private isCloseSnoozed(): boolean {
    if (this.closeSnoozedUntil > Date.now()) {
      return true;
    }
    this.closeSnoozedUntil = 0;
    return false;
  }

  private loadCloseSnoozeFromStorage(): void {
    void (async () => {
      try {
        const snooze = await getPageCloseSnooze(window.location.href);
        if (snooze) {
          const until = new Date(snooze.hiddenUntil).getTime();
          if (until > Date.now()) {
            this.closeSnoozedUntil = until;
            this.renderHidden("BLOCKED_SITE");
          }
        }
      } catch {
        // Ignore errors in snooze check
      }
    })();
  }

  destroy(): void {
    this.destroyed = true;
    this.placementGate?.destroy();
    this.placementGate = null;
    if (this.cycleTimer !== null) {
      window.clearTimeout(this.cycleTimer);
      this.cycleTimer = null;
    }
    this.autoLearnTimer?.destroy();
    this.autoLearnTimer = null;
    this.adCarousel?.destroy();
    this.adCarousel = null;
    this.adCreatives = [];
    this.observers.stop();
    this.injector.destroy();
  }

  private resolveStablePlacements(
    decision: PlacementDecision,
    nextPlacements: PanelPlacement[],
  ): PanelPlacement[] {
    if (this.stablePrimaryPlacement && !this.pagePanelLayout && !isPlacementClearInViewport(this.stablePrimaryPlacement)) {
      this.stablePrimaryPlacement = null;
    }

    if (nextPlacements.length === 0) {
      this.stablePrimaryPlacement = null;
      this.stableAnchorScrollX = window.scrollX;
      this.stableAnchorScrollY = window.scrollY;
      return nextPlacements;
    }

    if (decision.mode !== "panel") {
      this.stablePrimaryPlacement = nextPlacements[0] ?? null;
      this.stableAnchorScrollX = window.scrollX;
      this.stableAnchorScrollY = window.scrollY;
      return nextPlacements;
    }

    const currentPrimary = nextPlacements[0];
    if (!isPlacementClearInViewport(currentPrimary)) {
      this.stablePrimaryPlacement = null;
      return [];
    }

    if (!this.stablePrimaryPlacement) {
      this.stablePrimaryPlacement = currentPrimary;
      this.stableAnchorScrollX = window.scrollX;
      this.stableAnchorScrollY = window.scrollY;
      return nextPlacements;
    }

    const scrollThresholdX = Math.max(140, Math.floor(window.innerWidth * 0.4));
    const scrollThresholdY = Math.max(220, Math.floor(window.innerHeight * 0.4));
    const deltaScrollX = Math.abs(window.scrollX - this.stableAnchorScrollX);
    const deltaScrollY = Math.abs(window.scrollY - this.stableAnchorScrollY);

    if (deltaScrollX >= scrollThresholdX || deltaScrollY >= scrollThresholdY) {
      this.stablePrimaryPlacement = currentPrimary;
      this.stableAnchorScrollX = window.scrollX;
      this.stableAnchorScrollY = window.scrollY;
      return nextPlacements;
    }

    const overlap = intersectionRatio(this.stablePrimaryPlacement, currentPrimary);
    const stableArea =
      this.stablePrimaryPlacement.panelWidth * this.stablePrimaryPlacement.panelHeight;
    const nextArea = currentPrimary.panelWidth * currentPrimary.panelHeight;
    const areaDelta = Math.abs(nextArea - stableArea) / Math.max(1, stableArea);
    const xDelta = Math.abs(currentPrimary.panelX - this.stablePrimaryPlacement.panelX);
    const yDelta = Math.abs(currentPrimary.panelY - this.stablePrimaryPlacement.panelY);
    const shouldTrackRail =
      isLikelySideRailPlacement(currentPrimary) &&
      isLikelySideRailPlacement(this.stablePrimaryPlacement) &&
      xDelta < 48 &&
      areaDelta <= 0.28;

    if (shouldTrackRail) {
      this.stablePrimaryPlacement = currentPrimary;
      this.stableAnchorScrollX = window.scrollX;
      this.stableAnchorScrollY = window.scrollY;
      this.isHoldingStable = false;
      return nextPlacements;
    }

    // Hysteresis: use lower threshold to start holding, higher to release
    const holdThreshold = this.isHoldingStable ? 0.50 : 0.62;
    const shouldHold =
      overlap >= holdThreshold &&
      areaDelta <= 0.45 &&
      xDelta < 120 &&
      yDelta < 180;

    if (shouldHold) {
      this.isHoldingStable = true;
      return [
        this.stablePrimaryPlacement,
        ...nextPlacements.slice(1),
      ];
    }

    this.isHoldingStable = false;
    this.stablePrimaryPlacement = currentPrimary;
    this.stableAnchorScrollX = window.scrollX;
    this.stableAnchorScrollY = window.scrollY;
    return nextPlacements;
  }
}

function bootstrap(): void {
  // Initialize Google Search Results Reorganizer (runs independently)
  void initGoogleReorganizer().catch((error) => {
    console.warn("[myspace-assistant] Google reorganizer init failed", error);
  });

  const runtime = new ContentRuntime();
  void runtime.start();

  window.addEventListener("beforeunload", () => {
    runtime.destroy();
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
} else {
  bootstrap();
}
