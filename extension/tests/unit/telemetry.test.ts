import { describe, expect, it, vi } from "vitest";
import { TelemetryReporter, type TelemetryStorageArea } from "../../src/background/telemetry";
import {
  DAILY_REPORT_INTERVAL_MS,
  ERROR_DEDUPE_WINDOW_MS,
  POSTHOG_API_KEY,
  POSTHOG_CAPTURE_URL,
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
  it("reports usage once per 24 hours when there are no errors", async () => {
    const storage = memoryStorage();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    let clock = Date.UTC(2026, 11, 27, 10, 0, 0);
    const reporter = new TelemetryReporter({
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => clock,
      version: () => "0.1.0",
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
    await reporter.recordUsage({ kind: "google", adapterId: "google-search-ai-overview", hostname: "www.google.com" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe(POSTHOG_CAPTURE_URL);
    const first = captureBody(fetchMock, 0);
    expect(first.api_key).toBe(POSTHOG_API_KEY);
    expect(first.event).toBe("altview_daily_usage");
    expect(first.properties.total_applies).toBe(1);
    expect(first.properties.total_google_applies).toBe(1);
    expect(first.properties.period_applies).toBe(1);
    expect(first.properties.active_days).toBe(1);
    expect(first.properties.extension_version).toBe("0.1.0");

    // Additional uses within 24h accumulate locally without sending.
    clock += 2 * 60 * 60 * 1000;
    await reporter.recordUsage({ kind: "google", hostname: "www.google.com" });
    await reporter.recordUsage({ kind: "saved_view", hostname: "www.reddit.com" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // After 24h, next usage (or daily check) sends consolidated stats.
    clock += DAILY_REPORT_INTERVAL_MS;
    await reporter.maybeSendDailyReport();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const second = captureBody(fetchMock, 1);
    expect(second.event).toBe("altview_daily_usage");
    expect(second.distinct_id).toBe(first.distinct_id);
    expect(second.properties.total_applies).toBe(3);
    expect(second.properties.total_google_applies).toBe(2);
    expect(second.properties.total_saved_view_applies).toBe(1);
    expect(second.properties.period_applies).toBe(2);
    expect(second.properties.period_google_applies).toBe(1);
    expect(second.properties.period_saved_view_applies).toBe(1);
    expect(second.properties.trigger).toBe("daily_check");
  });

  it("sends error reports immediately with consolidated usage stats and deduplicates repeats", async () => {
    const storage = memoryStorage();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    let clock = Date.UTC(2026, 11, 27, 10, 0, 0);
    const reporter = new TelemetryReporter({
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => clock,
      version: () => "0.1.0",
      isEnabled: async () => true,
      getPreferencesSummary: async () => null,
    });

    await reporter.recordUsage({ kind: "google", hostname: "www.google.com" });
    clock += 5 * 60 * 1000;
    await reporter.recordUsage({ kind: "google", hostname: "www.google.com" });
    await reporter.recordUsage({ kind: "saved_view", hostname: "www.reddit.com" });
    expect(fetchMock).toHaveBeenCalledTimes(1); // Only the first daily report so far.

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
    expect(errPayload.properties.category).toBe("adapter_declined");
    expect(errPayload.properties.reason).toBe("BASELINE_DRIFT");
    expect(errPayload.properties.hostname).toBe("www.google.com");
    expect(errPayload.properties.viewport_bucket).toBe("1280-1599");
    expect(errPayload.properties.detail).toBe("centerColumn");
    // Consolidated usage stats are attached right onto the error report.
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

    // After dedupe window expires, the error can report again and includes the accumulated error count.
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

  it("does not send anything when telemetry is disabled", async () => {
    const storage = memoryStorage();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    const reporter = new TelemetryReporter({
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
      isEnabled: async () => false,
    });

    await reporter.recordUsage({ kind: "google", hostname: "www.google.com" });
    await reporter.recordError({
      category: "adapter_safety",
      adapterId: "google-search-ai-overview",
      state: "disabled",
      reason: "POST_APPLY_OVERLAP",
      hostname: "www.google.com",
    });
    await reporter.maybeSendDailyReport();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("preserves period counts when the PostHog request fails", async () => {
    const storage = memoryStorage();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true });
    const clock = Date.UTC(2026, 11, 27, 10, 0, 0);
    const reporter = new TelemetryReporter({
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => clock,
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

  it("maps viewport widths to coarse buckets", () => {
    expect(viewportBucket(undefined)).toBeNull();
    expect(viewportBucket(900)).toBe("<1000");
    expect(viewportBucket(1100)).toBe("1000-1279");
    expect(viewportBucket(1440)).toBe("1280-1599");
    expect(viewportBucket(1665)).toBe("1600-1919");
    expect(viewportBucket(2560)).toBe("1920+");
  });
});
