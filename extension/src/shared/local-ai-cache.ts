import type { ContextSummaryItem, SerpResult } from "./local-ai-protocol";

export const LOCAL_AI_QUERY_CACHE_KEY = "altview_local_ai_query_cache";
export const LOCAL_AI_QUERY_CACHE_MAX_ENTRIES = 25;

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

export function hasSessionQueryCache(): boolean {
  return !isIncognitoContext() && sessionStorageArea() !== null;
}

export function buildQueryCacheKey(query: string, useHistory: boolean): string {
  const normalized = query.trim().toLowerCase().replace(/\s+/g, " ");
  return `${normalized}|${useHistory ? "h" : "n"}`;
}

async function readCacheMap(): Promise<CacheMap> {
  const area = sessionStorageArea();
  if (!area) return {};
  try {
    const raw = await area.get(LOCAL_AI_QUERY_CACHE_KEY);
    const value = raw?.[LOCAL_AI_QUERY_CACHE_KEY];
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return value as CacheMap;
  } catch {
    return {};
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
): Promise<StoredLocalAiCacheEntry | null> {
  if (isIncognitoContext() || ttlMinutes <= 0) return null;
  const key = buildQueryCacheKey(query, useHistory);
  if (key.startsWith("|")) return null;
  const map = await readCacheMap();
  const entry = map[key];
  if (!entry || typeof entry.text !== "string" || !entry.text.trim()) return null;
  const ttlMs = ttlMinutes * 60_000;
  if (typeof entry.cachedAt !== "number" || now - entry.cachedAt > ttlMs) {
    delete map[key];
    await writeCacheMap(map);
    return null;
  }
  return entry;
}

export async function writeCachedOverview(
  query: string,
  useHistory: boolean,
  entry: Omit<StoredLocalAiCacheEntry, "cachedAt">,
  ttlMinutes: number,
  now = Date.now(),
): Promise<void> {
  if (isIncognitoContext() || ttlMinutes <= 0 || !entry.text.trim()) return;
  const key = buildQueryCacheKey(query, useHistory);
  if (key.startsWith("|")) return;
  const map = await readCacheMap();
  map[key] = { ...entry, cachedAt: now };
  await writeCacheMap(pruneMap(map));
}

export async function deleteCachedOverview(query: string, useHistory: boolean): Promise<void> {
  if (isIncognitoContext()) return;
  const key = buildQueryCacheKey(query, useHistory);
  if (key.startsWith("|")) return;
  const map = await readCacheMap();
  if (!(key in map)) return;
  delete map[key];
  await writeCacheMap(map);
}

export async function clearLocalAiQueryCache(): Promise<void> {
  const area = sessionStorageArea();
  if (!area) return;
  try {
    await area.remove(LOCAL_AI_QUERY_CACHE_KEY);
  } catch {
    // Ignore
  }
}
