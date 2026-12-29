import { adapterSafetyKey, DEFAULT_PREFERENCES } from "../shared/constants";
import { CONTRIBUTION_REPOSITORY } from "../shared/layout-contribution";
import { LayoutLibrary } from "./layout-library";
import { initializeLayoutAuthoring } from "./layout-authoring";
import { SiteCodeController } from "./site-code";
import { SitePreferencesController } from "./site-preferences";
import { SAFETY_REASON_TEXT, type SafetyReason } from "../content/adapters/google-search-safety";
import {
  getUserPreferences,
  saveUserPreferences,
  STORAGE_KEYS,
} from "../shared/storage";
import type {
  ContentType,
  FallbackMode,
  PanelSidePreference,
  UserPreferences,
} from "../shared/types";

function applyRequestedWidth(): void {
  if (typeof window === "undefined" || !window.location) {
    return;
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const widthParam = params.get("width") || params.get("acceptance");
    if (widthParam) {
      const width = parseInt(widthParam, 10);
      if (!isNaN(width) && width >= 320 && width <= 800) {
        const px = `${width}px`;
        document.documentElement.style.width = px;
        document.documentElement.style.minWidth = px;
        document.documentElement.style.maxWidth = px;
        const applyToBody = () => {
          if (document.body) {
            document.body.style.width = px;
            document.body.style.minWidth = px;
            document.body.style.maxWidth = px;
          }
        };
        if (document.body) {
          applyToBody();
        } else {
          document.addEventListener("DOMContentLoaded", applyToBody);
        }
      }
    }
  } catch {
    // ignore
  }
}

applyRequestedWidth();

const PANEL_USE_MIN_PERCENT = 40;
const PANEL_USE_MAX_PERCENT = 88;
const PANEL_PADDING_MIN_PERCENT = 0;
const PANEL_PADDING_MAX_PERCENT = 20;
const MAX_ASSIST_BOXES = 5;
const PREVIEW_OUTER_WIDTH_MIN = 240;
const PREVIEW_OUTER_WIDTH_MAX = 340;
const PREVIEW_OUTER_HEIGHT_MIN = 140;
const PREVIEW_OUTER_HEIGHT_MAX = 220;

type LocalFallbackMode =
  | "calendar"
  | "reminder"
  | "image"
  | "reddit"
  | "google_news"
  | "x_news"
  | "joke"
  | "quote";

const CONTENT_ORDER: ContentType[] = [
  "calendar",
  "reminder",
  "image",
  "reddit",
  "google_news",
  "x_news",
  "joke",
  "quote",
];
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

interface UiState {
  panelUsagePercent: number;
  whitespacePaddingPercent: number;
  maxAssistBoxes: 1 | 2 | 3 | 4 | 5;
  enabledContentTypes: Set<ContentType>;
  panelSidePreference: PanelSidePreference;
}

interface ActiveTabContext {
  tabId: number | null;
  hostname: string;
}

const uiState: UiState = {
  panelUsagePercent: DEFAULT_PREFERENCES.panelOccupancyPercent,
  whitespacePaddingPercent: DEFAULT_PREFERENCES.whitespacePaddingPercent,
  maxAssistBoxes: DEFAULT_PREFERENCES.maxAssistBoxes,
  enabledContentTypes: new Set(DEFAULT_PREFERENCES.enabledContentTypes),
  panelSidePreference: DEFAULT_PREFERENCES.panelSidePreference,
};

const activeTabContext: ActiveTabContext = {
  tabId: null,
  hostname: "",
};

