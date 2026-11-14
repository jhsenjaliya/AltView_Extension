import { DEFAULT_PREFERENCES } from "../shared/constants";
import { SitePreferencesController } from "./site-preferences";
import { SAFETY_REASON_TEXT, type SafetyReason } from "../content/adapters/google-search-safety";
import {
  removeDomainPreset,
  resolveDomainPlacementPreset,
  upsertDomainPreset,
} from "../shared/domain-placement-presets";
import {
  getUserPreferences,
  isValidRemoteEndpoint,
  saveUserPreferences,
} from "../shared/storage";
import type {
  ContentSourceMode,
  ContentType,
  FallbackMode,
  PanelSidePreference,
  PanelTheme,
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
  | "weather"
  | "latest_news"
  | "joke"
  | "quote"
  | "photo_day"
  | "market"
  | "history"
  | "ads";

const CONTENT_ORDER: ContentType[] = [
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
  "remote",
];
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
  pathname: string;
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
  pathname: "/",
};

let sitePreferences: SitePreferencesController;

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

/** Says why the Google layout is off for the current tab after a safety failure. */
async function renderAdapterSafetyStatus(): Promise<void> {
  const line = document.getElementById("adapterSafetyStatus");
  const tabId = activeTabContext.tabId;
  if (!line || tabId === null || typeof chrome === "undefined" || !chrome.storage?.session) {
    return;
  }
  const key = `adapterSafety:${tabId}`;
  const show = (value: unknown): void => {
    const record = value as { state?: string; reason?: string | null } | undefined;
    if (!record?.state) {
      line.hidden = true;
      line.textContent = "";
      return;
    }
    const text = SAFETY_REASON_TEXT[record.reason as SafetyReason] ?? "Google's own layout was restored on this page.";
    line.textContent = `Google layout is off for this page. ${text} Reload the page to try again.`;
    line.hidden = false;
  };
  try {
    show((await chrome.storage.session.get(key))[key]);
    chrome.storage.onChanged?.addListener((changes, areaName) => {
      if (areaName === "session" && changes[key]) show(changes[key].newValue);
    });
  } catch {
    line.hidden = true;
  }
}

async function loadActiveTabContext(): Promise<void> {
  if (typeof chrome === "undefined" || !chrome.tabs?.query) {
    return;
  }

  try {
    const queryTab = async (): Promise<chrome.tabs.Tab | undefined> => {
      const focusedTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (focusedTabs.length > 0 && focusedTabs[0]) {
        return focusedTabs[0];
      }
      const currentTabs = await chrome.tabs.query({ active: true, currentWindow: true });
      return currentTabs[0];
    };

    const timeout = new Promise<undefined>((resolve) => setTimeout(resolve, 400));
    const activeTab = await Promise.race([queryTab(), timeout]);

    activeTabContext.tabId = typeof activeTab?.id === "number" ? activeTab.id : null;

    const url = activeTab?.url;
    if (!url) {
      activeTabContext.hostname = "";
      activeTabContext.pathname = "/";
      return;
    }

    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
      activeTabContext.hostname = parsed.hostname.toLowerCase();
      activeTabContext.pathname = parsed.pathname || "/";
    } catch {
      activeTabContext.hostname = "";
      activeTabContext.pathname = "/";
    }
  } catch {
    activeTabContext.tabId = null;
    activeTabContext.hostname = "";
    activeTabContext.pathname = "/";
  }
}

function selectedTheme(): PanelTheme {
  const checked = document.querySelector<HTMLInputElement>(
    'input[name="panelTheme"]:checked',
  );
  const value = checked?.value ?? "matched";
  if (
    value === "matched" ||
    value === "mist" ||
    value === "integrated" ||
    value === "warm" ||
    value === "sage" ||
    value === "cloud"
  ) {
    return value;
  }
  return "matched";
}

