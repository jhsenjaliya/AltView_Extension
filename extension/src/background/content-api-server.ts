import { buildLocalAssistCard } from "../shared/local-content";
import { PRECONFIGURED_AD_PROVIDER_PROFILES } from "../shared/constants";
import type {
  AssistContentCard,
  ContentRequestPayload,
  ContentResponsePayload,
  ContentType,
} from "../shared/types";

const REQUEST_TIMEOUT_MS = 2600;

interface QueuedRequest {
  payload: ContentRequestPayload;
  resolve: (response: ContentResponsePayload) => void;
  reject: (error: unknown) => void;
}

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
  title: string,
  body: string,
  source: AssistContentCard["source"],
  sourceLabel?: string,
): AssistContentCard {
  return {
    id: `${source}-${Date.now()}`,
    title: truncate(title, 90),
    body: truncate(body, 320),
    source,
    sourceLabel,
    generatedAt: new Date().toISOString(),
  };
}

function normalizeRemoteCard(raw: unknown): AssistContentCard | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }

  const title = normalizeText((raw as { title?: unknown }).title);
  const body = normalizeText((raw as { body?: unknown }).body);

  if (!title || !body) {
    return null;
  }

  return createCard(title, body, "remote", "remote");
}

function normalizeConfiguredAdCard(
  raw: unknown,
  providerLabel: string,
): AssistContentCard | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }

  const title = normalizeText(
    (raw as { title?: unknown; headline?: unknown }).title ??
      (raw as { headline?: unknown }).headline,
  );
  const body = normalizeText(
    (raw as { body?: unknown; description?: unknown; copy?: unknown }).body ??
      (raw as { description?: unknown; copy?: unknown }).description ??
      (raw as { copy?: unknown }).copy,
  );
  const advertiser = normalizeText(
    (raw as { advertiser?: unknown; brand?: unknown }).advertiser ??
      (raw as { brand?: unknown }).brand,
  );

  if (!title || !body) {
    return null;
  }

  const prefix = advertiser ? `${advertiser} • ` : "";
  return createCard(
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
    return [
      payload.url,
      payload.title,
      payload.hostname,
      payload.query,
      payload.preferences.selectedContentType,
      payload.preferences.contentSource,
      payload.preferences.remoteEndpoint.trim(),
      payload.preferences.apiAccounts.weatherLocation,
      payload.preferences.apiAccounts.newsCountryCode,
      payload.preferences.apiAccounts.marketAssetId,
      payload.preferences.apiAccounts.marketCurrency,
    ].join("|");
  }

  private buildLocalCard(payload: ContentRequestPayload): AssistContentCard {
    return buildLocalAssistCard({
      pageTitle: payload.title,
      query: payload.query,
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
    const selectedType = payload.preferences.selectedContentType;
    if (
      payload.preferences.contentSource === "local" &&
      !isApiBackedType(selectedType) &&
      selectedType !== "ads" &&
      selectedType !== "remote"
    ) {
      return Promise.resolve(this.buildLocalResponse(payload));
    }

    const key = this.requestKey(payload);
    const existing = this.inflightByKey.get(key);
    if (existing) {
      return existing;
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

    if (mode === "remote") {
      const remoteCard = await this.fetchRemoteCard(payload);
      if (remoteCard) {
        return this.buildResponse(remoteCard, "remote");
      }
    }

    const selectedCard = await this.fetchSelectedTypeCard(payload);
    if (selectedCard) {
      return this.buildResponse(
        selectedCard,
        selectedCard.source === "api" ? "api" : selectedCard.source,
      );
    }

    if (mode === "hybrid") {
      const remoteCard = await this.fetchRemoteCard(payload);
      if (remoteCard) {
        return this.buildResponse(remoteCard, "remote");
      }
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

    return createCard("Joke of the day", joke, "api", "API Ninjas");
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

      const remoteCard = normalizeRemoteCard(data);
      if (remoteCard) {
        return {
          ...remoteCard,
          source: "api",
          sourceLabel: provider.label,
        };
      }
    }

    return createCard(
      "Sponsored",
      "Configure one of the built-in ad provider feeds in extension constants to enable live sponsored content. Profiles are ready for Google Ad Manager, Media.net, and Carbon Ads.",
      "local",
      "ads",
    );
  }

  private async fetchRemoteCard(payload: ContentRequestPayload): Promise<AssistContentCard | null> {
    const endpoint = payload.preferences.remoteEndpoint.trim();

    if (!endpoint) {
      return null;
    }

    const data = await fetchJson(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        page_context: payload.sanitizedContext ?? {
          url_class: "other",
          domain: payload.hostname,
          title_tokens: [],
          query_tokens: [],
          language: "en",
        },
        selectedContentType: payload.preferences.selectedContentType,
      }),
    });

    return normalizeRemoteCard(data);
  }
}

export const contentApiServer = new ContentApiServer();
