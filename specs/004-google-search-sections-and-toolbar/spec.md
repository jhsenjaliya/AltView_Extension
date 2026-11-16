# Spec 004: Google Search Section Placement & Native Top-Bar Toolbar

**Status:** Implemented on `main` (`95699cd`..`f34a018`)  
**Scope:** `extension/src/content/adapters/` (`google-search-adapter.ts`, `google-search-safety.ts`, `google-sections.ts`, `google-search-toolbar.ts`, `google-edge-panel.ts`) and `extension/src/content/observers.ts`

---

## 1. Overview

This specification captures the Google Search layout, detection, section-placement, and top-bar toolbar requirements established over the 2026-11-16 session. It builds on the layout architecture in `docs/superpowers/plans/2026-11-13-google-transformation-safety-proposal.md` to ensure:

1. Video results remain in context alongside organic links when an AI Overview is present, while filling the right column when no AI Overview is shown.
2. Pages without a genuine, rendered AI Overview preserve organic links in the left `#center_col` and never leave the left column empty.
3. Extension controls injected onto Google's search tab strip match Google's native typography and transparent styling, anchor cleanly in document space so they scroll and pull down with native tabs, open mutually exclusively, and avoid observer/replan blink loops.

---

## 2. Requirements

### 2.1 Videos & Non-Link Section Placement

Section routing branches cleanly on whether a valid AI Overview is active (`mode === "ai-overview"`) or the page uses fallback mode (`mode === "custom-answers"`):

| Page Mode | Organic Links (`#rso`) | `Videos` / `Short videos` (`rule.kind === "videos"`) | Other Side-Eligible Sections | `Related searches` / `People also search for` |
|---|---|---|---|---|
| **AI Overview present** (`mode === "ai-overview"`) | Placed in the results column (default **left**, opposite `googleSearchAiOverviewSide` which defaults to `"right"`) | Kept **inline** inside `#rso` alongside organic links (`placeSideSections` skips `rule.kind === "videos"`) | Stacked below the AI Overview in the AI column (when `googleSearchExtraSections === "side"`), ordered by `SIDE_SECTION_RULES` priority | Top-bar dropdown (`GoogleEdgePanel`) when `available >= 88px`; falls back only if top bar lacks room |
| **No AI Overview** (`mode === "custom-answers"` / `applyFallback`) | Kept in native **left** column (`#center_col`) | Extracted to the **right** column (`#myspace-google-side` or appended below `#rhs`) when `shouldExtractVideos` allows | Extracted to the **right** column in `SIDE_SECTION_RULES` priority order (`Popular products`, `Top stories`, `People also ask`, `Images`, `Discussions and forums`, carousels) | Top-bar dropdown when `available >= 88px`; falls back to the right column only when `< 88px` |

Additional rules:

- **Existing exclusions preserved:** Web results, spelling corrections, sponsored text ads (`#tads`), local business lists, Recipes, `"In this video"`, unrecognized containers, wrappers holding multiple recognized sections, `Videos` on video-intent queries, and `Images` on image-intent queries remain inline in results.
- **Lazy side-column creation:** On non-AI pages where `Related searches` is initially the only extra section (receiving a top-bar dropdown and no right column), `#myspace-google-side` is omitted initially and created/attached lazily by `attachSideHost` if another eligible section streams in later—without invalidating or replanning the top-bar toolbar.

---

### 2.2 Strict AI Overview Detection & Non-AI Page Preservation

Queries that do not display a substantive, visible AI Overview (for example, standard organic SERPs or pages showing only spell corrections / hidden markers) must never move `#rso` links out of `#center_col` or leave the left column empty.

1. **Rendered visibility checks (`google-search-safety.ts`):**
   - `matchesOrContains`, `identitySignals`, and `answerContent` enforce `isRendered` so hidden or unrendered DOM markers and headings are ignored.
   - Strategy 3 container discovery (`findAiOverviewContainers` in `google-search-adapter.ts`) excludes `.bzXtMb`.
   - `#Odp5De` alone does not qualify as an AI Overview; it requires `#eKIzJc`, `.hdzaWe`, or a recognized `"AI Overview"` lead matching `AI_OVERVIEW_TITLE` (`/^[✨✦✧]?\s*ai\s+overview(?:\s*[·•-]\s*ai-generated)?(?:\s*[✨✦✧])?$/i`).
2. **Spell-correction & notice exclusion:**
   - Spell-correction and search-suggestion hosts (`#topstuff`, `#taw`, `.spell`, `.spell_orig`) are excluded from AI Overview text extraction and container detection via `NON_ANSWER_TEXT_HOSTS`, `hasExcludedAncestorWithin`, `containsOtherResults`, `isSearchSuggestion`, and `findSearchSuggestionElements`.
   - When a genuine AI Overview (`#eKIzJc` / `#Odp5De`) coexists with `#taw` / `#topstuff` inside `.bzXtMb.M8OgIe`, the spell-correction banner is relocated into `#center_col` above organic results and internal `.YNk70c` grids are clamped (`clampInternalGrids`).

---

### 2.3 Top-Bar Toolbar Positioning, Native Styling & Document-Anchored Scrolling

