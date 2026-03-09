# Tasks: Manual Panel Controls, Layout Reuse, and Deferred Placement

**Input**: Design documents from `/specs/003-manual-panel-controls/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md

**Tests**: Included per the spec's test plan (unit, integration, acceptance).

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., US1, US2, US3)
- Include exact file paths in descriptions

## Path Conventions

- **Single project**: `src/`, `tests/` at repository root (relative to `extension/`)

---

## Phase 1: Setup

**Purpose**: Branch hygiene and verify existing build/test infrastructure works on the new branch

- [x] T001 Verify clean build and all existing tests pass by running `npm run build && npm test` from `extension/`
- [x] T002 Review existing untracked files (`src/content/manual-layout.ts`, `tests/unit/manual-layout.test.ts`, `tests/unit/storage-layouts.test.ts`) for reusable code relevant to this feature

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared types, storage functions, and constants that ALL user stories depend on

**CRITICAL**: No user story work can begin until this phase is complete

- [x] T003 [P] Define `PagePanelLayout` interface in `src/shared/types.ts` per data-model.md (pageKey, width, height, panelXPercent, panelYPercent, horizontalAnchor, verticalAnchor, floatEnabled, updatedAt)
- [x] T004 [P] Define `DomainRememberedLayout` interface in `src/shared/types.ts` per data-model.md (hostname, width, height, panelXPercent, panelYPercent, horizontalAnchor, verticalAnchor, floatEnabled, updatedAt)
- [x] T005 [P] Define `PageCloseSnooze` interface in `src/shared/types.ts` per data-model.md (pageKey, hiddenUntil, updatedAt)
- [x] T006 [P] Add `closeSnoozeMinutes` field (number, default 10, range 1-240) to `UserPreferences` interface in `src/shared/types.ts`
- [x] T007 Add new storage key constants (`STORAGE_KEY_PAGE_LAYOUTS`, `STORAGE_KEY_DOMAIN_LAYOUTS`, `STORAGE_KEY_CLOSE_SNOOZES`) and defaults (`DEFAULT_CLOSE_SNOOZE_MINUTES: 10`, `DRAG_THRESHOLD_PX: 5`, `MIN_VISIBLE_EDGE_PX: 50`, `LAYOUT_SHRINK_TOLERANCE: 0.2`, `LOAD_QUIET_PERIOD_MS: 300`, `SPA_QUIET_PERIOD_MS: 500`, `SPA_HARD_CAP_MS: 2000`) in `src/shared/constants.ts`
- [x] T008 Update `normalizePageKey` in `src/shared/storage.ts` to use `origin + pathname` only (strip query string and hash), preserving the old function as `normalizePageKeyLegacy` for migration
- [x] T009 Implement `getPagePanelLayout(pageKey)` and `savePagePanelLayout(pageKey, layout)` in `src/shared/storage.ts` with 120-entry LRU capacity management
- [x] T010 Implement `getDomainRememberedLayout(hostname)` and `saveDomainRememberedLayout(hostname, layout)` in `src/shared/storage.ts` with 60-entry LRU capacity management
- [x] T011 Implement `getPageCloseSnooze(pageKey)` and `savePageCloseSnooze(pageKey, snooze)` in `src/shared/storage.ts` with 60-entry capacity and expired-entry pruning on write
- [x] T012 Implement `migratePagePanelOverrides()` migration function in `src/shared/storage.ts` that reads old `myspace_page_panel_overrides`, converts to `PagePanelLayout` format (strip query from keys, add default position/anchor/float fields), handles key collisions by keeping most recent, writes to new key, deletes old key
- [x] T013 Add `closeSnoozeMinutes` to default preferences in `src/shared/storage.ts` `getUserPreferences()` defaults
- [x] T014 [P] Write unit tests for new `normalizePageKey` (query/hash stripping) in `tests/unit/page-key.test.ts`
- [x] T015 [P] Write unit tests for `savePagePanelLayout` and `saveDomainRememberedLayout` LRU eviction in `tests/unit/storage-layouts.test.ts`
- [x] T016 [P] Write unit tests for `savePageCloseSnooze` expiry pruning and capacity management in `tests/unit/storage-layouts.test.ts`
- [x] T017 Write unit tests for `migratePagePanelOverrides` in `tests/unit/storage-layouts.test.ts` covering: basic migration, query-string stripping, key collision resolution, empty source

**Checkpoint**: Foundation ready — all entity types defined, storage functions available, page key normalization updated. User story implementation can begin.

---

## Phase 3: User Story 5 — Deferred First Placement Until Page Settles (Priority: P1) MVP

**Goal**: The panel never renders any visible element before the page is fully loaded and DOM mutations have settled.

**Independent Test**: Load pages with slow resources and verify no panel shell appears until after `window.load` + 300ms quiet. For SPA navigations, verify 500ms quiet / 2s cap.

### Implementation for User Story 5

- [x] T018 [US5] Create `PlacementGateState` runtime type and `PlacementGate` class in `src/content/placement-gate.ts` with methods: `waitForReady(): Promise<void>`, `resetForSpaNavigation(): void`, `destroy(): void`. Gate logic: after `window.load`, observe mutations via `MutationObserver` on `document.body` (subtree, childList, attributes); open gate after `LOAD_QUIET_PERIOD_MS` (300ms) of silence; for SPA, use `SPA_QUIET_PERIOD_MS` (500ms) with `SPA_HARD_CAP_MS` (2s) hard cap
- [x] T019 [US5] Modify `ContentRuntime.start()` in `src/content/index.ts` to await `PlacementGate.waitForReady()` before running the first cycle. Remove `scheduleWarmupReruns()` call and method. Ensure no DOM nodes, shadow roots, or visible elements are created before the gate opens
- [x] T020 [US5] Modify `DetectionObservers` in `src/content/observers.ts` to expose SPA navigation detection (pushState/replaceState/popstate) as an event that `ContentRuntime` can use to call `PlacementGate.resetForSpaNavigation()` and re-gate placement
- [x] T021 [US5] Call `migratePagePanelOverrides()` during `ContentRuntime.start()` in `src/content/index.ts` (runs once on first load after extension update, before gate opens)
- [x] T022 [P] [US5] Write unit tests for `PlacementGate` in `tests/unit/placement-gate.test.ts`: gate stays closed before load, opens after load + quiet period, resets for SPA with 500ms/2s cap, mutation resets quiet timer
- [x] T023 [US5] Write integration test for deferred placement in `tests/integration/deferred-placement.test.ts`: verify no DOM injection before gate opens, verify first cycle runs after gate opens, verify SPA re-gating

**Checkpoint**: Panel never appears during initial page load. The lifecycle gate is in place for all subsequent user stories.

---

## Phase 4: User Story 1 — Manual Resize and Move with Persistent Layout (Priority: P1) MVP

**Goal**: Users can drag the panel to reposition it and resize it, with the full layout persisted per-page and restored on revisit.

**Independent Test**: Drag panel to new position, resize it, navigate away, return to same page, verify panel restores saved layout.

### Implementation for User Story 1

- [x] T024 [P] [US1] Create `PanelDragHandler` class in `src/content/panel-drag.ts` with pointer event handling: `pointerdown` records start position, `pointermove` enters drag mode after `DRAG_THRESHOLD_PX` (5px) movement with `setPointerCapture`, `pointerup` ends drag and emits final position. Apply `user-select: none` on document body during drag. Clamp position to keep `MIN_VISIBLE_EDGE_PX` (50px) visible in viewport. Emit drag result as callback with `{ xPercent, yPercent, horizontalAnchor, verticalAnchor }`
- [x] T025 [US1] Integrate `PanelDragHandler` into `PanelInjector` in `src/content/injector.ts`: attach drag handler to panel body element in Shadow DOM, wire drag-end callback to persist `PagePanelLayout` via `savePagePanelLayout()`, update panel position immediately during drag
- [x] T026 [US1] Modify `ContentRuntime.runCycle()` in `src/content/index.ts` to check for existing `PagePanelLayout` (via `getPagePanelLayout`) before whitespace detection. If a page-level layout exists and passes compatibility check, use it directly instead of running detection. Wire resize-end to also save full `PagePanelLayout` (not just the old width/height override). Verify existing top-right/bottom-right resize handles continue to work unchanged after layout persistence integration (FR-002)
- [x] T027 [US1] Implement `checkLayoutCompatibility(layout, viewportWidth, viewportHeight, panelRectIsClear)` in `src/content/manual-layout.ts`: verify saved side/anchor fits viewport with 50px minimum visible, check clear-rect safety, verify shrinkage ≤ 20% per axis. Return `{ compatible: boolean, adjustedWidth?, adjustedHeight? }`
- [x] T028 [P] [US1] Write unit tests for `PanelDragHandler` in `tests/unit/panel-drag.test.ts`: 5px threshold distinguishes click from drag, position clamping keeps 50px visible, percentage-based coordinate output, pointer capture lifecycle
- [x] T029 [P] [US1] Write unit tests for `checkLayoutCompatibility` in `tests/unit/manual-layout.test.ts`: accepts safe same-layout pages, rejects when shrinkage > 20%, rejects when clear-rect fails, handles edge cases (panel at viewport edge, very small viewport), viewport resize invalidates previously compatible saved layout
- [x] T030 [US1] Write integration test for manual resize/move persistence in `tests/integration/layout-reuse.test.ts`: simulate drag → save → reload → verify layout restored; simulate resize → save → reload → verify dimensions restored; verify incompatible layout falls back to detection

**Checkpoint**: Users can drag and resize the panel, and the layout persists and restores per-page.

---

## Phase 5: User Story 2 — Domain-Level Layout Reuse Across Pages (Priority: P1)

**Goal**: The last manual layout on a domain automatically applies to new pages on the same domain when compatible.

**Independent Test**: Position panel on `example.com/page-a`, navigate to `example.com/page-b` (no saved layout), verify panel appears in domain layout if compatible.

**Depends on**: US1 (layout persistence must exist to produce domain layouts)

### Implementation for User Story 2

- [x] T031 [US2] Modify `savePagePanelLayout` callsites in `src/content/index.ts` and `src/content/injector.ts` to also call `saveDomainRememberedLayout(hostname, layout)` whenever a user manually adjusts the panel (drag, resize, float toggle)
- [x] T032 [US2] Implement full layout reuse precedence in `ContentRuntime.runCycle()` in `src/content/index.ts`: (1) check close snooze → hide, (2) try domain remembered layout → compatibility check, (3) try page layout → compatibility check, (4) try domain presets (existing `resolveDomainPresetDecision`), (5) fresh whitespace detection. Each incompatible source is silently skipped
- [x] T033 [US2] Write unit tests for domain-first reuse fallback logic in `tests/unit/manual-layout.test.ts`: domain layout compatible → used, domain incompatible → falls to page layout, page incompatible → falls to preset, all incompatible → detection runs
- [x] T034 [US2] Write integration test for domain reuse in `tests/integration/layout-reuse.test.ts`: save layout on page-a → navigate to page-b → verify domain layout applied; save layout on page-a with incompatible dimensions for page-b → verify fallback to detection

**Checkpoint**: Domain-level layout reuse works. New pages on the same domain automatically get the last manual layout when compatible.

---

## Phase 6: User Story 3 — Float/Pin Toggle (Priority: P2)

**Goal**: Users can toggle the panel between document-anchored (scrolls with page) and fixed viewport positioning (stays in place during scroll).

**Independent Test**: Click float/pin icon, scroll page, verify panel stays fixed. Click again, verify panel scrolls with page.

### Implementation for User Story 3

- [x] T035 [P] [US3] Add float/pin icon button to panel chrome in `src/content/injector.ts` Shadow DOM markup: `role="button"`, `aria-label="Toggle floating panel"`, icon SVG (pin/unpin). Position in panel header/chrome area. Wire click to toggle `floatEnabled`
- [x] T036 [US3] Implement float mode toggle logic in `src/content/injector.ts`: when toggling to float (`position: fixed`), convert document coordinates to viewport coordinates by subtracting scroll offset; when toggling back to anchored (`position: absolute`), convert viewport to document coordinates by adding scroll offset. Persist float state via `savePagePanelLayout()` and `saveDomainRememberedLayout()`
- [x] T037 [US3] Ensure `PanelDragHandler` in `src/content/panel-drag.ts` handles both positioning modes: in float mode, drag moves within viewport coordinates; in anchored mode, drag moves in document coordinates
- [x] T038 [US3] Modify layout restore logic in `src/content/index.ts` to apply `position: fixed` when `floatEnabled` is true in the restored layout
- [x] T039 [P] [US3] Write unit tests for float toggle in `tests/unit/injector-float.test.ts`: coordinate conversion document↔viewport, icon state reflects current mode, float persists in layout
- [x] T040 [US3] Write integration test for float mode in `tests/integration/injector.test.ts`: toggle float → scroll → verify viewport position preserved; toggle back → verify document-anchored

**Checkpoint**: Float/pin toggle works. Panel can stay fixed on screen during scroll.

---

## Phase 7: User Story 4 — Close with Timed Snooze (Priority: P2)

**Goal**: Users can close the panel, hiding it for a configurable duration or until navigating to a different pathname.

**Independent Test**: Click close → panel disappears → wait for snooze expiry → panel reappears. Navigate to different pathname → panel appears regardless of snooze.

### Implementation for User Story 4

- [x] T041 [P] [US4] Add close button to panel chrome in `src/content/injector.ts` Shadow DOM markup: `role="button"`, `aria-label="Close panel"`, X icon SVG. Position in panel header/chrome area alongside float icon. Wire click to emit close event
- [x] T042 [US4] Implement close handler in `src/content/index.ts`: on close event, call `savePageCloseSnooze(pageKey, { hiddenUntil: now + closeSnoozeMinutes * 60000, updatedAt: now })`, immediately hide panel via `injector.render({ mode: 'hidden' })`
- [x] T043 [US4] Add snooze check at the top of `ContentRuntime.runCycle()` in `src/content/index.ts`: call `getPageCloseSnooze(currentPageKey)`, if snooze exists and `hiddenUntil > Date.now()`, skip all layout/detection and render hidden
- [x] T044 [US4] Add pathname change detection in `ContentRuntime` in `src/content/index.ts`: track `lastPathname`, on SPA navigation or URL change, if pathname differs from `lastPathname`, clear any in-memory snooze flag so the next cycle can render normally (the persisted snooze won't match the new page key)
- [x] T045 [P] [US4] Write unit tests for close snooze in `tests/unit/close-snooze.test.ts`: snooze active blocks render, expired snooze allows render, pathname change clears snooze, same pathname with different query keeps snooze active
- [x] T046 [US4] Write integration test for close behavior in `tests/integration/injector.test.ts`: close → panel hidden → snooze expires → panel reappears; close on page-a → navigate to page-b → panel appears on page-b

**Checkpoint**: Close snooze works. Panel hides on close and reappears after snooze or pathname change.

---

## Phase 8: User Story 6 — Close Snooze Configuration (Priority: P3)

**Goal**: Users can configure how long the panel stays hidden after closing, via the extension settings UI.

**Independent Test**: Change snooze duration in settings, close the panel, verify it reappears after the configured duration.

### Implementation for User Story 6

- [x] T047 [US6] Add `closeSnoozeMinutes` numeric input to the panel behavior section in `config.html` and/or `options.html`: labeled "Close snooze duration (minutes)", min 1, max 240, default 10, with helper text explaining the behavior
- [x] T048 [US6] Wire `closeSnoozeMinutes` input to storage read/write in `src/settings/options.ts`: load current value from `getUserPreferences()`, save on change via `saveUserPreferences({ closeSnoozeMinutes })`, validate range 1-240 with clamping

**Checkpoint**: Snooze duration is user-configurable from settings.

---

## Phase 9: Polish & Cross-Cutting Concerns

**Purpose**: Accessibility, edge cases, and final validation

- [x] T049 [P] Ensure all new panel controls (close button, float/pin icon, resize handles) are keyboard-accessible: focusable via Tab, activatable via Enter/Space, with visible focus indicators, in `src/content/injector.ts`
- [x] T050 [P] Add keyboard-based panel movement: when panel is focused, arrow keys move panel by 10px (Shift+arrow = 1px), in `src/content/panel-drag.ts` or `src/content/injector.ts`
- [x] T051 [P] Add ARIA labels and roles to all new interactive elements: close button (`aria-label="Close panel"`), float icon (`aria-label="Pin panel to viewport"` / `"Unpin panel from viewport"` based on state), in `src/content/injector.ts`
- [x] T052 Verify `prefers-reduced-motion` is respected for drag animations and float transitions in `src/content/injector.ts`
- [x] T053 Run full test suite (`npm test && npm run lint`) and fix any failures
- [ ] T054 Manual testing: load extension in Chrome, verify panel doesn't appear during load, test drag/resize/float/close on multiple sites, verify layout restores on revisit, verify domain reuse on new pages

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — verify existing build
- **Foundational (Phase 2)**: Depends on Phase 1 — BLOCKS all user stories
- **US5 - Deferred Placement (Phase 3)**: Depends on Phase 2 — changes lifecycle, should be first
- **US1 - Resize/Move (Phase 4)**: Depends on Phase 2 (types/storage) and Phase 3 (deferred gate)
- **US2 - Domain Reuse (Phase 5)**: Depends on US1 (layout persistence must exist)
- **US3 - Float/Pin (Phase 6)**: Depends on US1 (layout model must include floatEnabled)
- **US4 - Close/Snooze (Phase 7)**: Depends on Phase 2 (snooze storage) — independent of US1/US2/US3
- **US6 - Snooze Config (Phase 8)**: Depends on US4 (close behavior must exist)
- **Polish (Phase 9)**: Depends on all user stories being complete

### User Story Dependencies

```text
Phase 2 (Foundational)
  ├── US5 (Deferred Placement) ─── P1, lifecycle change, no US dependencies
  │     └── US1 (Resize/Move) ──── P1, depends on deferred gate being in place
  │           ├── US2 (Domain Reuse) ── P1, depends on layout persistence from US1
  │           └── US3 (Float/Pin) ───── P2, depends on layout model from US1
  └── US4 (Close/Snooze) ─────── P2, independent of US1/US2/US3
        └── US6 (Snooze Config) ── P3, depends on close behavior from US4
