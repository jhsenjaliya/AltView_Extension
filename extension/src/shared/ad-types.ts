export interface AdCreative {
  id: string;
  headline: string;
  body: string;
  imageUrl?: string;
  clickUrl: string;
  advertiser: string;
  adSize: { width: number; height: number };
  impressionTrackingUrl?: string;
}

export interface AdCarouselState {
  ads: AdCreative[];
  activeIndex: number;
  isPaused: boolean;
  rotationIntervalMs: number;
}

export interface PageAdContext {
  keywords: string[];
  topicSummary: string;
  urlClass: string;
  confidence: number;
  tier: "prompt" | "summarizer" | "heuristic";
}

export interface AdRequestPayload {
  context: PageAdContext;
  panelSize: { width: number; height: number };
  adEndpoint: string;
  useMockAds: boolean;
}

export interface AdResponsePayload {
  ads: AdCreative[];
  source: "endpoint" | "mock";
}
