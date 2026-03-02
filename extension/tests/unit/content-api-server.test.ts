import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContentApiServer } from "../../src/background/content-api-server";
import type { ContentRequestPayload } from "../../src/shared/types";

function makePayload(
  overrides?: Partial<ContentRequestPayload["preferences"]>,
): ContentRequestPayload {
  return {
    url: "https://example.com/search?q=desk",
    title: "Desk search",
    hostname: "example.com",
    query: "desk",
    preferences: {
      fallbackMode: "calendar",
      selectedContentType: "calendar",
      contentSource: "local",
      remoteEndpoint: "",
      apiAccounts: {
        weatherLocation: "New York",
        openWeatherApiKey: "YOUR_OPENWEATHER_KEY",
        newsApiKey: "YOUR_NEWSAPI_KEY",
        newsCountryCode: "us",
        apiNinjasApiKey: "YOUR_API_NINJAS_KEY",
        nasaApiKey: "DEMO_KEY",
        marketAssetId: "bitcoin",
        marketCurrency: "usd",
      },
      ...overrides,
    },
  };
}

describe("ContentApiServer", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns local content when local mode is selected", async () => {
    const server = new ContentApiServer();
    const response = await server.enqueue(makePayload());

    expect(response.sourceUsed).toBe("local");
    expect(response.card.source).toBe("local");
    expect(response.card.title.length).toBeGreaterThan(0);
  });

  it("returns remote content when remote source succeeds", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          title: "Remote recommendation",
          body: "Try the top-rated ergonomic desk option.",
        }),
      }),
    );

    const server = new ContentApiServer();
    const response = await server.enqueue(
      makePayload({
        contentSource: "remote",
        selectedContentType: "remote",
        remoteEndpoint: "https://api.example.com/cards",
      }),
    );

    expect(response.sourceUsed).toBe("remote");
    expect(response.card.source).toBe("remote");
    expect(response.card.title).toContain("Remote");
  });

  it("falls back to local when remote request fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({}),
      }),
    );

    const server = new ContentApiServer();
    const response = await server.enqueue(
      makePayload({
        contentSource: "hybrid",
        selectedContentType: "latest_news",
        remoteEndpoint: "https://api.example.com/cards",
      }),
    );

    expect(response.sourceUsed).toBe("local");
    expect(response.card.source).toBe("local");
  });

  it("deduplicates identical in-flight remote requests", async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        title: "Remote recommendation",
        body: "Single remote fetch for duplicate requests.",
      }),
    });
    vi.stubGlobal("fetch", fetchSpy);

    const server = new ContentApiServer();
    const payload = makePayload({
      contentSource: "remote",
      selectedContentType: "remote",
      remoteEndpoint: "https://api.example.com/cards",
    });

    const [first, second] = await Promise.all([
      server.enqueue(payload),
      server.enqueue(payload),
    ]);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(first.card.body).toContain("Single remote fetch");
    expect(second.card.body).toContain("Single remote fetch");
  });

  it("returns API content for weather when configured", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          name: "London",
          main: {
            temp: 18.4,
            feels_like: 17.8,
          },
          weather: [{ description: "light rain" }],
        }),
      }),
    );

    const server = new ContentApiServer();
    const response = await server.enqueue(
      makePayload({
        selectedContentType: "weather",
        contentSource: "local",
        apiAccounts: {
          weatherLocation: "London",
          openWeatherApiKey: "real-key",
          newsApiKey: "YOUR_NEWSAPI_KEY",
          newsCountryCode: "us",
          apiNinjasApiKey: "YOUR_API_NINJAS_KEY",
          nasaApiKey: "DEMO_KEY",
          marketAssetId: "bitcoin",
          marketCurrency: "usd",
        },
      }),
    );

    expect(response.sourceUsed).toBe("api");
    expect(response.card.source).toBe("api");
    expect(response.card.title).toContain("Weather");
  });

  it("returns a built-in sponsored placeholder when ads are enabled without provider feeds", async () => {
    const server = new ContentApiServer();
    const response = await server.enqueue(
      makePayload({
        selectedContentType: "ads",
        contentSource: "local",
      }),
    );

    expect(response.sourceUsed).toBe("local");
    expect(response.card.title).toContain("Sponsored");
  });
});
