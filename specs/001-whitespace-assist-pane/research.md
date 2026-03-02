# Research: Adaptive Whitespace Assistant Panel

## Objective

Select robust techniques for identifying safe whitespace and rendering assistive UI in a Chrome extension while preserving performance, privacy, and compatibility.

## Decisions

### 1. Detection Strategy: Rendered Occupancy Grid First

- **Decision**: Use viewport sampling with `elementsFromPoint` to build an occupancy grid, then extract maximal empty rectangles as whitespace candidates.
- **Why**:
  - Better matches what the user actually sees than pure DOM bounds heuristics.
  - Handles complex nested wrappers and transformed layouts more robustly.
  - Naturally supports debug visualization of all candidate regions.
- **Fallback Trigger**:
  - If point-hit APIs are unavailable, fall back to `elementFromPoint` sampling.

### 2. Injection Strategy: Document-Anchored Shadow Hosts (Configurable Count)

- **Decision**: Inject one document-anchored absolute host by default, with additional hosts allowed up to user-configured maximum (capped at five) when safe non-overlapping candidates exist.
- **Why**:
  - Avoids host stylesheet collisions.
  - Prevents host layout shifts and CSS regressions.
  - Allows panel to scroll with page content instead of floating fixed in viewport.
  - Prevents visual clutter from unlimited panel proliferation.
  - Simplifies cleanup on navigation.

### 3. Update Triggers: Observer + Debounced Recompute

- **Decision**: Recompute placement on mutation, resize, zoom approximation changes, and tab visibility/activation with debounce.
- **Why**:
  - Balances responsiveness and CPU overhead.
  - Handles SPAs and infinite scroll pages.
- **Decision Add-on**: Every re-evaluation must re-check the currently held rectangle and drop it immediately if live DOM changes make the rectangle overlap content.
- **Why**:
  - Prevents stale placements from lingering over text in dense application UIs.

### 3A. Developer Visualization Mode

- **Decision**: Add a debug mode that draws overlays for all detected whitespace candidates with width/height labels.
- **Why**:
  - Makes candidate generation inspectable during tuning.
  - Speeds validation on real-world layouts with fragmented whitespace.

### 4. Content Sourcing: Internal Queued API Service

- **Decision**: Route content requests through a background service-worker queue that can source from local generators, remote endpoint, hybrid mode, or built-in API-backed sources.
- **Supported API-backed sources**:
  - Weather (OpenWeather)
  - Latest news headlines (NewsAPI)
  - Joke of the day (API Ninjas)
  - Quote (ZenQuotes)
  - Photo of the day (NASA APOD)
  - Market price (CoinGecko)
  - History / fun fact (MuffinLabs history)
  - Ads-feed placeholders (preconfigured provider feeds such as Google Ad Manager, Media.net, Carbon Ads)
- **Fallback Order**:
  1. Remote endpoint response (if configured and selected)
  2. Built-in API response (if selected source is API-backed and configured)
  3. Local generated card or setup placeholder by fallback preference
- **Why**:
  - Keeps panel consistently useful and resilient during network/provider failures.
  - Centralizes sourcing policy and queueing in one extension-owned API layer.
  - Supports richer, higher-return content without forcing every use case through one remote endpoint.

### 4A. Time-Of-Day Rotation

- **Decision**: Use daypart-aware content rotation so enabled content types are prioritized differently across morning, midday, evening, and night.
- **Why**:
  - Improves perceived relevance without extra user input.
  - Increases repeat value for persistent panel placements.
  - Still preserves explicit user control because only enabled content types participate in rotation.

### 4B. Content-Ready Rendering

- **Decision**: Do not render the visible panel shell until card content is available.
- **Why**:
  - Avoids empty or flashing boxes on slower networks.
  - Keeps the feature feeling intentional instead of loading-state heavy.

### 5. Privacy Model: Minimal Context Envelope

- **Decision**: Send only normalized context (`page_type`, tokenized query/title hints, coarse language) and never raw DOM fragments or user input fields.
- **Why**: Reduces privacy risk and simplifies policy compliance.

### 6. Theme Strategy: Low-Stress Presets + Website Matching

- **Decision**: Offer six theme options with restrained saturation and luminance (`matched`, `integrated`, `mist`, `warm`, `sage`, `cloud`).
- **Why**:
  - Very low-contrast, low-saturation backgrounds reduce visual fatigue compared to bright chroma cards.
  - Multiple light presets let users choose comfort without forcing dark surfaces.
  - Integrated and matched modes preserve native page feel where users prefer maximum blending.

### 6A. Background Matching Algorithm

