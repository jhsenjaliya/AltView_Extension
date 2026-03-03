# Implementation Plan: Adaptive Whitespace Assistant Panel

**Branch**: `[001-whitespace-assist-pane]` | **Date**: 2026-02-25 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/001-whitespace-assist-pane/spec.md`

## Summary

Build a Chrome Extension (MV3) that samples rendered viewport occupancy, extracts safe whitespace candidates, renders one dominant document-anchored assistant panel (default) with user-configurable max boxes (1-5), sizes panels from a single occupancy percentage interpreted as whitespace area usage within the selected candidate, expands vertically in tall sidebar rails when appropriate, and can keep a side-rail panel visible across scroll when that rail remains safely available. It treats padding as clearance from nearby content rather than a second occupancy cap, supports user-selectable side preference and low-stress themes (including website background matching), and serves panel content through an internal queued content API in the extension service worker with daypart-aware rotation across local, remote, and API-backed cards (weather, news, joke, quote, photo, market, history, ads-feed placeholders, and existing local sources). The visible panel remains hidden until card content is ready. On dense pages with no verified safe placement, the extension hides instead of forcing a compact badge. Action icon click always opens a rich inline action-popup configuration surface with a single blue occupancy handle, a green whitespace-envelope handle, percentage-based padding controls, explicit outside-padding readouts (px and %), tile-based controls, current-site preset actions so stable domains can reuse saved or built-in placement rectangles before detection, and manual panel resize dots (top-right and bottom-right) whose per-page size overrides are stored locally by exact page URL.

## Technical Context

**Language/Version**: TypeScript 5.x, Node.js 20.x (tooling)  
**Primary Dependencies**: Chrome Extensions API (MV3), `webextension-polyfill`, lightweight state store (`zustand` or equivalent), optional DOM geometry helper utilities  
**Storage**: `chrome.storage.sync` for preferences and domain placement presets, `chrome.storage.local` for per-page resized-panel overrides, `chrome.storage.session` for short-lived per-tab state  
**Testing**: Vitest (unit), Playwright (e2e in Chromium extension mode), contract tests for provider API schema validation  
**Target Platform**: Google Chrome desktop (Windows/macOS/Linux)  
**Project Type**: Browser extension  
**Performance Goals**: placement decision <150ms p95, re-evaluation debounce <250ms, panel render jank-free at 60fps interaction  
**Constraints**: No page layout reflow, minimal permissions, per-tab isolation, strict fallback behavior when network fails  
**Scale/Scope**: Initial beta for up to 5k users, top 200 frequently visited domains, max five active panels per viewport cycle (user-configurable, default one)
**Caching**: Successful safe placements should store reusable metadata for the same page/domain, including domain presets and page-specific resize overrides; short-lived placement cache may expire daily while explicit user overrides persist until changed.
**Config UX Target**: Popup-safe config rendering between 480px and 560px (default 540px wide) with no horizontal overflow, one occupancy control for panel area, one whitespace-envelope control, percentage-based padding controls, explicit outside-padding readouts (px and %), grouped controls with helper text, and footer-only close/save actions

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

**Reference**: `.specify/memory/constitution.md` v1.0.0 (Ratified 2026-02-25)

| Principle | Gate | Binding Spec Thresholds | Status |
|-----------|------|------------------------|--------|
| I. Non-Intrusive Assistance | Injection must never cause host layout reflow; embedded div placement with compact-mode degradation. | SC-002: CLS impact < 0.01 | Pass |
| II. Privacy-First Context Handling | Only sanitized context fields may leave the browser; no raw form inputs or full DOM payloads. Schema-constrained payloads only. | FR-011, FR-012 (T032) | Pass |
| III. Reliable Degradation | Provider unavailability must degrade to local fallback content. Tab isolation. Bounded logging on unsupported pages. | SC-005: 80% fallback recovery < 500ms | Pass |
| IV. Accessibility As A Product Requirement | Panel keyboard navigation, screen-reader labels, landmark semantics, reducible motion. | FR-014, FR-014A | Pass |
| V. Measurable Quality Gates | Placement latency, CLS, and overlap thresholds enforced. API contracts versioned via OpenAPI. | SC-002: CLS < 0.01, SC-003: latency < 150ms p95, SC-004: overlap < 2% | Pass |

**Technical Constraints Compliance**:
- Runtime: Chrome Extension Manifest V3 (FR-001) ✓
- Permissions: minimum required set (T002) ✓
- Storage: browser-provided extension storage only (plan Technical Context) ✓
- External API contracts: versioned OpenAPI schema at `contracts/provider-api.openapi.yaml` (T004A, T019) ✓

Gate status at plan time: **Pass — all five constitutional principles mapped to spec thresholds and implementation tasks**.

## Project Structure

### Documentation (this feature)

```text
specs/001-whitespace-assist-pane/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── provider-api.openapi.yaml
└── tasks.md
```

### Source Code (repository root)

```text
extension/
├── manifest.json
├── config.html
├── options.html
├── src/
│   ├── background/
│   │   ├── service-worker.ts
│   │   └── content-api-server.ts
│   ├── content/
│   │   ├── detector.ts
│   │   ├── injector.ts
│   │   ├── placement-engine.ts
│   │   ├── context-extractor.ts
│   │   ├── observers.ts
│   │   └── index.ts
│   ├── panel/
│   │   ├── app.tsx
│   │   ├── cards/
│   │   └── styles.css
│   ├── provider/
│   │   ├── client.ts
│   │   ├── ranking.ts
│   │   └── mapper.ts
│   ├── settings/
│   │   └── options.ts
│   └── shared/
│       ├── types.ts
│       ├── constants.ts
│       ├── storage.ts
│       ├── domain-rules.ts
│       ├── domain-placement-presets.ts
│       ├── local-content.ts
│       ├── content-rotation.ts
│       ├── telemetry.ts
│       ├── ad-types.ts
│       ├── mock-ads.ts
│       └── ai-context.ts
├── background/
│       ├── service-worker.ts
│       ├── content-api-server.ts
│       └── ad-server.ts
├── content/
│       ├── index.ts
│       ├── injector.ts
│       ├── detector.ts
│       ├── placement-engine.ts
│       ├── observers.ts
│       ├── context-extractor.ts
│       └── ad-carousel.ts
└── tests/
    ├── unit/
    ├── integration/
    ├── e2e/
    └── contract/
