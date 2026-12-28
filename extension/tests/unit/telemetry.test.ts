import { describe, expect, it, vi } from "vitest";
import {
  TelemetryReporter,
  type TelemetryState,
  type TelemetryStorageArea,
} from "../../src/background/telemetry";
import {
  DAILY_REPORT_INTERVAL_MS,
  ERROR_DEDUPE_WINDOW_MS,
  MAX_PENDING_EVENTS,
  PENDING_EVENT_MAX_AGE_MS,
  POSTHOG_API_KEY,
  POSTHOG_CAPTURE_URL,
  TELEMETRY_APP,
  TELEMETRY_SOURCE,
  TELEMETRY_STORAGE_KEY,
  viewportBucket,
} from "../../src/shared/telemetry";

function memoryStorage(): TelemetryStorageArea & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  return {
    data,
    async get(key: string) {
      return { [key]: data[key] };
    },
    async set(items: Record<string, unknown>) {
      Object.assign(data, items);
    },
  };
}

function captureBody(fetchMock: ReturnType<typeof vi.fn>, callIndex = 0) {
  const [, init] = fetchMock.mock.calls[callIndex] as [string, RequestInit];
  return JSON.parse(String(init.body)) as {
    api_key: string;
    event: string;
    distinct_id: string;
    timestamp: string;
    properties: Record<string, unknown>;
  };
}

