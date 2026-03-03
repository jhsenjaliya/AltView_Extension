import type { AdCreative, AdRequestPayload, AdResponsePayload } from "../shared/ad-types";
import { AD_FETCH_TIMEOUT_MS, AD_HEADLINE_MAX_LENGTH, AD_BODY_MAX_LENGTH } from "../shared/constants";
import { getMockAds } from "../shared/mock-ads";

interface RawAd {
  id?: string;
  headline?: string;
  body?: string;
  image_url?: string;
  click_url?: string;
  advertiser?: string;
  impression_tracking_url?: string;
}

function normalizeAdCreative(
  raw: RawAd,
  size: { width: number; height: number },
): AdCreative | null {
  if (!raw.headline || !raw.click_url || !raw.advertiser) return null;

  return {
    id: raw.id ?? `ad-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    headline: raw.headline.slice(0, AD_HEADLINE_MAX_LENGTH),
    body: (raw.body ?? "").slice(0, AD_BODY_MAX_LENGTH),
    imageUrl: raw.image_url?.startsWith("https://") ? raw.image_url : undefined,
    clickUrl: raw.click_url,
    advertiser: raw.advertiser,
    adSize: size,
    impressionTrackingUrl: raw.impression_tracking_url?.startsWith("https://")
      ? raw.impression_tracking_url : undefined,
  };
}

export async function fetchAds(payload: AdRequestPayload): Promise<AdResponsePayload> {
  const { context, panelSize, adEndpoint, useMockAds } = payload;

  if (useMockAds || !adEndpoint) {
    return { ads: getMockAds(panelSize), source: "mock" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AD_FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(`${adEndpoint}/v1/ads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        keywords: context.keywords,
        topic_summary: context.topicSummary,
        url_class: context.urlClass,
        ad_size: panelSize,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return { ads: getMockAds(panelSize), source: "mock" };
    }

    const data = await response.json() as { ads?: RawAd[] };

    if (!Array.isArray(data.ads) || data.ads.length === 0) {
      return { ads: getMockAds(panelSize), source: "mock" };
    }

    const ads = data.ads
      .map((raw) => normalizeAdCreative(raw, panelSize))
      .filter((ad): ad is AdCreative => ad !== null)
      .slice(0, 5);

    return ads.length > 0
      ? { ads, source: "endpoint" }
      : { ads: getMockAds(panelSize), source: "mock" };
  } catch {
    return { ads: getMockAds(panelSize), source: "mock" };
  } finally {
    clearTimeout(timer);
  }
}
