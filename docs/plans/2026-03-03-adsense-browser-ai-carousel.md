# AdSense + Browser AI + Ad Carousel Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add ad serving with browser AI context extraction and carousel rotation to the whitespace assistant panel.

**Architecture:** Content script extracts page context via Chrome AI APIs (Prompt API → Summarizer → heuristic fallback), sends it to the background service worker which fetches ads from a configurable JSON endpoint (with mock fallback), and the panel renders multiple ads in an auto-rotating carousel with manual controls.

**Tech Stack:** TypeScript, Chrome Extensions MV3, Chrome Built-in AI APIs (window.ai, ai.summarizer), Shadow DOM

---

## Task 1: Ad Types and Constants

**Files:**
- Create: `extension/src/shared/ad-types.ts`
- Modify: `extension/src/shared/constants.ts`

**Step 1: Create ad-types.ts**

```typescript
// extension/src/shared/ad-types.ts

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
```

**Step 2: Add constants to constants.ts**

Append to `extension/src/shared/constants.ts`:

```typescript
export const AD_CAROUSEL_DEFAULT_INTERVAL_MS = 10000;
export const AD_CAROUSEL_MIN_INTERVAL_MS = 5000;
export const AD_CAROUSEL_MAX_INTERVAL_MS = 20000;
export const AD_CAROUSEL_RESUME_DELAY_MS = 15000;
export const AD_CAROUSEL_TRANSITION_MS = 300;
export const AD_CAROUSEL_MAX_ADS = 5;
export const AD_FETCH_TIMEOUT_MS = 2500;
export const AI_CONTEXT_TIMEOUT_MS = 3000;
export const AD_HEADLINE_MAX_LENGTH = 90;
export const AD_BODY_MAX_LENGTH = 180;
export const AD_IMAGE_MIN_PANEL_AREA = 40000;
```

**Step 3: Add ad preferences to UserPreferences in types.ts**

Add these fields to the `UserPreferences` interface:

```typescript
  adEndpoint: string;
  adCarouselIntervalMs: number;
  useMockAds: boolean;
```

And update `DEFAULT_PREFERENCES` in constants.ts:

```typescript
  adEndpoint: "",
  adCarouselIntervalMs: 10000,
  useMockAds: true,
```

**Step 4: Commit**

```
feat: add ad types, carousel constants, and ad preferences
```

---

## Task 2: Mock Ads

**Files:**
- Create: `extension/src/shared/mock-ads.ts`
- Create: `extension/tests/unit/mock-ads.test.ts`

**Step 1: Write test**

```typescript
// extension/tests/unit/mock-ads.test.ts
import { describe, it, expect } from "vitest";
import { getMockAds } from "../../src/shared/mock-ads";

describe("getMockAds", () => {
  it("returns 3 mock ad creatives", () => {
    const ads = getMockAds({ width: 320, height: 280 });
    expect(ads).toHaveLength(3);
  });

  it("each ad has required fields", () => {
    const ads = getMockAds({ width: 320, height: 280 });
    for (const ad of ads) {
      expect(ad.id).toBeTruthy();
      expect(ad.headline.length).toBeGreaterThan(0);
      expect(ad.headline.length).toBeLessThanOrEqual(90);
      expect(ad.body.length).toBeGreaterThan(0);
      expect(ad.clickUrl).toMatch(/^https:\/\//);
      expect(ad.advertiser).toBeTruthy();
      expect(ad.adSize.width).toBe(320);
      expect(ad.adSize.height).toBe(280);
    }
  });

  it("adapts adSize to requested dimensions", () => {
    const ads = getMockAds({ width: 160, height: 600 });
    expect(ads[0].adSize).toEqual({ width: 160, height: 600 });
  });
});
```

**Step 2: Run test, verify it fails**

Run: `npx vitest run tests/unit/mock-ads.test.ts`

**Step 3: Implement mock-ads.ts**