Extension controls hosted in `#myspace-google-search-options` (`"Related searches"` via `GoogleEdgePanel` and `"Any time"` time filter via `google-search-toolbar.ts`) must look and behave like native Google tab-row items pinned to the right edge of the top bar:

1. **Right alignment & horizontal fit:**
   - Positioned at `right: 24px` and vertically centered (`docMiddle`) along Google's native tab row (`All`, `Forums`, `Shopping`, `Images`, `Videos`, `Tools`).
   - Horizontal availability is computed from the native tab/control boxes (`googleToolbarBoxes`), requiring at least `88px` of free width (`canPlaceGoogleToolbar`) before attaching.
   - `[role="tablist"]` discovery excludes results regions (`TOP_BAR_EXCLUDED`: `#rcnt, #center_col, #rso, #rhs, #botstuff`) so in-page carousels never capture toolbar coordinates.
2. **Document-anchored positioning (no floating on pull-down / scroll):**
   - `#myspace-google-search-options` uses `position: absolute; right: 24px; z-index: 1` with `top` calculated in document space (`docMiddle = middle - y` relative to `offsetParent` / `window.scrollY`), rather than `position: fixed; z-index: 1000`.
   - During vertical scrolling and trackpad pull-down / rubber-band overscroll, injected toolbar controls move strictly in lockstep with Google's native tabs and pass cleanly underneath Google's sticky search header.
3. **Native typography & transparent background:**
   - Typography matches Google's native tab items via `googleToolbarTabStyle`: sampled tab font family, `14px` font size, `500` font weight, and resting color `#5f6368` (light mode) / `#bdc1c6` (dark mode), or active filter blue `#1a73e8`.
   - Resting, hover, and open button states keep `backgroundColor` strictly `"transparent"` (`setButtonHighlight` in `google-edge-panel.ts` and `"Any time"` in `google-search-toolbar.ts`), indicating active/hover state solely through text color (`#202124` light / `#e8eaed` dark) and active filter color.

---

### 2.4 Toolbar Popup Interaction & Mutual Exclusion

1. **Hover & click dismissal:**
   - Hovering over a toolbar trigger opens its dropdown immediately; leaving moves into a `500ms` close delay (`HOVER_CLOSE_DELAY_MS`) unless pinned open by click.
2. **Mutual exclusion:**
   - A shared popup coordinator (`registerOpenGoogleToolbarPopup` / `clearOpenGoogleToolbarPopup`) ensures only one top-bar popup can remain open at a time.
   - Opening `"Any time"` immediately closes `"Related searches"` (or any open `GoogleEdgePanel`), and opening any `GoogleEdgePanel` immediately closes `"Any time"`.

---

### 2.5 Lifecycle & Replan Stability on Non-AI Pages

1. **Explicit target state prevents 8-cycle blink loops:**
   - Section routing tracks an explicit `sectionTarget: "side" | "edge" | null` state instead of inferring edge mode from `!this.sideActive`.
   - When `googleSearchExtraSections === "side"` and `canUseSideColumn(doc)` is `true` while only `Related searches` is present, `edgeAllowed(doc)` remains `false`. This stops `amend()` and `refreshResultModules()` from leaking hidden or late-arriving sections into toolbar dropdowns and avoids triggering `SafetyLifecycle` replan oscillations (`LIFECYCLE_LIMITS`: `waitMs: 20_000`, `evaluations: 240`, `replans: 8`).
2. **Consistent rendered-content gating:**
   - `findSideSections` (`google-sections.ts`, exporting `hasRenderedContent`), `findQuestionBlocks`, `findVideoBlocks`, and `findRelatedSearchBlocks` uniformly require `hasRenderedContent(block)` and support screen-reader-hidden section headings.
3. **Observer isolation:**
   - `DetectionObservers.hasUrgentMutation` (`extension/src/content/observers.ts`) ignores DOM mutations inside extension overlay containers (`isExtensionOverlayNode`: `[data-myspace-assistant], [data-myspace-assistant-debug], #myspace-google-search-options, #myspace-google-side, .myspace-ai-rail`) while preserving urgent detection inside `#center_col[data-myspace-managed="true"] > #rso`.

---

## 3. Verification Summary

All behaviors above were committed and verified on `main` (`95699cd`, `b661ee4`, `f00b788`, `c5b7e56`, `f34a018`):

- **Typecheck, unit/integration/contract tests & build on `main` (`f34a018`):**
  - Command: `cd extension && pnpm typecheck && pnpm test && pnpm build`
  - Result: Exited `0` — `31` unit test files (`494` tests), `2` integration test files (`19` tests), `1` contract test file (`9` tests), `522` tests passed total, clean `dist/` build.
  - Key covering suites: `google-side-sections.test.ts`, `google-search-toolbar.test.ts`, `google-edge-panel.test.ts`, `site-adapters.test.ts`, `observers.test.ts`, `google-search-safety.test.ts`, `google-ai-boundaries.test.ts`, `google-module-placement.test.ts`, `google-safety-lifecycle.test.ts`.
- **Playwright Google Search E2E suite (verified on `f34a018` prior to fast-forward merge):**
  - Command: `npx playwright test tests/e2e/google-ai-overview.spec.ts tests/e2e/google-live-structure.spec.ts tests/e2e/google-safety.spec.ts`
  - Result: `PASS (43) FAIL (0)`.
