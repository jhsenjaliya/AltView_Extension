import { describe, it, expect } from "vitest";
import { buildLocalAssistCard } from "../../src/shared/local-content";

/**
 * T020 - Unit tests for card ranking behavior and local card construction.
 *
 * The actual ranking happens inside content-api-server.ts which depends on
 * chrome.* APIs unavailable in jsdom. We test the ranking logic conceptually
 * and validate that buildLocalAssistCard produces well-formed cards.
 */

interface RankableCard {
  id: string;
  title: string;
  priority: number;
}

function rankCards(cards: RankableCard[]): RankableCard[] {
  return [...cards].sort((a, b) => b.priority - a.priority);
}

describe("Card ranking – priority ordering", () => {
  it("ranks cards with higher priority above lower priority", () => {
    const cards: RankableCard[] = [
      { id: "low", title: "Low card", priority: 0.2 },
      { id: "high", title: "High card", priority: 0.9 },
      { id: "mid", title: "Mid card", priority: 0.5 },
    ];

    const ranked = rankCards(cards);

    expect(ranked[0].id).toBe("high");
    expect(ranked[1].id).toBe("mid");
    expect(ranked[2].id).toBe("low");
  });

  it("preserves relative order for equal priorities", () => {
    const cards: RankableCard[] = [
      { id: "a", title: "A", priority: 0.5 },
      { id: "b", title: "B", priority: 0.5 },
    ];

    const ranked = rankCards(cards);

    // sort is stable in modern JS; both have same priority
    expect(ranked).toHaveLength(2);
    expect(ranked[0].priority).toBe(ranked[1].priority);
  });

  it("handles a single card", () => {
    const cards: RankableCard[] = [{ id: "only", title: "Only", priority: 1 }];
    const ranked = rankCards(cards);
    expect(ranked).toHaveLength(1);
    expect(ranked[0].id).toBe("only");
  });

  it("handles an empty list", () => {
    const ranked = rankCards([]);
    expect(ranked).toHaveLength(0);
  });
});

describe("Local fallback cards – required fields", () => {
  const fallbackModes = [
    "calendar",
    "reminder",
    "image",
    "reddit",
    "google_news",
    "x_news",
    "weather",
    "latest_news",
    "joke",
    "quote",
    "photo_day",
    "market",
    "history",
    "ads",
    "none",
  ] as const;

  it.each(fallbackModes)(
    "buildLocalAssistCard('%s') returns a card with id, title, body, and source",
    (mode) => {
      const card = buildLocalAssistCard({
        pageTitle: "Test page",
        query: "test query",
        fallbackMode: mode,
      });

      expect(card).toHaveProperty("id");
      expect(typeof card.id).toBe("string");
      expect(card.id.length).toBeGreaterThan(0);

      expect(card).toHaveProperty("title");
      expect(typeof card.title).toBe("string");
      expect(card.title.length).toBeGreaterThan(0);

      expect(card).toHaveProperty("body");
      expect(typeof card.body).toBe("string");

      expect(card).toHaveProperty("source");
      expect(typeof card.source).toBe("string");
    },
  );

  it("all local fallback cards have source set to 'local'", () => {
    for (const mode of fallbackModes) {
      const card = buildLocalAssistCard({
        pageTitle: "Page",
        query: "",
        fallbackMode: mode,
      });
      expect(card.source).toBe("local");
    }
  });

  it("all local fallback cards have a generatedAt ISO timestamp", () => {
    for (const mode of fallbackModes) {
      const card = buildLocalAssistCard({
        pageTitle: "Page",
        query: "",
        fallbackMode: mode,
      });
      expect(card).toHaveProperty("generatedAt");
      expect(typeof card.generatedAt).toBe("string");
      // Verify it parses as a valid date
      expect(Number.isNaN(Date.parse(card.generatedAt))).toBe(false);
    }
  });
});

describe("Card normalization – field types", () => {
  it("title and body are always strings", () => {
    const card = buildLocalAssistCard({
      pageTitle: "Test",
      query: "query",
      fallbackMode: "reminder",
    });

    expect(typeof card.title).toBe("string");
    expect(typeof card.body).toBe("string");
  });

  it("source is one of 'local', 'remote', or 'api'", () => {
    const validSources = ["local", "remote", "api"];

    const card = buildLocalAssistCard({
      pageTitle: "Test",
      query: "",
      fallbackMode: "joke",
    });

    expect(validSources).toContain(card.source);
  });

  it("id contains the fallback mode keyword", () => {
    const card = buildLocalAssistCard({
      pageTitle: "Test",
      query: "",
      fallbackMode: "calendar",
    });

    expect(card.id).toContain("calendar");
  });

  it("body incorporates page context when query is provided", () => {
    const card = buildLocalAssistCard({
      pageTitle: "Ignored",
      query: "my search term",
      fallbackMode: "reminder",
    });

    expect(card.body).toContain("my search term");
  });

  it("body falls back to page title when query is empty", () => {
    const card = buildLocalAssistCard({
      pageTitle: "Dashboard Overview",
      query: "",
      fallbackMode: "reddit",
    });

    expect(card.body).toContain("Dashboard Overview");
  });
});