function setSelectedTheme(theme: PanelTheme): void {
  const radio = document.querySelector<HTMLInputElement>(
    `input[name="panelTheme"][value="${theme}"]`,
  );
  if (radio) {
    radio.checked = true;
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

function derivedContentSource(): ContentSourceMode {
  const hasRemote = uiState.enabledContentTypes.has("remote");
  const hasLocal = LOCAL_FALLBACK_ORDER.some((mode) =>
    uiState.enabledContentTypes.has(mode),
  );

  if (hasRemote && hasLocal) {
    return "hybrid";
  }
  if (hasRemote) {
    return "remote";
  }
  return "local";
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

function updateRemoteEndpointVisibility(): void {
  const remoteGroup = byId<HTMLDivElement>("remoteEndpointGroup");
  remoteGroup.hidden = !uiState.enabledContentTypes.has("remote");
}

function loadApiAccountInputs(): void {
  const api = DEFAULT_PREFERENCES.apiAccounts;
  byId<HTMLInputElement>("weatherLocation").value = api.weatherLocation;
  byId<HTMLInputElement>("openWeatherApiKey").value = api.openWeatherApiKey;
  byId<HTMLInputElement>("newsApiKey").value = api.newsApiKey;
  byId<HTMLInputElement>("newsCountryCode").value = api.newsCountryCode;
  byId<HTMLInputElement>("apiNinjasApiKey").value = api.apiNinjasApiKey;
  byId<HTMLInputElement>("nasaApiKey").value = api.nasaApiKey;
  byId<HTMLInputElement>("marketAssetId").value = api.marketAssetId;
  byId<HTMLInputElement>("marketCurrency").value = api.marketCurrency;
}

function readApiAccountInputs(): typeof DEFAULT_PREFERENCES.apiAccounts {
  return {
    weatherLocation: byId<HTMLInputElement>("weatherLocation").value.trim(),
    openWeatherApiKey: byId<HTMLInputElement>("openWeatherApiKey").value.trim(),
    newsApiKey: byId<HTMLInputElement>("newsApiKey").value.trim(),
    newsCountryCode: byId<HTMLInputElement>("newsCountryCode").value.trim().toLowerCase() || "us",
    apiNinjasApiKey: byId<HTMLInputElement>("apiNinjasApiKey").value.trim(),
    nasaApiKey: byId<HTMLInputElement>("nasaApiKey").value.trim() || "DEMO_KEY",
    marketAssetId: byId<HTMLInputElement>("marketAssetId").value.trim().toLowerCase() || "bitcoin",
    marketCurrency: byId<HTMLInputElement>("marketCurrency").value.trim().toLowerCase() || "usd",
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

/**
 * Follows one pointer drag on a preview handle. Capturing the pointer keeps the release
 * delivered even when it happens outside the small popup, so a drag can never stay "stuck"
 * and keep resizing on later mouse moves.
 */
function trackDrag(
  handle: HTMLElement,
  downEvent: PointerEvent,
  onMove: (moveEvent: PointerEvent) => void,
): void {
  try {
    handle.setPointerCapture(downEvent.pointerId);
  } catch {
    // Synthetic events have no capturable pointer; window listeners still cover them.
  }

  const onEnd = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onEnd);
    window.removeEventListener("pointercancel", onEnd);
    handle.removeEventListener("lostpointercapture", onEnd);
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

    trackDrag(handle, event, onPointerMove);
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

    trackDrag(handle, event, onPointerMove);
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
  });
}

function applyBoxCountSelection(): void {
  const buttons = document.querySelectorAll<HTMLButtonElement>("[data-box-count]");
  buttons.forEach((button) => {
    const count = Number(button.dataset.boxCount);
    setActiveButton(button, count === uiState.maxAssistBoxes);
  });
}

function applyContentTypeSelection(): void {
  const buttons = document.querySelectorAll<HTMLButtonElement>("[data-content-type]");
  buttons.forEach((button) => {
    const type = (button.dataset.contentType ?? "") as ContentType;
    setActiveButton(button, uiState.enabledContentTypes.has(type));
  });
  updateRemoteEndpointVisibility();
}

function applySidePreferenceSelection(): void {
  const buttons = document.querySelectorAll<HTMLButtonElement>("[data-panel-side]");
  buttons.forEach((button) => {
    const side = (button.dataset.panelSide ?? "") as PanelSidePreference;
    setActiveButton(button, side === uiState.panelSidePreference);
  });
}

async function refreshCurrentSitePresetStatus(): Promise<void> {
  const summary = byId<HTMLDivElement>("currentSiteSummary");
  const status = byId<HTMLDivElement>("currentSitePresetStatus");
  const saveButton = byId<HTMLButtonElement>("saveCurrentSitePreset");
  const clearButton = byId<HTMLButtonElement>("clearCurrentSitePreset");
  const enabledToggle = byId<HTMLInputElement>("preferDomainPlacementPresets");

  if (!activeTabContext.hostname) {
    summary.textContent = "Open the popup on a normal web page to manage a site preset.";
    status.textContent = "No active page detected.";
    saveButton.disabled = true;
    clearButton.disabled = true;
    enabledToggle.disabled = true;
    return;
  }

  enabledToggle.disabled = false;
  summary.textContent = `${activeTabContext.hostname}${activeTabContext.pathname}`;

  const prefs = await getUserPreferences();
  enabledToggle.checked = prefs.preferDomainPlacementPresets;

  const match = resolveDomainPlacementPreset(
    prefs,
    activeTabContext.hostname,
    activeTabContext.pathname,
  );

  if (match.source === "user") {
    status.textContent = "Using your saved placement preset for this page path.";
  } else if (match.source === "system") {
    status.textContent = "Using a built-in domain preset. Save to override it for this page path.";
  } else if (prefs.preferDomainPlacementPresets) {
    status.textContent = "No saved preset for this page. Detection will run normally.";
  } else {
    status.textContent = "Domain presets are disabled. Detection will run normally.";
  }

  saveButton.disabled = !prefs.preferDomainPlacementPresets || activeTabContext.tabId === null;
  clearButton.disabled = activeTabContext.tabId === null || match.source !== "user";
}

async function saveCurrentSitePresetFromTab(): Promise<void> {
  if (
    typeof chrome === "undefined" ||
    !chrome.tabs?.sendMessage ||
    activeTabContext.tabId === null ||
    !activeTabContext.hostname
  ) {
    setStatus("Active page is not available.");
    return;
  }

  const response = await chrome.tabs.sendMessage(activeTabContext.tabId, {
    type: "MYSPACE_ASSIST_CAPTURE_CURRENT_PLACEMENT",
  }).catch(() => null);

  const preset = response?.preset;
  if (!preset) {
    setStatus("No safe visible panel to save yet.");
    return;
  }

  const prefs = await getUserPreferences();
  await saveUserPreferences({
    domainPlacementPresets: upsertDomainPreset(prefs.domainPlacementPresets, preset),
  });

  setStatus("Saved site preset.");
  await refreshCurrentSitePresetStatus();

  void chrome.tabs.sendMessage(activeTabContext.tabId, {
    type: "MYSPACE_ASSIST_TAB_ACTIVATED",
  }).catch(() => undefined);
}

async function clearCurrentSitePresetOverride(): Promise<void> {
  if (!activeTabContext.hostname) {
    return;
  }

  const prefs = await getUserPreferences();
  await saveUserPreferences({
    domainPlacementPresets: removeDomainPreset(
      prefs.domainPlacementPresets,
      activeTabContext.hostname,
      activeTabContext.pathname,
    ),
  });

  setStatus("Cleared site preset.");
  await refreshCurrentSitePresetStatus();

  if (typeof chrome !== "undefined" && chrome.tabs?.sendMessage && activeTabContext.tabId !== null) {
    void chrome.tabs.sendMessage(activeTabContext.tabId, {
      type: "MYSPACE_ASSIST_TAB_ACTIVATED",
    }).catch(() => undefined);
  }
}

function setupBoxCountTiles(): void {
  const buttons = document.querySelectorAll<HTMLButtonElement>("[data-box-count]");
  buttons.forEach((button) => {
    button.addEventListener("click", () => {
      const count = Number(button.dataset.boxCount);
      uiState.maxAssistBoxes = clampBoxCount(count);
      applyBoxCountSelection();
    });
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
    });
  });
}