let sitePreferences: SitePreferencesController;
let lastOptionsSnapshot: UserPreferences = DEFAULT_PREFERENCES;

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing options element: ${id}`);
  }
  return element as T;
}

function setStatus(message: string, durationMs = 1800): void {
  const status = byId<HTMLDivElement>("status");
  status.textContent = message;
  window.setTimeout(() => {
    if (status.textContent === message) {
      status.textContent = "";
    }
  }, durationMs);
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.max(min, Math.min(max, value));
}

function clampBoxCount(value: number): 1 | 2 | 3 | 4 | 5 {
  if (!Number.isFinite(value)) {
    return 1;
  }
  const rounded = Math.round(value);
  if (rounded <= 1) {
    return 1;
  }
  if (rounded >= MAX_ASSIST_BOXES) {
    return 5;
  }
  return rounded as 2 | 3 | 4;
}

function showAdapterSafetyStatus(line: HTMLElement, value: unknown): void {
  const record = value as { state?: string; reason?: string | null } | undefined;
  if (!record?.state) {
    line.hidden = true;
    line.textContent = "";
    return;
  }
  const text = SAFETY_REASON_TEXT[record.reason as SafetyReason] ?? "Google's own layout was restored on this page.";
  line.textContent = `Google layout is off for this page. ${text} Reload the page to try again.`;
  line.hidden = false;
}

let adapterSafetyListening = false;

/** Says why the Google layout is off for the current tab after a safety failure. */
async function renderAdapterSafetyStatus(): Promise<void> {
  const line = document.getElementById("adapterSafetyStatus");
  const tabId = activeTabContext.tabId;
  if (!line || tabId === null || typeof chrome === "undefined" || !chrome.storage?.session) {
    return;
  }
  // One listener for the panel's lifetime; it follows whichever tab is active when it fires.
  if (!adapterSafetyListening) {
    adapterSafetyListening = true;
    chrome.storage.onChanged?.addListener((changes, areaName) => {
      const current = activeTabContext.tabId;
      const change = current === null ? undefined : changes[adapterSafetyKey(current)];
      if (areaName === "session" && change) showAdapterSafetyStatus(line, change.newValue);
    });
  }
  const key = adapterSafetyKey(tabId);
  try {
    const value = (await chrome.storage.session.get(key))[key];
    // The user may have switched tabs while the read was pending.
    if (activeTabContext.tabId === tabId) showAdapterSafetyStatus(line, value);
  } catch {
    line.hidden = true;
  }
}

function latestHttpTab(tabs: chrome.tabs.Tab[]): chrome.tabs.Tab | undefined {
  return tabs
    .filter((tab) => typeof tab.url === "string" && /^https?:\/\//i.test(tab.url))
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
}

let activeLayoutTab: { id: number; url: string } | null = null;
let layoutLibrary: LayoutLibrary | undefined;
let siteCode: SiteCodeController | undefined;
let activeTabGeneration = 0;

async function loadActiveTabContext(): Promise<void> {
  const generation = ++activeTabGeneration;
  if (typeof chrome === "undefined" || !chrome.tabs?.query) {
    return;
  }

  try {
    const queryTab = async (): Promise<chrome.tabs.Tab | undefined> => {
      const focusedTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (focusedTabs[0]?.url && /^https?:\/\//i.test(focusedTabs[0].url)) {
        return focusedTabs[0];
      }
      if (focusedTabs[0] && focusedTabs[0].url === undefined) {
        return focusedTabs[0];
      }
      const currentTabs = await chrome.tabs.query({ active: true, currentWindow: true });
      if (currentTabs[0]?.url && /^https?:\/\//i.test(currentTabs[0].url)) {
        return currentTabs[0];
      }
      if (currentTabs[0] && currentTabs[0].url === undefined) {
        return currentTabs[0];
      }
      const windowTabs = await chrome.tabs.query({ lastFocusedWindow: true });
      return latestHttpTab(windowTabs) ?? focusedTabs[0] ?? currentTabs[0];
    };

    const timeout = new Promise<undefined>((resolve) => setTimeout(resolve, 400));
    const activeTab = await Promise.race([queryTab(), timeout]);

    if (generation !== activeTabGeneration) return;
    activeLayoutTab = typeof activeTab?.id === "number" && activeTab.url ? { id: activeTab.id, url: activeTab.url } : null;
    activeTabContext.tabId = typeof activeTab?.id === "number" ? activeTab.id : null;

    const url = activeTab?.url;
    if (!url) {
      activeTabContext.hostname = "";
      return;
    }

    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        activeTabContext.hostname = window.location.hash === "#local-ai-overview" ? "google.com" : "";
        return;
      }
      activeTabContext.hostname = parsed.hostname.toLowerCase();
    } catch {
      activeTabContext.hostname = window.location.hash === "#local-ai-overview" ? "google.com" : "";
    }
  } catch {
    if (generation !== activeTabGeneration) return;
    activeLayoutTab = null;
    activeTabContext.tabId = null;
    activeTabContext.hostname = "";
  }
}

function derivedFallbackMode(): FallbackMode {
  for (const mode of LOCAL_FALLBACK_ORDER) {
    if (uiState.enabledContentTypes.has(mode)) {
      return mode;
    }
  }
  return "none";
}

function setActiveButton(button: HTMLButtonElement, active: boolean): void {
  button.classList.toggle("active", active);
  button.setAttribute("aria-pressed", active ? "true" : "false");
}

function ensurePercentConstraints(): void {
  uiState.whitespacePaddingPercent = clamp(
    uiState.whitespacePaddingPercent,
    PANEL_PADDING_MIN_PERCENT,
    PANEL_PADDING_MAX_PERCENT,
  );

  uiState.panelUsagePercent = clamp(
    uiState.panelUsagePercent,
    PANEL_USE_MIN_PERCENT,
    PANEL_USE_MAX_PERCENT,
  );
}

function previewStageSize(): { width: number; height: number } {
  const stage = byId<HTMLDivElement>("sizePreviewStage");
  const width = clamp(
    stage.clientWidth - 28,
    PREVIEW_OUTER_WIDTH_MIN,
    PREVIEW_OUTER_WIDTH_MAX,
  );
  const height = clamp(
    stage.clientHeight - 24,
    PREVIEW_OUTER_HEIGHT_MIN,
    PREVIEW_OUTER_HEIGHT_MAX,
  );

  return {
    width: Math.round(width),
    height: Math.round(height),
  };
}

function renderSizePreview(): void {
  ensurePercentConstraints();

  const whitespaceBox = byId<HTMLDivElement>("whitespacePreviewBox");
  const panelBox = byId<HTMLDivElement>("panelPreviewBox");

  const stageSize = previewStageSize();
  const whitespaceScale = clamp(
    1 - uiState.whitespacePaddingPercent / 50,
    1 - PANEL_PADDING_MAX_PERCENT / 50,
    1,
  );
  const whitespaceSize = {
    width: Math.round(stageSize.width * whitespaceScale),
    height: Math.round(stageSize.height * whitespaceScale),
  };
  whitespaceBox.style.width = `${whitespaceSize.width}px`;
  whitespaceBox.style.height = `${whitespaceSize.height}px`;
  const panelScale = Math.sqrt(uiState.panelUsagePercent / 100);

  const panelWidth = Math.round(
    whitespaceSize.width * panelScale,
  );
  const panelHeight = Math.round(
    whitespaceSize.height * panelScale,
  );
  panelBox.style.width = `${panelWidth}px`;
  panelBox.style.height = `${panelHeight}px`;

  const outsidePaddingX = Math.max(0, Math.round((whitespaceSize.width - panelWidth) / 2));
  const outsidePaddingY = Math.max(
    0,
    Math.round((whitespaceSize.height - panelHeight) / 2),
  );

  byId<HTMLSpanElement>("panelSizeReadout").textContent =
    `${Math.round(uiState.panelUsagePercent)}%`;
  byId<HTMLSpanElement>("panelUsageReadoutValue").textContent =
    `${Math.round(uiState.panelUsagePercent)}%`;
  byId<HTMLSpanElement>("whitespaceWidthReadout").textContent =
    `${Math.round(whitespaceScale * 100)}% (${whitespaceSize.width}px)`;
  byId<HTMLSpanElement>("whitespaceHeightReadout").textContent =
    `${Math.round(whitespaceScale * 100)}% (${whitespaceSize.height}px)`;
  byId<HTMLSpanElement>("outsidePaddingXReadout").textContent =
    `${outsidePaddingX}px (${Math.round((outsidePaddingX / whitespaceSize.width) * 100)}%)`;
  byId<HTMLSpanElement>("outsidePaddingYReadout").textContent =
    `${outsidePaddingY}px (${Math.round((outsidePaddingY / whitespaceSize.height) * 100)}%)`;
  byId<HTMLSpanElement>("paddingPercentReadout").textContent =
    `${Math.round(uiState.whitespacePaddingPercent)}%`;

  byId<HTMLInputElement>("panelOccupancyPercent").value = String(
    Math.round(uiState.panelUsagePercent),
  );
  byId<HTMLButtonElement>("panelCornerHandle").setAttribute(
    "aria-valuenow",
    String(Math.round(uiState.panelUsagePercent)),
  );
  byId<HTMLButtonElement>("whitespaceCornerHandle").setAttribute(
    "aria-valuenow",
    String(Math.round(whitespaceScale * 100)),
  );
  byId<HTMLInputElement>("whitespacePaddingPercent").value = String(
    Math.round(uiState.whitespacePaddingPercent),
  );
}

function setPanelUsagePercent(nextPercent: number): void {
  uiState.panelUsagePercent = nextPercent;
  renderSizePreview();
}

function setWhitespacePaddingPercent(nextPercent: number): void {
  uiState.whitespacePaddingPercent = nextPercent;
  renderSizePreview();
}

async function persistImmediate(
  partial: Partial<UserPreferences>,
  statusMessage = "Saved",
): Promise<void> {
  try {
    await saveUserPreferences(partial);
    // Open tabs pick the change up through chrome.storage.onChanged.
    setStatus(statusMessage, 1600);
  } catch {
    setStatus("Could not save settings. Please try again.", 5000);
  }
}

function persistGeometryImmediate(): void {
  ensurePercentConstraints();
  void persistImmediate({
    panelOccupancyPercent: Math.round(uiState.panelUsagePercent),
    whitespacePaddingPercent: Math.round(uiState.whitespacePaddingPercent),
  });
}

/**
 * Follows one pointer drag on a preview handle. Capturing the pointer keeps the release
 * delivered even when it happens outside the small popup, so a drag can never stay "stuck"
 * and keep resizing on later mouse moves.
 */
function trackDrag(
  handle: HTMLElement,
  downEvent: PointerEvent,
  onMove: (moveEvent: PointerEvent) => void,
  onComplete?: () => void,
): void {
  try {
    handle.setPointerCapture(downEvent.pointerId);
  } catch {
    // Synthetic events have no capturable pointer; window listeners still cover them.
  }

  let finished = false;
  const onEnd = () => {
    if (finished) return;
    finished = true;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onEnd);
    window.removeEventListener("pointercancel", onEnd);
    handle.removeEventListener("lostpointercapture", onEnd);
    onComplete?.();
  };

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onEnd);
  window.addEventListener("pointercancel", onEnd);
  handle.addEventListener("lostpointercapture", onEnd);
}

function attachPanelCornerDragHandle(): void {
  const handle = byId<HTMLButtonElement>("panelCornerHandle");

  handle.addEventListener("pointerdown", (event) => {
    event.preventDefault();

    const whitespaceBox = byId<HTMLDivElement>("whitespacePreviewBox");
    const boxWidth = Math.max(1, whitespaceBox.clientWidth);
    const boxHeight = Math.max(1, whitespaceBox.clientHeight);
    const startX = event.clientX;
    const startY = event.clientY;
    const startPercent = uiState.panelUsagePercent;

    const onPointerMove = (moveEvent: PointerEvent) => {
      const deltaPercent =
        (((moveEvent.clientX - startX) / boxWidth) +
          ((moveEvent.clientY - startY) / boxHeight)) *
        50;
      setPanelUsagePercent(startPercent + deltaPercent);
    };

    trackDrag(handle, event, onPointerMove, persistGeometryImmediate);
  });

  handle.setAttribute("role", "slider");
  handle.setAttribute("aria-valuemin", String(PANEL_USE_MIN_PERCENT));
  handle.setAttribute("aria-valuemax", String(PANEL_USE_MAX_PERCENT));
  handle.addEventListener("keydown", (event) => {
    const isIncrease = event.key === "ArrowUp" || event.key === "ArrowRight";
    const isDecrease = event.key === "ArrowDown" || event.key === "ArrowLeft";
    if (
      !isIncrease &&
      !isDecrease &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }

    event.preventDefault();
    const step = event.shiftKey ? 5 : 1;
    const nextPercent =
      event.key === "Home"
        ? PANEL_USE_MIN_PERCENT
        : event.key === "End"
          ? PANEL_USE_MAX_PERCENT
          : uiState.panelUsagePercent + (isIncrease ? step : -step);
    setPanelUsagePercent(nextPercent);
    persistGeometryImmediate();
  });
}

function attachWhitespaceCornerDragHandle(): void {
  const handle = byId<HTMLButtonElement>("whitespaceCornerHandle");

  handle.addEventListener("pointerdown", (event) => {
    event.preventDefault();

    const stageSize = previewStageSize();
    const startX = event.clientX;
    const startY = event.clientY;
    const startScale = clamp(
      1 - uiState.whitespacePaddingPercent / 50,
      1 - PANEL_PADDING_MAX_PERCENT / 50,
      1,
    );

    const onPointerMove = (moveEvent: PointerEvent) => {
      const deltaScaleX = ((moveEvent.clientX - startX) * 2) / Math.max(1, stageSize.width);
      const deltaScaleY = ((moveEvent.clientY - startY) * 2) / Math.max(1, stageSize.height);
      const nextScale = clamp(
        startScale + (deltaScaleX + deltaScaleY) / 2,
        1 - PANEL_PADDING_MAX_PERCENT / 50,
        1,
      );

      setWhitespacePaddingPercent((1 - nextScale) * 50);
    };

    trackDrag(handle, event, onPointerMove, persistGeometryImmediate);
  });

  handle.setAttribute("role", "slider");
  handle.setAttribute("aria-valuemin", String(100 - PANEL_PADDING_MAX_PERCENT * 2));
  handle.setAttribute("aria-valuemax", "100");
  handle.addEventListener("keydown", (event) => {
    const isIncrease = event.key === "ArrowUp" || event.key === "ArrowRight";
    const isDecrease = event.key === "ArrowDown" || event.key === "ArrowLeft";
    if (
      !isIncrease &&
      !isDecrease &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }

    event.preventDefault();
    const step = event.shiftKey ? 5 : 1;
    const nextPadding =
      event.key === "Home"
        ? PANEL_PADDING_MAX_PERCENT
        : event.key === "End"
          ? PANEL_PADDING_MIN_PERCENT
          : uiState.whitespacePaddingPercent + (isIncrease ? -step / 2 : step / 2);
    setWhitespacePaddingPercent(nextPadding);
    persistGeometryImmediate();
  });
}

function applyBoxCountSelection(): void {
  const input = document.getElementById("maxAssistBoxes") as HTMLInputElement | null;
  if (input && document.activeElement !== input) {
    input.value = String(uiState.maxAssistBoxes);
  }
}

function applyContentTypeSelection(): void {
  const buttons = document.querySelectorAll<HTMLButtonElement>("[data-content-type]");
  buttons.forEach((button) => {
    const type = (button.dataset.contentType ?? "") as ContentType;
    setActiveButton(button, uiState.enabledContentTypes.has(type));
  });
}

function applySidePreferenceSelection(): void {
  const buttons = document.querySelectorAll<HTMLButtonElement>("[data-panel-side]");
  buttons.forEach((button) => {
    const side = (button.dataset.panelSide ?? "") as PanelSidePreference;
    setActiveButton(button, side === uiState.panelSidePreference);
  });
}

function setupBoxCountInput(): void {
  const input = byId<HTMLInputElement>("maxAssistBoxes");
  const commit = (raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      input.value = String(uiState.maxAssistBoxes);
      return;
    }
    uiState.maxAssistBoxes = clampBoxCount(parsed);
    input.value = String(uiState.maxAssistBoxes);
    void persistImmediate({ maxAssistBoxes: uiState.maxAssistBoxes });
  };
  // Typing or holding a spinner arrow saves after a pause, not on every step (sync write limit).
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  input.addEventListener("change", () => {
    clearTimeout(saveTimer);
    commit(input.value);
  });
  input.addEventListener("input", () => {
    const parsed = Number(input.value);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= MAX_ASSIST_BOXES) {
      uiState.maxAssistBoxes = clampBoxCount(parsed);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => void persistImmediate({ maxAssistBoxes: uiState.maxAssistBoxes }), 600);
    }
  });
}

function setupContentTypeTiles(): void {
  const buttons = document.querySelectorAll<HTMLButtonElement>("[data-content-type]");
  buttons.forEach((button) => {
    button.addEventListener("click", () => {
      const type = (button.dataset.contentType ?? "") as ContentType;
      if (!CONTENT_ORDER.includes(type)) {
        return;
      }

      if (uiState.enabledContentTypes.has(type)) {
        if (uiState.enabledContentTypes.size === 1) {
          return;
        }
        uiState.enabledContentTypes.delete(type);
      } else {
        uiState.enabledContentTypes.add(type);
      }

      applyContentTypeSelection();
      const contentTypes = CONTENT_ORDER.filter((entry) =>
        uiState.enabledContentTypes.has(entry),
      );
      void persistImmediate({
        enabledContentTypes: contentTypes,
        fallbackMode: derivedFallbackMode(),
      });
    });
  });
}

function setupSidePreferenceTiles(): void {
  const buttons = document.querySelectorAll<HTMLButtonElement>("[data-panel-side]");
  buttons.forEach((button) => {
    button.addEventListener("click", () => {
      const side = (button.dataset.panelSide ?? "") as PanelSidePreference;
      if (side !== "left" && side !== "right") {
        return;
      }
      uiState.panelSidePreference = side;
      applySidePreferenceSelection();
      void persistImmediate({ panelSidePreference: side });
    });
  });
}

function applyPreferencesToUi(prefs: UserPreferences, initialLoad: boolean): void {
  lastOptionsSnapshot = prefs;
  byId<HTMLInputElement>("enabled").checked = prefs.enabled;
  byId<HTMLInputElement>("advancedEditing").checked = prefs.advancedEditing;
  const telemetryInput = document.getElementById("telemetryEnabled") as HTMLInputElement | null;
  if (telemetryInput) telemetryInput.checked = prefs.telemetryEnabled;
  if (initialLoad) {
    sitePreferences.load(prefs, activeTabContext.hostname);
  } else {
    sitePreferences.syncExternalPreferences(prefs);
  }

  uiState.panelUsagePercent = clamp(
    Math.round(prefs.panelOccupancyPercent),
    PANEL_USE_MIN_PERCENT,
    PANEL_USE_MAX_PERCENT,
  );
  uiState.whitespacePaddingPercent = clamp(
    prefs.whitespacePaddingPercent,
    PANEL_PADDING_MIN_PERCENT,
    PANEL_PADDING_MAX_PERCENT,
  );

  uiState.maxAssistBoxes = clampBoxCount(prefs.maxAssistBoxes);
  uiState.enabledContentTypes = new Set(
    prefs.enabledContentTypes.length > 0
      ? prefs.enabledContentTypes
      : DEFAULT_PREFERENCES.enabledContentTypes,
  );
  uiState.panelSidePreference = prefs.panelSidePreference;

  renderSizePreview();
  applyBoxCountSelection();
  applyContentTypeSelection();
  applySidePreferenceSelection();
}

async function loadOptions(): Promise<void> {
  const prefs = await getUserPreferences();
  applyPreferencesToUi(prefs, true);
}

async function saveEnabledImmediately(): Promise<void> {
  const enabled = byId<HTMLInputElement>("enabled").checked;
  await persistImmediate(
    { enabled },
    enabled ? "Extension enabled" : "Extension disabled",
  );
}

function initializeFeatureRequest(): void {
  const form = document.querySelector<HTMLFormElement>("#featureRequest");
  if (!form) return;
  const idea = byId<HTMLTextAreaElement>("featureIdea");
  const submit = form.querySelector("button")!;
  idea.addEventListener("input", () => { submit.disabled = !idea.value.trim(); });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const request = idea.value.trim();
    if (!request) return;
    const url = new URL(`https://github.com/${CONTRIBUTION_REPOSITORY}/issues/new`);
    url.searchParams.set("title", `Feature request: ${request.split(/\r?\n/)[0].slice(0, 100)}`);
    url.searchParams.set("body", `${request}\n\nAltView version: ${chrome.runtime.getManifest().version}`);
    window.open(url.href, "_blank", "noopener,noreferrer");
  });
}