- **Decision**: In `matched` theme mode, sample multiple points within the selected panel bounds using `elementsFromPoint`, ignore extension-injected nodes, and pick the dominant non-transparent ancestor background color.
- **Why**:
  - Page-level `body` background is often insufficient on modern apps with nested layout surfaces.
  - Local sampling near placement coordinates produces perceptually better blending on multi-surface pages.
  - Adaptive text/border contrast keeps panel content readable across light and dark sampled backgrounds.

### 7. Interaction Surface: Action Popup First

- **Decision**: Open config inline as action popup when users click the extension icon; avoid detached config windows for primary interactions.
- **Why**:
  - Matches common extension UX expectations (quick inline control surface).
  - Reduces context switching compared to separate windows.

### 8. Occupancy-First Geometry And Density Controls

- **Decision**: Default to one panel and let users control one occupancy percentage of whitespace area plus `max boxes` (1-5) and side preference (`right`/`left`); derive final panel shape from whitespace geometry instead of an explicit shape picker.
- **Decision Add-on**: Treat padding as reserved clearance from adjacent content and candidate boundaries, not as a second multiplicative reduction of the occupancy percentage.
- **Why**:
  - Keeps default experience uncluttered.
  - Produces larger, more natural panels on tall side rails and wide content bands.
  - Avoids forcing users to reason about width vs height when the browser can infer a better fit.

### 8A. Busy-Page Suppression

- **Decision**: Do not force a compact badge in arbitrary viewport corners. Compact mode is allowed only when a concrete compact rectangle is verified as clear; otherwise render hidden.
- **Why**:
  - Dense productivity apps often have no safe spare area.
  - A hidden state is safer than overlapping user data or controls.

### 9. Config Surface UX: Popup-First Responsive Layout

- **Decision**: Design config surface for constrained popup widths first (480px-560px, default 540px), with vertically scrollable content, grouped sections, helper text, and a persistent footer action row.
- **Decision Add-on**: Use interactive preview-based controls with one panel-occupancy handle and one whitespace-envelope handle, percentage-based padding controls, explicit outside-padding readouts (px and %), tile selectors for content types/themes/side preference, full-tile theme previews, and footer close/save actions.
- **Why**:
  - Extension action popups are space-constrained and require strict overflow discipline.
  - Rich grouping and helper copy reduce misconfiguration for advanced options (source mode, endpoint, debug, occupancy).
  - Keeping save feedback visible improves confidence during iterative tuning.

### 9A. Manual Panel Resize And Per-Page Recall

- **Decision**: Allow users to resize the injected panel directly using compact resize dots on the top-right and bottom-right corners, then persist the resulting size locally for the exact page URL (excluding hash).
- **Why**:
  - Lets users fine-tune a stable layout faster than repeatedly adjusting global preferences.
  - Keeps manual overrides local and page-specific so one custom page does not distort other sites.

### 10. Domain-Specific Placement Reuse

- **Decision**: Support built-in per-domain presets and user-saved per-host/path viewport-relative placement presets. On a match, try the preset first and skip full whitespace detection if the preset still passes the no-overlap check.
- **Why**:
  - Stable layouts such as search results and social feeds do not need a full whitespace scan on every load.
  - User-saved overrides let the extension converge on reliable placement faster than repeated re-detection.

## Technology Recommendations

- **Runtime**: Chrome Extension MV3 (`manifest_version: 3`)
- **Language**: TypeScript
- **UI**: Preact or React (small component tree within shadow-root)
- **State**: Small local store + Chrome storage APIs
- **Networking**: Typed API client with strict timeout and circuit-breaker-like fallback
- **Testing**:
  - Unit: detector math, scorer, ranking
  - Integration: content script + injector behavior with fixture pages
  - E2E: extension loading and panel behavior in Chromium via Playwright
  - Contract: provider API schema validation from OpenAPI contract

## Risks And Mitigations

- **Risk**: False-positive whitespace detection causing overlap.
  - **Mitigation**: Overlap score, safe margin, rail-aware geometry inference, and final rect-level collision sampling before placement is accepted.
- **Risk**: High CPU on mutation-heavy pages.
  - **Mitigation**: Debounce, mutation filtering, and max recompute frequency.
- **Risk**: User distrust of injected content.
  - **Mitigation**: Clear indicator for provider-sourced cards, quick disable control, and per-site blocklist.
- **Risk**: Remote endpoint latency can delay assist content.
  - **Mitigation**: Queue processing + timeout + immediate local fallback card.
- **Risk**: Permission friction in Chrome Web Store review.
  - **Mitigation**: Request minimal permissions, clear disclosure, and optional host permissions expansion.

## Open Questions

- Should calendar card support launch in MVP or in post-MVP phase?
- Should domains with built-in side panels (e.g., some office suites) be excluded by default?
