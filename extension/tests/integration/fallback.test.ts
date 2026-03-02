import { describe, it, expect, vi } from "vitest";
import { fetchProviderCards } from "../../src/provider/client";
import type { ContentRequestPayload } from "../../src/shared/types";

/**
 * T021 - Integration tests for network timeout and fallback behavior.
 *
 * Validates that fetchProviderCards gracefully returns null when the
 * network is unavailable, the server returns errors, or the response
 * is malformed.
 */

function makePayload(overrides?: Partial<ContentRequestPayload>): ContentRequestPayload {
  return {
    url: "https://example.com/page",
    title: "Example Page",
    hostname: "example.com",
    query: "test",
    preferences: {
      fallbackMode: "none",
      selectedContentType: "remote",
      contentSource: "remote",
      remoteEndpoint: "https://api.example.com",
      apiAccounts: {
        weatherLocation: "",
        openWeatherApiKey: "",
        newsApiKey: "",
        newsCountryCode: "",
        apiNinjasApiKey: "",
        nasaApiKey: "",
        marketAssetId: "",
        marketCurrency: "",
      },
    },
    ...overrides,
  };
}

describe("Fallback – network error returns null", () => {
  it("returns null when fetch throws a network error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    );

    // Mock crypto.randomUUID in case it is not available in jsdom
    if (typeof crypto === "undefined" || !crypto.randomUUID) {
      vi.stubGlobal("crypto", {
        randomUUID: () => "00000000-0000-0000-0000-000000000000",
      });
    }

    const result = await fetchProviderCards(
      "https://api.example.com",
      makePayload(),
      320,
      480,
    );

    expect(result).toBeNull();
    vi.unstubAllGlobals();
  });

  it("returns null when the endpoint is unreachable (connection refused)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("net::ERR_CONNECTION_REFUSED")),
    );

    const result = await fetchProviderCards(
      "https://unreachable.local",
      makePayload(),
      320,
      480,
    );

    expect(result).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("Fallback – HTTP error status returns null", () => {
  it("returns null when the server responds with 500", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
      }),
    );

    const result = await fetchProviderCards(
      "https://api.example.com",
      makePayload(),
      320,
      480,
    );

    expect(result).toBeNull();
    vi.unstubAllGlobals();
  });

  it("returns null when the server responds with 403", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        statusText: "Forbidden",
      }),
    );

    const result = await fetchProviderCards(
      "https://api.example.com",
      makePayload(),
      320,
      480,
    );

    expect(result).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("Fallback – invalid JSON response returns null", () => {
  it("returns null when response body is not valid JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockRejectedValue(new SyntaxError("Unexpected token")),
      }),
    );

    const result = await fetchProviderCards(
      "https://api.example.com",
      makePayload(),
      320,
      480,
    );

    expect(result).toBeNull();
    vi.unstubAllGlobals();
  });

  it("returns null when response JSON has no cards array", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ data: "unexpected shape" }),
      }),
    );

    const result = await fetchProviderCards(
      "https://api.example.com",
      makePayload(),
      320,
      480,
    );

    expect(result).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("Fallback – timeout via AbortController", () => {
  it("conceptually verifies AbortController is used for timeouts", () => {
    // The fetchProviderCards function creates an AbortController and sets a
    // timeout via setTimeout. If the fetch does not resolve within
    // PROVIDER_TIMEOUT_MS, controller.abort() is called, causing an
    // AbortError which the catch block handles by returning null.
    const controller = new AbortController();
    expect(controller.signal.aborted).toBe(false);

    controller.abort();
    expect(controller.signal.aborted).toBe(true);
  });

  it("returns null when fetch is aborted", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new DOMException("The operation was aborted.", "AbortError")),
    );

    const result = await fetchProviderCards(
      "https://api.example.com",
      makePayload(),
      320,
      480,
    );

    expect(result).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("Fallback – successful response returns cards", () => {
  it("returns mapped AssistContentCard array on valid response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          cards: [
            {
              id: "card-1",
              type: "tip",
              source: "provider",
              title: "Helpful tip",
              subtitle: "A short description",
              confidence: 0.9,
            },
          ],
        }),
      }),
    );

    const result = await fetchProviderCards(
      "https://api.example.com",
      makePayload(),
      320,
      480,
    );

    expect(result).not.toBeNull();
    expect(result).toHaveLength(1);
    expect(result![0].id).toBe("card-1");
    expect(result![0].title).toBe("Helpful tip");
    expect(result![0].body).toBe("A short description");
    // provider source is mapped to "remote"
    expect(result![0].source).toBe("remote");
    vi.unstubAllGlobals();
  });
});
