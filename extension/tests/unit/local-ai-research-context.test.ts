import { beforeEach, describe, expect, it, vi } from "vitest";
import { STORAGE_KEYS } from "../../src/shared/storage";
import {
  createGoogleSerpSource,
  createLocalHistorySource,
  isNoisyHistoryUrl,
} from "../../src/background/research/evidence-sources";
import { buildResearchPrompts, rankHistoryItems } from "../../src/background/research/context-ranker";
import type { LocalHistoryItem, ResearchRequest } from "../../src/shared/local-ai-protocol";

function setupStorage(entries: unknown[]) {
  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      local: {
        get: vi.fn(() => Promise.resolve({ [STORAGE_KEYS.LOCAL_SEARCH_LOG]: entries })),
      },
    },
    extension: { inIncognitoContext: false },
  };
}

describe("evidence-sources and context-ranker", () => {
  const now = 1_700_000_000_000;

  beforeEach(() => {
    setupStorage([
      {
        id: "1",
        query: "ergonomic chair lumbar support",
        normalizedTokens: ["ergonomic", "chair", "lumbar", "support"],
        timestamp: now - 5 * 60 * 1000,
        clickedResults: [{ title: "Wirecutter Chairs", domain: "nytimes.com", url: "https://nytimes.com/chairs" }],
      },
      {
        id: "2",
        query: "best office chair under 500",
        normalizedTokens: ["best", "office", "chair", "under", "500"],
        timestamp: now - 2 * 24 * 60 * 60 * 1000,
        clickedResults: [],
      },
    ]);
  });

  it("filters noisy and private history URLs", () => {
    expect(isNoisyHistoryUrl("chrome://extensions")).toBe(true);
    expect(isNoisyHistoryUrl("https://www.google.com/search?q=test")).toBe(true);
    expect(isNoisyHistoryUrl("https://accounts.example.com/login")).toBe(true);
    expect(isNoisyHistoryUrl("https://github.com/vitest-dev/vitest")).toBe(false);
  });

  it("gathers SERP and local history, and skips history when disabled or in Incognito", async () => {
    const serpSource = createGoogleSerpSource();
    const historySource = createLocalHistorySource({
      hasHistoryPermission: async () => true,
      searchChromeHistory: async () => [
        { id: "h1", url: "https://rtings.com/office-chairs", title: "Best Office Chairs - RTINGS", lastVisitTime: now - 3600_000, visitCount: 3 },
        { id: "h2", url: "https://site.com/oauth/callback", title: "Sign in", lastVisitTime: now - 1000 },
      ],
      now: () => now,
    });

    const baseRequest: ResearchRequest = {
      requestId: "req-1",
      query: "steelcase vs herman miller chair",
      serpResults: [
        { index: 1, title: "Steelcase Review", url: "https://example.com/steelcase", domain: "example.com", snippet: "Detailed review." },
      ],
      paaQuestions: ["Is Steelcase better than Herman Miller?"],
      useHistory: true,
      incognito: false,
    };

    const controller = new AbortController();
    const serpEv = await serpSource.gather(baseRequest, controller.signal);
    expect(serpEv).toHaveLength(2);

    const histEv = await historySource.gather(baseRequest, controller.signal);
    expect(histEv.some((e) => e.kind === "local-history" && e.item.source === "search-log")).toBe(true);
    expect(histEv.some((e) => e.kind === "local-history" && e.item.source === "chrome-history" && e.item.label.includes("RTINGS"))).toBe(true);
    expect(histEv.some((e) => e.kind === "local-history" && e.item.label.includes("Sign in"))).toBe(false);

    // Disabled history
    expect(await historySource.gather({ ...baseRequest, useHistory: false }, controller.signal)).toEqual([]);
    // Incognito bypass
    expect(await historySource.gather({ ...baseRequest, incognito: true }, controller.signal)).toEqual([]);
  });

  it("ranks recent session trail and relevant matches by overlap and recency", () => {
    const items: LocalHistoryItem[] = [
      { label: "ergonomic chair lumbar", source: "search-log", timestamp: now - 10 * 60 * 1000, tokens: ["ergonomic", "chair", "lumbar"], clickCount: 1 },
      { label: "chair review 2026", source: "chrome-history", timestamp: now - 2 * 24 * 60 * 60 * 1000, tokens: ["chair", "review", "2026"], clickCount: 0, visitCount: 4 },
      { label: "chair review 2024", source: "chrome-history", timestamp: now - 40 * 24 * 60 * 60 * 1000, tokens: ["chair", "review", "2024"], clickCount: 0, visitCount: 1 },
      { label: "unrelated pasta recipe", source: "search-log", timestamp: now - 5 * 24 * 60 * 60 * 1000, tokens: ["unrelated", "pasta", "recipe"], clickCount: 0 },
    ];

    const { sessionTrail, relevantMatches } = rankHistoryItems("best ergonomic chair review", items, now);
    expect(sessionTrail.map((i) => i.label)).toEqual(["ergonomic chair lumbar"]);
    expect(relevantMatches.map((i) => i.label)).toEqual(["chair review 2026", "chair review 2024"]);
  });

  it("enforces the 9000-character total prompt budget even with oversized inputs", () => {
    const hugeSnippet = "A".repeat(1200);
    const request: ResearchRequest = {
      requestId: "req-budget",
      query: "best chair comparison",
      serpResults: Array.from({ length: 8 }, (_, i) => ({
        index: i + 1,
        title: `Result ${i + 1}`,
        url: `https://example.com/${i}`,
        domain: "example.com",
        snippet: hugeSnippet,
      })),
      paaQuestions: ["Q1?", "Q2?", "Q3?", "Q4?"],
      useHistory: true,
    };
    const evidence = [
      ...request.serpResults.map((result) => ({ kind: "serp" as const, result })),
      ...Array.from({ length: 40 }, (_, i) => ({
        kind: "local-history" as const,
        item: {
          label: `chair comparison note ${i} ${"B".repeat(120)}`,
          source: "search-log" as const,
          timestamp: now - i * 60_000,
          tokens: ["chair", "comparison"],
          clickCount: 2,
        },
      })),
    ];

    const { systemPrompt, userPrompt } = buildResearchPrompts(request, evidence, now);
    expect(systemPrompt.length + userPrompt.length).toBeLessThanOrEqual(9000);
    expect(userPrompt).toContain("[1] Result 1");
    expect(systemPrompt).toContain("cite them inline as [1], [2]");
  });

  it.each([
    ["news", "Google News results:", "key news developments"],
    ["forums", "Google Forums & discussions results:", "main viewpoints"],
    ["shopping", "Google Shopping product results:", "typical prices"],
  ] as const)("frames prompts appropriately for %s tab", (tab, expectedLabel, expectedFocus) => {
    const request: ResearchRequest = {
      requestId: `req-${tab}`,
      query: "sony headphones",
      tab,
      serpResults: [
        { index: 1, title: "Result A", url: "https://example.com/a", domain: "example.com", snippet: "Details." },
      ],
      paaQuestions: [],
      useHistory: false,
    };
    const { systemPrompt, userPrompt } = buildResearchPrompts(
      request,
      [{ kind: "serp", result: request.serpResults[0]! }],
      now,
    );
    expect(systemPrompt).toContain("cite them inline as [1], [2]");
    expect(userPrompt).toContain(`Search tab: ${tab}`);
    expect(userPrompt).toContain(expectedLabel);
    expect(userPrompt).toContain(expectedFocus);
  });
});
