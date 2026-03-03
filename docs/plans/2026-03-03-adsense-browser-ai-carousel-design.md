# Design: AdSense Integration + Browser AI Context + Ad Carousel

**Date**: 2026-03-03
**Feature**: Google AdSense ad serving with browser AI page context and carousel rotation
**Status**: Approved

## Summary

Extend the whitespace assistant panel to fetch and display relevant ads from a configurable JSON endpoint, use Chrome's built-in AI models (Prompt API + Summarizer API) to extract page context for ad targeting, and render multiple ads in an auto-rotating carousel with manual controls.

## Decisions

1. **Custom JSON rendering** — fetch ad creatives (image, headline, click URL) from a configurable endpoint and render natively in the Shadow DOM panel. No iframes, no injected ad scripts.
2. **Browser AI with layered fallback** — Prompt API (tier 1) → Summarizer API (tier 2) → heuristic context-extractor (tier 3).
3. **Auto-rotate + manual controls** — timer-based carousel with left/right arrows, dot indicators, pause on hover/interaction.
4. **Mock + configurable endpoint** — ship with built-in mock ads for development/preview; users configure their own ad server URL.

## Data Model

### AdCreative

```typescript
interface AdCreative {
  id: string;
  headline: string;             // max 90 chars
  body: string;                 // max 180 chars
  imageUrl?: string;            // HTTPS only, optional display image
  clickUrl: string;             // destination URL on click
  advertiser: string;           // attribution label e.g. "Acme Corp"
  adSize: { width: number; height: number }; // requested ad dimensions
  impressionTrackingUrl?: string; // pixel URL fired on render
}
```

### AdCarouselState

```typescript
interface AdCarouselState {
  ads: AdCreative[];            // 1-5 ads in rotation
  activeIndex: number;
  isPaused: boolean;
  rotationIntervalMs: number;   // default 10000 (10s)
}
```

### PageAdContext

```typescript
interface PageAdContext {
  keywords: string[];           // max 5 targeting keywords
  topicSummary: string;         // one-sentence page context
  urlClass: UrlClass;           // search/shopping/docs/news/social/other
  confidence: number;           // 0-1, which tier succeeded
  tier: "prompt" | "summarizer" | "heuristic";
}
```

## Browser AI Context Engine

A new module `extension/src/shared/ai-context.ts` extracts rich page context using Chrome's built-in AI models with a 3-tier fallback chain:

### Tier 1: Chrome Prompt API (`window.ai.languageModel`)

- Prompt: "Extract 5 ad-targeting keywords and a one-sentence topic summary from this page title and visible text snippet"
- Input: `document.title` + first 500 chars of main content text (innerText of `<main>` or `<article>` or `<body>`)
- Output: parsed keywords + topic summary
- Timeout: 3 seconds
- Availability: Chrome 127+ behind `chrome://flags/#optimization-guide-on-device-model`

### Tier 2: Chrome Summarizer API (`ai.summarizer`)

- Summarize the page title + meta description
- Parse keywords from the summary output
- Lower confidence score than tier 1

### Tier 3: Existing heuristic context-extractor

- `classifyUrl()` + `tokenizeTitle()` from `context-extractor.ts`
- Always available, lowest confidence
- Title tokens become keywords, URL classification becomes topicSummary

### Privacy

Only `keywords` (max 5 short strings) and `topicSummary` (one sentence) leave the browser in ad requests. No raw DOM content, no full URLs, no user input fields.

## Ad Fetch Pipeline

```
Content script                    Background service worker
     |                                     |
     +-- extractPageAdContext()            |
     |   (AI tier 1 -> 2 -> 3)            |
     |                                     |
     +-- sendMessage({                     |
     |     type: AD_REQUEST,              |
     |     context: PageAdContext,         |
     |     panelSize: {w, h}              |
     |   }) -----------------------------> |
     |                                     +-- fetchAds(endpoint, context, size)
     |                                     |   POST {endpoint}/v1/ads
     |                                     |   body: { keywords, topicSummary,
     |                                     |           urlClass, adSize }
     |                                     |   timeout: 2500ms
     |                                     |
     |                                     +-- if fails -> return MOCK_ADS
     |                                     |   (3 built-in mock creatives)
     |  <--------------------------------- |
     |   { ads: AdCreative[], source }     |
     |                                     |
     +-- initCarousel(ads)
     +-- render first ad
```

### Ad Endpoint Contract

