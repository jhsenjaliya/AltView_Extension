import { getUserPreferences } from "../shared/storage";
import {
  DAILY_REPORT_INTERVAL_MS,
  ERROR_DEDUPE_WINDOW_MS,
  FETCH_TIMEOUT_MS,
  MAX_FLUSH_PER_TRIGGER,
  MAX_PENDING_EVENTS,
  PENDING_EVENT_MAX_AGE_MS,
  POSTHOG_API_KEY,
  POSTHOG_CAPTURE_URL,
  TELEMETRY_APP,
  TELEMETRY_SOURCE,
  TELEMETRY_STORAGE_KEY,
  viewportBucket,
  type TelemetryComponent,
  type TelemetryEnvironment,
  type TelemetryErrorCategory,
  type TelemetryErrorMessage,
  type TelemetrySeverity,
  type TelemetryUsageKind,
  type TelemetryUsageMessage,
} from "../shared/telemetry";

declare const __ALTVIEW_TEST_BUILD__: boolean;

export interface PendingTelemetryEvent {
  event: string;
  timestamp: number;
  properties: Record<string, unknown>;
}

export interface TelemetryState {
  distinctId: string;
  firstSeenAt: number;
  lastActiveDay: string | null;
  activeDays: number;
  totalApplies: number;
  totalGoogleApplies: number;
  totalAdapterApplies: number;
  totalSavedViewApplies: number;
  totalErrors: number;
  periodApplies: number;
  periodGoogleApplies: number;
  periodAdapterApplies: number;
  periodSavedViewApplies: number;
  periodErrors: number;
  lastReportAt: number | null;
  recentErrors: Record<string, number>;
  pendingEvents: PendingTelemetryEvent[];
}