```typescript
// extension/src/shared/mock-ads.ts
import type { AdCreative } from "./ad-types";

const MOCK_AD_DATA: Array<Omit<AdCreative, "adSize">> = [
  {
    id: "mock-ad-001",
    headline: "Build Better Apps Faster",
    body: "Ship production-ready features with our developer platform. Free tier available.",
    imageUrl: "https://placehold.co/320x160/e2e8f0/475569?text=DevTools+Ad",
    clickUrl: "https://example.com/mock-devtools",
    advertiser: "DevTools Inc",
  },
  {
    id: "mock-ad-002",
    headline: "Cloud Hosting Made Simple",
    body: "Deploy in seconds. Scale without limits. Start your free trial today.",
    imageUrl: "https://placehold.co/320x160/dbeafe/1e40af?text=Cloud+Ad",
    clickUrl: "https://example.com/mock-cloud",
    advertiser: "CloudScale",
  },
  {
    id: "mock-ad-003",
    headline: "Learn to Code in 2026",
    body: "Join millions of learners. Interactive courses for every skill level.",
    imageUrl: "https://placehold.co/320x160/dcfce7/166534?text=Learn+Ad",
    clickUrl: "https://example.com/mock-learn",
    advertiser: "CodeCamp",
  },
];

export function getMockAds(
  size: { width: number; height: number },
): AdCreative[] {
  return MOCK_AD_DATA.map((ad) => ({
    ...ad,
    adSize: { width: size.width, height: size.height },
  }));
}
```

**Step 4: Run test, verify it passes**

Run: `npx vitest run tests/unit/mock-ads.test.ts`

**Step 5: Commit**

```
feat: add mock ad creatives with tests
```

---

## Task 3: Browser AI Context Engine

**Files:**
- Create: `extension/src/shared/ai-context.ts`
- Create: `extension/tests/unit/ai-context.test.ts`

**Step 1: Write test**

```typescript
// extension/tests/unit/ai-context.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";

// Must mock before import
vi.stubGlobal("document", {
  title: "Best TypeScript Tutorials 2026 - Learn Programming",
  documentElement: { lang: "en" },
  querySelector: vi.fn(() => ({ innerText: "TypeScript is a typed superset of JavaScript." })),
});
vi.stubGlobal("window", {
  location: { href: "https://example.com/tutorials/typescript", hostname: "example.com" },
});

import {
  extractPageAdContext,
  extractHeuristicContext,
} from "../../src/shared/ai-context";

describe("extractHeuristicContext", () => {
  it("returns keywords from page title", () => {
    const ctx = extractHeuristicContext();
    expect(ctx.keywords.length).toBeGreaterThan(0);
    expect(ctx.keywords.length).toBeLessThanOrEqual(5);
    expect(ctx.tier).toBe("heuristic");
    expect(ctx.confidence).toBeLessThan(0.5);
  });

  it("includes topicSummary", () => {
    const ctx = extractHeuristicContext();
    expect(ctx.topicSummary.length).toBeGreaterThan(0);
  });

  it("classifies urlClass", () => {
    const ctx = extractHeuristicContext();
    expect(["search", "shopping", "docs", "news", "social", "other"]).toContain(ctx.urlClass);
  });
});

describe("extractPageAdContext", () => {
  it("falls back to heuristic when AI APIs are unavailable", async () => {
    const ctx = await extractPageAdContext();
    expect(ctx.tier).toBe("heuristic");
    expect(ctx.keywords.length).toBeGreaterThan(0);
  });
});
```

**Step 2: Run test, verify it fails**

**Step 3: Implement ai-context.ts**

