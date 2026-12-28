import { getUserPreferences } from "../shared/storage";
import {
  DAILY_REPORT_INTERVAL_MS,
  ERROR_DEDUPE_WINDOW_MS,
  POSTHOG_API_KEY,
  POSTHOG_CAPTURE_URL,
  TELEMETRY_STORAGE_KEY,
  viewportBucket,
  type TelemetryErrorMessage,
  type TelemetryUsageMessage,
} from "../shared/telemetry";

export interface TelemetryState {
  distinctId: string;
  firstSeenAt: number;
  lastActiveDay: string | null;
  activeDays: number;
  totalApplies: number;
  totalGoogleApplies: number;
  totalSavedViewApplies: number;
  totalErrors: number;
  periodApplies: number;
  periodGoogleApplies: number;
  periodSavedViewApplies: number;
  periodErrors: number;
  lastReportAt: number | null;
  recentErrors: Record<string, number>;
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
  isEnabled?: () => Promise<boolean>;
  getPreferencesSummary?: () => Promise<PreferencesSummary | null>;
  apiKey?: string;
  captureUrl?: string;
}

const MAX_RECENT_ERRORS = 40;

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
    totalSavedViewApplies: safeNonNegativeInt(input.totalSavedViewApplies),
    totalErrors: safeNonNegativeInt(input.totalErrors),
    periodApplies: safeNonNegativeInt(input.periodApplies),
    periodGoogleApplies: safeNonNegativeInt(input.periodGoogleApplies),
    periodSavedViewApplies: safeNonNegativeInt(input.periodSavedViewApplies),
    periodErrors: safeNonNegativeInt(input.periodErrors),
    lastReportAt: typeof input.lastReportAt === "number" && Number.isFinite(input.lastReportAt)
      ? input.lastReportAt
      : null,
    recentErrors,
  };
}

function pruneRecentErrors(recentErrors: Record<string, number>, now: number): Record<string, number> {
  const entries = Object.entries(recentErrors)
    .filter(([, ts]) => now - ts < ERROR_DEDUPE_WINDOW_MS)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_RECENT_ERRORS);
  return Object.fromEntries(entries);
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
    total_saved_view_applies: state.totalSavedViewApplies,
    total_errors: state.totalErrors,
    period_applies: state.periodApplies,
    period_google_applies: state.periodGoogleApplies,
    period_saved_view_applies: state.periodSavedViewApplies,
    period_errors: state.periodErrors,
    active_days: state.activeDays,
    days_since_install: Math.max(0, Math.floor((now - state.firstSeenAt) / DAILY_REPORT_INTERVAL_MS)),
  };
}

function resetPeriod(state: TelemetryState, now: number): void {
  state.periodApplies = 0;
  state.periodGoogleApplies = 0;
  state.periodSavedViewApplies = 0;
  state.periodErrors = 0;
  state.lastReportAt = now;
}

/**
 * Serialized, privacy-safe PostHog reporter running in the MV3 background service worker.
 *
 * - Error/incompatibility events are sent immediately (deduplicated per signature for 30 min)
 *   and include consolidated usage statistics.
 * - When there are no errors, a single daily usage heartbeat is sent at most once per 24 hours.
 */
export class TelemetryReporter {
  private readonly storage: TelemetryStorageArea;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly version: () => string;
  private readonly isEnabled: () => Promise<boolean>;
  private readonly getPreferencesSummary: () => Promise<PreferencesSummary | null>;
  private readonly apiKey: string;
  private readonly captureUrl: string;
  private queue: Promise<void> = Promise.resolve();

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
    this.isEnabled = options.isEnabled ?? (async () => (await getUserPreferences()).telemetryEnabled);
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
      }

      const dueForDaily = state.lastReportAt === null || now - state.lastReportAt >= DAILY_REPORT_INTERVAL_MS;
      if (dueForDaily) {
        const prefsSummary = await this.getPreferencesSummary();
        const sent = await this.capture("altview_daily_usage", state.distinctId, {
          ...consolidatedStats(state, now),
          ...(prefsSummary ?? {}),
          trigger: "usage",
          extension_version: this.version(),
        }, now);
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
      state.totalErrors += 1;
      state.periodErrors += 1;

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

      const prefsSummary = await this.getPreferencesSummary();
      const bucket = viewportBucket(message.viewportWidth);
      const sent = await this.capture("altview_incompatibility", state.distinctId, {
        ...consolidatedStats(state, now),
        ...(prefsSummary ?? {}),
        category: message.category,
        adapter_id: message.adapterId,
        state: message.state,
        reason: message.reason,
        hostname: message.hostname ?? null,
        viewport_bucket: bucket,
        detail: message.detail ?? null,
        extension_version: this.version(),
      }, now);

      if (sent) {
        resetPeriod(state, now);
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
      if (state.lastReportAt === null || now - state.lastReportAt < DAILY_REPORT_INTERVAL_MS) {
        return;
      }
      if (state.totalApplies === 0 && state.totalErrors === 0 && state.activeDays === 0) {
        return;
      }
      const prefsSummary = await this.getPreferencesSummary();
      const sent = await this.capture("altview_daily_usage", state.distinctId, {
        ...consolidatedStats(state, now),
        ...(prefsSummary ?? {}),
        trigger: "daily_check",
        extension_version: this.version(),
      }, now);
      if (sent) {
        resetPeriod(state, now);
        await this.saveState(state);
      }
    });
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.queue.then(task, task);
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
    try {
      const response = await this.fetchImpl(this.captureUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: this.apiKey,
          event,
          distinct_id: distinctId,
          timestamp: new Date(now).toISOString(),
          properties: {
            $lib: "altview-extension",
            $ip: null,
            ...properties,
          },
        }),
      });
      return response.ok;
    } catch {
      return false;
    }
  }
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

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || typeof message !== "object") return false;
    if (message.type === "ALTVIEW_TELEMETRY_USAGE") {
      const kind = message.kind === "google" || message.kind === "saved_view" ? message.kind : "adapter";
      void reporter.recordUsage({
        kind,
        adapterId: typeof message.adapterId === "string" ? message.adapterId : undefined,
        hostname: typeof message.hostname === "string" ? message.hostname : undefined,
      });
      return false;
    }
    if (message.type === "ALTVIEW_TELEMETRY_ERROR") {
      const category = message.category === "adapter_safety" || message.category === "heal"
        ? message.category
        : "adapter_declined";
      void reporter.recordError({
        category,
        adapterId: typeof message.adapterId === "string" ? message.adapterId : "unknown",
        state: typeof message.state === "string" ? message.state : "unknown",
        reason: typeof message.reason === "string" ? message.reason : null,
        hostname: typeof message.hostname === "string" ? message.hostname : undefined,
        viewportWidth: typeof message.viewportWidth === "number" ? message.viewportWidth : undefined,
        detail: typeof message.detail === "string" ? message.detail : undefined,
      });
      return false;
    }
    return false;
  });

  chrome.runtime.onStartup?.addListener(() => {
    void reporter.maybeSendDailyReport();
  });

  return reporter;
}
