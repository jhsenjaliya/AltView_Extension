import { describe, it, expect, vi, beforeEach } from "vitest";

vi.stubGlobal("document", {
  title: "Best TypeScript Tutorials 2026 - Learn Programming",
  documentElement: { lang: "en" },
  querySelector: vi.fn(() => ({ innerText: "TypeScript is a typed superset of JavaScript." })),
});
vi.stubGlobal("window", {
  location: { href: "https://example.com/tutorials/typescript", hostname: "example.com" },
});

import { extractPageAdContext, extractHeuristicContext } from "../../src/shared/ai-context";

describe("extractHeuristicContext", () => {
  it("returns keywords from page title", () => {
    const ctx = extractHeuristicContext();
    expect(ctx.keywords.length).toBeGreaterThan(0);
    expect(ctx.keywords.length).toBeLessThanOrEqual(5);
    expect(ctx.tier).toBe("heuristic");
    expect(ctx.confidence).toBeLessThan(0.5);
  });

  it("includes topicSummary from title", () => {
    const ctx = extractHeuristicContext();
    expect(ctx.topicSummary.length).toBeGreaterThan(0);
    expect(ctx.topicSummary).toContain("TypeScript");
  });

  it("classifies urlClass", () => {
    const ctx = extractHeuristicContext();
    expect(["search","shopping","docs","news","social","other"]).toContain(ctx.urlClass);
  });
});

describe("extractPageAdContext", () => {
  it("falls back to heuristic when AI APIs are unavailable", async () => {
    const ctx = await extractPageAdContext();
    expect(ctx.tier).toBe("heuristic");
    expect(ctx.keywords.length).toBeGreaterThan(0);
  });
});
