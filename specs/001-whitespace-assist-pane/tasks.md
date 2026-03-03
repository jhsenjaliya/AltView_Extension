# Tasks: Adaptive Whitespace Assistant Panel

**Input**: Design documents from `/specs/001-whitespace-assist-pane/`  
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Task can run in parallel
- **[Story]**: Story mapping (`US1`, `US2`, `US3`)

## Phase 1: Setup (Shared Infrastructure)

- [x] T001 Create extension project scaffold in `extension/` with TypeScript build config
- [x] T002 Add MV3 `extension/manifest.json` with minimum permissions and host rules
- [x] T003 [P] Add linting and formatting config for extension codebase
- [x] T004 [P] Add test runners (Vitest + Playwright) and initial test scripts
- [x] T004A [P] Author initial OpenAPI contract schema at `specs/001-whitespace-assist-pane/contracts/provider-api.openapi.yaml` defining versioned `/v1/assistant/cards` request/response shapes per constitution Technical Constraints

---

## Phase 2: Foundational (Blocking Prerequisites)

- [x] T005 Implement shared types in `extension/src/shared/types.ts` from `data-model.md`
- [x] T006 [P] Implement storage adapter for user preferences in `extension/src/shared/storage.ts`
- [x] T007 [P] Implement service worker message bus in `extension/src/background/service-worker.ts` with routing support for content API requests (prerequisite for T026A content API server integration)
- [x] T008 Implement shadow-root host and lifecycle utilities in `extension/src/content/injector.ts`, including cleanup/teardown of injected nodes on page unload, navigation, and SPA route changes (FR-016)
- [x] T009 Implement page context sanitizer in `extension/src/content/context-extractor.ts`
- [x] T010 Implement provider API client with timeout/fallback semantics in `extension/src/provider/client.ts`

**Checkpoint**: Foundation complete, user stories can proceed independently.

---

## Phase 3: User Story 1 - Detect Safe Whitespace And Render Panel (Priority: P1) 🎯 MVP

**Goal**: Detect all reliable whitespace candidates and render the largest safe non-overlapping panel that scrolls with page content.

**Independent Test**: Open fixture pages and verify panel placement without layout shifts.

### Tests for User Story 1

- [x] T011 [P] [US1] Unit tests for candidate scoring, largest-area selection, RTL-aware ranking, and zoom-adjusted geometry in `extension/tests/unit/placement-engine.test.ts`
- [x] T012 [P] [US1] Integration test for document-anchored injection/no-overlap in `extension/tests/integration/injector.test.ts`
- [ ] T013 [P] [US1] E2E viewport resize behavior in `extension/tests/e2e/panel-placement.spec.ts`
- [x] T013A [P] [US1] Integration test for multi-candidate whitespace detection in `extension/tests/integration/detector.test.ts`

### Implementation for User Story 1

- [x] T014 [US1] Implement rendered occupancy-grid whitespace detection (multi-rect output via point sampling) in `extension/src/content/detector.ts`
- [x] T015 [US1] Implement dynamic max-size placement decision engine in `extension/src/content/placement-engine.ts`
- [x] T015A [US1] Add adaptive minimum-threshold fallback to avoid over-triggering compact mode in `extension/src/content/placement-engine.ts`
- [x] T016 [US1] Implement observers and debounced recompute in `extension/src/content/observers.ts`
- [x] T016B [US1] Add scroll-threshold observer trigger so whitespace detection runs for newly visible regions in `extension/src/content/observers.ts`
- [x] T017 [US1] Implement document-anchored panel host so injected UI scrolls with page content in `extension/src/content/injector.ts`
- [x] T017B [US1] Enforce low-clutter rendering policy with configurable panel count (default 1, maximum 5) and no-overlap placement in `extension/src/content/index.ts`
- [x] T018 [US1] Wire content script orchestration for detection-to-render flow in `extension/src/content/index.ts`
- [x] T018B [US1] Apply occupancy-as-area sizing and content-side breathing margin in `extension/src/content/placement-engine.ts`, with padding treated as clearance rather than a direct occupancy reduction
- [x] T018F [US1] Add rail-aware vertical expansion for tall side whitespace so sidebar-like columns render full-height panels before compact fallback
- [x] T018G [US1] Remove unsafe fixed compact fallback and require final clear-rect validation before rendering any compact panel in `extension/src/content/placement-engine.ts`
- [x] T018H [US1] Re-check active placements after DOM mutation and hide/reposition immediately when a held rectangle is no longer clear in `extension/src/content/index.ts`
- [x] T018I [US1] *(Optional — SHOULD level per FR-004D)* Allow stable side-rail panels to follow persistent safe rails across scroll without jitter in `extension/src/content/index.ts`
- [x] T018A [US1] Add developer debug mode to render all whitespace candidates in `extension/src/content/injector.ts` and `extension/src/settings/options.ts`
- [x] T018C [US1] Add low-stress light theme presets and apply selected tokens in `extension/src/content/injector.ts`
- [x] T018E [US1] Add `matched` theme mode that samples local page background near panel coordinates and applies adaptive contrast in `extension/src/content/injector.ts`
- [x] T018D [US1] Add geometry inference from whitespace shape (tall rails, wide bands, balanced blocks) in `extension/src/content/placement-engine.ts`
- [x] T018J [US1] Add RTL-aware candidate ranking by detecting document direction and adjusting trailing-side preference (FR-022) in `extension/src/content/placement-engine.ts`
- [x] T018K [US1] Add zoom-level compensation (80%-150%) for candidate bounding geometry (FR-023) in `extension/src/content/detector.ts`
- [x] T018L [US1] Ensure CSP-compatible injection: all styles via Shadow DOM, no host-page stylesheet injection, graceful degradation on restrictive CSP pages (FR-021) in `extension/src/content/injector.ts`