```typescript
// extension/src/shared/ai-context.ts
import type { PageAdContext } from "./ad-types";
import { classifyUrl } from "../content/context-extractor";

const MAX_KEYWORDS = 5;
const MAX_CONTENT_CHARS = 500;
const STOP_WORDS = new Set([
  "a","an","the","and","or","but","in","on","at","to","for","of","with",
  "by","from","is","it","as","be","was","are","this","that","not",
]);

function getPageTextSnippet(): string {
  if (typeof document === "undefined") return "";
  const main = document.querySelector("main, article, [role=main]");
  const text = (main ?? document.querySelector("body"))?.innerText ?? "";
  return text.slice(0, MAX_CONTENT_CHARS).trim();
}

function tokenizeToKeywords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP_WORDS.has(t))
    .slice(0, MAX_KEYWORDS);
}

export function extractHeuristicContext(): PageAdContext {
  const title = typeof document !== "undefined" ? document.title : "";
  const url = typeof window !== "undefined" ? window.location.href : "";
  const keywords = tokenizeToKeywords(title);
  const urlClass = classifyUrl(url);

  return {
    keywords,
    topicSummary: title.slice(0, 120),
    urlClass,
    confidence: 0.3,
    tier: "heuristic",
  };
}

async function tryPromptApi(snippet: string, title: string): Promise<PageAdContext | null> {
  const ai = (globalThis as Record<string, unknown>).ai as
    | { languageModel?: { create?: () => Promise<{ prompt: (p: string) => Promise<string> }> } }
    | undefined;

  if (!ai?.languageModel?.create) return null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);

    const session = await ai.languageModel.create();
    const prompt = `Extract exactly 5 ad-targeting keywords and a one-sentence topic summary from this page.\nTitle: ${title}\nContent: ${snippet.slice(0, 400)}\nRespond as JSON: {"keywords":["k1","k2","k3","k4","k5"],"summary":"..."}`;
    const raw = await session.prompt(prompt);

    clearTimeout(timer);

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.keywords) || typeof parsed.summary !== "string") return null;

    const url = typeof window !== "undefined" ? window.location.href : "";
    return {
      keywords: parsed.keywords.slice(0, MAX_KEYWORDS).map((k: string) => String(k).toLowerCase().slice(0, 40)),
      topicSummary: String(parsed.summary).slice(0, 120),
      urlClass: classifyUrl(url),
      confidence: 0.9,
      tier: "prompt",
    };
  } catch {
    return null;
  }
}

async function trySummarizerApi(snippet: string, title: string): Promise<PageAdContext | null> {
  const ai = (globalThis as Record<string, unknown>).ai as
    | { summarizer?: { create?: () => Promise<{ summarize: (t: string) => Promise<string> }> } }
    | undefined;

  if (!ai?.summarizer?.create) return null;

  try {
    const session = await ai.summarizer.create();
    const summary = await session.summarize(`${title}. ${snippet.slice(0, 300)}`);
    const keywords = tokenizeToKeywords(summary);
    const url = typeof window !== "undefined" ? window.location.href : "";

    return {
      keywords,
      topicSummary: summary.slice(0, 120),
      urlClass: classifyUrl(url),
      confidence: 0.6,
      tier: "summarizer",
    };
  } catch {
    return null;
  }
}

export async function extractPageAdContext(): Promise<PageAdContext> {
  const title = typeof document !== "undefined" ? document.title : "";
  const snippet = getPageTextSnippet();

  const promptResult = await tryPromptApi(snippet, title);
  if (promptResult) return promptResult;

  const summarizerResult = await trySummarizerApi(snippet, title);
  if (summarizerResult) return summarizerResult;

  return extractHeuristicContext();
}
```

**Step 4: Run test, verify it passes**

**Step 5: Commit**

```
feat: add browser AI context engine with 3-tier fallback
```

---

## Task 4: Ad Server Client

**Files:**
- Create: `extension/src/background/ad-server.ts`
- Create: `extension/tests/integration/ad-server.test.ts`

**Step 1: Write test**