describe("PostHog TelemetryReporter", () => {
  it("reports usage once per 24 hours with standard app/source/component/environment attributes", async () => {
    const storage = memoryStorage();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    let clock = Date.UTC(2026, 11, 27, 10, 0, 0);
    const reporter = new TelemetryReporter({
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => clock,
      version: () => "0.2.0",
      environment: () => "production",
      isEnabled: async () => true,
      getPreferencesSummary: async () => ({
        enabled: true,
        google_ai_side: "right",
        google_extra_sections: "side",
        google_result_density: "compact",
        google_maximize_space: false,
        google_related_searches_popup: true,
        google_time_filter: true,
        google_auto_expand_ai: true,
      }),
    });

    // First use triggers initial daily usage report.
    await reporter.recordUsage({
      kind: "google",
      component: "google_search_adapter",
      adapterId: "google-search-ai-overview",
      hostname: "www.google.com",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe(POSTHOG_CAPTURE_URL);
    const first = captureBody(fetchMock, 0);
    expect(first.api_key).toBe(POSTHOG_API_KEY);
    expect(first.event).toBe("altview_daily_usage");
    expect(first.properties.$lib).toBe("altview-extension");
    expect(first.properties.$ip).toBeNull();
    expect(first.properties.$geoip_disable).toBe(true);
    expect(first.properties.app).toBe(TELEMETRY_APP);
    expect(first.properties.source).toBe(TELEMETRY_SOURCE);
    expect(first.properties.component).toBe("google_search_adapter");
    expect(first.properties.environment).toBe("production");
    expect(first.properties.tags).toEqual([
      TELEMETRY_APP,
      TELEMETRY_SOURCE,
      "google_search_adapter",
      "production",
    ]);
    expect(first.properties.usage_kind).toBe("google");
    expect(first.properties.adapter_id).toBe("google-search-ai-overview");
    expect(first.properties.hostname).toBe("www.google.com");
    expect(first.properties.total_applies).toBe(1);
    expect(first.properties.total_google_applies).toBe(1);
    expect(first.properties.total_adapter_applies).toBe(0);
    expect(first.properties.period_applies).toBe(1);
    expect(first.properties.active_days).toBe(1);
    expect(first.properties.extension_version).toBe("0.2.0");

    // Additional uses within 24h accumulate locally without sending.
    clock += 2 * 60 * 60 * 1000;
    await reporter.recordUsage({ kind: "google", hostname: "www.google.com" });
    await reporter.recordUsage({ kind: "adapter", adapterId: "vedapath", hostname: "vedapath.app" });
    await reporter.recordUsage({ kind: "saved_view", hostname: "www.reddit.com" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // After 24h, daily check sends consolidated stats under background_telemetry component.
    clock += DAILY_REPORT_INTERVAL_MS;
    await reporter.maybeSendDailyReport();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const second = captureBody(fetchMock, 1);
    expect(second.event).toBe("altview_daily_usage");
    expect(second.distinct_id).toBe(first.distinct_id);
    expect(second.properties.component).toBe("background_telemetry");
    expect(second.properties.total_applies).toBe(4);
    expect(second.properties.total_google_applies).toBe(2);
    expect(second.properties.total_adapter_applies).toBe(1);
    expect(second.properties.total_saved_view_applies).toBe(1);
    expect(second.properties.period_applies).toBe(3);
    expect(second.properties.period_google_applies).toBe(1);
    expect(second.properties.period_adapter_applies).toBe(1);
    expect(second.properties.period_saved_view_applies).toBe(1);
    expect(second.properties.trigger).toBe("daily_check");
  });

  it("sends error reports immediately with severity, component, and consolidated stats, and deduplicates repeats", async () => {
    const storage = memoryStorage();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    let clock = Date.UTC(2026, 11, 27, 10, 0, 0);
    const reporter = new TelemetryReporter({
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => clock,
      version: () => "0.2.0",
      environment: () => "production",
      isEnabled: async () => true,
      getPreferencesSummary: async () => null,
    });

    await reporter.recordUsage({ kind: "google", hostname: "www.google.com" });
    clock += 5 * 60 * 1000;
    await reporter.recordUsage({ kind: "google", hostname: "www.google.com" });
    await reporter.recordUsage({ kind: "saved_view", hostname: "www.reddit.com" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await reporter.recordError({
      category: "adapter_declined",
      adapterId: "google-search-ai-overview",
      state: "declined",
      reason: "BASELINE_DRIFT",
      hostname: "www.google.com",
      viewportWidth: 1440,
      detail: "centerColumn",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const errPayload = captureBody(fetchMock, 1);
    expect(errPayload.event).toBe("altview_incompatibility");
    expect(errPayload.properties.component).toBe("google_search_adapter");
    expect(errPayload.properties.severity).toBe("warning");
    expect(errPayload.properties.category).toBe("adapter_declined");
    expect(errPayload.properties.reason).toBe("BASELINE_DRIFT");
    expect(errPayload.properties.hostname).toBe("www.google.com");
    expect(errPayload.properties.viewport_bucket).toBe("1280-1599");
    expect(errPayload.properties.detail).toBe("centerColumn");
    expect(errPayload.properties.total_applies).toBe(3);
    expect(errPayload.properties.total_google_applies).toBe(2);
    expect(errPayload.properties.total_saved_view_applies).toBe(1);
    expect(errPayload.properties.period_applies).toBe(2);
    expect(errPayload.properties.total_errors).toBe(1);
    expect(errPayload.properties.period_errors).toBe(1);

    // Same error within dedupe window does not fire another network request.
    clock += 5 * 60 * 1000;
    await reporter.recordError({
      category: "adapter_declined",
      adapterId: "google-search-ai-overview",
      state: "declined",
      reason: "BASELINE_DRIFT",
      hostname: "www.google.com",
      viewportWidth: 1440,
      detail: "centerColumn",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // After dedupe window expires, the error can report again and includes accumulated error count.
    clock += ERROR_DEDUPE_WINDOW_MS;
    await reporter.recordError({
      category: "adapter_declined",
      adapterId: "google-search-ai-overview",
      state: "declined",
      reason: "BASELINE_DRIFT",
      hostname: "www.google.com",
      viewportWidth: 1440,
      detail: "centerColumn",
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const secondErr = captureBody(fetchMock, 2);
    expect(secondErr.properties.total_errors).toBe(3);
    expect(secondErr.properties.period_errors).toBe(2);
  });

  it("emits altview_heal with info severity for successful heals without incrementing error counts", async () => {
    const storage = memoryStorage();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    const clock = Date.UTC(2026, 11, 27, 10, 0, 0);
    const reporter = new TelemetryReporter({
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => clock,
      version: () => "0.2.0",
      environment: () => "production",
      isEnabled: async () => true,
      getPreferencesSummary: async () => null,
    });

    await reporter.recordError({
      category: "heal",
      component: "google_heal",
      adapterId: "google-search-ai-overview",
      state: "verified",
      reason: null,
      hostname: "www.google.com",
      detail: "aiOverview",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const payload = captureBody(fetchMock, 0);
    expect(payload.event).toBe("altview_heal");
    expect(payload.properties.component).toBe("google_heal");
    expect(payload.properties.severity).toBe("info");
    expect(payload.properties.total_errors).toBe(0);
    expect(payload.properties.period_errors).toBe(0);
  });

  it("does not send anything when telemetry is disabled or in test environment", async () => {
    const storage = memoryStorage();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    const disabledReporter = new TelemetryReporter({
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
      isEnabled: async () => false,
    });

    await disabledReporter.recordUsage({ kind: "google", hostname: "www.google.com" });
    await disabledReporter.recordError({
      category: "adapter_safety",
      adapterId: "google-search-ai-overview",
      state: "disabled",
      reason: "POST_APPLY_OVERLAP",
      hostname: "www.google.com",
    });
    await disabledReporter.maybeSendDailyReport();

    const testEnvReporter = new TelemetryReporter({
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
      environment: () => "test",
    });
    await testEnvReporter.recordUsage({ kind: "google", hostname: "www.google.com" });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("preserves period counts when a daily usage request fails", async () => {
    const storage = memoryStorage();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true });
    const clock = Date.UTC(2026, 11, 27, 10, 0, 0);
    const reporter = new TelemetryReporter({
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => clock,
      environment: () => "production",
      isEnabled: async () => true,
      getPreferencesSummary: async () => null,
    });

    await reporter.recordUsage({ kind: "google", hostname: "www.google.com" });
    await reporter.recordUsage({ kind: "google", hostname: "www.google.com" });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retryPayload = captureBody(fetchMock, 1);
    expect(retryPayload.properties.period_applies).toBe(2);
    expect(retryPayload.properties.total_applies).toBe(2);
  });

  it("buffers failed diagnostic events locally (bounded) and flushes them on the next opportunity", async () => {
    const storage = memoryStorage();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: true });
    let clock = Date.UTC(2026, 11, 27, 10, 0, 0);
    const reporter = new TelemetryReporter({
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => clock,
      environment: () => "production",
      isEnabled: async () => true,
      getPreferencesSummary: async () => null,
    });

    // Offline failure buffers the diagnostic event locally.
    await reporter.recordError({
      category: "adapter_safety",
      adapterId: "google-search-ai-overview",
      state: "disabled",
      reason: "POST_APPLY_OVERLAP",
      hostname: "www.google.com",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const saved = storage.data[TELEMETRY_STORAGE_KEY] as TelemetryState;
    expect(saved.pendingEvents).toHaveLength(1);
    expect(saved.pendingEvents[0]!.event).toBe("altview_incompatibility");

    // Next usage flushes the pending event first, then sends the daily usage report.
    clock += 60 * 1000;
    await reporter.recordUsage({ kind: "google", hostname: "www.google.com" });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const retried = captureBody(fetchMock, 1);
    expect(retried.event).toBe("altview_incompatibility");
    expect(retried.properties.retried).toBe(true);
    expect(retried.properties.reason).toBe("POST_APPLY_OVERLAP");

    const usage = captureBody(fetchMock, 2);
    expect(usage.event).toBe("altview_daily_usage");

    const afterFlush = storage.data[TELEMETRY_STORAGE_KEY] as TelemetryState;
    expect(afterFlush.pendingEvents).toHaveLength(0);
  });

  it("caps local pending buffer to MAX_PENDING_EVENTS and drops expired entries", async () => {
    const storage = memoryStorage();
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    let clock = Date.UTC(2026, 11, 27, 10, 0, 0);
    const reporter = new TelemetryReporter({
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => clock,
      environment: () => "production",
      isEnabled: async () => true,
      getPreferencesSummary: async () => null,
    });

    for (let i = 0; i < MAX_PENDING_EVENTS + 4; i += 1) {
      await reporter.recordError({
        category: "adapter_safety",
        adapterId: "google-search-ai-overview",
        state: "disabled",
        reason: `ERR_${i}`,
        hostname: "www.google.com",
      });
    }

    const saved = storage.data[TELEMETRY_STORAGE_KEY] as TelemetryState;
    expect(saved.pendingEvents).toHaveLength(MAX_PENDING_EVENTS);
    // Oldest entries were dropped (FIFO).
    expect(saved.pendingEvents[0]!.properties.reason).toBe("ERR_4");
    expect(saved.pendingEvents[MAX_PENDING_EVENTS - 1]!.properties.reason).toBe(`ERR_${MAX_PENDING_EVENTS + 3}`);

    // Advance past max age and verify expired entries are discarded without sending.
    fetchMock.mockClear();
    fetchMock.mockResolvedValue({ ok: true });
    clock += PENDING_EVENT_MAX_AGE_MS + 1000;
    await reporter.maybeSendDailyReport();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("aborts hung PostHog requests after fetchTimeoutMs and buffers the event", async () => {
    const storage = memoryStorage();
    const fetchMock = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    });
    const reporter = new TelemetryReporter({
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
      environment: () => "production",
      isEnabled: async () => true,
      getPreferencesSummary: async () => null,
      fetchTimeoutMs: 15,
    });

    await reporter.recordError({
      category: "adapter_safety",
      adapterId: "google-search-ai-overview",
      state: "disabled",
      reason: "TIMEOUT_TEST",
      hostname: "www.google.com",
    });

    const saved = storage.data[TELEMETRY_STORAGE_KEY] as TelemetryState;
    expect(saved.pendingEvents).toHaveLength(1);
    expect(saved.pendingEvents[0]!.properties.reason).toBe("TIMEOUT_TEST");
  });

  it("maps viewport widths to coarse buckets", () => {
    expect(viewportBucket(undefined)).toBeNull();
    expect(viewportBucket(900)).toBe("<1000");
    expect(viewportBucket(1100)).toBe("1000-1279");
    expect(viewportBucket(1440)).toBe("1280-1599");
    expect(viewportBucket(1665)).toBe("1600-1919");
    expect(viewportBucket(2560)).toBe("1920+");
  });
});