**Checkpoint**: User Story 1 independently functional.

---

## Phase 4: User Story 2 - Contextual Assistance Cards (Priority: P2)

**Goal**: Fill panel with useful ranked cards and fallback behavior.

**Independent Test**: Product-search context returns product cards; failures return fallback card.

### Tests for User Story 2

- [x] T019 [P] [US2] Contract tests for `/v1/assistant/cards` schema validated against `contracts/provider-api.openapi.yaml` (T004A) in `extension/tests/contract/provider-cards.contract.test.ts`
- [x] T020 [P] [US2] Unit tests for ranking and fallback in `extension/tests/unit/ranking.test.ts`
- [x] T021 [P] [US2] Integration test for network timeout fallback in `extension/tests/integration/fallback.test.ts`

### Implementation for User Story 2

- [x] T022 [US2] Implement card ranking pipeline in `extension/src/background/content-api-server.ts` *(implemented in content-api-server.ts instead of separate provider/ranking.ts)*
- [x] T023 [US2] Create and implement provider-to-card mapping module in `extension/src/background/content-api-server.ts` *(card normalization integrated into content-api-server.ts)*
- [x] T024 [US2] Implement fallback card generators in `extension/src/shared/local-content.ts` *(implemented in local-content.ts instead of panel/cards/fallback.ts)*
- [x] T025 [US2] Implement card rendering components in `extension/src/content/injector.ts` *(card rendering integrated into injector.ts instead of separate panel/cards/*.tsx)*
- [x] T026 [US2] Add source badge, confidence handling, and external-data indicator (FR-012) in `extension/src/content/injector.ts` *(integrated into injector.ts instead of panel/app.tsx)*
- [x] T026A [US2] Implement internal queued content API server in `extension/src/background/content-api-server.ts` and integrate with service worker messaging
- [x] T026B [US2] Add daypart-aware content rotation plus API-backed content fetchers (weather, latest news, joke, quote, photo of the day, market, history, ads feeds) and safe local placeholders in `extension/src/background/content-api-server.ts`, `extension/src/shared/local-content.ts`, and `extension/src/shared/content-rotation.ts`
- [x] T026C [US2] Keep the visible panel hidden until card content is resolved so empty shells never flash on page load in `extension/src/content/index.ts`

**Checkpoint**: User Stories 1 and 2 functional independently.

---

## Phase 5: User Story 3 - Preferences, Privacy, Per-Site Control (Priority: P3)

**Goal**: User-configurable behavior with privacy-safe defaults.

**Independent Test**: Blocked domains suppress panel; preference changes apply on next cycle.

### Tests for User Story 3

- [x] T027 [P] [US3] Unit tests for domain rules in `extension/tests/unit/domain-rules.test.ts`
- [x] T028 [P] [US3] Integration tests for preference propagation in `extension/tests/integration/preferences.test.ts`
- [ ] T029 [P] [US3] E2E options flow in `extension/tests/e2e/options.spec.ts`
- [ ] T029A [P] [US3] E2E popup-config layout checks (480px/540px/560px widths) with zero horizontal overflow in `extension/tests/e2e/config-layout.spec.ts`

### Implementation for User Story 3

- [x] T030 [US3] Implement options/config page UI in `extension/src/settings/options.ts`
- [x] T030A [US3] Add dedicated config page controls for local/remote/hybrid source and remote endpoint in `extension/config.html` + `extension/src/settings/options.ts`
- [x] T030B [US3] Add theme selector controls in config page and persist in preferences
- [x] T030F [US3] Expose website background matching theme option in config and set as default theme preference
- [x] T030C [US3] Add max-boxes control (default 1, max 5) in config page
- [x] T030G [US3] Add side preference selector (left/right) and wire to placement ranking preferences
- [x] T030H [US3] Replace content-source dropdowns with tile-based multi-select content type controls (calendar, reminder, image, Reddit, Google News, X news, weather, latest news, joke, quote, photo, market, history, ads, remote) and conditional remote endpoint input
- [x] T030I [US3] Add interactive single-occupancy preview control plus whitespace-envelope control in config page
- [x] T030J [US3] Add explicit outside-padding readouts (per-side horizontal and vertical in px and %) to config preview metrics
- [x] T030K [US3] Update visual-comfort theme tiles to full-tile background previews (not dot-only indicators)
- [x] T030L [US3] Add current-site preset controls in config popup so users can save and clear per-host/path placement overrides
- [x] T030M [US3] Add compact resize dots at top-right and bottom-right panel corners for safe vertical resizing, persist per-page size overrides in `chrome.storage.local` keyed by exact page URL (excluding hash), and restore overrides only when the resized rectangle passes the no-overlap safety check (FR-010M, FR-010N, FR-020A)
- [x] T030D [US3] Redesign config surface with rich grouped sections, helper text, and popup-safe responsive sizing in `extension/config.html` and `extension/options.html`
- [x] T030E [US3] Ensure config footer save affordance stays reachable in constrained popup heights and status feedback remains visible
- [x] T031 [US3] Implement domain allowlist/blocklist logic in `extension/src/shared/domain-rules.ts`
- [x] T032 [US3] Implement provider data-minimization guardrails in `extension/src/content/context-extractor.ts`
- [x] T033 [US3] Add quick disable and source transparency controls in `extension/src/content/injector.ts` *(integrated into injector.ts instead of panel/app.tsx)*
- [x] T033A [US3] Implement action-icon click to always open inline config (no implicit enable-toggle) and keep badge state synced to saved enable preference in `extension/src/background/service-worker.ts`
- [x] T033C [US3] Add top-level enable/disable control in config header and persist immediately
- [x] T033B [US3] Ensure action icon opens inline action popup configuration surface (not detached window)
- [x] T033D [US3] Add built-in and user-saved domain placement preset resolution before whitespace detection in `extension/src/content/index.ts` and `extension/src/shared/domain-placement-presets.ts`

**Checkpoint**: All user stories functional and independently testable.

---

## Phase 6: Polish & Cross-Cutting

- [x] T034 [P] Add performance instrumentation and logging in `extension/src/shared/telemetry.ts`
- [x] T035 [P] Accessibility audit and keyboard navigation fixes in `extension/src/content/injector.ts`
- [x] T035A [P] Implement `prefers-reduced-motion` support: disable or reduce all panel transitions, animations, and card rotation effects when user preference indicates reduced motion (FR-014A)
- [x] T036 Add problematic-domain suppression list and safeguards in `extension/src/shared/constants.ts`
- [x] T037 Validate quickstart end-to-end and update docs in `/specs/001-whitespace-assist-pane/quickstart.md`
- [x] T038 [P] Integration test for tab-isolation: verify error state in one tab does not cascade to other tabs (Constitution Principle III)

---

## Phase 7: Ad Integration (AdSense + Browser AI + Carousel)

- [x] T039 [P] Create ad type definitions in `extension/src/shared/ad-types.ts` (AdCreative, AdCarouselState, PageAdContext, AdRequestPayload, AdResponsePayload)
- [x] T040 [P] Add ad carousel constants to `extension/src/shared/constants.ts` and ad preference fields to UserPreferences
- [x] T041 [P] Implement mock ad creatives module in `extension/src/shared/mock-ads.ts` with tests
- [x] T042 Implement browser AI context engine in `extension/src/shared/ai-context.ts` with 3-tier fallback (Prompt API → Summarizer → heuristic) and tests
- [x] T043 Implement ad fetch client in `extension/src/background/ad-server.ts` with endpoint communication, 2500ms timeout, and mock fallback, with tests
- [x] T044 Implement ad carousel controller in `extension/src/content/ad-carousel.ts` with auto-rotate, pause, manual navigation, and tests
- [x] T045 Add ad carousel rendering (`renderAds()` method) to `extension/src/content/injector.ts` with adaptive layout, carousel controls, and impression tracking
- [x] T046 Wire ad request flow into `extension/src/content/index.ts` (ensureAdContent, carousel integration) and `extension/src/background/service-worker.ts` (MYSPACE_ASSIST_AD_REQUEST handler)
- [x] T047 Add ad settings to config UI (`extension/config.html`, `extension/src/settings/options.ts`) and storage validation (`extension/src/shared/storage.ts`)

---

## Dependencies & Execution Order

- Setup (Phase 1) must complete first.
- Foundational (Phase 2) blocks all story work.
- US1 (Phase 3) is MVP and should be completed first.
- US2 and US3 can proceed after Phase 2, but recommended sequence is US1 -> US2 -> US3.
- Polish happens after desired stories are complete.

## Parallel Opportunities

- T003 and T004 can run in parallel.
- T006 and T007 can run in parallel.
- US1 tests (T011-T013) can run in parallel.
- US2 tests (T019-T021) can run in parallel.
- US3 tests (T027-T029) can run in parallel.

## Implementation Strategy

1. Deliver MVP by finishing through Phase 3 and validating placement reliability.
2. Add contextual cards and fallback resilience (Phase 4).
3. Add trust and control features (Phase 5).
4. Finish with performance/accessibility hardening (Phase 6).
5. Add ad integration with browser AI context and carousel (Phase 7).
