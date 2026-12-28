/**
 * Privacy-safe diagnostic and usage telemetry message helpers.
 *
 * Only content-free metadata (event/reason codes, hostname, coarse viewport bucket, extension
 * version, component/environment tags, and aggregate usage counts) is ever sent — never search
 * queries, URL paths, or page text.
 */

export const POSTHOG_API_KEY = "phc_o9nQDAQjEgsPcamE8pCnhv7ekA8CmA2VQXechLju9LA9";
export const POSTHOG_CAPTURE_URL = "https://us.i.posthog.com/capture/";
export const TELEMETRY_APP = "altview";
export const TELEMETRY_SOURCE = "chrome_extension";
export const TELEMETRY_STORAGE_KEY = "altview_telemetry_state";
export const DAILY_REPORT_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const ERROR_DEDUPE_WINDOW_MS = 30 * 60 * 1000;
export const PENDING_EVENT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_PENDING_EVENTS = 10;
export const MAX_FLUSH_PER_TRIGGER = 5;
export const FETCH_TIMEOUT_MS = 5000;

export type TelemetryEnvironment = "production" | "development" | "test";

export type TelemetryComponent =
  | "google_search_adapter"
  | "google_heal"
  | "saved_view"
  | "site_adapter"
  | "background_telemetry";

export type TelemetrySeverity = "error" | "warning" | "info";

export type TelemetryUsageKind = "google" | "adapter" | "saved_view";

export type TelemetryErrorCategory = "adapter_safety" | "adapter_declined" | "heal";

export interface TelemetryUsageMessage {
  type: "ALTVIEW_TELEMETRY_USAGE";
  kind: TelemetryUsageKind;
  component?: TelemetryComponent;
  adapterId?: string;
  hostname?: string;
}

export interface TelemetryErrorMessage {
  type: "ALTVIEW_TELEMETRY_ERROR";
  category: TelemetryErrorCategory;
  component?: TelemetryComponent;
  adapterId: string;
  state: string;
  reason: string | null;
  hostname?: string;
  viewportWidth?: number;
  detail?: string;
}

export type TelemetryMessage = TelemetryUsageMessage | TelemetryErrorMessage;

/** Coarse viewport width bucket so exact screen sizes are never reported. */
export function viewportBucket(width: number | undefined): string | null {
  if (typeof width !== "number" || !Number.isFinite(width) || width <= 0) return null;
  if (width < 1000) return "<1000";
  if (width < 1280) return "1000-1279";
  if (width < 1600) return "1280-1599";
  if (width < 1920) return "1600-1919";
  return "1920+";
}

function sendTelemetryMessage(message: TelemetryMessage): void {
  if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;
  try {
    void Promise.resolve(chrome.runtime.sendMessage(message)).catch(() => {});
  } catch {
    // The extension context can be invalidated while the page is still open.
  }
}

export function sendTelemetryUsage(payload: Omit<TelemetryUsageMessage, "type">): void {
  sendTelemetryMessage({ type: "ALTVIEW_TELEMETRY_USAGE", ...payload });
}

export function sendTelemetryError(payload: Omit<TelemetryErrorMessage, "type">): void {
  sendTelemetryMessage({ type: "ALTVIEW_TELEMETRY_ERROR", ...payload });
}
