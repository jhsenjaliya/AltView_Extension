import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STORAGE_KEYS } from "../../src/shared/storage";
import {
  clearSearchLog,
  getSearchLog,
  LOCAL_SEARCH_LOG_MAX_AGE_MS,
  LOCAL_SEARCH_LOG_MAX_ENTRIES,
  recordResultClick,
  recordSearchQuery,
  tokenizeQuery,
} from "../../src/shared/local-search-log";

function installMockLocalStorage() {
  const store: Record<string, unknown> = {};
  const local = {
    get: vi.fn((keys: string | string[]) => {
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of list) {
        if (k in store) out[k] = store[k];
      }
      return Promise.resolve(out);
    }),
    set: vi.fn((items: Record<string, unknown>) => {
      Object.assign(store, items);
      return Promise.resolve();
    }),
    remove: vi.fn((keys: string | string[]) => {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) delete store[k];
      return Promise.resolve();
    }),
  };
  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: { local },
    extension: { inIncognitoContext: false },
  };
  return { store, local };
}

describe("local-search-log", () => {
  let mock: ReturnType<typeof installMockLocalStorage>;

  beforeEach(() => {
    mock = installMockLocalStorage();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("tokenizes queries by lowercasing, stripping punctuation, and removing stopwords", () => {
    expect(tokenizeQuery("What is the best ergonomic chair under $500?")).toEqual([
      "best",
      "ergonomic",
      "chair",
      "under",
      "500",
    ]);
  });

  it("records a search query and deduplicates identical queries within 5 minutes", async () => {
    const t0 = 1_700_000_000_000;
    const first = await recordSearchQuery("Vitest vs Jest", { now: t0 });
    expect(first).not.toBeNull();
    expect(first?.normalizedTokens).toEqual(["vitest", "vs", "jest"]);

    const second = await recordSearchQuery("  vitest vs jest ", { now: t0 + 60_000 });
    expect(second?.id).toBe(first?.id);
    expect(second?.timestamp).toBe(t0 + 60_000);

    const log = await getSearchLog({ now: t0 + 60_000 });
    expect(log).toHaveLength(1);
  });

  it("attaches clicked results to the matching recent query up to 5 unique URLs", async () => {
    const t0 = 1_700_000_000_000;
    await recordSearchQuery("chrome prompt api streaming", { now: t0 });
    for (let i = 1; i <= 7; i++) {
      await recordResultClick(
        "chrome prompt api streaming",
        { title: `Doc ${i}`, domain: "developer.chrome.com", url: `https://developer.chrome.com/doc/${i}` },
        { now: t0 + i * 1000 },
      );
    }
    // Duplicate URL should not be added twice
    await recordResultClick(
      "chrome prompt api streaming",
      { title: "Doc 1", domain: "developer.chrome.com", url: "https://developer.chrome.com/doc/1" },
      { now: t0 + 9000 },
    );

    const log = await getSearchLog({ now: t0 + 10_000 });
    expect(log[0]?.clickedResults).toHaveLength(5);
    expect(log[0]?.clickedResults[0]?.url).toBe("https://developer.chrome.com/doc/1");
  });

  it("enforces max 500 entries and 90-day retention", async () => {
    const now = 1_700_000_000_000;
    const oldEntry = {
      id: "old",
      query: "ancient query",
      normalizedTokens: ["ancient", "query"],
      timestamp: now - LOCAL_SEARCH_LOG_MAX_AGE_MS - 10_000,
      clickedResults: [],
    };
    const recentEntries = Array.from({ length: LOCAL_SEARCH_LOG_MAX_ENTRIES + 10 }, (_, idx) => ({
      id: `q-${idx}`,
      query: `query number ${idx}`,
      normalizedTokens: ["query", "number", String(idx)],
      timestamp: now - (LOCAL_SEARCH_LOG_MAX_ENTRIES + 10 - idx) * 1000,
      clickedResults: [],
    }));
    mock.store[STORAGE_KEYS.LOCAL_SEARCH_LOG] = [oldEntry, ...recentEntries];

    await recordSearchQuery("brand new query", { now });
    const log = await getSearchLog({ now });
    expect(log).toHaveLength(LOCAL_SEARCH_LOG_MAX_ENTRIES);
    expect(log.some((e) => e.id === "old")).toBe(false);
    expect(log[0]?.query).toBe("brand new query");
  });

  it("clears the local search log", async () => {
    await recordSearchQuery("test query", { now: 1_700_000_000_000 });
    await clearSearchLog();
    expect(await getSearchLog({ now: 1_700_000_000_000 })).toEqual([]);
  });

  it("never reads or writes when inIncognitoContext is true", async () => {
    const t0 = 1_700_000_000_000;
    await recordSearchQuery("normal query", { now: t0, incognito: false });

    const incResult = await recordSearchQuery("secret query", { now: t0 + 1000, incognito: true });
    expect(incResult).toBeNull();
    await recordResultClick(
      "normal query",
      { title: "Secret", domain: "example.com", url: "https://example.com/secret" },
      { now: t0 + 2000, incognito: true },
    );
    expect(await getSearchLog({ now: t0 + 3000, incognito: true })).toEqual([]);

    // Non-incognito log remains untouched by incognito calls
    const normalLog = await getSearchLog({ now: t0 + 3000, incognito: false });
    expect(normalLog).toHaveLength(1);
    expect(normalLog[0]?.query).toBe("normal query");
    expect(normalLog[0]?.clickedResults).toEqual([]);
  });

  it("serializes concurrent writes and upserts fast clicks even if query wasn't written yet", async () => {
    const t0 = 1_700_000_000_000;
    await Promise.all([
      recordResultClick(
        "fast click query",
        { title: "Fast Doc", domain: "example.com", url: "https://example.com/fast" },
        { now: t0 },
      ),
      recordSearchQuery("second concurrent query", { now: t0 + 100 }),
    ]);

    const log = await getSearchLog({ now: t0 + 1000 });
    expect(log).toHaveLength(2);
    const fast = log.find((e) => e.query === "fast click query");
    expect(fast?.clickedResults).toHaveLength(1);
    expect(fast?.clickedResults[0]?.title).toBe("Fast Doc");
  });
});
