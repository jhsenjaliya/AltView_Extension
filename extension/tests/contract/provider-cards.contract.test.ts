import { readFileSync } from "node:fs";
import path from "node:path";
import Ajv, { type ValidateFunction } from "ajv";
import addFormats from "ajv-formats";
import { parse } from "yaml";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ContentApiServer,
  REQUEST_TIMEOUT_MS,
  normalizeProviderCardResponse,
  serializeProviderCardRequest,
} from "../../src/background/content-api-server";
import type { ContentRequestPayload } from "../../src/shared/types";

interface OpenApiDocument {
  components: {
    schemas: Record<string, unknown>;
  };
}

const OPENAPI_PATH = path.resolve(
  process.cwd(),
  "../specs/001-whitespace-assist-pane/contracts/provider-api.openapi.yaml",
);
const ROOT_ID = "https://myspace.local/provider-api.schema.json";

function validators(): {
  request: ValidateFunction;
  response: ValidateFunction;
} {
  const document = parse(readFileSync(OPENAPI_PATH, "utf8")) as OpenApiDocument;
  const rewrittenSchemas = JSON.parse(
    JSON.stringify(document.components.schemas).replaceAll(
      "#/components/schemas/",
      "#/$defs/",
    ),
  ) as Record<string, unknown>;
  const ajv = new Ajv({ strict: true, allErrors: true });
  addFormats(ajv);
  ajv.addSchema({
    $id: ROOT_ID,
    $defs: rewrittenSchemas,
  });

  const request = ajv.getSchema(`${ROOT_ID}#/$defs/CardRequest`);
  const response = ajv.getSchema(`${ROOT_ID}#/$defs/CardResponse`);
  if (!request || !response) {
    throw new Error("Provider schemas were not registered under the local Ajv root");
  }
  return { request, response };
}

function remotePayload(): ContentRequestPayload {
  return {
    requestId: "contract-request-1",
    pageContext: {
      urlClass: "search",
      domain: "example.com",
      titleTokens: ["desk", "search"],
      queryTokens: ["ergonomic", "desk"],
      language: "en",
    },
    placement: {
      mode: "panel",
      width: 320,
      height: 180,
    },
    preferences: {
      fallbackMode: "calendar",
      selectedContentType: "remote",
      enabledContentTypes: ["calendar", "remote"],
      contentSource: "remote",
      remoteEndpoint: "https://provider.example/cards",
      apiAccounts: {
        weatherLocation: "New York",
        openWeatherApiKey: "secret-weather-key",
        newsApiKey: "secret-news-key",
        newsCountryCode: "us",
        apiNinjasApiKey: "secret-joke-key",
        nasaApiKey: "secret-nasa-key",
        marketAssetId: "bitcoin",
        marketCurrency: "usd",
      },
      providerRecommendationsEnabled: true,
    },
  };
}

const validResponse = {
  cards: [
    {
      id: "remote-card-1",
      type: "remote",
      source: "remote",
      title: "Ergonomic desk shortlist",
      body: "Compare the highest-confidence desk options.",
      source_label: "Example Provider",
      action_url: "https://provider.example/desks",
      confidence: 0.91,
    },
  ],
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("provider OpenAPI contract", () => {
  it("validates the bounded serializer request and representative response", () => {
    const { request, response } = validators();
    const serialized = serializeProviderCardRequest(remotePayload());

    expect(request(serialized), JSON.stringify(request.errors)).toBe(true);
    expect(response(validResponse), JSON.stringify(response.errors)).toBe(true);
    expect(normalizeProviderCardResponse(validResponse)).toMatchObject({
      id: "remote-card-1",
      source: "remote",
      confidence: 0.91,
    });
    expect(JSON.stringify(serialized)).not.toContain("https://example.com/search");
    expect(JSON.stringify(serialized)).not.toContain("secret-");
  });

  it("skips date-only expiry values that violate date-time format", () => {
    const mixedResponse = {
      cards: [
        {
          ...validResponse.cards[0],
          id: "date-only-card",
          confidence: 0.99,
          expires_at: "2026-08-22",
        },
        {
          ...validResponse.cards[0],
          id: "rfc3339-card",
          confidence: 0.5,
          expires_at: "2026-08-22T12:30:00Z",
        },
      ],
    };

    expect(normalizeProviderCardResponse(mixedResponse)).toMatchObject({
      id: "rfc3339-card",
      expiresAt: "2026-08-22T12:30:00Z",
    });
  });

  it("rejects the legacy raw URL/title/query payload", () => {
    const { request } = validators();
    const legacyPayload = {
      url: "https://example.com/search?q=ergonomic+desk",
      title: "Desk Search — private document title",
      hostname: "example.com",
      query: "ergonomic desk",
      selectedContentType: "remote",
    };

    expect(request(legacyPayload)).toBe(false);
  });

  it.each([
    ["invalid", { cards: [{ title: "Missing required fields" }] }],
    ["empty", { cards: [] }],
    ["extra-root-field", { ...validResponse, unexpected: true }],
    [
      "extra-card-field",
      { cards: [{ ...validResponse.cards[0], unexpected: true }] },
    ],
  ])("resolves one local fallback for an %s response", async (_label, body) => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => body,
    });
    vi.stubGlobal("fetch", fetchSpy);

    const response = await new ContentApiServer().enqueue(remotePayload());

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(response.sourceUsed).toBe("local");
    expect(response.card.source).toBe("local");
  });

  it("resolves one local fallback for a provider error", async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new Error("provider unavailable"));
    vi.stubGlobal("fetch", fetchSpy);

    const response = await new ContentApiServer().enqueue(remotePayload());

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(response.sourceUsed).toBe("local");
    expect(response.card.source).toBe("local");
  });

  it("aborts at 450ms and resolves one local fallback", async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.fn((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const pending = new ContentApiServer().enqueue(remotePayload());
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    const response = await pending;

    expect(REQUEST_TIMEOUT_MS).toBe(450);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(response.sourceUsed).toBe("local");
    expect(response.card.source).toBe("local");
  });
});
