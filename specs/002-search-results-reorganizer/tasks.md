# Tasks: Google Search Results Reorganizer

**Input**: Design documents from `/specs/002-search-results-reorganizer/`
**Prerequisites**: plan.md (required), spec.md (required), research.md, data-model.md, quickstart.md

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., US1, US2, US3)
- Include exact file paths in descriptions

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization, types, and shared utilities for the reorganizer feature

- [x] T001 Add reorganizer types (DetectedSection, RelocationRecord, SidePanelState, ReorganizerState, DetectionStrategyType, DetectionResult) to `extension/src/shared/types.ts`
- [x] T002 Add reorganizer constants (REORGANIZER_PANEL_MIN_WIDTH, REORGANIZER_PANEL_MAX_WIDTH, REORGANIZER_VIEWPORT_THRESHOLD, REORGANIZER_DEBOUNCE_MS, REORGANIZER_MAX_PARENT_TRAVERSAL, REORGANIZER_DETECTION_TIMEOUT_MS) to `extension/src/shared/constants.ts`
- [x] T003 Add reorganizer state storage functions (getReorganizerState, saveReorganizerState, with reorganizerEnabled field in UserPreferences) to `extension/src/shared/storage.ts`

**Checkpoint**: Shared types, constants, and storage utilities are ready for feature modules

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core detection engine that all user stories depend on

**CRITICAL**: No user story work can begin until this phase is complete

- [x] T004 Implement attribute-based detection strategy (search for data-async-context, data-attrid attributes) in `extension/src/content/google-detector.ts`
- [x] T005 Implement text-matching detection strategy (find "AI Overview", "People also ask" headers with locale-aware matching) in `extension/src/content/google-detector.ts`
- [x] T006 Implement pattern-matching detection strategy (match known jsname, class, data-* patterns) in `extension/src/content/google-detector.ts`
- [x] T007 Implement structural-analysis detection strategy (identify expandable accordions, large summary blocks by DOM hierarchy) in `extension/src/content/google-detector.ts`
- [x] T008 Implement parallel strategy execution, deduplication, parent container traversal (max 10 levels), and DetectionResult aggregation in `extension/src/content/google-detector.ts`

**Checkpoint**: Detection engine ready — all four strategies run in parallel, deduplicate results, and return DetectionResult within 50ms budget

---

## Phase 3: User Story 1 - Core Content Relocation (Priority: P1) MVP

**Goal**: Detect AI Overview and People Also Ask sections on Google Search and relocate them to a right-side panel so organic results appear at the top

**Independent Test**: Search Google for "compare bose and jbl bluetooth speakers" — both AI Overview and People Also Ask should appear in a right-side panel while organic results are promoted to the top

### Implementation for User Story 1

- [x] T009 [P] [US1] Create side panel component (fixed-position, right side, 300-500px width, viewport height minus 100px, scrollable, sticky "Additional Information" header) in `extension/src/content/google-side-panel.ts`
- [x] T010 [P] [US1] Create side panel CSS (light/dark mode, Google-like design, 8px border radius, subtle shadow, custom scrollbar, responsive width, 1200px breakpoint hide) in `extension/styles/google-reorganizer.css`
- [x] T011 [US1] Implement content relocation logic (deep clone elements, store original position with parent/nextSibling, hide originals with display:none and reorganizer-hidden class, adapt images to panel width) in `extension/src/content/google-relocator.ts`
- [x] T012 [US1] Implement click delegation from cloned elements to originals (forward clicks on clone to corresponding original element for interactive functionality) in `extension/src/content/google-relocator.ts`
- [x] T013 [US1] Build GoogleReorganizer orchestrator class (coordinate detection → relocation → panel rendering, URL matching for google.com/search, initialization and teardown) in `extension/src/content/google-reorganizer.ts`
- [x] T014 [US1] Integrate GoogleReorganizer into ContentRuntime (conditionally initialize on Google Search pages based on hostname/path match) in `extension/src/content/index.ts`

