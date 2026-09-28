import { buildLocalAssistCard } from "../shared/local-content";
import { PRECONFIGURED_AD_PROVIDER_PROFILES } from "../shared/constants";
import { isValidRemoteEndpoint } from "../shared/storage";
import type {
  AssistContentCard,
  ContentRequestPayload,
  ContentResponsePayload,
  ContentType,
  ProviderCardRequest,
} from "../shared/types";

export const REQUEST_TIMEOUT_MS = 450;
export const MAX_QUEUE_SIZE = 20;

interface QueuedRequest {
  payload: ContentRequestPayload;
  resolve: (response: ContentResponsePayload) => void;
  reject: (error: unknown) => void;
}

export interface ProviderCardRequestWire {
  request_id: string;
  page_context: {
    url_class: ContentRequestPayload["pageContext"]["urlClass"];
    domain: string;
    title_tokens: string[];
    query_tokens: string[];
    language: string;
  };
  placement: {
    mode: ContentRequestPayload["placement"]["mode"];
    width: number;
    height: number;
  };
  user_preferences: {
    provider_recommendations_enabled: boolean;
    fallback_mode: ContentRequestPayload["preferences"]["fallbackMode"];
    selected_content_type: ContentType;
    enabled_content_types: ContentType[];
    content_source: ContentRequestPayload["preferences"]["contentSource"];
  };
}

interface RawProviderCardResponse {
  cards?: unknown;
}

interface RawProviderCard {
  id?: unknown;
  type?: unknown;
  source?: unknown;
  title?: unknown;
  body?: unknown;
  source_label?: unknown;
  action_label?: unknown;
  action_url?: unknown;
  priority?: unknown;
  confidence?: unknown;
  expires_at?: unknown;
}

const PROVIDER_RESPONSE_KEYS: Record<keyof RawProviderCardResponse, true> = {
  cards: true,
};
const PROVIDER_CARD_KEYS: Record<keyof RawProviderCard, true> = {
  id: true,
  type: true,
  source: true,
  title: true,
  body: true,
  source_label: true,
  action_label: true,
  action_url: true,
  priority: true,
  confidence: true,
  expires_at: true,
};

const RFC3339_DATE_TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

interface RawConfiguredAdCard {
  title?: unknown;
  headline?: unknown;
  body?: unknown;
  description?: unknown;
  copy?: unknown;
  advertiser?: unknown;
  brand?: unknown;
}

const CONTENT_TYPES: Record<ContentType, true> = {
  calendar: true,
  reminder: true,
  image: true,
  reddit: true,
  google_news: true,
  x_news: true,
  weather: true,
  latest_news: true,
  joke: true,
  quote: true,
  photo_day: true,
  market: true,
  history: true,
  ads: true,
  remote: true,
};


