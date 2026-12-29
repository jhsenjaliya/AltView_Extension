import { STORAGE_KEYS } from "./storage";
import type { ClickedResult, SearchLogEntry } from "./local-ai-protocol";

export const LOCAL_SEARCH_LOG_MAX_ENTRIES = 500;
export const LOCAL_SEARCH_LOG_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const DEDUPE_WINDOW_MS = 5 * 60 * 1000;
const MAX_CLICKS_PER_ENTRY = 5;

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "do", "does", "for", "from",
  "has", "have", "how", "i", "in", "is", "it", "me", "my", "of", "on", "or",
  "so", "that", "the", "this", "to", "was", "we", "what", "when", "where",
  "which", "who", "why", "with", "you", "your",
]);

/** Serializes read-modify-write storage updates in-process to prevent concurrent lost writes. */
let writeQueue: Promise<void> = Promise.resolve();

function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(task, task);
  writeQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function isIncognito(explicit?: boolean): boolean {
  if (typeof explicit === "boolean") return explicit;
  try {
    return Boolean(chrome?.extension?.inIncognitoContext);
  } catch {
    return false;
  }
}

export function tokenizeQuery(text: string): string[] {
  const raw = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token));
  return Array.from(new Set(raw));
}

function pruneEntries(entries: SearchLogEntry[], now: number): SearchLogEntry[] {
  const cutoff = now - LOCAL_SEARCH_LOG_MAX_AGE_MS;
  return entries
    .filter(
      (entry) =>
        entry &&
        typeof entry.query === "string" &&
        typeof entry.timestamp === "number" &&
        entry.timestamp >= cutoff,
    )
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, LOCAL_SEARCH_LOG_MAX_ENTRIES);
}

async function readRawLog(): Promise<SearchLogEntry[]> {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return [];
  const data = await chrome.storage.local.get(STORAGE_KEYS.LOCAL_SEARCH_LOG);
  const raw = data?.[STORAGE_KEYS.LOCAL_SEARCH_LOG];
  return Array.isArray(raw) ? (raw as SearchLogEntry[]) : [];
}

async function writeRawLog(entries: SearchLogEntry[]): Promise<void> {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return;
  await chrome.storage.local.set({ [STORAGE_KEYS.LOCAL_SEARCH_LOG]: entries });
}

export async function getSearchLog(opts?: { now?: number; incognito?: boolean }): Promise<SearchLogEntry[]> {
  if (isIncognito(opts?.incognito)) return [];
  const now = opts?.now ?? Date.now();
  return pruneEntries(await readRawLog(), now);
}

export function recordSearchQuery(
  query: string,
  opts?: { now?: number; incognito?: boolean },
): Promise<SearchLogEntry | null> {
  if (isIncognito(opts?.incognito)) return Promise.resolve(null);
  const trimmed = query.trim();
  if (!trimmed) return Promise.resolve(null);

  return enqueueWrite(async () => {
    const now = opts?.now ?? Date.now();
    const normalizedKey = trimmed.toLowerCase().replace(/\s+/g, " ");
    const existing = pruneEntries(await readRawLog(), now);

    const recentMatch = existing.find(
      (entry) =>
        entry.query.toLowerCase().replace(/\s+/g, " ") === normalizedKey &&
        now - entry.timestamp <= DEDUPE_WINDOW_MS,
    );

    let updatedEntry: SearchLogEntry;
    let nextEntries: SearchLogEntry[];
    if (recentMatch) {
      updatedEntry = { ...recentMatch, timestamp: now };
      nextEntries = [updatedEntry, ...existing.filter((e) => e.id !== recentMatch.id)];
    } else {
      updatedEntry = {
        id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
        query: trimmed,
        normalizedTokens: tokenizeQuery(trimmed),
        timestamp: now,
        clickedResults: [],
      };
      nextEntries = [updatedEntry, ...existing];
    }

    await writeRawLog(pruneEntries(nextEntries, now));
    return updatedEntry;
  });
}

export function recordResultClick(
  query: string,
  click: ClickedResult,
  opts?: { now?: number; incognito?: boolean },
): Promise<void> {
  if (isIncognito(opts?.incognito)) return Promise.resolve();
  const trimmed = query.trim();
  if (!trimmed || !click.url) return Promise.resolve();

  return enqueueWrite(async () => {
    const now = opts?.now ?? Date.now();
    const normalizedKey = trimmed.toLowerCase().replace(/\s+/g, " ");
    const existing = pruneEntries(await readRawLog(), now);
    const sanitizedClick: ClickedResult = {
      title: click.title.trim().slice(0, 140),
      domain: click.domain.trim().slice(0, 80),
      url: click.url.trim().slice(0, 300),
    };

    const idx = existing.findIndex(
      (entry) => entry.query.toLowerCase().replace(/\s+/g, " ") === normalizedKey,
    );

    if (idx === -1) {
      // Upsert entry so fast clicks before the initial search write still persist
      const created: SearchLogEntry = {
        id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
        query: trimmed,
        normalizedTokens: tokenizeQuery(trimmed),
        timestamp: now,
        clickedResults: [sanitizedClick],
      };
      await writeRawLog(pruneEntries([created, ...existing], now));
      return;
    }

    const target = existing[idx]!;
    if (target.clickedResults.some((c) => c.url === sanitizedClick.url)) return;
    if (target.clickedResults.length >= MAX_CLICKS_PER_ENTRY) return;

    const updated: SearchLogEntry = {
      ...target,
      clickedResults: [...target.clickedResults, sanitizedClick],
    };
    const next = [...existing];
    next[idx] = updated;
    await writeRawLog(pruneEntries(next, now));
  });
}

export function clearSearchLog(): Promise<void> {
  return enqueueWrite(async () => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) return;
    await chrome.storage.local.remove(STORAGE_KEYS.LOCAL_SEARCH_LOG);
  });
}
