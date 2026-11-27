import { describe, expect, it } from "vitest";
import {
  resolveDaypart,
  selectRotatingContentType,
} from "../../src/shared/content-rotation";

describe("content rotation", () => {
  it("prefers a quote in the morning when enabled", () => {
    const date = new Date("2026-02-27T08:00:00");

    expect(resolveDaypart(date)).toBe("morning");
    expect(
      selectRotatingContentType(["google_news", "joke", "quote"], date),
    ).toBe("quote");
  });

  it("prefers midday news when available", () => {
    const date = new Date("2026-02-27T12:00:00");

    expect(resolveDaypart(date)).toBe("midday");
    expect(
      selectRotatingContentType(["quote", "google_news", "joke"], date),
    ).toBe("google_news");
  });

  it("prefers a joke in the evening when enabled", () => {
    const date = new Date("2026-02-27T18:00:00");

    expect(resolveDaypart(date)).toBe("evening");
    expect(
      selectRotatingContentType(["quote", "joke", "reddit"], date),
    ).toBe("joke");
  });

  it("falls back to calendar when nothing is enabled", () => {
    expect(selectRotatingContentType([], new Date("2026-02-27T08:00:00"))).toBe("calendar");
  });
});