export interface TelemetryStorageArea {
  get(keys: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export interface PreferencesSummary {
  enabled: boolean;
  google_ai_side: string;
  google_extra_sections: string;
  google_result_density: string;
  google_maximize_space: boolean;
  google_related_searches_popup: boolean;
  google_time_filter: boolean;
  google_auto_expand_ai: boolean;
}

export interface TelemetryReporterOptions {
  storage: TelemetryStorageArea;
  fetchImpl?: typeof fetch;
  now?: () => number;
  version?: () => string;
  environment?: () => TelemetryEnvironment;
  isEnabled?: () => Promise<boolean>;
  getPreferencesSummary?: () => Promise<PreferencesSummary | null>;
  apiKey?: string;
  captureUrl?: string;
  fetchTimeoutMs?: number;
}

const MAX_RECENT_ERRORS = 40;
const MAX_QUEUE_DEPTH = 20;

const VALID_COMPONENTS = new Set<TelemetryComponent>([
  "google_search_adapter",
  "google_heal",
  "saved_view",
  "site_adapter",
  "background_telemetry",
]);

function utcDay(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function createDistinctId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `av-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function safeNonNegativeInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function detectEnvironment(): TelemetryEnvironment {
  if (typeof __ALTVIEW_TEST_BUILD__ !== "undefined" && __ALTVIEW_TEST_BUILD__) {
    return "test";
  }
  try {
    const manifest = chrome.runtime.getManifest();
    if (typeof manifest.update_url === "string" && manifest.update_url.trim().length > 0) {
      return "production";
    }
  } catch {
    // Non-extension context (e.g. unit tests).
  }
  return "development";
}

function resolveUsageComponent(kind: TelemetryUsageKind, explicit?: TelemetryComponent): TelemetryComponent {
  if (explicit && VALID_COMPONENTS.has(explicit)) return explicit;
  if (kind === "google") return "google_search_adapter";
  if (kind === "saved_view") return "saved_view";
  return "site_adapter";
}

function resolveErrorComponent(
  category: TelemetryErrorCategory,
  adapterId: string,
  explicit?: TelemetryComponent,
): TelemetryComponent {
  if (explicit && VALID_COMPONENTS.has(explicit)) return explicit;
  if (category === "heal") return "google_heal";
  if (adapterId === "google-search-ai-overview") return "google_search_adapter";
  if (adapterId === "saved-view") return "saved_view";
  return "site_adapter";
}

function classifySeverity(category: TelemetryErrorCategory, state: string): TelemetrySeverity {
  if (category === "heal") {
    if (state === "verified" || state === "repaired") return "info";
    if (state === "dropped") return "warning";
    return "error";
  }
  if (category === "adapter_declined") return "warning";
  return "error";
}

function readPendingEvents(raw: unknown, now: number): PendingTelemetryEvent[] {
  if (!Array.isArray(raw)) return [];
  const valid: PendingTelemetryEvent[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (
      typeof rec.event !== "string" ||
      !rec.event ||
      typeof rec.timestamp !== "number" ||
      !Number.isFinite(rec.timestamp) ||
      now - rec.timestamp > PENDING_EVENT_MAX_AGE_MS ||
      !rec.properties ||
      typeof rec.properties !== "object" ||
      Array.isArray(rec.properties)
    ) {
      continue;
    }
    valid.push({
      event: rec.event,
      timestamp: rec.timestamp,
      properties: rec.properties as Record<string, unknown>,
    });
  }
  return valid.slice(-MAX_PENDING_EVENTS);
}

function readTelemetryState(raw: unknown, now: number): TelemetryState {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const recentRaw = input.recentErrors && typeof input.recentErrors === "object"
    ? (input.recentErrors as Record<string, unknown>)
    : {};
  const recentErrors: Record<string, number> = {};
  for (const [key, value] of Object.entries(recentRaw)) {
    if (typeof value === "number" && Number.isFinite(value) && now - value < ERROR_DEDUPE_WINDOW_MS) {
      recentErrors[key] = value;
    }
  }
  return {
    distinctId: typeof input.distinctId === "string" && input.distinctId.trim()
      ? input.distinctId
      : createDistinctId(),
    firstSeenAt: typeof input.firstSeenAt === "number" && Number.isFinite(input.firstSeenAt)
      ? input.firstSeenAt
      : now,
    lastActiveDay: typeof input.lastActiveDay === "string" ? input.lastActiveDay : null,
    activeDays: safeNonNegativeInt(input.activeDays),
    totalApplies: safeNonNegativeInt(input.totalApplies),
    totalGoogleApplies: safeNonNegativeInt(input.totalGoogleApplies),
    totalAdapterApplies: safeNonNegativeInt(input.totalAdapterApplies),
    totalSavedViewApplies: safeNonNegativeInt(input.totalSavedViewApplies),
    totalErrors: safeNonNegativeInt(input.totalErrors),
    periodApplies: safeNonNegativeInt(input.periodApplies),
    periodGoogleApplies: safeNonNegativeInt(input.periodGoogleApplies),
    periodAdapterApplies: safeNonNegativeInt(input.periodAdapterApplies),
    periodSavedViewApplies: safeNonNegativeInt(input.periodSavedViewApplies),
    periodErrors: safeNonNegativeInt(input.periodErrors),
    lastReportAt: typeof input.lastReportAt === "number" && Number.isFinite(input.lastReportAt)
      ? input.lastReportAt
      : null,
    recentErrors,
    pendingEvents: readPendingEvents(input.pendingEvents, now),
  };
}

function pruneRecentErrors(recentErrors: Record<string, number>, now: number): Record<string, number> {
  const entries = Object.entries(recentErrors)
    .filter(([, ts]) => now - ts < ERROR_DEDUPE_WINDOW_MS)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_RECENT_ERRORS);
  return Object.fromEntries(entries);
}

function pushPendingEvent(
  pendingEvents: PendingTelemetryEvent[],
  entry: PendingTelemetryEvent,
): PendingTelemetryEvent[] {
  const next = [...pendingEvents, entry];
  return next.length > MAX_PENDING_EVENTS ? next.slice(next.length - MAX_PENDING_EVENTS) : next;
}

function touchActiveDay(state: TelemetryState, now: number): void {
  const today = utcDay(now);
  if (state.lastActiveDay !== today) {
    state.lastActiveDay = today;
    state.activeDays += 1;
  }
}

function consolidatedStats(state: TelemetryState, now: number): Record<string, number> {
  return {
    total_applies: state.totalApplies,
    total_google_applies: state.totalGoogleApplies,
    total_adapter_applies: state.totalAdapterApplies,
    total_saved_view_applies: state.totalSavedViewApplies,
    total_errors: state.totalErrors,
    period_applies: state.periodApplies,
    period_google_applies: state.periodGoogleApplies,
    period_adapter_applies: state.periodAdapterApplies,
    period_saved_view_applies: state.periodSavedViewApplies,
    period_errors: state.periodErrors,
    active_days: state.activeDays,
    days_since_install: Math.max(0, Math.floor((now - state.firstSeenAt) / DAILY_REPORT_INTERVAL_MS)),
  };
}

function resetPeriod(state: TelemetryState, now: number): void {
  state.periodApplies = 0;
  state.periodGoogleApplies = 0;
  state.periodAdapterApplies = 0;
  state.periodSavedViewApplies = 0;
  state.periodErrors = 0;
  state.lastReportAt = now;
}

/**
 * Serialized, lightweight, privacy-safe PostHog reporter running in the MV3 background worker.
 *
 * - Error/diagnostic events are sent immediately (deduplicated per signature for 30 min)
 *   and include consolidated usage statistics.
 * - Failed diagnostic events are buffered in local storage (bounded to MAX_PENDING_EVENTS)
 *   and retried opportunistically on the next telemetry event or browser startup — no timers.
 * - When there are no errors, a single daily usage heartbeat is sent at most once per 24 hours.
 */
export class TelemetryReporter {
  private readonly storage: TelemetryStorageArea;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly version: () => string;
  private readonly environment: () => TelemetryEnvironment;
  private readonly isEnabled: () => Promise<boolean>;
  private readonly getPreferencesSummary: () => Promise<PreferencesSummary | null>;
  private readonly apiKey: string;
  private readonly captureUrl: string;
  private readonly fetchTimeoutMs: number;
  private queue: Promise<void> = Promise.resolve();
  private pendingTasks = 0;

  constructor(options: TelemetryReporterOptions) {
    this.storage = options.storage;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
    this.version = options.version ?? (() => {
      try {
        return chrome.runtime.getManifest().version || "unknown";
      } catch {
        return "unknown";
      }
    });
    this.environment = options.environment ?? detectEnvironment;
    this.isEnabled = options.isEnabled ?? (async () => {
      if (this.environment() === "test") return false;
      try {
        return (await getUserPreferences()).telemetryEnabled;
      } catch {
        return false;
      }
    });
    this.getPreferencesSummary = options.getPreferencesSummary ?? (async () => {
      try {
        const prefs = await getUserPreferences();
        return {
          enabled: prefs.enabled,
          google_ai_side: prefs.googleSearchAiOverviewSide,
          google_extra_sections: prefs.googleSearchExtraSections,
          google_result_density: prefs.googleSearchResultDensity,
          google_maximize_space: prefs.googleSearchMaximizeContentSpace,
          google_related_searches_popup: prefs.googleSearchRelatedSearchesPopup,
          google_time_filter: prefs.googleSearchTimeFilter,
          google_auto_expand_ai: prefs.googleSearchAutoExpandAiOverview,
        };
      } catch {
        return null;
      }
    });
    this.apiKey = options.apiKey ?? POSTHOG_API_KEY;
    this.captureUrl = options.captureUrl ?? POSTHOG_CAPTURE_URL;
    this.fetchTimeoutMs = options.fetchTimeoutMs ?? FETCH_TIMEOUT_MS;
  }

  recordUsage(message: Omit<TelemetryUsageMessage, "type">): Promise<void> {
    return this.enqueue(async () => {
      if (!(await this.isEnabled())) return;
      const now = this.now();
      const state = await this.loadState(now);
      touchActiveDay(state, now);
      state.totalApplies += 1;
      state.periodApplies += 1;
      if (message.kind === "google") {
        state.totalGoogleApplies += 1;
        state.periodGoogleApplies += 1;
      } else if (message.kind === "saved_view") {
        state.totalSavedViewApplies += 1;
        state.periodSavedViewApplies += 1;
      } else {
        state.totalAdapterApplies += 1;
        state.periodAdapterApplies += 1;
      }

      const flushedAll = await this.flushPendingEvents(state);
      const dueForDaily = state.lastReportAt === null || now - state.lastReportAt >= DAILY_REPORT_INTERVAL_MS;
      if (dueForDaily && flushedAll) {
        const component = resolveUsageComponent(message.kind, message.component);
        const prefsSummary = await this.getPreferencesSummary();
        const sent = await this.capture(
          "altview_daily_usage",
          state.distinctId,
          this.withBaseProperties(component, {
            ...consolidatedStats(state, now),
            ...(prefsSummary ?? {}),
            trigger: "usage",
            usage_kind: message.kind,
            adapter_id: message.adapterId ?? null,
            hostname: message.hostname ?? null,
          }),
          now,
        );
        if (sent) resetPeriod(state, now);
      }

      await this.saveState(state);
    });
  }

  recordError(message: Omit<TelemetryErrorMessage, "type">): Promise<void> {
    return this.enqueue(async () => {
      if (!(await this.isEnabled())) return;
      const now = this.now();
      const state = await this.loadState(now);
      touchActiveDay(state, now);

      const severity = classifySeverity(message.category, message.state);
      const isFailure = severity !== "info";
      if (isFailure) {
        state.totalErrors += 1;
        state.periodErrors += 1;
      }

      const signature = [
        message.category,
        message.adapterId,
        message.state,
        message.reason ?? "",
        message.hostname ?? "",
        message.detail ?? "",
      ].join("|");
      const lastSent = state.recentErrors[signature];
      if (typeof lastSent === "number" && now - lastSent < ERROR_DEDUPE_WINDOW_MS) {
        await this.saveState(state);
        return;
      }

      const component = resolveErrorComponent(message.category, message.adapterId, message.component);
      const eventName = isFailure ? "altview_incompatibility" : "altview_heal";
      const prefsSummary = await this.getPreferencesSummary();
      const bucket = viewportBucket(message.viewportWidth);
      const properties = this.withBaseProperties(component, {
        ...consolidatedStats(state, now),
        ...(prefsSummary ?? {}),
        severity,
        category: message.category,
        adapter_id: message.adapterId,
        state: message.state,
        reason: message.reason,
        hostname: message.hostname ?? null,
        viewport_bucket: bucket,
        detail: message.detail ?? null,
      });

      const flushedAll = await this.flushPendingEvents(state);
      const sent = flushedAll
        ? await this.capture(eventName, state.distinctId, properties, now)
        : false;

      if (sent) {
        resetPeriod(state, now);
        state.recentErrors = pruneRecentErrors({ ...state.recentErrors, [signature]: now }, now);
      } else {
        // Buffer for next opportunistic retry and still dedupe so repeated offline errors
        // do not fill the local buffer with identical entries.
        state.pendingEvents = pushPendingEvent(state.pendingEvents, {
          event: eventName,
          timestamp: now,
          properties,
        });
        state.recentErrors = pruneRecentErrors({ ...state.recentErrors, [signature]: now }, now);
      }

      await this.saveState(state);
    });
  }

  maybeSendDailyReport(): Promise<void> {
    return this.enqueue(async () => {
      if (!(await this.isEnabled())) return;
      const now = this.now();
      const state = await this.loadState(now);
      const pendingBefore = state.pendingEvents.length;
      const flushedAll = await this.flushPendingEvents(state);
      let stateChanged = state.pendingEvents.length !== pendingBefore;

      const dueForDaily = state.lastReportAt !== null && now - state.lastReportAt >= DAILY_REPORT_INTERVAL_MS;
      const hasActivity = state.totalApplies > 0 || state.totalErrors > 0 || state.activeDays > 0;
      if (dueForDaily && hasActivity && flushedAll) {
        const prefsSummary = await this.getPreferencesSummary();
        const sent = await this.capture(
          "altview_daily_usage",
          state.distinctId,
          this.withBaseProperties("background_telemetry", {
            ...consolidatedStats(state, now),
            ...(prefsSummary ?? {}),
            trigger: "daily_check",
          }),
          now,
        );
        if (sent) {
          resetPeriod(state, now);
          stateChanged = true;
        }
      }

      if (stateChanged) {
        await this.saveState(state);
      }
    });
  }

  private withBaseProperties(
    component: TelemetryComponent,
    properties: Record<string, unknown>,
  ): Record<string, unknown> {
    const env = this.environment();
    return {
      app: TELEMETRY_APP,
      source: TELEMETRY_SOURCE,
      component,
      environment: env,
      extension_version: this.version(),
      tags: [TELEMETRY_APP, TELEMETRY_SOURCE, component, env],
      ...properties,
    };
  }

  /**
   * Attempts to send buffered failed events (oldest first), stopping on the first failure
   * so offline sessions do not waste network calls or service worker time.
   */
  private async flushPendingEvents(state: TelemetryState): Promise<boolean> {
    if (state.pendingEvents.length === 0) return true;
    const limit = Math.min(state.pendingEvents.length, MAX_FLUSH_PER_TRIGGER);
    let sentCount = 0;
    for (let i = 0; i < limit; i += 1) {
      const item = state.pendingEvents[i]!;
      const ok = await this.capture(
        item.event,
        state.distinctId,
        { ...item.properties, retried: true },
        item.timestamp,
      );
      if (!ok) break;
      sentCount += 1;
    }
    if (sentCount > 0) {
      state.pendingEvents = state.pendingEvents.slice(sentCount);
    }
    return sentCount === limit && state.pendingEvents.length === 0;
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    if (this.pendingTasks >= MAX_QUEUE_DEPTH) {
      // Drop excess burst work rather than accumulating unbounded in-memory work.
      return Promise.resolve();
    }
    this.pendingTasks += 1;
    const run = async () => {
      try {
        await task();
      } finally {
        this.pendingTasks = Math.max(0, this.pendingTasks - 1);
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  private async loadState(now: number): Promise<TelemetryState> {
    try {
      const stored = await this.storage.get(TELEMETRY_STORAGE_KEY);
      return readTelemetryState(stored?.[TELEMETRY_STORAGE_KEY], now);
    } catch {
      return readTelemetryState(null, now);
    }
  }

  private async saveState(state: TelemetryState): Promise<void> {
    try {
      await this.storage.set({ [TELEMETRY_STORAGE_KEY]: state });
    } catch {
      // Storage failure must never break extension behavior.
    }
  }

  private async capture(
    event: string,
    distinctId: string,
    properties: Record<string, unknown>,
    now: number,
  ): Promise<boolean> {
    if (!this.apiKey) return false;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller && this.fetchTimeoutMs > 0
      ? setTimeout(() => controller.abort(), this.fetchTimeoutMs)
      : null;
    try {
      const response = await this.fetchImpl(this.captureUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller?.signal,
        body: JSON.stringify({
          api_key: this.apiKey,
          event,
          distinct_id: distinctId,
          timestamp: new Date(now).toISOString(),
          properties: {
            $lib: "altview-extension",
            $ip: null,
            $geoip_disable: true,
            ...properties,
          },
        }),
      });
      if (!response.ok && this.environment() === "development") {
        console.warn(`[AltView telemetry] PostHog capture returned ${response.status} for ${event}`);
      }
      return response.ok;
    } catch (error) {
      if (this.environment() === "development") {
        console.warn(`[AltView telemetry] PostHog capture failed for ${event}:`, error);
      }
      return false;
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }
}

function parseComponent(value: unknown): TelemetryComponent | undefined {
  return typeof value === "string" && VALID_COMPONENTS.has(value as TelemetryComponent)
    ? (value as TelemetryComponent)
    : undefined;
}

export function installTelemetry(): TelemetryReporter | null {
  if (typeof chrome === "undefined" || !chrome.storage?.local || !chrome.runtime?.onMessage) {
    return null;
  }
  const reporter = new TelemetryReporter({
    storage: {
      get: (key) => chrome.storage.local.get(key),
      set: (items) => chrome.storage.local.set(items),
    },
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== "object") return false;
    if (message.type === "ALTVIEW_TELEMETRY_USAGE") {
      const kind: TelemetryUsageKind =
        message.kind === "google" || message.kind === "saved_view" ? message.kind : "adapter";
      void reporter
        .recordUsage({
          kind,
          component: parseComponent(message.component),
          adapterId: typeof message.adapterId === "string" ? message.adapterId : undefined,
          hostname: typeof message.hostname === "string" ? message.hostname : undefined,
        })
        .finally(() => {
          try {
            sendResponse({ ok: true });
          } catch {
            // Sender tab may already be closed.
          }
        });
      return true;
    }
    if (message.type === "ALTVIEW_TELEMETRY_ERROR") {
      const category: TelemetryErrorCategory =
        message.category === "adapter_safety" || message.category === "heal"
          ? message.category
          : "adapter_declined";
      void reporter
        .recordError({
          category,
          component: parseComponent(message.component),
          adapterId: typeof message.adapterId === "string" ? message.adapterId : "unknown",
          state: typeof message.state === "string" ? message.state : "unknown",
          reason: typeof message.reason === "string" ? message.reason : null,
          hostname: typeof message.hostname === "string" ? message.hostname : undefined,
          viewportWidth: typeof message.viewportWidth === "number" ? message.viewportWidth : undefined,
          detail: typeof message.detail === "string" ? message.detail : undefined,
        })
        .finally(() => {
          try {
            sendResponse({ ok: true });
          } catch {
            // Sender tab may already be closed.
          }
        });
      return true;
    }
    return false;
  });

  chrome.runtime.onStartup?.addListener(() => {
    void reporter.maybeSendDailyReport();
  });

  return reporter;
}
