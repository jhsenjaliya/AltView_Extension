import { describe, expect, it } from "vitest";
import { buildLocalAssistCard } from "../../src/shared/local-content";

describe("buildLocalAssistCard", () => {
  it("builds Reddit source card", () => {
    const card = buildLocalAssistCard({
      pageTitle: "AI tools",
      query: "ai tools",
      fallbackMode: "reddit",
    });

    expect(card.source).toBe("local");
    expect(card.title.toLowerCase()).toContain("reddit");
  });

  it("builds Google News card", () => {
    const card = buildLocalAssistCard({
      pageTitle: "Markets",
      query: "stock market",
      fallbackMode: "google_news",
    });

    expect(card.source).toBe("local");
    expect(card.title.toLowerCase()).toContain("google news");
  });

  it("builds X news card", () => {
    const card = buildLocalAssistCard({
      pageTitle: "Breaking",
      query: "breaking",
      fallbackMode: "x_news",
    });

    expect(card.source).toBe("local");
    expect(card.title.toLowerCase()).toContain("x");
  });
});