```
POST /v1/ads
Content-Type: application/json

Request:
{
  "keywords": ["typescript", "web development", "chrome extensions"],
  "topic_summary": "Tutorial about building Chrome extensions with TypeScript",
  "url_class": "docs",
  "ad_size": { "width": 320, "height": 280 }
}

Response:
{
  "ads": [
    {
      "id": "ad-001",
      "headline": "Learn TypeScript in 30 Days",
      "body": "Master TypeScript with our comprehensive course",
      "image_url": "https://example.com/ad-image.jpg",
      "click_url": "https://example.com/typescript-course",
      "advertiser": "CodeAcademy",
      "impression_tracking_url": "https://track.example.com/imp/001"
    }
  ]
}
```

### Mock Ads

Three built-in mock ad creatives ship with the extension for development and preview. They use placeholder images and non-functional click URLs. Mock mode can be forced via a config toggle.

## Carousel Rendering

### Shadow DOM Structure (ad mode)

```html
<section class="panel shell" role="complementary">
  <div class="ad-carousel" role="region" aria-label="Sponsored content">
    <div class="ad-slide active" role="group" aria-label="Ad 1 of 3">
      <img class="ad-image" alt="Ad image" />
      <div class="ad-headline">...</div>
      <div class="ad-body">...</div>
      <div class="ad-attribution">
        Ad - Acme Corp
        <a class="ad-cta" target="_blank" rel="noopener">Learn more</a>
      </div>
    </div>
    <!-- additional slides hidden -->
  </div>
  <div class="carousel-controls">
    <button class="carousel-prev" aria-label="Previous ad">&#8249;</button>
    <div class="carousel-dots">
      <button class="dot active" aria-label="Go to ad 1" />
      <button class="dot" aria-label="Go to ad 2" />
      <button class="dot" aria-label="Go to ad 3" />
    </div>
    <button class="carousel-next" aria-label="Next ad">&#8250;</button>
  </div>
</section>
```

### Carousel Behavior

- **Auto-rotate**: advance every 10s (configurable: 5/8/10/15/20s)
- **Transition**: crossfade via opacity (300ms ease)
- **Pause**: on hover, on manual navigation (resume after 15s idle)
- **`prefers-reduced-motion`**: instant switch, no crossfade animation
- **Click handling**: opens `clickUrl` in new tab, fires `impressionTrackingUrl` pixel
- **Keyboard**: arrow keys navigate when carousel is focused, Enter activates CTA

### Adaptive Layout

- **Tall panels** (height > 2x width): image stacked above text
- **Wide panels** (width > 2x height): image left, text right (side-by-side)
- **Small panels** (area < 40000px or width < 240px): hide image, text-only
- **Standard panels**: image top (40% height), text below

### Ad Attribution

Always visible. Shows "Ad" prefix + advertiser name. Required for transparency per spec constitution principles.

## Configuration UI Additions

Added to the existing config popup:

| Control | Location | Default |
|---------|----------|---------|
| Ad Endpoint URL | Content sources section | empty (uses mock ads) |
| Enable Ads carousel | Content type tiles ("ads" tile) | disabled |
| Carousel interval | Below ads tile when enabled | 10s |
| Mock ads mode | Checkbox below endpoint URL | enabled when no endpoint |

## File Changes

### New Files

| File | Purpose |
|------|---------|
| `extension/src/shared/ai-context.ts` | Browser AI context engine (Prompt API + Summarizer + fallback) |
| `extension/src/shared/ad-types.ts` | AdCreative, AdCarouselState, PageAdContext types |
| `extension/src/shared/mock-ads.ts` | Built-in mock ad creatives (3 samples) |
| `extension/src/background/ad-server.ts` | Ad fetch client + endpoint communication |
| `extension/src/content/ad-carousel.ts` | Carousel controller + Shadow DOM rendering |
| `extension/tests/unit/ai-context.test.ts` | AI context extraction tests |
| `extension/tests/unit/ad-carousel.test.ts` | Carousel behavior tests |
| `extension/tests/integration/ad-server.test.ts` | Ad fetch pipeline tests |

### Modified Files

| File | Changes |
|------|---------|
| `extension/src/shared/types.ts` | Import/re-export ad types |
| `extension/src/shared/constants.ts` | Ad defaults, carousel timing constants |
| `extension/src/content/injector.ts` | Ad-aware panel rendering mode with carousel DOM |
| `extension/src/content/index.ts` | Wire ad request flow into content runtime |
| `extension/src/background/service-worker.ts` | Route AD_REQUEST messages to ad-server |
| `extension/src/settings/options.ts` | Ad config controls |
| `extension/config.html` | Ad settings UI section |
| `specs/001-whitespace-assist-pane/spec.md` | Add ad + AI + carousel requirements |
| `specs/001-whitespace-assist-pane/plan.md` | Update implementation plan |
| `specs/001-whitespace-assist-pane/tasks.md` | Add new task entries |

### No Changes Needed

- `extension/manifest.json` — no new permissions required (ads fetched via background service worker which already has network access)