```typescript
// extension/tests/integration/ad-server.test.ts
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

  it("returns endpoint ads on successful fetch", async () => {
    const mockResponse = {
      ok: true,
      json: () => Promise.resolve({
        ads: [{
          id: "ep-1", headline: "Test Ad", body: "Body",
          click_url: "https://x.com", advertiser: "X Corp",
        }],
      }),
    };
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(mockResponse)));
    const result = await fetchAds(BASE_PAYLOAD);
    expect(result.source).toBe("endpoint");
    expect(result.ads[0].headline).toBe("Test Ad");
  });
});
```

**Step 2: Run test, verify it fails**

**Step 3: Implement ad-server.ts**

```typescript
// extension/src/background/ad-server.ts
import type { AdCreative, AdRequestPayload, AdResponsePayload } from "../shared/ad-types";
import { AD_FETCH_TIMEOUT_MS, AD_HEADLINE_MAX_LENGTH, AD_BODY_MAX_LENGTH } from "../shared/constants";
import { getMockAds } from "../shared/mock-ads";

interface RawAdResponse {
  ads?: Array<{
    id?: string;
    headline?: string;
    body?: string;
    image_url?: string;
    click_url?: string;
    advertiser?: string;
    impression_tracking_url?: string;
  }>;
}

function normalizeAdCreative(
  raw: RawAdResponse["ads"] extends Array<infer T> ? T : never,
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

    const data: RawAdResponse = await response.json();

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
```

**Step 4: Run test, verify it passes**

**Step 5: Commit**

```
feat: add ad server client with endpoint fetch and mock fallback
```

---

## Task 5: Ad Carousel Controller

**Files:**
- Create: `extension/src/content/ad-carousel.ts`
- Create: `extension/tests/unit/ad-carousel.test.ts`

**Step 1: Write test**

```typescript
// extension/tests/unit/ad-carousel.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { AdCreative } from "../../src/shared/ad-types";

const makeAd = (id: string): AdCreative => ({
  id, headline: `Ad ${id}`, body: `Body ${id}`,
  clickUrl: `https://example.com/${id}`, advertiser: `Brand ${id}`,
  adSize: { width: 320, height: 280 },
});

import { AdCarouselController } from "../../src/content/ad-carousel";

describe("AdCarouselController", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("initializes with first ad active", () => {
    const ctrl = new AdCarouselController([makeAd("1"), makeAd("2")]);
    expect(ctrl.getState().activeIndex).toBe(0);
    expect(ctrl.getState().ads).toHaveLength(2);
  });

  it("advances to next ad on tick", () => {
    const onChange = vi.fn();
    const ctrl = new AdCarouselController([makeAd("1"), makeAd("2"), makeAd("3")], { onChange });
    ctrl.start(5000);
    vi.advanceTimersByTime(5000);
    expect(ctrl.getState().activeIndex).toBe(1);
    expect(onChange).toHaveBeenCalledWith(1);
  });

  it("wraps around to first ad after last", () => {
    const ctrl = new AdCarouselController([makeAd("1"), makeAd("2")]);
    ctrl.start(5000);
    vi.advanceTimersByTime(5000);
    expect(ctrl.getState().activeIndex).toBe(1);
    vi.advanceTimersByTime(5000);
    expect(ctrl.getState().activeIndex).toBe(0);
  });

  it("pauses and resumes", () => {
    const ctrl = new AdCarouselController([makeAd("1"), makeAd("2")]);
    ctrl.start(5000);
    ctrl.pause();
    expect(ctrl.getState().isPaused).toBe(true);
    vi.advanceTimersByTime(10000);
    expect(ctrl.getState().activeIndex).toBe(0);
    ctrl.resume();
    vi.advanceTimersByTime(5000);
    expect(ctrl.getState().activeIndex).toBe(1);
  });

  it("goTo sets specific index", () => {
    const ctrl = new AdCarouselController([makeAd("1"), makeAd("2"), makeAd("3")]);
    ctrl.goTo(2);
    expect(ctrl.getState().activeIndex).toBe(2);
  });

  it("next and prev navigate manually", () => {
    const ctrl = new AdCarouselController([makeAd("1"), makeAd("2"), makeAd("3")]);
    ctrl.next();
    expect(ctrl.getState().activeIndex).toBe(1);
    ctrl.prev();
    expect(ctrl.getState().activeIndex).toBe(0);
    ctrl.prev();
    expect(ctrl.getState().activeIndex).toBe(2);
  });

  it("does not rotate with single ad", () => {
    const ctrl = new AdCarouselController([makeAd("1")]);
    ctrl.start(5000);
    vi.advanceTimersByTime(15000);
    expect(ctrl.getState().activeIndex).toBe(0);
  });

  it("destroy stops timer", () => {
    const ctrl = new AdCarouselController([makeAd("1"), makeAd("2")]);
    ctrl.start(5000);
    ctrl.destroy();
    vi.advanceTimersByTime(10000);
    expect(ctrl.getState().activeIndex).toBe(0);
  });
});
```

**Step 2: Run test, verify it fails**

**Step 3: Implement ad-carousel.ts**

```typescript
// extension/src/content/ad-carousel.ts
import type { AdCreative, AdCarouselState } from "../shared/ad-types";
import {
  AD_CAROUSEL_TRANSITION_MS,
  AD_CAROUSEL_RESUME_DELAY_MS,
} from "../shared/constants";

