/**
 * Lightweight performance instrumentation and logging for local dev diagnostics.
 * No external reporting — console-only, privacy-safe.
 */

const PREFIX = "MySpace";

let debugEnabled = false;

/**
 * Controls whether debug logging is active.
 */
export function setDebugEnabled(enabled: boolean): void {
  debugEnabled = enabled;
}

/**
 * Place a performance mark if the Performance API is available.
 */
export function perfMark(label: string): void {
  globalThis.performance?.mark(label);
}

/**
 * Measure duration between a start mark and now, returning milliseconds or null
 * if the Performance API is unavailable or the measurement fails.
 */
export function perfMeasure(label: string, startMark: string): number | null {
  try {
    const perf = globalThis.performance;
    if (!perf?.measure) return null;
    const entry = perf.measure(label, startMark);
    return entry.duration;
  } catch {
    return null;
  }
}

/**
 * Debug-level log. Only emits when `__DEV__` is true or debug mode is enabled
 * via `setDebugEnabled`.
 */
export function logDebug(tag: string, message: string, data?: unknown): void {
  const isDev =
    typeof __DEV__ !== "undefined" && __DEV__;

  if (!isDev && !debugEnabled) return;

  if (data !== undefined) {
    console.debug(`[${PREFIX}:${tag}]`, message, data);
  } else {
    console.debug(`[${PREFIX}:${tag}]`, message);
  }
}

/**
 * Warning-level log. Always emits.
 */
export function logWarn(tag: string, message: string, data?: unknown): void {
  if (data !== undefined) {
    console.warn(`[${PREFIX}:${tag}]`, message, data);
  } else {
    console.warn(`[${PREFIX}:${tag}]`, message);
  }
}

/**
 * Error-level log. Always emits.
 */
export function logError(tag: string, message: string, error?: unknown): void {
  if (error !== undefined) {
    console.error(`[${PREFIX}:${tag}]`, message, error);
  } else {
    console.error(`[${PREFIX}:${tag}]`, message);
  }
}

/** Latency budget in milliseconds for placement operations. */
const PLACEMENT_BUDGET_MS = 150;

/**
 * Compute how long a placement operation took and whether it fits within
 * the 150 ms budget.
 */
export function trackPlacementLatency(startTime: number): {
  latencyMs: number;
  withinBudget: boolean;
} {
  const latencyMs = globalThis.performance?.now
    ? globalThis.performance.now() - startTime
    : Date.now() - startTime;

  return {
    latencyMs,
    withinBudget: latencyMs <= PLACEMENT_BUDGET_MS,
  };
}

/** Ambient type for the build-time __DEV__ flag. */
declare const __DEV__: boolean | undefined;