```

### Within Each User Story

- Types/interfaces before storage functions
- Storage functions before runtime logic
- Runtime logic before UI integration
- Unit tests parallel with implementation (same phase)
- Integration tests after core implementation

### Parallel Opportunities

- **Phase 2**: T003-T006 (type definitions) are all parallel; T009-T011 (storage functions) are all parallel; T014-T017 (unit tests) are all parallel
- **Phase 3 + Phase 7**: US5 and US4 can run in parallel (independent of each other)
- **Phase 5 + Phase 6**: US2 and US3 can run in parallel (both depend on US1 but not on each other)
- **Phase 9**: T049-T052 (accessibility tasks) are all parallel

---

## Parallel Example: Phase 2 (Foundational)

```bash
# Launch all type definitions in parallel:
Task: "T003 - Define PagePanelLayout interface in src/shared/types.ts"
Task: "T004 - Define DomainRememberedLayout interface in src/shared/types.ts"
Task: "T005 - Define PageCloseSnooze interface in src/shared/types.ts"
Task: "T006 - Add closeSnoozeMinutes to UserPreferences in src/shared/types.ts"

# Then launch storage functions in parallel:
Task: "T009 - Implement getPagePanelLayout/savePagePanelLayout in src/shared/storage.ts"
Task: "T010 - Implement getDomainRememberedLayout/saveDomainRememberedLayout in src/shared/storage.ts"
Task: "T011 - Implement getPageCloseSnooze/savePageCloseSnooze in src/shared/storage.ts"