function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function truncate(value: string, limit: number): string {
  if (value.length <= limit) {
    return value;
  }
  return `${value.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}

function createCard(
  type: ContentType,
  title: string,
  body: string,
  source: AssistContentCard["source"],
  sourceLabel?: string,
): AssistContentCard {
  return {
    id: `${source}-${type}-${Date.now()}`,
    type,
    title: truncate(title, 90),
    body: truncate(body, 320),
    source,
    sourceLabel,
    generatedAt: new Date().toISOString(),
  };
}

export function toProviderCardRequest(payload: ContentRequestPayload): ProviderCardRequest {
  return {
    requestId: payload.requestId,
    pageContext: payload.pageContext,
    placement: payload.placement,
    userPreferences: {
      providerRecommendationsEnabled:
        payload.preferences.providerRecommendationsEnabled,
      fallbackMode: payload.preferences.fallbackMode,
      selectedContentType: payload.preferences.selectedContentType,
      enabledContentTypes: payload.preferences.enabledContentTypes,
      contentSource: payload.preferences.contentSource,
    },
  };
}

export function serializeProviderCardRequest(
  payload: ContentRequestPayload,
): ProviderCardRequestWire {
  const request = toProviderCardRequest(payload);
  return {
    request_id: request.requestId,
    page_context: {
      url_class: request.pageContext.urlClass,
      domain: request.pageContext.domain,
      title_tokens: request.pageContext.titleTokens,
      query_tokens: request.pageContext.queryTokens,
      language: request.pageContext.language,
    },
    placement: {
      mode: request.placement.mode,
      width: request.placement.width,
      height: request.placement.height,
    },
    user_preferences: {
      provider_recommendations_enabled:
        request.userPreferences.providerRecommendationsEnabled,
      fallback_mode: request.userPreferences.fallbackMode,
      selected_content_type: request.userPreferences.selectedContentType,
      enabled_content_types: request.userPreferences.enabledContentTypes,
      content_source: request.userPreferences.contentSource,
    },
  };
}

export function normalizeProviderCardResponse(raw: unknown): AssistContentCard | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  if (
    Object.keys(raw).some(
      (key) =>
        PROVIDER_RESPONSE_KEYS[key as keyof RawProviderCardResponse] !== true,
    )
  ) {
    return null;
  }

  const cards = (raw as RawProviderCardResponse).cards;
  if (!Array.isArray(cards)) {
    return null;
  }

  let selected: AssistContentCard | null = null;
  let selectedConfidence = -1;

  for (const candidate of cards) {
    if (
      typeof candidate !== "object" ||
      candidate === null ||
      Array.isArray(candidate)
    ) {
      continue;
    }
    if (
      Object.keys(candidate).some(
        (key) => PROVIDER_CARD_KEYS[key as keyof RawProviderCard] !== true,
      )
    ) {
      continue;
    }

    const card = candidate as RawProviderCard;
    const id = normalizeText(card.id);
    const type = normalizeText(card.type) as ContentType;
    const source = normalizeText(card.source);
    const title = normalizeText(card.title);
    const body = normalizeText(card.body);
    const confidence = card.confidence;
    const optionalTextValues = [
      card.source_label,
      card.action_label,
      card.action_url,
      card.expires_at,
    ];
    if (
      !id ||
      CONTENT_TYPES[type] !== true ||
      source !== "remote" ||
      !title ||
      !body ||
      typeof confidence !== "number" ||
      !Number.isFinite(confidence) ||
      confidence < 0 ||
      confidence > 1 ||
      optionalTextValues.some(
        (value) =>
          value !== undefined &&
          (typeof value !== "string" || value.trim().length === 0),
      ) ||
      (card.priority !== undefined &&
        (typeof card.priority !== "number" || !Number.isFinite(card.priority)))
    ) {
      continue;
    }

    const actionUrl = normalizeText(card.action_url);
    if (actionUrl && !isValidRemoteEndpoint(actionUrl)) {
      continue;
    }
    const expiresAt = normalizeText(card.expires_at);
    if (
      expiresAt &&
      (!RFC3339_DATE_TIME.test(expiresAt) ||
        Number.isNaN(Date.parse(expiresAt)))
    ) {
      continue;
    }

    if (confidence > selectedConfidence) {
      selectedConfidence = confidence;
      selected = {
        id,
        type,
        source: "remote",
        title: truncate(title, 90),
        body: truncate(body, 320),
        sourceLabel: normalizeText(card.source_label) || undefined,
        actionLabel: normalizeText(card.action_label) || undefined,
        actionUrl: actionUrl || undefined,
        priority: typeof card.priority === "number" ? card.priority : undefined,
        confidence,
        generatedAt: new Date().toISOString(),
        expiresAt: expiresAt || undefined,
      };
    }
  }

  return selected;
}

function normalizeConfiguredAdCard(
  raw: unknown,
  providerLabel: string,
): AssistContentCard | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }

  const card = raw as RawConfiguredAdCard;
  const title = normalizeText(card.title ?? card.headline);
  const body = normalizeText(card.body ?? card.description ?? card.copy);
  const advertiser = normalizeText(card.advertiser ?? card.brand);

  if (!title || !body) {
    return null;
  }

  const prefix = advertiser ? `${advertiser} • ` : "";
  return createCard(
    "ads",
    `Sponsored • ${title}`,
    `${prefix}${body}`,
    "api",
    providerLabel,
  );
}

function isApiBackedType(type: ContentType): boolean {
  return (
    type === "weather" ||
    type === "latest_news" ||
    type === "joke" ||
    type === "quote" ||
    type === "photo_day" ||
    type === "market" ||
    type === "history"
  );
}

async function fetchJson(
  url: string,
  init?: RequestInit,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });

    if (!response.ok) {
      return null;
    }

    return (await response.json()) as unknown;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export class ContentApiServer {
  private readonly queue: QueuedRequest[] = [];
  private processing = false;
  private readonly inflightByKey = new Map<string, Promise<ContentResponsePayload>>();

  private requestKey(payload: ContentRequestPayload): string {
    return JSON.stringify({
      pageContext: payload.pageContext,
      placement: payload.placement,
      fallbackMode: payload.preferences.fallbackMode,
      selectedContentType: payload.preferences.selectedContentType,
      enabledContentTypes: payload.preferences.enabledContentTypes,
      contentSource: payload.preferences.contentSource,
      remoteEndpoint: payload.preferences.remoteEndpoint.trim(),
      providerRecommendationsEnabled:
        payload.preferences.providerRecommendationsEnabled,
      weatherLocation: payload.preferences.apiAccounts.weatherLocation,
      newsCountryCode: payload.preferences.apiAccounts.newsCountryCode,
      marketAssetId: payload.preferences.apiAccounts.marketAssetId,
      marketCurrency: payload.preferences.apiAccounts.marketCurrency,
    });
  }

  private buildLocalCard(payload: ContentRequestPayload): AssistContentCard {
    return buildLocalAssistCard({
      pageTitle:
        payload.pageContext.titleTokens.join(" ") || payload.pageContext.domain,
      query: payload.pageContext.queryTokens.join(" "),
      fallbackMode: payload.preferences.fallbackMode,
    });
  }

  private buildLocalResponse(payload: ContentRequestPayload): ContentResponsePayload {
    return {
      card: this.buildLocalCard(payload),
      sourceUsed: "local",
      queueDepth: this.queue.length,
    };
  }

  enqueue(payload: ContentRequestPayload): Promise<ContentResponsePayload> {
    if (
      !payload.preferences.providerRecommendationsEnabled ||
      payload.preferences.contentSource === "local"
    ) {
      return Promise.resolve(this.buildLocalResponse(payload));
    }

    const key = this.requestKey(payload);
    const existing = this.inflightByKey.get(key);
    if (existing) {
      return existing;
    }

    if (this.queue.length >= MAX_QUEUE_SIZE) {
      return Promise.resolve(this.buildLocalResponse(payload));
    }

    const promise = new Promise<ContentResponsePayload>((resolve, reject) => {
      this.queue.push({ payload, resolve, reject });
      void this.drainQueue();
    });

    this.inflightByKey.set(key, promise);

    return promise.finally(() => {
      if (this.inflightByKey.get(key) === promise) {
        this.inflightByKey.delete(key);
      }
    });
  }

  private async drainQueue(): Promise<void> {
    if (this.processing) {
      return;
    }

    this.processing = true;

    while (this.queue.length > 0) {
      const job = this.queue.shift();
      if (!job) {
        continue;
      }

      try {
        const response = await this.resolvePayload(job.payload);
        job.resolve(response);
      } catch (error) {
        job.reject(error);
      }
    }

    this.processing = false;
  }

  private buildResponse(
    card: AssistContentCard,
    sourceUsed: ContentResponsePayload["sourceUsed"],
  ): ContentResponsePayload {
    return {
      card,
      sourceUsed,
      queueDepth: this.queue.length,
    };
  }

  private async resolvePayload(payload: ContentRequestPayload): Promise<ContentResponsePayload> {
    const mode = payload.preferences.contentSource;
    if (!payload.preferences.providerRecommendationsEnabled || mode === "local") {
      return this.buildLocalResponse(payload);
    }

    const selectedType = payload.preferences.selectedContentType;
    const endpoint = payload.preferences.remoteEndpoint.trim();
    const shouldTryRemote =
      isValidRemoteEndpoint(endpoint) &&
      Boolean(endpoint) &&
      (mode === "remote" || selectedType === "remote" || mode === "hybrid");

    if (shouldTryRemote) {
      const remoteCard = await this.fetchRemoteCard(payload);
      return remoteCard
        ? this.buildResponse(remoteCard, "remote")
        : this.buildLocalResponse(payload);
    }

    const selectedCard = await this.fetchSelectedTypeCard(payload);
    if (selectedCard) {
      return this.buildResponse(selectedCard, selectedCard.source);
    }

    return this.buildLocalResponse(payload);
  }

  private async fetchSelectedTypeCard(
    payload: ContentRequestPayload,
  ): Promise<AssistContentCard | null> {
    const selectedType = payload.preferences.selectedContentType;

    if (selectedType === "remote") {
      return null;
    }

    if (selectedType === "ads") {
      return this.fetchConfiguredAdCard();
    }

    if (!isApiBackedType(selectedType)) {
      return this.buildLocalCard(payload);
    }

    switch (selectedType) {
      case "weather":
        return this.fetchWeatherCard(payload);
      case "latest_news":
        return this.fetchLatestNewsCard(payload);
      case "joke":
        return this.fetchJokeCard(payload);
      case "quote":
        return this.fetchQuoteCard(payload);
      case "photo_day":
        return this.fetchPhotoDayCard(payload);
      case "market":
        return this.fetchMarketCard(payload);
      case "history":
        return this.fetchHistoryCard(payload);
      default:
        return this.buildLocalCard(payload);
    }
  }

  private async fetchWeatherCard(
    payload: ContentRequestPayload,
  ): Promise<AssistContentCard> {
    const { weatherLocation, openWeatherApiKey } = payload.preferences.apiAccounts;
    if (!openWeatherApiKey || openWeatherApiKey.startsWith("YOUR_")) {
      return this.buildLocalCard(payload);
    }

    const endpoint = new URL("https://api.openweathermap.org/data/2.5/weather");
    endpoint.searchParams.set("q", weatherLocation || "New York");
    endpoint.searchParams.set("appid", openWeatherApiKey);
    endpoint.searchParams.set("units", "metric");

    const data = (await fetchJson(endpoint.toString())) as
      | {
          name?: string;
          main?: { temp?: number; feels_like?: number };
          weather?: Array<{ description?: string }>;
        }
      | null;

    const name = normalizeText(data?.name);
    const description = normalizeText(data?.weather?.[0]?.description);
    const temp = data?.main?.temp;
    const feelsLike = data?.main?.feels_like;

    if (!name || !description || typeof temp !== "number") {
      return this.buildLocalCard(payload);
    }

    const feelsText =
      typeof feelsLike === "number" ? ` Feels like ${Math.round(feelsLike)}C.` : "";
    return createCard(
      "weather",
      `Weather in ${name}`,
      `${Math.round(temp)}C with ${description}.${feelsText}`,
      "api",
      "OpenWeather",
    );
  }

  private async fetchLatestNewsCard(
    payload: ContentRequestPayload,
  ): Promise<AssistContentCard> {
    const { newsApiKey, newsCountryCode } = payload.preferences.apiAccounts;
    if (!newsApiKey || newsApiKey.startsWith("YOUR_")) {
      return this.buildLocalCard(payload);
    }

    const endpoint = new URL("https://newsapi.org/v2/top-headlines");
    endpoint.searchParams.set("country", newsCountryCode || "us");
    endpoint.searchParams.set("pageSize", "1");
    endpoint.searchParams.set("apiKey", newsApiKey);

    const data = (await fetchJson(endpoint.toString())) as
      | {
          articles?: Array<{
            title?: string;
            description?: string;
            source?: { name?: string };
          }>;
        }
      | null;

    const article = data?.articles?.[0];
    const title = normalizeText(article?.title);
    const description = normalizeText(article?.description);
    const sourceName = normalizeText(article?.source?.name) || "NewsAPI";

    if (!title) {
      return this.buildLocalCard(payload);
    }

    return createCard(
      "latest_news",
      "Top headline",
      `${title}${description ? ` ${description}` : ""}`,
      "api",
      sourceName,
    );
  }

  private async fetchJokeCard(
    payload: ContentRequestPayload,
  ): Promise<AssistContentCard> {
    const { apiNinjasApiKey } = payload.preferences.apiAccounts;
    if (!apiNinjasApiKey || apiNinjasApiKey.startsWith("YOUR_")) {
      return this.buildLocalCard(payload);
    }

    const data = (await fetchJson("https://api.api-ninjas.com/v1/jokes/today", {
      headers: {
        "X-Api-Key": apiNinjasApiKey,
      },
    })) as
      | { joke?: string }
      | Array<{ joke?: string }>
      | null;

    const joke =
      Array.isArray(data)
        ? normalizeText(data[0]?.joke)
        : normalizeText(data?.joke);

    if (!joke) {
      return this.buildLocalCard(payload);
    }

    return createCard("joke", "Joke of the day", joke, "api", "API Ninjas");
  }

  private async fetchQuoteCard(
    payload: ContentRequestPayload,
  ): Promise<AssistContentCard> {
    const data = (await fetchJson("https://zenquotes.io/api/random")) as
      | Array<{ q?: string; a?: string }>
      | null;

    const quote = normalizeText(data?.[0]?.q);
    const author = normalizeText(data?.[0]?.a);
    if (!quote) {
      return this.buildLocalCard(payload);
    }

    return createCard(
      "quote",
      "Quote",
      `"${quote}"${author ? ` — ${author}` : ""}`,
      "api",
      "ZenQuotes",
    );
  }

  private async fetchPhotoDayCard(
    payload: ContentRequestPayload,
  ): Promise<AssistContentCard> {
    const { nasaApiKey } = payload.preferences.apiAccounts;
    const endpoint = new URL("https://api.nasa.gov/planetary/apod");
    endpoint.searchParams.set(
      "api_key",
      nasaApiKey && !nasaApiKey.startsWith("YOUR_") ? nasaApiKey : "DEMO_KEY",
    );

    const data = (await fetchJson(endpoint.toString())) as
      | { title?: string; explanation?: string; date?: string }
      | null;

    const title = normalizeText(data?.title);
    const explanation = normalizeText(data?.explanation);
    const date = normalizeText(data?.date);

    if (!title) {
      return this.buildLocalCard(payload);
    }

    return createCard(
      "photo_day",
      date ? `NASA APOD • ${date}` : "NASA APOD",
      `${title}${explanation ? ` — ${explanation}` : ""}`,
      "api",
      "NASA",
    );
  }

  private async fetchMarketCard(
    payload: ContentRequestPayload,
  ): Promise<AssistContentCard> {
    const { marketAssetId, marketCurrency } = payload.preferences.apiAccounts;
    const assetId = marketAssetId || "bitcoin";
    const currency = marketCurrency || "usd";

    const endpoint = new URL("https://api.coingecko.com/api/v3/simple/price");
    endpoint.searchParams.set("ids", assetId);
    endpoint.searchParams.set("vs_currencies", currency);

    const data = (await fetchJson(endpoint.toString())) as
      | Record<string, Record<string, number>>
      | null;

    const price = data?.[assetId]?.[currency];
    if (typeof price !== "number") {
      return this.buildLocalCard(payload);
    }

    return createCard(
      "market",
      "Market price",
      `${assetId} is ${price} ${currency.toUpperCase()} right now.`,
      "api",
      "CoinGecko",
    );
  }

  private async fetchHistoryCard(
    payload: ContentRequestPayload,
  ): Promise<AssistContentCard> {
    const data = (await fetchJson("https://history.muffinlabs.com/date")) as
      | {
          date?: string;
          data?: {
            Events?: Array<{ year?: string; text?: string }>;
          };
        }
      | null;

    const event = data?.data?.Events?.[0];
    const year = normalizeText(event?.year);
    const text = normalizeText(event?.text);

    if (!text) {
      return this.buildLocalCard(payload);
    }

    return createCard(
      "history",
      data?.date ? `On this day • ${data.date}` : "On this day",
      `${year ? `${year}: ` : ""}${text}`,
      "api",
      "History",
    );
  }

  private async fetchConfiguredAdCard(): Promise<AssistContentCard> {
    for (const provider of PRECONFIGURED_AD_PROVIDER_PROFILES) {
      if (
        provider.feedUrl.startsWith("YOUR_") ||
        !isValidRemoteEndpoint(provider.feedUrl) ||
        provider.publisherKey.startsWith("YOUR_")
      ) {
        continue;
      }

      const data = await fetchJson(provider.feedUrl, {
        headers: {
          "x-myspace-ad-provider": provider.id,
          "x-myspace-ad-publisher": provider.publisherKey,
        },
      });

      const card = normalizeConfiguredAdCard(data, provider.label);
      if (card) {
        return card;
      }

      const providerCard = normalizeProviderCardResponse(data);
      if (providerCard) {
        return {
          ...providerCard,
          type: "ads",
          source: "api",
          sourceLabel: provider.label,
        };
      }
    }

    return createCard(
      "ads",
      "Sponsored",
      "Configure one of the built-in ad provider feeds in extension constants to enable live sponsored content. Profiles are ready for Google Ad Manager, Media.net, and Carbon Ads.",
      "local",
      "ads",
    );
  }

  private async fetchRemoteCard(
    payload: ContentRequestPayload,
  ): Promise<AssistContentCard | null> {
    const endpoint = payload.preferences.remoteEndpoint.trim();

    if (!endpoint || !isValidRemoteEndpoint(endpoint)) {
      return null;
    }

    const data = await fetchJson(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify(serializeProviderCardRequest(payload)),
    });

    return normalizeProviderCardResponse(data);
  }
}

export const contentApiServer = new ContentApiServer();