**Checkpoint**: AI Overview and People Also Ask sections are detected and relocated to side panel on Google Search pages. Organic results appear at top.

---

## Phase 4: User Story 2 - Toggle Control & State Persistence (Priority: P2)

**Goal**: Enable/disable the reorganizer with a toggle that persists across sessions, with perfect layout restoration when disabled

**Independent Test**: Toggle off — original layout is perfectly restored. Toggle on — sections relocate again. Close/reopen browser — state persists.

### Implementation for User Story 2

- [x] T015 [US2] Implement layout restoration logic (show hidden elements, remove reorganizer-hidden class, remove side panel from DOM, clear stored references, complete within 100ms) in `extension/src/content/google-relocator.ts`
- [x] T016 [US2] Add toggle state management to GoogleReorganizer (read state on init, enable/disable detection+relocation, trigger restoration on disable) in `extension/src/content/google-reorganizer.ts`
- [x] T017 [US2] Add message listener in service worker for REORGANIZER_TOGGLE and REORGANIZER_GET_STATE messages in `extension/src/background/service-worker.ts`
- [x] T018 [US2] Wire storage persistence for reorganizerEnabled preference (save on toggle, load on init, sync across tabs) in `extension/src/content/google-reorganizer.ts`

**Checkpoint**: Toggle on/off works perfectly with instant restoration. State persists across browser restarts.

---

## Phase 5: User Story 3 - Dynamic Content Adaptation (Priority: P2)

**Goal**: Handle dynamically loaded content and viewport resizing so the reorganizer works seamlessly with Google's AJAX updates

**Independent Test**: Trigger dynamic content loading on Google Search — verify new target sections are relocated within 500ms. Resize below 1200px — panel hides. Resize above — panel reappears.

### Implementation for User Story 3

- [x] T019 [US3] Implement MutationObserver on Google search results container (watch for added nodes matching target sections, 500ms debounce, trigger re-detection and relocation) in `extension/src/content/google-reorganizer.ts`
- [x] T020 [US3] Implement ResizeObserver for viewport monitoring (adjust panel width dynamically, hide/show panel at 1200px threshold, restore/relocate content on threshold crossing) in `extension/src/content/google-reorganizer.ts`
- [x] T021 [US3] Handle Google SPA-style navigation (detect URL changes via popstate/pushstate, re-run detection on navigation between search results) in `extension/src/content/google-reorganizer.ts`

**Checkpoint**: Dynamic content is automatically detected and relocated. Panel responds to viewport changes. Navigation between searches works.

---

## Phase 6: User Story 4 - Extension Popup Interface (Priority: P3)

**Goal**: Provide a clean popup with toggle, status indicator, item count, and refresh button

**Independent Test**: Click extension icon on Google Search page — popup shows green dot, toggle on, correct item count, and refresh button.

### Implementation for User Story 4

- [x] T022 [P] [US4] Create popup HTML with toggle switch, status indicator (colored dot), items moved count, and refresh button in `extension/popup-reorganizer.html`
- [x] T023 [P] [US4] Create popup CSS (Google-like clean design, light/dark mode, compact layout) in `extension/popup-reorganizer.html` (inline styles)
- [x] T024 [US4] Implement popup logic (read/write toggle state, query active tab for item count, send refresh message, update status indicator) in `extension/src/popup-reorganizer.ts`
- [x] T025 [US4] Update manifest.json to register popup-reorganizer as action popup and add esbuild entry for popup-reorganizer.ts in `extension/manifest.json` and `extension/scripts/build.mjs`

**Checkpoint**: Popup shows correct state, toggle works, refresh triggers re-detection, item count matches relocated sections.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Accessibility, performance, error handling, and validation across all stories