function bootstrap(): void {
  initializeFeatureRequest();
  sitePreferences = new SitePreferencesController(
    (message) => setStatus(message, 5000),
    (visible) => {
      if (visible) renderSizePreview();
    },
    () => { layoutLibrary?.render(); siteCode?.render(); },
  );
  siteCode = new SiteCodeController(
    () => sitePreferences.selectedDomain,
    () => lastOptionsSnapshot.advancedEditing,
    (message) => setStatus(message, 1800),
  );

  if (document.getElementById("savedLayoutList")) {
    layoutLibrary = new LayoutLibrary(sitePreferences, () => activeLayoutTab);
    void layoutLibrary.refresh();
  }
  initializeLayoutAuthoring(() => activeLayoutTab);
  attachPanelCornerDragHandle();
  attachWhitespaceCornerDragHandle();

  setupBoxCountInput();
  setupContentTypeTiles();
  setupSidePreferenceTiles();

  byId<HTMLInputElement>("enabled").addEventListener("change", () => {
    void saveEnabledImmediately();
  });

  byId<HTMLInputElement>("advancedEditing").addEventListener("change", () => {
    const advancedEditing = byId<HTMLInputElement>("advancedEditing").checked;
    lastOptionsSnapshot = { ...lastOptionsSnapshot, advancedEditing };
    siteCode?.render();
    void persistImmediate({ advancedEditing }, advancedEditing ? "Advanced editing on" : "Advanced editing off");
  });

  const telemetryInput = document.getElementById("telemetryEnabled") as HTMLInputElement | null;
  telemetryInput?.addEventListener("change", () => {
    const telemetryEnabled = telemetryInput.checked;
    lastOptionsSnapshot = { ...lastOptionsSnapshot, telemetryEnabled };
    void persistImmediate(
      { telemetryEnabled },
      telemetryEnabled ? "Diagnostic reporting on" : "Diagnostic reporting off",
    );
  });

  window.addEventListener("resize", () => {
    renderSizePreview();
  });

  if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "sync" || !changes[STORAGE_KEYS.USER_PREFERENCES]) {
        return;
      }
      void getUserPreferences().then((prefs) => {
        applyPreferencesToUi(prefs, false);
      });
    });
  }

  if (typeof chrome !== "undefined" && chrome.tabs) {
    chrome.tabs.onActivated?.addListener(() => {
      void loadActiveTabContext().then(() => {
        void renderAdapterSafetyStatus();
        sitePreferences.selectActiveDomain(activeTabContext.hostname);
        void layoutLibrary?.refresh();
      });
    });
    chrome.tabs.onUpdated?.addListener((tabId, changeInfo) => {
      if (tabId === activeTabContext.tabId && (changeInfo.url || changeInfo.status === "complete")) {
        void loadActiveTabContext().then(() => {
          void renderAdapterSafetyStatus();
          sitePreferences.selectActiveDomain(activeTabContext.hostname);
          void layoutLibrary?.refresh();
        });
      }
    });
  }

  // The overview card's "Settings" link lands here, and what it points to is folded away.
  if (window.location.hash === "#local-ai-overview") {
    const advanced = document.getElementById("googleSearchAdvanced") as HTMLDetailsElement | null;
    if (advanced) advanced.open = true;
  }

  // 1. Load preferences and populate all UI controls immediately (takes <5ms)
  void loadOptions().catch(() => setStatus("Could not load settings. Please reopen configuration.", 5000));

  // 2. Query tab context asynchronously without blocking UI render
  void loadActiveTabContext().then(() => {
    void renderAdapterSafetyStatus();
    sitePreferences.selectActiveDomain(activeTabContext.hostname);
    void layoutLibrary?.refresh();
  });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap);
  } else {
    bootstrap();
  }
}