```

**Structure Decision**: Single extension-focused project rooted at `extension/` to keep content script, service worker, and UI concerns versioned and testable together.

## Phase 7: Ad Integration (AdSense + Browser AI + Carousel)

**Architecture**: Content script extracts page context via Chrome Built-in AI APIs (Prompt API → Summarizer → heuristic fallback), sends context to background service worker which fetches ads from a configurable JSON endpoint (with mock fallback), and the panel renders multiple ads in an auto-rotating carousel with manual controls.

**Key Modules**:
- `shared/ad-types.ts` — AdCreative, AdCarouselState, PageAdContext type definitions
- `shared/mock-ads.ts` — 3 built-in mock ad creatives for development/preview
- `shared/ai-context.ts` — Browser AI context engine with 3-tier fallback (Prompt API → Summarizer → heuristic)
- `background/ad-server.ts` — Ad fetch client with 2500ms timeout and mock fallback
- `content/ad-carousel.ts` — Carousel controller with auto-rotate, pause, manual navigation
- `content/injector.ts` — Extended with `renderAds()` method for carousel DOM rendering
- `content/index.ts` — Extended with `ensureAdContent()` for ad request flow
- `background/service-worker.ts` — Extended with `MYSPACE_ASSIST_AD_REQUEST` handler

**Privacy**: Only keywords (max 5) and topic summary (one sentence) leave the browser. No raw DOM, full URLs, or user input fields sent to ad endpoint.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| Optional lightweight visual-occupancy fallback | DOM-only detection can fail on heavily transformed layouts | DOM-only approach produced unstable candidates on complex CSS transforms |
| Hidden mode instead of always-compact on unsafe pages | Constitution I says "degrade to compact mode and notify the user" but rendering compact in an unsafe rectangle violates the non-intrusive principle itself | Badge state sync (T033A) provides passive notification; active in-page notification would itself risk layout disruption on dense pages |
