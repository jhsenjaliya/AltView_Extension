import { describe, expect, it } from "vitest";
import {
  resolveDaypart,
  selectRotatingContentType,
} from "../../src/shared/content-rotation";

describe("content rotation", () => {
  it("prefers weather in the morning when enabled", () => {
    const date = new Date("2026-02-27T08:00:00");

    expect(resolveDaypart(date)).toBe("morning");
    expect(
      selectRotatingContentType(["weather", "latest_news", "joke"], date),
    ).toBe("weather");
  });

  it("prefers midday news when available", () => {
    const date = new Date("2026-02-27T12:00:00");

    expect(resolveDaypart(date)).toBe("midday");
    expect(
      selectRotatingContentType(["latest_news", "quote", "market"], date),
    ).toBe("latest_news");
  });

  it("prefers a joke in the evening when enabled", () => {
    const date = new Date("2026-02-27T18:00:00");

    expect(resolveDaypart(date)).toBe("evening");
    expect(
      selectRotatingContentType(["quote", "joke", "photo_day"], date),
    ).toBe("joke");
  });
});