interface CarouselOptions {
  onChange?: (index: number) => void;
}

export class AdCarouselController {
  private state: AdCarouselState;
  private timer: ReturnType<typeof setInterval> | null = null;
  private resumeTimer: ReturnType<typeof setTimeout> | null = null;
  private onChange?: (index: number) => void;

  constructor(ads: AdCreative[], options?: CarouselOptions) {
    this.state = {
      ads,
      activeIndex: 0,
      isPaused: false,
      rotationIntervalMs: 10000,
    };
    this.onChange = options?.onChange;
  }

  getState(): Readonly<AdCarouselState> {
    return this.state;
  }

  getActiveAd(): AdCreative | null {
    return this.state.ads[this.state.activeIndex] ?? null;
  }

  start(intervalMs: number): void {
    this.state.rotationIntervalMs = intervalMs;
    this.stopTimer();
    if (this.state.ads.length <= 1) return;
    this.timer = setInterval(() => {
      if (!this.state.isPaused) {
        this.advanceIndex(1);
      }
    }, intervalMs);
  }

  pause(): void {
    this.state.isPaused = true;
    this.clearResumeTimer();
  }

  resume(): void {
    this.state.isPaused = false;
    this.clearResumeTimer();
  }

  pauseWithAutoResume(): void {
    this.pause();
    this.clearResumeTimer();
    this.resumeTimer = setTimeout(() => {
      this.resume();
    }, AD_CAROUSEL_RESUME_DELAY_MS);
  }

  next(): void {
    this.advanceIndex(1);
    this.pauseWithAutoResume();
  }

  prev(): void {
    this.advanceIndex(-1);
    this.pauseWithAutoResume();
  }

  goTo(index: number): void {
    const len = this.state.ads.length;
    if (len === 0) return;
    this.state.activeIndex = ((index % len) + len) % len;
    this.onChange?.(this.state.activeIndex);
    this.pauseWithAutoResume();
  }

  destroy(): void {
    this.stopTimer();
    this.clearResumeTimer();
  }

