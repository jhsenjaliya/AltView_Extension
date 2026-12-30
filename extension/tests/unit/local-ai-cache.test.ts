import { afterEach, describe, expect, it } from "vitest";
import {
  buildQueryCacheKey,
  clearLocalAiQueryCache,
  deleteCachedOverview,
  LOCAL_AI_QUERY_CACHE_MAX_ENTRIES,
  readCachedOverview,
  writeCachedOverview,
} from "../../src/shared/local-ai-cache";

function installSessionStorage(incognito = false) {
  const store: Record<string, unknown> = {};
  (globalThis as unknown as { chrome?: unknown }).chrome = {
    extension: { inIncognitoContext: incognito },
    storage: {
      session: {
        get: async (key: string) => ({ [key]: store[key] }),
        set: async (items: Record<string, unknown>) => {
          Object.assign(store, items);
        },
        remove: async (key: string) => {
          delete store[key];
        },
      },
    },
  };
  return store;
}

describe("local-ai-cache", () => {
  afterEach(() => {
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it("normalizes query keys regardless of casing and extra whitespace and isolates tabs", () => {
    expect(buildQueryCacheKey("  Vitest   VS Jest ", true)).toBe("vitest vs jest|h");
    expect(buildQueryCacheKey("vitest vs jest", false)).toBe("vitest vs jest|n");
    expect(buildQueryCacheKey("vitest vs jest", true, "news")).toBe("vitest vs jest|h|news");
    expect(buildQueryCacheKey("vitest vs jest", true, "forums")).toBe("vitest vs jest|h|forums");
    expect(buildQueryCacheKey("vitest vs jest", true, "shopping")).toBe("vitest vs jest|h|shopping");
  });

  it("caches and deletes entries independently per all, news, forums, and shopping tab", async () => {
    installSessionStorage(false);
    const makeEntry = (text: string) => ({
      text,
      serpResults: [],
      contextSummary: null,
      turns: [],
    });

    await writeCachedOverview("headphones", true, makeEntry("All summary"), 60, 1_000, "all");
    await writeCachedOverview("headphones", true, makeEntry("News summary"), 60, 1_000, "news");
    await writeCachedOverview("headphones", true, makeEntry("Forums summary"), 60, 1_000, "forums");
    await writeCachedOverview("headphones", true, makeEntry("Shopping summary"), 60, 1_000, "shopping");

    expect((await readCachedOverview("headphones", true, 60, 2_000, "all"))?.text).toBe("All summary");
    expect((await readCachedOverview("headphones", true, 60, 2_000, "news"))?.text).toBe("News summary");
    expect((await readCachedOverview("headphones", true, 60, 2_000, "forums"))?.text).toBe("Forums summary");
    expect((await readCachedOverview("headphones", true, 60, 2_000, "shopping"))?.text).toBe("Shopping summary");

    await deleteCachedOverview("headphones", true, "news");
    expect(await readCachedOverview("headphones", true, 60, 2_000, "news")).toBeNull();
    expect((await readCachedOverview("headphones", true, 60, 2_000, "all"))?.text).toBe("All summary");
    expect((await readCachedOverview("headphones", true, 60, 2_000, "forums"))?.text).toBe("Forums summary");
    expect((await readCachedOverview("headphones", true, 60, 2_000, "shopping"))?.text).toBe("Shopping summary");
  });

  it("stores, retrieves, expires by TTL, and deletes cached overviews", async () => {
    installSessionStorage(false);
    const baseEntry = {
      text: "Vitest is faster [1].",
      serpResults: [],
      contextSummary: null,
      turns: [],
    };

    await writeCachedOverview("Vitest vs Jest", true, baseEntry, 30, 1_000);
    const hit = await readCachedOverview("  vitest   vs jest ", true, 30, 10_000);
    expect(hit?.text).toBe("Vitest is faster [1].");

    // Expired after TTL
    const expired = await readCachedOverview("vitest vs jest", true, 30, 1_000 + 31 * 60_000);
    expect(expired).toBeNull();

    // Explicit delete
    await writeCachedOverview("vitest vs jest", true, baseEntry, 30, 1_000);
    await deleteCachedOverview("Vitest vs Jest", true);
    expect(await readCachedOverview("vitest vs jest", true, 30, 2_000)).toBeNull();
  });

  it("never reads or writes in incognito or when TTL is 0", async () => {
    installSessionStorage(true);
    await writeCachedOverview(
      "secret query",
      true,
      { text: "Should not cache", serpResults: [], contextSummary: null, turns: [] },
      60,
      1_000,
    );
    expect(await readCachedOverview("secret query", true, 60, 2_000)).toBeNull();

    installSessionStorage(false);
    await writeCachedOverview(
      "ttl zero",
      true,
      { text: "Should not cache", serpResults: [], contextSummary: null, turns: [] },
      0,
      1_000,
    );
    expect(await readCachedOverview("ttl zero", true, 0, 2_000)).toBeNull();
  });

  it("prunes oldest entries beyond max limit and supports clearing", async () => {
    installSessionStorage(false);
    for (let i = 0; i < LOCAL_AI_QUERY_CACHE_MAX_ENTRIES + 5; i++) {
      await writeCachedOverview(
        `query ${i}`,
        true,
        { text: `Answer ${i}`, serpResults: [], contextSummary: null, turns: [] },
        60,
        1_000 + i * 10,
      );
    }
    expect(await readCachedOverview("query 0", true, 60, 2_000)).toBeNull();
    expect(
      (await readCachedOverview(`query ${LOCAL_AI_QUERY_CACHE_MAX_ENTRIES + 4}`, true, 60, 2_000))
        ?.text,
    ).toBe(`Answer ${LOCAL_AI_QUERY_CACHE_MAX_ENTRIES + 4}`);

    await clearLocalAiQueryCache();
    expect(
      await readCachedOverview(`query ${LOCAL_AI_QUERY_CACHE_MAX_ENTRIES + 4}`, true, 60, 2_000),
    ).toBeNull();
  });

  it("falls back to chrome.runtime.sendMessage when chrome.storage.session is unavailable in content scripts", async () => {
    const messages: Array<Record<string, unknown>> = [];
    (globalThis as unknown as { chrome?: unknown }).chrome = {
      extension: { inIncognitoContext: false },
      runtime: {
        sendMessage: async (msg: Record<string, unknown>) => {
          messages.push(msg);
          if (msg.action === "get") {
            return {
              entry: {
                text: "From background cache [1].",
                serpResults: [],
                contextSummary: null,
                turns: [],
                cachedAt: 1_000,
              },
            };
          }
          return { ok: true };
        },
      },
    };

    const hit = await readCachedOverview("vitest", true, 60, 2_000, "shopping");
    expect(hit?.text).toBe("From background cache [1].");

    await writeCachedOverview(
      "vitest",
      true,
      { text: "Updated [1].", serpResults: [], contextSummary: null, turns: [] },
      60,
      3_000,
      "shopping",
    );
    await deleteCachedOverview("vitest", true, "shopping");
    await clearLocalAiQueryCache();

    expect(messages.map((m) => m.action)).toEqual(["get", "set", "delete", "clear"]);
    expect(messages.slice(0, 3).map((m) => m.tab)).toEqual(["shopping", "shopping", "shopping"]);
  });
});