- [x] T026 [P] Add ARIA labels, role attributes, and keyboard navigation to side panel and relocated content in `extension/src/content/google-side-panel.ts`
- [x] T027 [P] Add comprehensive error handling with try/catch boundaries around detection, relocation, and panel rendering (zero console errors) in `extension/src/content/google-reorganizer.ts`
- [x] T028 [P] Write unit tests for detection strategies (mock Google DOM structures, verify each strategy detects correctly, verify deduplication) in `extension/tests/unit/google-detector.test.ts`
- [x] T029 [P] Write unit tests for relocation logic (verify clone preserves structure, verify original is hidden not removed, verify restoration) in `extension/tests/unit/google-relocator.test.ts`
- [x] T030 [P] Write unit tests for side panel (verify dimensions, responsive behavior, dark mode) in `extension/tests/unit/google-side-panel.test.ts`
- [x] T031 Write integration test for full reorganizer flow (detect → relocate → toggle → restore) in `extension/tests/integration/google-reorganizer.test.ts`
- [x] T032 Performance validation: verify detection < 50ms, panel creation < 20ms, restoration < 100ms, memory < 5MB in `extension/tests/unit/google-detector.test.ts`
- [x] T033 Run quickstart.md validation steps for US1, US2, US3, US4

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — can start immediately
- **Foundational (Phase 2)**: Depends on Setup (Phase 1) — BLOCKS all user stories
- **User Story 1 (Phase 3)**: Depends on Foundational (Phase 2) — core MVP
- **User Story 2 (Phase 4)**: Depends on User Story 1 (Phase 3) — needs relocation to exist before toggling
- **User Story 3 (Phase 5)**: Depends on User Story 1 (Phase 3) — needs base reorganizer before adding dynamic handling
- **User Story 4 (Phase 6)**: Depends on User Story 2 (Phase 4) — popup needs toggle state wired
- **Polish (Phase 7)**: Depends on all user stories being complete

### Within Each User Story

- Side panel and CSS can be built in parallel (T009, T010)
- Relocation logic depends on side panel existing (T011 after T009)
- Orchestrator depends on all components (T013 after T011, T012)
- Integration depends on orchestrator (T014 after T013)

### Parallel Opportunities

- T001, T002, T003 can run in parallel (different files)
- T009, T010 can run in parallel (different files)
- T022, T023 can run in parallel (different files)
- T026, T027, T028, T029, T030 can all run in parallel (different files)

---

## Parallel Example: User Story 1

```bash
# Launch side panel component and CSS together:
Task: "Create side panel component in extension/src/content/google-side-panel.ts"
Task: "Create side panel CSS in extension/styles/google-reorganizer.css"

# Then sequentially:
Task: "Implement content relocation logic in extension/src/content/google-relocator.ts"
Task: "Implement click delegation in extension/src/content/google-relocator.ts"
Task: "Build GoogleReorganizer orchestrator in extension/src/content/google-reorganizer.ts"
Task: "Integrate into ContentRuntime in extension/src/content/index.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup (types, constants, storage)
2. Complete Phase 2: Foundational (detection engine)
3. Complete Phase 3: User Story 1 (side panel, relocation, orchestrator)
4. **STOP and VALIDATE**: Test on Google Search with "compare bose and jbl bluetooth speakers"
5. Verify AI Overview and People Also Ask are in side panel, organic results at top

### Incremental Delivery

1. Setup + Foundational → Detection engine ready
2. Add User Story 1 → Core relocation working → **MVP!**
3. Add User Story 2 → Toggle on/off with restoration
4. Add User Story 3 → Dynamic content and responsive behavior
5. Add User Story 4 → Popup interface
6. Polish → Tests, accessibility, performance validation

---

## Notes

- [P] tasks = different files, no dependencies
- [Story] label maps task to specific user story for traceability
- Each user story should be independently completable and testable
- Commit after each task or logical group
- Stop at any checkpoint to validate story independently
- Total tasks: 33
- US1: 6 tasks | US2: 4 tasks | US3: 3 tasks | US4: 4 tasks | Setup: 3 tasks | Foundation: 5 tasks | Polish: 8 tasks
