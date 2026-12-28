import { describe, expect, it } from "vitest";
import { classifyQueryTrigger, extractSearchQuery } from "../../src/content/local-ai-query";

describe("local-ai-query", () => {
  it("classifies short navigational queries and bare domains as manual", () => {
    expect(classifyQueryTrigger("gmail")).toBe("manual");
    expect(classifyQueryTrigger("github")).toBe("manual");
    expect(classifyQueryTrigger("weather")).toBe("manual");
    expect(classifyQueryTrigger("amazon.com")).toBe("manual");
    expect(classifyQueryTrigger("https://example.com/docs")).toBe("manual");
  });

  it("classifies multi-word and research-signal queries as auto", () => {
    expect(classifyQueryTrigger("best ergonomic chair under 500")).toBe("auto");
    expect(classifyQueryTrigger("vitest vs jest")).toBe("auto");
    expect(classifyQueryTrigger("how to fix mv3 port disconnect")).toBe("auto");
    expect(classifyQueryTrigger("excalidraw alternative")).toBe("auto");
    expect(classifyQueryTrigger("rust?")).toBe("auto");
  });

  it("promotes short queries to auto when continuing a recent 15-minute thread", () => {
    const now = 1_700_000_000_000;
    const recent = [{ query: "ergonomic desk review", timestamp: now - 10 * 60 * 1000 }];
    expect(classifyQueryTrigger("standing desk", recent, now)).toBe("auto");

    const stale = [{ query: "ergonomic desk review", timestamp: now - 20 * 60 * 1000 }];
    expect(classifyQueryTrigger("standing desk", stale, now)).toBe("manual");

    const unrelated = [{ query: "weather seattle", timestamp: now - 2 * 60 * 1000 }];
    expect(classifyQueryTrigger("standing desk", unrelated, now)).toBe("manual");
  });

  it("extracts search query from URL param or input fallback", () => {
    const doc = document.implementation.createHTMLDocument("Google");
    const input = doc.createElement("textarea");
    input.name = "q";
    input.value = "chrome prompt api";
    doc.body.appendChild(input);
    expect(extractSearchQuery(doc)).toBe("chrome prompt api");
  });
});