function closeConfigSurface(): void {
  // In a popup window.close() works; in a side panel it's a no-op.
  // Scroll to top so the user sees the saved status message.
  try {
    window.close();
  } catch {
    // ignore — side panel or full-page tab
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function loadOptions(): Promise<void> {
  const prefs = await getUserPreferences();

  byId<HTMLInputElement>("enabled").checked = prefs.enabled;
  sitePreferences.load(prefs, activeTabContext.hostname);
  byId<HTMLInputElement>("heroCompanionPlacementEnabled").checked =
    prefs.heroCompanionPlacementEnabled;
  byId<HTMLInputElement>("preferDomainPlacementPresets").checked =
    prefs.preferDomainPlacementPresets;
  byId<HTMLInputElement>("providerRecommendationsEnabled").checked =
    prefs.providerRecommendationsEnabled;
  byId<HTMLInputElement>("remoteEndpoint").value = prefs.remoteEndpoint;
  byId<HTMLInputElement>("debugShowAllWhitespace").checked =
    prefs.debugShowAllWhitespace;
  byId<HTMLInputElement>("weatherLocation").value = prefs.apiAccounts.weatherLocation;
  byId<HTMLInputElement>("openWeatherApiKey").value = prefs.apiAccounts.openWeatherApiKey;
  byId<HTMLInputElement>("newsApiKey").value = prefs.apiAccounts.newsApiKey;
  byId<HTMLInputElement>("newsCountryCode").value = prefs.apiAccounts.newsCountryCode;
  byId<HTMLInputElement>("apiNinjasApiKey").value = prefs.apiAccounts.apiNinjasApiKey;
  byId<HTMLInputElement>("nasaApiKey").value = prefs.apiAccounts.nasaApiKey;
  byId<HTMLInputElement>("marketAssetId").value = prefs.apiAccounts.marketAssetId;
  byId<HTMLInputElement>("marketCurrency").value = prefs.apiAccounts.marketCurrency;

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

  setSelectedTheme(prefs.panelTheme);

  renderSizePreview();
  applyBoxCountSelection();
  applyContentTypeSelection();
  applySidePreferenceSelection();
  await refreshCurrentSitePresetStatus();
}

async function saveOptions(): Promise<void> {
  const enabled = byId<HTMLInputElement>("enabled").checked;

  ensurePercentConstraints();

  if (!sitePreferences.validate()) return;

  const contentTypes = CONTENT_ORDER.filter((type) =>
    uiState.enabledContentTypes.has(type),
  );

  const remoteEndpointInput = byId<HTMLInputElement>("remoteEndpoint");
  const remoteEndpointInputValue = remoteEndpointInput.value.trim();
  // The endpoint field is hidden unless the Remote tile is on; a stale value there must not
  // silently block saving everything else.
  const remoteEnabled = uiState.enabledContentTypes.has("remote");
  if (remoteEnabled && !isValidRemoteEndpoint(remoteEndpointInputValue)) {
    remoteEndpointInput.setCustomValidity("Use a blank or HTTPS remote endpoint.");
    remoteEndpointInput.reportValidity();
    setStatus("Remote endpoint must use HTTPS");
    return;
  }
  remoteEndpointInput.setCustomValidity("");
  const remoteEndpoint = isValidRemoteEndpoint(remoteEndpointInputValue)
    ? remoteEndpointInputValue
    : "";

  await saveUserPreferences({
    enabled,
    preferDomainPlacementPresets: byId<HTMLInputElement>("preferDomainPlacementPresets").checked,
    panelOccupancyPercent: Math.round(uiState.panelUsagePercent),
    whitespacePaddingPercent: Math.round(uiState.whitespacePaddingPercent),
    maxAssistBoxes: uiState.maxAssistBoxes,
    panelSidePreference: uiState.panelSidePreference,
    enabledContentTypes: contentTypes,
    domainSettings: sitePreferences.getDomainSettings(),
    googleSearchAiOverviewSide: sitePreferences.getAiOverviewSide(),
    ...sitePreferences.getGoogleLayoutPreferences(),
    fallbackMode: derivedFallbackMode(),
    contentSource: derivedContentSource(),
    remoteEndpoint,
    apiAccounts: readApiAccountInputs(),
    panelTheme: selectedTheme(),
    providerRecommendationsEnabled: byId<HTMLInputElement>(
      "providerRecommendationsEnabled",
    ).checked,
    debugShowAllWhitespace: byId<HTMLInputElement>("debugShowAllWhitespace").checked,
    heroCompanionPlacementEnabled: byId<HTMLInputElement>("heroCompanionPlacementEnabled").checked,
  });

  setStatus("Saved");
  await broadcastPreferencesChanged();
  closeConfigSurface();
}

async function broadcastPreferencesChanged(): Promise<void> {
  if (typeof chrome === "undefined" || !chrome.tabs?.query) {
    return;
  }
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (typeof tab.id === "number") {
        chrome.tabs.sendMessage(tab.id, {
          type: "MYSPACE_ASSIST_PREFERENCES_CHANGED",
        }).catch(() => undefined);
      }
    }
  } catch {
    // ignore
  }
}