  private advanceIndex(delta: number): void {
    const len = this.state.ads.length;
    if (len <= 1) return;
    this.state.activeIndex = ((this.state.activeIndex + delta) % len + len) % len;
    this.onChange?.(this.state.activeIndex);
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private clearResumeTimer(): void {
    if (this.resumeTimer !== null) {
      clearTimeout(this.resumeTimer);
      this.resumeTimer = null;
    }
  }
}

export function getCarouselTransitionMs(): number {
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
    return 0;
  }
  return AD_CAROUSEL_TRANSITION_MS;
}
```

**Step 4: Run test, verify it passes**

**Step 5: Commit**

```
feat: add ad carousel controller with auto-rotate and manual controls
```

---

## Task 6: Wire Ad Carousel Rendering into Injector

**Files:**
- Modify: `extension/src/content/injector.ts`

**What to do:**

Add a new method `renderAdCarousel` to `PanelInjector` that replaces the standard card content when the panel is in ad mode. This method:

1. Adds ad-specific CSS to the `styles()` function (`.ad-carousel`, `.ad-slide`, `.ad-image`, `.ad-headline`, `.ad-body`, `.ad-attribution`, `.carousel-controls`, `.carousel-dots`, `.dot`, `.carousel-prev`, `.carousel-next`)
2. Creates the carousel DOM structure inside the panel shell's Shadow DOM
3. Handles adaptive layout: tall panels stack image above text, wide panels go side-by-side, small panels hide image
4. Adds click handler that opens `clickUrl` in new tab and fires impression pixel
5. Respects `prefers-reduced-motion` for transitions

Add to `PanelInjector`:

```typescript
renderAds(
  decision: PlacementDecision,
  ads: AdCreative[],
  activeIndex: number,
  options?: {
    placements?: PanelPlacement[];
    theme?: PanelTheme;
    onNext?: () => void;
    onPrev?: () => void;
    onDotClick?: (index: number) => void;
    onPause?: () => void;
    onResume?: () => void;
  },
): void
```

**Step 1: Implement**

Add the ad carousel styles, DOM builder, and `renderAds` method to `injector.ts`. The ad styles should include:

- `.ad-carousel` — flex column, full panel size, overflow hidden
- `.ad-slide` — opacity 0 by default, `opacity: 1` when `.active`, transition based on `prefers-reduced-motion`
- `.ad-image` — max-width 100%, max-height 40%, object-fit cover, border-radius 6px
- `.ad-headline` — font-size 14px, font-weight 700, max 2 lines with text-overflow ellipsis
- `.ad-body` — font-size 12px, line-height 1.3, max 3 lines with text-overflow
- `.ad-attribution` — font-size 10px, opacity 0.7, includes "Ad" prefix
- `.carousel-controls` — flex row, justify-center, gap 6px, margin-top auto
- `.dot` — 6px circle, background with opacity toggle on `.active`
- `.carousel-prev`, `.carousel-next` — 20px button, transparent background, hover highlight

**Step 2: Build and typecheck**

Run: `npm run build && npm run typecheck`

**Step 3: Commit**

```
feat: add ad carousel rendering to panel injector
```

---

## Task 7: Wire Ad Flow into Content Runtime and Service Worker

**Files:**
- Modify: `extension/src/content/index.ts`
- Modify: `extension/src/background/service-worker.ts`

**What to do in service-worker.ts:**

Add a new message handler for `MYSPACE_ASSIST_AD_REQUEST`:

```typescript
if (message?.type === "MYSPACE_ASSIST_AD_REQUEST") {
  const adPayload = message.payload as AdRequestPayload;
  void fetchAds(adPayload)
    .then((response) => sendResponse({ ok: true, response }))
    .catch((error) => sendResponse({ ok: false, error: String(error) }));
  return true;
}
```

Import `fetchAds` from `./ad-server` and `AdRequestPayload` from `../shared/ad-types`.

**What to do in index.ts:**

Add to `ContentRuntime`:

1. New fields: `adCarousel: AdCarouselController | null`, `adCreatives: AdCreative[]`, `adContextCache: PageAdContext | null`
2. New method `ensureAdContent()` that:
   - Checks if selected content type is "ads"
   - Calls `extractPageAdContext()` (from content script context)
   - Sends `MYSPACE_ASSIST_AD_REQUEST` to background
   - Initializes `AdCarouselController` with returned ads
   - Wires carousel onChange to re-render
3. Modify `runCycle()` to call `ensureAdContent()` when type is "ads" and call `injector.renderAds()` instead of `injector.render()`
4. Clean up carousel on destroy

**Step 1: Implement service-worker.ts changes**

**Step 2: Implement index.ts changes**

**Step 3: Build and typecheck**

Run: `npm run build && npm run typecheck`

**Step 4: Run all tests**

Run: `npx vitest run`

**Step 5: Commit**

```
feat: wire ad request flow through content script and service worker
```

---

## Task 8: Config UI for Ad Settings

**Files:**
- Modify: `extension/src/settings/options.ts`
- Modify: `extension/config.html`
- Modify: `extension/src/shared/storage.ts`

**What to do:**

1. In `storage.ts`: add `adEndpoint`, `adCarouselIntervalMs`, `useMockAds` to `sanitizePreferences` with validation (endpoint must be empty or valid HTTPS URL, interval clamped to 5000-20000, mock is boolean).

2. In `config.html`: add a new section "Ad Settings" after the content types section with:
   - "Ad Endpoint URL" text input
   - "Carousel Interval" select (5s/8s/10s/15s/20s)
   - "Use Mock Ads" checkbox

3. In `options.ts`: wire the new inputs to preference load/save.

**Step 1: Implement storage.ts changes**

**Step 2: Implement config.html section**

**Step 3: Implement options.ts wiring**

**Step 4: Build and verify**

Run: `npm run build && npm run typecheck`

**Step 5: Commit**

```
feat: add ad settings to config UI with endpoint, interval, and mock toggle
```

---

## Task 9: Update Spec and Plan Documents

**Files:**
- Modify: `specs/001-whitespace-assist-pane/spec.md`
- Modify: `specs/001-whitespace-assist-pane/plan.md`
- Modify: `specs/001-whitespace-assist-pane/tasks.md`

**What to do:**

1. **spec.md**: Add functional requirements FR-024 through FR-030:
   - FR-024: Ad creative rendering with headline, body, image, click-through, attribution
   - FR-025: Browser AI context extraction with 3-tier fallback
   - FR-026: Ad carousel with auto-rotate + manual controls
   - FR-027: Configurable ad endpoint with mock fallback
   - FR-028: Adaptive ad layout based on panel dimensions
   - FR-029: Ad impression tracking via pixel URL
   - FR-030: prefers-reduced-motion support for carousel transitions

2. **plan.md**: Add "Phase 7: Ad Integration" section describing the architecture

3. **tasks.md**: Add tasks T039-T047 for the ad feature:
   - T039: Ad types and constants
   - T040: Mock ads module
   - T041: Browser AI context engine
   - T042: Ad server client
   - T043: Ad carousel controller
   - T044: Ad carousel rendering in injector
   - T045: Wire ad flow into runtime + service worker
   - T046: Config UI for ad settings
   - T047: Update spec and plan documents

**Step 1: Update all three files**

**Step 2: Commit**

```
docs: update spec, plan, and tasks for ad integration feature
```

---

## Task 10: Final Integration Test and Verification

**Files:**
- All modified files

**Step 1: Run full test suite**

Run: `npx vitest run`
Expected: All tests pass

**Step 2: Build and typecheck**

Run: `npm run build && npm run typecheck`
Expected: Clean build, no type errors

**Step 3: Verify file inventory**

Check that all new files exist:
- `extension/src/shared/ad-types.ts`
- `extension/src/shared/mock-ads.ts`
- `extension/src/shared/ai-context.ts`
- `extension/src/background/ad-server.ts`
- `extension/src/content/ad-carousel.ts`
- `extension/tests/unit/mock-ads.test.ts`
- `extension/tests/unit/ai-context.test.ts`
- `extension/tests/unit/ad-carousel.test.ts`
- `extension/tests/integration/ad-server.test.ts`

**Step 4: Final commit**

```
chore: verify ad integration complete - all tests pass, build clean
```
