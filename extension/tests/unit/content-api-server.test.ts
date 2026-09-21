import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContentApiServer } from "../../src/background/content-api-server";
import type { ContentRequestPayload } from "../../src/shared/types";

function makePayload(
  overrides?: Partial<ContentRequestPayload["preferences"]>,
): ContentRequestPayload {
  return {
    requestId: "request-1",
    pageContext: {
      urlClass: "search",
      domain: "example.com",
      titleTokens: ["desk", "search"],
      queryTokens: ["desk"],
      language: "en",
    },
    placement: {
      mode: "panel",
      width: 320,
      height: 180,
    },
    preferences: {
      fallbackMode: "calendar",
      selectedContentType: "calendar",
      enabledContentTypes: ["calendar"],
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
      providerRecommendationsEnabled: true,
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
          cards: [
            {
              id: "remote-1",
              type: "remote",
              source: "remote",
              title: "Remote recommendation",
              body: "Try the top-rated ergonomic desk option.",
              confidence: 0.9,
            },
          ],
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
        cards: [
          {
            id: "remote-2",
            type: "remote",
            source: "remote",
            title: "Remote recommendation",
            body: "Single remote fetch for duplicate requests.",
            confidence: 0.8,
          },
        ],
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
        contentSource: "hybrid",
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

  it("never calls fetch when external recommendations are disabled", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const response = await new ContentApiServer().enqueue(
      makePayload({
        selectedContentType: "remote",
        contentSource: "remote",
        remoteEndpoint: "https://provider.example/cards",
        providerRecommendationsEnabled: false,
      }),
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(response.sourceUsed).toBe("local");
    expect(response.card.source).toBe("local");
  });

  it("returns a built-in sponsored placeholder when ads are enabled without provider feeds", async () => {
    const server = new ContentApiServer();
    const response = await server.enqueue(
      makePayload({
        selectedContentType: "ads",
        fallbackMode: "ads",
        contentSource: "local",
      }),
    );

    expect(response.sourceUsed).toBe("local");
    expect(response.card.title).toContain("Ad slot");
  });
});
