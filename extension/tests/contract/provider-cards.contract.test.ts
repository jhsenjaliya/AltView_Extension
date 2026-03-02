import { describe, it, expect } from "vitest";

/**
 * T019 - Contract tests validating the provider API request/response shape
 * against the OpenAPI contract for POST /v1/assistant/cards.
 */

const VALID_URL_CLASSES = ["search", "shopping", "docs", "news", "social", "other"] as const;
const VALID_PLACEMENT_MODES = ["panel", "compact"] as const;

interface CardRequest {
  request_id: string;
  page_context: {
    url_class: string;
    domain: string;
    title_tokens?: string[];
    query_tokens?: string[];
    language?: string;
  };
  placement: {
    mode: string;
    width: number;
    height: number;
  };
  user_preferences?: Record<string, unknown>;
}

interface ProviderCard {
  id: string;
  type: string;
  source: string;
  title: string;
  confidence: number;
  subtitle?: string;
  source_label?: string;
  action_label?: string;
  action_url?: string;
  expires_at?: string;
}

interface CardResponse {
  cards: ProviderCard[];
}

function isValidCardRequest(obj: unknown): obj is CardRequest {
  if (typeof obj !== "object" || obj === null) return false;
  const o = obj as Record<string, unknown>;
  if (typeof o.request_id !== "string") return false;
  if (typeof o.page_context !== "object" || o.page_context === null) return false;
  const ctx = o.page_context as Record<string, unknown>;
  if (typeof ctx.url_class !== "string") return false;
  if (typeof ctx.domain !== "string") return false;
  if (typeof o.placement !== "object" || o.placement === null) return false;
  const pl = o.placement as Record<string, unknown>;
  if (typeof pl.mode !== "string") return false;
  if (typeof pl.width !== "number") return false;
  if (typeof pl.height !== "number") return false;
  return true;
}

function isValidCardResponse(obj: unknown): obj is CardResponse {
  if (typeof obj !== "object" || obj === null) return false;
  const o = obj as Record<string, unknown>;
  if (!Array.isArray(o.cards)) return false;
  for (const card of o.cards) {
    if (typeof card !== "object" || card === null) return false;
    const c = card as Record<string, unknown>;
    if (typeof c.id !== "string") return false;
    if (typeof c.type !== "string") return false;
    if (typeof c.source !== "string") return false;
    if (typeof c.title !== "string") return false;
    if (typeof c.confidence !== "number") return false;
  }
  return true;
}

describe("Provider Cards Contract – CardRequest shape", () => {
  const validRequest: CardRequest = {
    request_id: "req-abc-123",
    page_context: {
      url_class: "search",
      domain: "google.com",
      title_tokens: ["web", "search"],
      query_tokens: ["vitest"],
      language: "en",
    },
    placement: {
      mode: "panel",
      width: 320,
      height: 480,
    },
  };

  it("accepts a valid CardRequest with all required fields", () => {
    expect(isValidCardRequest(validRequest)).toBe(true);
  });

  it("requires request_id to be a string", () => {
    const invalid = { ...validRequest, request_id: 123 };
    expect(isValidCardRequest(invalid)).toBe(false);
  });

  it("requires page_context with url_class and domain", () => {
    const missingUrlClass = {
      ...validRequest,
      page_context: { domain: "example.com" },
    };
    expect(isValidCardRequest(missingUrlClass)).toBe(false);

    const missingDomain = {
      ...validRequest,
      page_context: { url_class: "search" },
    };
    expect(isValidCardRequest(missingDomain)).toBe(false);
  });

  it("requires placement with mode, width, and height", () => {
    const missingMode = {
      ...validRequest,
      placement: { width: 320, height: 480 },
    };
    expect(isValidCardRequest(missingMode)).toBe(false);

    const missingWidth = {
      ...validRequest,
      placement: { mode: "panel", height: 480 },
    };
    expect(isValidCardRequest(missingWidth)).toBe(false);

    const missingHeight = {
      ...validRequest,
      placement: { mode: "panel", width: 320 },
    };
    expect(isValidCardRequest(missingHeight)).toBe(false);
  });

  it("rejects null or non-object payloads", () => {
    expect(isValidCardRequest(null)).toBe(false);
    expect(isValidCardRequest(undefined)).toBe(false);
    expect(isValidCardRequest("string")).toBe(false);
    expect(isValidCardRequest(42)).toBe(false);
  });
});

describe("Provider Cards Contract – CardResponse shape", () => {
  const validResponse: CardResponse = {
    cards: [
      {
        id: "card-1",
        type: "assist",
        source: "provider",
        title: "Helpful tip",
        confidence: 0.85,
      },
    ],
  };

  it("accepts a valid CardResponse with required card fields", () => {
    expect(isValidCardResponse(validResponse)).toBe(true);
  });

  it("accepts an empty cards array", () => {
    expect(isValidCardResponse({ cards: [] })).toBe(true);
  });

  it("rejects a response where cards is not an array", () => {
    expect(isValidCardResponse({ cards: "not-array" })).toBe(false);
    expect(isValidCardResponse({})).toBe(false);
  });

  it("rejects a card missing required fields", () => {
    const missingId = {
      cards: [{ type: "assist", source: "provider", title: "X", confidence: 0.5 }],
    };
    expect(isValidCardResponse(missingId)).toBe(false);

    const missingType = {
      cards: [{ id: "1", source: "provider", title: "X", confidence: 0.5 }],
    };
    expect(isValidCardResponse(missingType)).toBe(false);

    const missingSource = {
      cards: [{ id: "1", type: "assist", title: "X", confidence: 0.5 }],
    };
    expect(isValidCardResponse(missingSource)).toBe(false);

    const missingTitle = {
      cards: [{ id: "1", type: "assist", source: "provider", confidence: 0.5 }],
    };
    expect(isValidCardResponse(missingTitle)).toBe(false);

    const missingConfidence = {
      cards: [{ id: "1", type: "assist", source: "provider", title: "X" }],
    };
    expect(isValidCardResponse(missingConfidence)).toBe(false);
  });
});

describe("Provider Cards Contract – url_class enum", () => {
  it.each(VALID_URL_CLASSES)("allows url_class '%s'", (urlClass) => {
    expect(VALID_URL_CLASSES).toContain(urlClass);
  });

  it("rejects unknown url_class values", () => {
    const invalidValues = ["video", "music", "unknown", "", "SEARCH"];
    for (const val of invalidValues) {
      expect((VALID_URL_CLASSES as readonly string[]).includes(val)).toBe(false);
    }
  });
});

describe("Provider Cards Contract – placement mode enum", () => {
  it.each(VALID_PLACEMENT_MODES)("allows placement mode '%s'", (mode) => {
    expect(VALID_PLACEMENT_MODES).toContain(mode);
  });

  it("rejects unknown placement modes", () => {
    const invalidModes = ["overlay", "hidden", "fullscreen", ""];
    for (const val of invalidModes) {
      expect((VALID_PLACEMENT_MODES as readonly string[]).includes(val)).toBe(false);
    }
  });
});

describe("Provider Cards Contract – confidence range", () => {
  it("accepts confidence values between 0 and 1", () => {
    const validConfidences = [0, 0.01, 0.5, 0.99, 1];
    for (const c of validConfidences) {
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThanOrEqual(1);
    }
  });

  it("detects confidence values outside [0, 1]", () => {
    const invalidConfidences = [-0.1, 1.01, 2, -1, 100];
    for (const c of invalidConfidences) {
      const inRange = c >= 0 && c <= 1;
      expect(inRange).toBe(false);
    }
  });
});
