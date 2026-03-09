# Implementation Plan: Manual Panel Controls, Layout Reuse, and Deferred Placement

**Branch**: `003-manual-panel-controls` | **Date**: 2026-03-06 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `/specs/003-manual-panel-controls/spec.md`

## Summary

Add four manual panel behaviors (resize, move, float, close) to the whitespace assistant panel, persist full layout geometry per-page and per-domain for automatic reuse, and defer initial placement until the page is fully loaded and settled. This builds on the existing `PanelInjector` and `ContentRuntime` in `src/content/`, extending the storage layer with new entity types and modifying the injection lifecycle to gate on page readiness.

## Technical Context

**Language/Version**: TypeScript 5.9 (existing project)
**Primary Dependencies**: Chrome Extensions API (MV3), esbuild (existing build)
**Storage**: `chrome.storage.local` for page layouts, domain layouts, and close snooze records; `chrome.storage.sync` for `closeSnoozeMinutes` preference
**Testing**: Vitest (existing test framework), jsdom environment for DOM tests
**Target Platform**: Chrome 120+ (existing target)
**Project Type**: Chrome Extension (browser extension)
**Performance Goals**: Drag/resize at 60fps, placement decision <150ms p95 (existing), no render before load+quiet gate
**Constraints**: Shadow DOM isolation, no host layout reflow, CSP-compatible, single content script entry point
**Scale/Scope**: Single content script, 3 new storage entities, modifications to injector/runtime/storage modules

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Notes |
|-----------|--------|-------|
| I. Non-Intrusive Assistance | PASS | Drag/move/float change panel position without host reflow; panel remains Shadow DOM isolated. Close removes panel entirely. |
| II. Privacy-First Context | PASS | No new external data transmission. All layout/snooze data stays in local extension storage. |
| III. Reliable Degradation | PASS | Incompatible layouts fall through to next source gracefully. Deferred placement prevents premature render. |
| IV. Accessibility | PASS | Close and float controls need keyboard accessibility and ARIA labels. Drag must have keyboard alternative. |
| V. Measurable Quality Gates | PASS | Success criteria define measurable thresholds for layout restoration, snooze accuracy, and deferred placement. |
| Storage constraint | PASS | Uses `chrome.storage.local` (existing pattern) for new entities. |
| Development workflow | PASS | spec.md completed, plan.md in progress, tasks.md will follow. |

**Post-Phase-1 Re-check**: All principles remain satisfied. Drag keyboard alternative = arrow keys when panel is focused. Float/close buttons get `role="button"` + `aria-label`. No new external APIs introduced.

## Project Structure

### Documentation (this feature)

```text
specs/003-manual-panel-controls/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
└── tasks.md             # Phase 2 output (from /speckit.tasks)
```

### Source Code (repository root)

```text
src/
├── content/
│   ├── index.ts              # MODIFY: deferred placement gate, new lifecycle
│   ├── injector.ts           # MODIFY: drag, float, close controls, float positioning
│   ├── panel-drag.ts         # NEW: drag-to-move handler with threshold
│   ├── placement-engine.ts   # existing (unchanged)
│   ├── detector.ts           # existing (unchanged)
│   ├── observers.ts          # MODIFY: SPA navigation detection for deferred gate
│   └── manual-layout.ts      # EXISTS (untracked): layout compatibility + reuse logic
├── shared/
│   ├── types.ts              # MODIFY: new entity interfaces
│   ├── storage.ts            # MODIFY: new storage functions for layouts/snooze
│   └── constants.ts          # MODIFY: new defaults (snooze, thresholds)

tests/
├── unit/
│   ├── manual-layout.test.ts     # EXISTS (untracked): layout compatibility tests
│   ├── storage-layouts.test.ts   # EXISTS (untracked): storage function tests
│   ├── panel-drag.test.ts        # NEW: drag threshold and clamping tests
│   └── page-key.test.ts          # NEW: page key normalization tests
├── integration/
│   ├── injector.test.ts          # MODIFY: drag/float/close integration
│   ├── layout-reuse.test.ts      # NEW: end-to-end layout precedence tests
│   └── deferred-placement.test.ts # NEW: placement gate timing tests
```

**Structure Decision**: Follows existing single-project layout. New modules are co-located with the content script system they extend. `panel-drag.ts` is separated from `injector.ts` because drag logic is self-contained and independently testable. `manual-layout.ts` already exists as an untracked file handling layout compatibility.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| Float mode uses `position: fixed` (overlay), tensioning constitution principle I ("not an overlay but an embedded placement") | User explicitly requested viewport-fixed floating as a per-page toggle; long-scrolling pages lose panel visibility without it | Document-anchored-only (no float): rejected because users lose the panel on scroll-heavy pages and must manually reposition repeatedly. Sticky positioning: rejected because it only works within a scrolling container, not for arbitrary viewport placement. Float is opt-in and user-toggled, preserving the non-intrusive default. |

## Key Implementation Decisions

### 1. Page Key Change (Breaking)

Current `normalizePageKey` includes query string. The spec requires ignoring query and hash. This is a **breaking change** for existing `PagePanelOverride` data.

**Migration strategy**: On first access after update, migrate existing overrides to the new key format. If two old entries collapse to the same new key, keep the most recently updated one.

### 2. PagePanelOverride → PagePanelLayout Upgrade

The existing `PagePanelOverride` (width + height only) is replaced by `PagePanelLayout` (full geometry). The storage key changes from `myspace_page_panel_overrides` to `myspace_page_panel_layouts`.

**Migration strategy**: On first load, read old overrides, convert to layouts (width/height preserved, position/anchor/float set to defaults), write to new key, delete old key.

### 3. Drag Implementation

Whole-panel drag uses pointer events (`pointerdown`/`pointermove`/`pointerup`) on the panel body within the Shadow DOM. A 5px movement threshold distinguishes drag from click. During drag, the panel switches to `position: fixed` temporarily for smooth viewport-relative movement, then converts back to document coordinates on release (unless float mode is active).

### 4. Float Mode

Float toggles the panel between `position: absolute` (document-anchored, existing behavior) and `position: fixed` (viewport-anchored). When toggling:
- **To fixed**: Convert current document position to viewport position by subtracting scroll offset.
- **To absolute**: Convert current viewport position to document position by adding scroll offset.

### 5. Deferred Placement Gate

Replace the current immediate start + warmup reruns with a readiness gate:
- Register a `load` event listener in `index.ts` (before document_idle fires, load hasn't happened yet on most pages).
- After `load`, start a MutationObserver watching for layout-affecting mutations.
- After 300ms of silence, open the gate and run the first placement cycle.
- For SPA navigations (detected via `pushState`/`replaceState`/`popstate` interception, already partially implemented in observers), use 500ms silence with 2s hard cap.
- Remove `scheduleWarmupReruns()` — the quiet-period gate replaces it.

### 6. Layout Reuse Precedence

In `ContentRuntime.runCycle()`, before calling whitespace detection:
1. Check close snooze → if active, render hidden, return.
2. Try domain remembered layout → if compatible (fits viewport, passes clear-rect, ≤20% shrink), use it.
3. Try exact-page layout → same compatibility check.
4. Try existing domain presets (`resolveDomainPresetDecision`) → existing logic.
5. Fall through to fresh whitespace detection.

### 7. Storage Capacity Management

Existing pattern limits `PagePanelOverride` to 120 entries. Apply same limit to:
- `PagePanelLayout`: 120 entries, LRU by `updatedAt`.
- `DomainRememberedLayout`: 60 entries, LRU by `updatedAt`.
- `PageCloseSnooze`: 60 entries, auto-pruned when expired.
