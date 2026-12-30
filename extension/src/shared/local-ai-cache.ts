import { normalizeGoogleSearchTab, type GoogleSearchTab } from "./google-search-tab";
import type { ContextSummaryItem, SerpResult } from "./local-ai-protocol";
import { createWriteQueue } from "./write-queue";

export const LOCAL_AI_QUERY_CACHE_KEY = "altview_local_ai_query_cache";
export const LOCAL_AI_QUERY_CACHE_MAX_ENTRIES = 25;
export const LOCAL_AI_CACHE_MESSAGE_TYPE = "ALTVIEW_LOCAL_AI_CACHE";

const enqueueCacheWrite = createWriteQueue();

export interface StoredLocalAiCacheEntry {
  text: string;
  serpResults: SerpResult[];
  contextSummary: {
    serpCount: number;
    historyItems: ContextSummaryItem[];
    historyConnected: boolean;
    usedHistory: boolean;
  } | null;
  turns: Array<{ user: string; assistant: string }>;
  cachedAt: number;
}

type CacheMap = Record<string, StoredLocalAiCacheEntry>;

function sessionStorageArea(): chrome.storage.StorageArea | null {
  try {
    if (
      typeof chrome !== "undefined" &&
      typeof chrome.storage?.session?.get === "function" &&
      typeof chrome.storage?.session?.set === "function"
    ) {
      return chrome.storage.session;
    }
  } catch {
    // Ignore inaccessible storage
  }
  return null;
}

function isIncognitoContext(): boolean {
  try {
    return Boolean(chrome?.extension?.inIncognitoContext);
  } catch {
    return false;
  }
}

function canSendRuntimeMessage(): boolean {
  try {
    return typeof chrome !== "undefined" && typeof chrome.runtime?.sendMessage === "function";
  } catch {
    return false;
  }
}

async function sendCacheMessage<T>(payload: Record<string, unknown>): Promise<T | null> {
  if (!canSendRuntimeMessage()) return null;
  try {
    const res = await chrome.runtime.sendMessage({
      type: LOCAL_AI_CACHE_MESSAGE_TYPE,
      ...payload,
    });
    return (res ?? null) as T | null;
  } catch {
    return null;
  }
}

export function hasSessionQueryCache(): boolean {
  return !isIncognitoContext() && (sessionStorageArea() !== null || canSendRuntimeMessage());
}

export function buildQueryCacheKey(
  query: string,
  useHistory: boolean,
  tab: GoogleSearchTab = "all",
): string {
  const normalized = query.trim().toLowerCase().replace(/\s+/g, " ");
  const normalizedTab = normalizeGoogleSearchTab(tab);
  const historyFlag = useHistory ? "h" : "n";
  return normalizedTab === "all"
    ? `${normalized}|${historyFlag}`
    : `${normalized}|${historyFlag}|${normalizedTab}`;
}

/**
 * The cache, or null when this context may not use session storage: content scripts can see the API,
 * but its calls are refused there, so they go through the background worker instead.
 */
async function readCacheMap(): Promise<CacheMap | null> {
  const area = sessionStorageArea();
  if (!area) return null;
  try {
    const raw = await area.get(LOCAL_AI_QUERY_CACHE_KEY);
    const value = raw?.[LOCAL_AI_QUERY_CACHE_KEY];
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return value as CacheMap;
  } catch {
    return null;
  }
}

async function writeCacheMap(map: CacheMap): Promise<void> {
  const area = sessionStorageArea();
  if (!area) return;
  try {
    await area.set({ [LOCAL_AI_QUERY_CACHE_KEY]: map });
  } catch {
    // Ignore storage quota or shutdown errors
  }
}

function pruneMap(map: CacheMap, maxEntries = LOCAL_AI_QUERY_CACHE_MAX_ENTRIES): CacheMap {
  const entries = Object.entries(map).sort((a, b) => (b[1]?.cachedAt ?? 0) - (a[1]?.cachedAt ?? 0));
  const kept: CacheMap = {};
  for (const [k, v] of entries.slice(0, maxEntries)) {
    kept[k] = v;
  }
  return kept;
}

export async function readCachedOverview(
  query: string,
  useHistory: boolean,
  ttlMinutes: number,
  now = Date.now(),
  tab: GoogleSearchTab = "all",
): Promise<StoredLocalAiCacheEntry | null> {
  if (isIncognitoContext() || ttlMinutes <= 0) return null;
  const normalizedTab = normalizeGoogleSearchTab(tab);
  const key = buildQueryCacheKey(query, useHistory, normalizedTab);
  if (key.startsWith("|")) return null;
  return enqueueCacheWrite(async () => {
    const map = await readCacheMap();
    if (!map) {
      const res = await sendCacheMessage<{ entry?: StoredLocalAiCacheEntry | null }>({
        action: "get",
        query,
        useHistory,
        tab: normalizedTab,
        ttlMinutes,
        now,
      });
      return res?.entry ?? null;
    }
    const entry = map[key];
    if (!entry || typeof entry.text !== "string" || !entry.text.trim()) return null;
    const ttlMs = ttlMinutes * 60_000;
    if (typeof entry.cachedAt !== "number" || now - entry.cachedAt > ttlMs) {
      delete map[key];
      await writeCacheMap(map);
      return null;
    }
    return entry;
  });
}

export async function writeCachedOverview(
  query: string,
  useHistory: boolean,
  entry: Omit<StoredLocalAiCacheEntry, "cachedAt">,
  ttlMinutes: number,
  now = Date.now(),
  tab: GoogleSearchTab = "all",
): Promise<void> {
  if (isIncognitoContext() || ttlMinutes <= 0 || !entry.text.trim()) return;
  const normalizedTab = normalizeGoogleSearchTab(tab);
  const key = buildQueryCacheKey(query, useHistory, normalizedTab);
  if (key.startsWith("|")) return;
  await enqueueCacheWrite(async () => {
    const map = await readCacheMap();
    if (!map) {
      await sendCacheMessage({
        action: "set",
        query,
        useHistory,
        tab: normalizedTab,
        entry,
        ttlMinutes,
        now,
      });
      return;
    }
    map[key] = { ...entry, cachedAt: now };
    await writeCacheMap(pruneMap(map));
  });
}

export async function deleteCachedOverview(
  query: string,
  useHistory: boolean,
  tab: GoogleSearchTab = "all",
): Promise<void> {
  if (isIncognitoContext()) return;
  const normalizedTab = normalizeGoogleSearchTab(tab);
  const key = buildQueryCacheKey(query, useHistory, normalizedTab);
  if (key.startsWith("|")) return;
  await enqueueCacheWrite(async () => {
    const map = await readCacheMap();
    if (!map) {
      await sendCacheMessage({ action: "delete", query, useHistory, tab: normalizedTab });
      return;
    }
    if (!(key in map)) return;
    delete map[key];
    await writeCacheMap(map);
  });
}

export async function clearLocalAiQueryCache(): Promise<void> {
  await enqueueCacheWrite(async () => {
    const area = sessionStorageArea();
    if (!area) {
      await sendCacheMessage({ action: "clear" });
      return;
    }
    try {
      await area.remove(LOCAL_AI_QUERY_CACHE_KEY);
    } catch {
      // Ignore
    }
  });
}
