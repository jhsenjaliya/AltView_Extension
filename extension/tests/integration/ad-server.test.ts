import { describe, it, expect, vi, beforeEach } from "vitest";
import type { AdRequestPayload } from "../../src/shared/ad-types";

vi.stubGlobal("crypto", { randomUUID: () => "test-uuid-001" });

import { fetchAds } from "../../src/background/ad-server";

const BASE_PAYLOAD: AdRequestPayload = {
  context: {
    keywords: ["typescript", "web"],
    topicSummary: "TypeScript tutorial",
    urlClass: "docs",
    confidence: 0.8,
    tier: "prompt",
  },
  panelSize: { width: 320, height: 280 },
  adEndpoint: "https://ads.example.com",
  useMockAds: false,
};

describe("fetchAds", () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it("returns mock ads when useMockAds is true", async () => {
    const result = await fetchAds({ ...BASE_PAYLOAD, useMockAds: true });
    expect(result.source).toBe("mock");
    expect(result.ads.length).toBeGreaterThan(0);
  });

  it("returns mock ads when endpoint is empty", async () => {
    const result = await fetchAds({ ...BASE_PAYLOAD, adEndpoint: "" });
    expect(result.source).toBe("mock");
  });

  it("returns mock ads on fetch failure", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("network"))));
    const result = await fetchAds(BASE_PAYLOAD);
    expect(result.source).toBe("mock");
    expect(result.ads.length).toBeGreaterThan(0);
  });

  it("returns mock ads on non-ok response", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: false, status: 500 })));
    const result = await fetchAds(BASE_PAYLOAD);
    expect(result.source).toBe("mock");
  });

  it("returns endpoint ads on successful fetch", async () => {
    const mockResponse = {
      ok: true,
      json: () => Promise.resolve({
        ads: [{
          id: "ep-1", headline: "Test Ad", body: "Test body",
          click_url: "https://x.com/ad", advertiser: "X Corp",
        }],
      }),
    };
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(mockResponse)));
    const result = await fetchAds(BASE_PAYLOAD);
    expect(result.source).toBe("endpoint");
    expect(result.ads[0].headline).toBe("Test Ad");
    expect(result.ads[0].advertiser).toBe("X Corp");
  });

  it("filters out invalid ads from response", async () => {
    const mockResponse = {
      ok: true,
      json: () => Promise.resolve({
        ads: [
          { id: "good", headline: "Good", click_url: "https://x.com", advertiser: "X" },
          { id: "bad" },
        ],
      }),
    };
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(mockResponse)));
    const result = await fetchAds(BASE_PAYLOAD);
    expect(result.ads).toHaveLength(1);
    expect(result.ads[0].id).toBe("good");
  });
});