async function saveEnabledImmediately(): Promise<void> {
  const enabled = byId<HTMLInputElement>("enabled").checked;
  await saveUserPreferences({ enabled });
  setStatus(enabled ? "Extension enabled" : "Extension disabled", 1600);
  void broadcastPreferencesChanged();
}

async function saveDomainPresetPreferenceImmediately(): Promise<void> {
  const preferDomainPlacementPresets = byId<HTMLInputElement>(
    "preferDomainPlacementPresets",
  ).checked;
  await saveUserPreferences({
    preferDomainPlacementPresets,
  });
  setStatus(
    preferDomainPlacementPresets ? "Domain presets enabled" : "Domain presets disabled",
    1600,
  );
  await refreshCurrentSitePresetStatus();

  if (typeof chrome !== "undefined" && chrome.tabs?.sendMessage && activeTabContext.tabId !== null) {
    void chrome.tabs.sendMessage(activeTabContext.tabId, {
      type: "MYSPACE_ASSIST_TAB_ACTIVATED",
    }).catch(() => undefined);
  }
}


function bootstrap(): void {
  sitePreferences = new SitePreferencesController((message) => setStatus(message, 5000));
  loadApiAccountInputs();

  attachPanelCornerDragHandle();
  attachWhitespaceCornerDragHandle();

  setupBoxCountTiles();
  setupContentTypeTiles();
  setupSidePreferenceTiles();

  byId<HTMLInputElement>("remoteEndpoint").addEventListener("input", (event) => {
    const input = event.currentTarget as HTMLInputElement;
    input.setCustomValidity(
      isValidRemoteEndpoint(input.value) ? "" : "Use a blank or HTTPS remote endpoint.",
    );
  });

  byId<HTMLInputElement>("enabled").addEventListener("change", () => {
    void saveEnabledImmediately();
  });

  byId<HTMLInputElement>("preferDomainPlacementPresets").addEventListener("change", () => {
    void saveDomainPresetPreferenceImmediately();
  });

  byId<HTMLButtonElement>("saveCurrentSitePreset").addEventListener("click", () => {
    void saveCurrentSitePresetFromTab();
  });

  byId<HTMLButtonElement>("clearCurrentSitePreset").addEventListener("click", () => {
    void clearCurrentSitePresetOverride();
  });

  byId<HTMLButtonElement>("saveButton").addEventListener("click", () => {
    void saveOptions().catch(() => setStatus("Could not save settings. Please try again.", 5000));
  });

  byId<HTMLButtonElement>("closeButtonFooter").addEventListener("click", () => {
    closeConfigSurface();
  });

  window.addEventListener("resize", () => {
    renderSizePreview();
  });

  // 1. Load preferences and populate all UI controls immediately (takes <5ms)
  void loadOptions().catch(() => setStatus("Could not load settings. Please reopen configuration.", 5000));

  // 2. Query tab context asynchronously without blocking UI render
  void loadActiveTabContext().then(() => {
    void renderAdapterSafetyStatus();
    sitePreferences.selectActiveDomain(activeTabContext.hostname);
    return refreshCurrentSitePresetStatus();
  });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap);
  } else {
    bootstrap();
  }
}
