import type {
  ContentRequestPayload,
  AssistContentCard,
  ContentResponsePayload,
} from "../shared/types";

/** Timeout in milliseconds before aborting a provider request. */
export const PROVIDER_TIMEOUT_MS = 2500;

/**
 * Shape of a single card returned by the provider API
 * (POST /v1/assistant/cards -> CardResponse.cards[]).
 */
interface ProviderAssistCard {
  id: string;
  type: string;
  source: "provider" | "local" | "api";
  title: string;
  subtitle?: string;
  source_label?: string;
  action_label?: string;
  action_url?: string;
  confidence: number;
  expires_at?: string;
}

interface ProviderCardResponse {
  cards: ProviderAssistCard[];
}

/** Classify a URL into the `url_class` enum the provider API expects. */
function classifyUrl(url: string): string {
  try {
    const hostname = new URL(url).hostname;
    if (/google\.\w+|bing\.com|duckduckgo\.com|search\.yahoo/.test(hostname)) return "search";
    if (/amazon\.\w+|ebay\.\w+|shopify|etsy\.com/.test(hostname)) return "shopping";
    if (/docs\.google|notion\.so|confluence|wiki/.test(hostname)) return "docs";
    if (/news\.|cnn\.com|bbc\.\w+|reuters\.com/.test(hostname)) return "news";
    if (/twitter\.com|x\.com|reddit\.com|facebook\.com|instagram\.com/.test(hostname)) return "social";
  } catch {
    // invalid URL — fall through
  }
  return "other";
}

/** Generate a unique request ID. */
function generateRequestId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
}

/** Tokenise a string into lowercase words (used for title_tokens / query_tokens). */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[\s\-_.,;:!?\/\\|]+/)
    .filter(Boolean);
}

/** Map a provider API card to the extension's AssistContentCard type. */
function toAssistContentCard(card: ProviderAssistCard): AssistContentCard {
  return {
    id: card.id,
    title: card.title,
    body: card.subtitle ?? "",
    source: card.source === "provider" ? "remote" : card.source,
    sourceLabel: card.source_label,
    generatedAt: card.expires_at ?? new Date().toISOString(),
  };
}

/**
 * Fetch contextual assist cards from the remote provider endpoint.
 *
 * Calls `POST {endpoint}/v1/assistant/cards` per the provider OpenAPI contract.
 * Returns `null` on any error (network failure, timeout, non-200 status).
 *
 * @param endpoint  Base URL of the provider (no trailing slash).
 * @param payload   Current page context & user preferences.
 * @param placementWidth  Panel width in pixels.
 * @param placementHeight Panel height in pixels.
 */
export async function fetchProviderCards(
  endpoint: string,
  payload: ContentRequestPayload,
  placementWidth: number,
  placementHeight: number,
): Promise<AssistContentCard[] | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);

  try {
    const sanitized = payload.sanitizedContext ?? {
      url_class: classifyUrl(payload.url),
      domain: payload.hostname,
      title_tokens: tokenize(payload.title),
      query_tokens: tokenize(payload.query),
      language: "en",
    };

    const body = {
      request_id: generateRequestId(),
      page_context: {
        url_class: sanitized.urlClass ?? sanitized.url_class ?? "other",
        domain: sanitized.domain ?? payload.hostname,
        title_tokens: sanitized.titleTokens ?? sanitized.title_tokens ?? [],
        query_tokens: sanitized.queryTokens ?? sanitized.query_tokens ?? [],
        language: sanitized.language ?? "en",
      },
      placement: {
        mode: "panel" as const,
        width: placementWidth,
        height: placementHeight,
      },
      user_preferences: {
        provider_recommendations_enabled: true,
        fallback_mode: payload.preferences.fallbackMode,
        selected_content_type: payload.preferences.selectedContentType,
        enabled_content_types: [] as string[],
        content_source: payload.preferences.contentSource,
      },
    };

    const response = await fetch(`${endpoint}/v1/assistant/cards`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!response.ok) {
      return null;
    }

    const data: ProviderCardResponse = await response.json();

    if (!data.cards || !Array.isArray(data.cards)) {
      return null;
    }

    return data.cards.map(toAssistContentCard);
  } catch {
    // Network error, timeout (AbortError), JSON parse failure — all fall through.
    return null;
  } finally {
    clearTimeout(timer);
  }
}
