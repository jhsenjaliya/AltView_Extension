# Research: Google Search Results Reorganizer

**Feature Branch**: `002-search-results-reorganizer`
**Date**: 2026-03-04

## R-001: Integration Strategy with Existing Extension

**Decision**: Add the reorganizer as a new module within the existing XSpace content script system, activated conditionally on Google Search pages.

**Rationale**: The extension already has a content script (`content/index.ts`) that runs on all pages with a `ContentRuntime` class. Rather than creating a separate content script entry, we add a `GoogleReorganizer` module that the runtime conditionally initializes when the hostname matches `google.com` and the path matches `/search`. This reuses existing infrastructure (storage, observers pattern, build system) while keeping the reorganizer logic isolated.

**Alternatives considered**:
- Separate content script in manifest.json matching only `*://www.google.com/search*` — rejected because it would create a separate build entry and wouldn't share storage/preferences infrastructure easily.
- Completely standalone extension — rejected because it duplicates infrastructure and the user would need two extensions installed.

## R-002: Detection Strategy Architecture

**Decision**: Implement a strategy pattern with four independent detectors that run in parallel via `Promise.all`, each returning candidate elements. Results are merged and deduplicated by DOM identity.

**Rationale**: Google frequently changes its DOM structure through A/B tests and updates. A single detection approach would be fragile. Running multiple strategies in parallel maximizes detection reliability while the deduplication step prevents duplicate relocations. The 50ms performance budget is achievable because all strategies operate on the existing DOM without network requests.

**Alternatives considered**:
- Sequential fallback (try strategy A, if fails try B) — rejected because it's slower and doesn't leverage strategies that might find different elements.
- Single robust strategy — rejected because no single approach can handle Google's frequent DOM changes.

**Detection strategies selected**:
1. **Attribute-based**: Search for `data-async-context*="query:"`, `data-attrid` attributes known to wrap AI content.
2. **Text matching**: Find elements whose text content starts with "AI Overview" or "People also ask" (case-insensitive, with known locale variants).
3. **Pattern matching**: Match known `jsname`, `class`, and `data-*` attribute patterns used by Google for these sections.
4. **Structural analysis**: Identify expandable accordion-like structures (People Also Ask) and large summary blocks (AI Overview) by DOM hierarchy patterns.

## R-003: Content Relocation via Deep Cloning

**Decision**: Use `element.cloneNode(true)` for deep cloning, then re-attach event listeners where needed by intercepting clicks on the clone and delegating to the original hidden element.

**Rationale**: `cloneNode(true)` copies the full DOM subtree including styles and classes, but does not copy JavaScript event listeners. For interactive elements (People Also Ask expand/collapse, links), we use event delegation: clicks on the clone are forwarded to the corresponding original element. This avoids the complexity of manually re-attaching all of Google's internal event handlers.

**Alternatives considered**:
- Moving original elements to the panel (not cloning) — rejected because it breaks Google's internal state and makes restoration impossible.
- Using `innerHTML` copy — rejected because it loses element references and is slower for large subtrees.

## R-004: Side Panel Positioning

**Decision**: Use a `position: fixed` panel on the right side of the viewport, outside Google's main content flow, with CSS-based responsive behavior.

**Rationale**: Fixed positioning ensures the panel stays visible while scrolling. Placing it to the right of Google's search results (which are typically left-aligned with significant right-side whitespace) avoids interfering with the main content. The panel uses CSS media queries for the 1200px breakpoint and ResizeObserver as a backup for dynamic adjustments.

**Alternatives considered**:
- Using the existing XSpace whitespace detection system — rejected because Google Search pages have a specific, predictable layout where fixed positioning is more reliable than whitespace scanning.
- `position: absolute` with scroll tracking — rejected because it requires JavaScript-driven scroll handling and causes layout complexity.

## R-005: State Persistence

**Decision**: Use `chrome.storage.local` with a dedicated key `reorganizer_state` to store the enabled/disabled toggle and session statistics.

**Rationale**: The existing XSpace extension uses `chrome.storage.sync` for `UserPreferences`. The reorganizer state is simpler and tab-specific, so `chrome.storage.local` is appropriate. This also avoids polluting the existing preferences schema. A new `reorganizerEnabled` field will be added to `UserPreferences` to allow the main config UI to control it.

**Alternatives considered**:
- Adding fields to existing `UserPreferences` only — partially adopted; `reorganizerEnabled` goes in UserPreferences for config UI integration, but statistics stay in local storage.
- Using `chrome.storage.session` — rejected because state needs to persist across browser restarts.

## R-006: Popup Interface

**Decision**: Create a dedicated popup HTML for the reorganizer that is shown when the extension icon is clicked on Google Search pages, separate from the existing config popup.

**Rationale**: The existing extension uses `config.html` as an options page. The reorganizer popup needs to be lightweight (toggle, status, count) and specific to Google Search context. Using the `action.default_popup` or a conditional popup approach keeps the UX focused.

**Alternatives considered**:
- Extending `config.html` with a reorganizer tab — rejected because it would be too heavy for a simple toggle interaction.
- Using the Chrome side panel API — rejected because it conflicts with the feature's own side panel concept.