# Then launch unit tests in parallel:
Task: "T014 - Unit tests for normalizePageKey in tests/unit/page-key.test.ts"
Task: "T015 - Unit tests for layout LRU eviction in tests/unit/storage-layouts.test.ts"
Task: "T016 - Unit tests for snooze pruning in tests/unit/storage-layouts.test.ts"
```

## Parallel Example: US5 + US4 (Independent P1+P2)

```bash
# These two user stories can run in parallel after Phase 2:
# Agent A: US5 (Deferred Placement)
Task: "T018 - Create PlacementGate class in src/content/placement-gate.ts"
Task: "T019 - Modify ContentRuntime.start() for deferred gate"
Task: "T020 - SPA navigation detection in observers.ts"

# Agent B: US4 (Close/Snooze)
Task: "T041 - Add close button to panel chrome"
Task: "T042 - Implement close handler"
Task: "T043 - Add snooze check to runCycle()"
```

---

## Implementation Strategy

### MVP First (US5 + US1)

1. Complete Phase 1: Setup — verify build
2. Complete Phase 2: Foundational — types, storage, constants
3. Complete Phase 3: US5 (Deferred Placement) — panel never appears during load
4. Complete Phase 4: US1 (Resize/Move) — manual positioning with persistence
5. **STOP and VALIDATE**: Test deferred placement + manual resize/move independently
6. Deploy/demo if ready — core value (user-controlled panel) is available

### Incremental Delivery

1. Setup + Foundational → Foundation ready
2. US5 → Deferred placement gate works → Test independently
3. US1 → Manual resize/move + persistence → Test independently (MVP!)
4. US2 → Domain reuse → Test independently
5. US3 + US4 in parallel → Float + Close → Test independently
6. US6 → Snooze config → Test independently
7. Polish → Accessibility, edge cases → Final validation

---

## Notes

- [P] tasks = different files, no dependencies
- [Story] label maps task to specific user story for traceability
- T003-T006 all modify `src/shared/types.ts` but are marked [P] because they add independent interface definitions that don't conflict
- US5 is ordered before US1 despite both being P1 because the deferred placement gate changes the lifecycle that all other stories depend on
- US4 (Close/Snooze) is independent of US1-US3 and can be developed in parallel with US5
- Existing untracked files (`manual-layout.ts`, `storage-layouts.test.ts`, `manual-layout.test.ts`) should be reviewed in T002 — they may already contain partial implementations that accelerate US1/US2
