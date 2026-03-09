# Implementation Plan: Google Search Results Reorganizer

**Branch**: `002-search-results-reorganizer` | **Date**: 2026-03-04 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/002-search-results-reorganizer/spec.md`

## Summary

Build a Google Search content reorganizer module within the existing XSpace Chrome extension that detects "AI Overview" and "People Also Ask" sections on Google Search results pages and relocates them to a fixed side panel on the right. The feature uses four parallel detection strategies for resilience, deep-clones content to preserve originals, provides toggle control with state persistence, and handles dynamic content via MutationObserver and responsive behavior via ResizeObserver.

## Technical Context

**Language/Version**: TypeScript 5.9 (existing project)
**Primary Dependencies**: Chrome Extensions API (MV3), esbuild (existing build), Vitest (existing test framework)
**Storage**: chrome.storage.sync (preferences integration), chrome.storage.local (reorganizer state)
**Testing**: Vitest (unit + integration), jsdom (DOM simulation)
**Target Platform**: Desktop Chromium browsers (Chrome 88+, Edge 88+, Brave 1.34+, Opera 74+)
**Project Type**: Chrome Extension (Manifest V3) — extending existing extension
**Performance Goals**: < 50ms detection, < 20ms panel creation, < 100ms restoration
**Constraints**: < 5MB memory, zero console errors, no PII collection
**Scale/Scope**: Single feature module within existing extension

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Notes |
|-----------|--------|-------|
| I. Non-Intrusive Assistance | PASS | Reorganizer only activates on Google Search pages; hides original elements (display:none) rather than removing; side panel is fixed-position and does not cause host layout reflow |
| II. Privacy-First Context | PASS | No search queries collected/transmitted; no PII; only extension state stored locally; minimal permissions (storage, activeTab) |
| III. Reliable Degradation | PASS | If detection fails, no panel is created (silent fail); if no target sections exist, page is unmodified; errors are caught and logged without crashing |
| IV. Accessibility | PASS | Side panel includes keyboard navigation, ARIA labels, landmark semantics; interactive elements remain operable in cloned state |
| V. Measurable Quality Gates | PASS | Detection < 50ms, restoration < 100ms, memory < 5MB, zero console errors — all measurable and enforced |

**Technical Constraints Check**:
- Runtime: Chrome MV3 — PASS (existing extension)
- Permissions: storage + activeTab — PASS (already in manifest)
- Storage: browser extension storage only — PASS
- External API contracts: No external APIs used — N/A

## Project Structure

### Documentation (this feature)

```text
specs/002-search-results-reorganizer/
├── spec.md              # Feature specification
├── plan.md              # This file
├── research.md          # Phase 0 research output
├── data-model.md        # Phase 1 data model
├── quickstart.md        # Developer setup and validation
├── checklists/
│   └── requirements.md  # Quality checklist
└── tasks.md             # Task breakdown (from /speckit.tasks)
```

### Source Code (repository root)

```text
extension/
├── src/
│   ├── content/
│   │   ├── index.ts                    # Modified: conditional reorganizer init
│   │   ├── google-reorganizer.ts       # NEW: main orchestrator for Google Search
│   │   ├── google-detector.ts          # NEW: multi-strategy section detection
│   │   ├── google-side-panel.ts        # NEW: side panel creation and management
│   │   └── google-relocator.ts         # NEW: content cloning and relocation
│   ├── shared/
│   │   ├── types.ts                    # Modified: add reorganizer types
│   │   ├── storage.ts                  # Modified: add reorganizer state storage
│   │   └── constants.ts               # Modified: add reorganizer constants
│   └── background/
│       └── service-worker.ts           # Modified: handle reorganizer messages
├── styles/
│   └── google-reorganizer.css          # NEW: side panel and reorganizer styles
├── popup-reorganizer.html              # NEW: reorganizer popup UI
├── popup-reorganizer.ts                # NEW: popup logic
└── tests/
    ├── unit/
    │   ├── google-detector.test.ts     # NEW: detection strategy tests
    │   ├── google-relocator.test.ts    # NEW: relocation logic tests
    │   └── google-side-panel.test.ts   # NEW: panel creation tests
    └── integration/
        └── google-reorganizer.test.ts  # NEW: end-to-end reorganizer tests
```

**Structure Decision**: The reorganizer is implemented as a set of new modules within the existing `extension/src/content/` directory, following the project's established pattern of feature-specific modules. New files are prefixed with `google-` to clearly scope them to this feature. The existing `content/index.ts` orchestrator is minimally modified to conditionally initialize the reorganizer on Google Search pages.

## Implementation Phases

### Phase 1: Foundation (Types, Storage, Constants)

Add reorganizer-specific types to the shared type system, extend storage utilities with reorganizer state persistence, and add constants for detection thresholds and panel dimensions.

**Files**: `types.ts`, `storage.ts`, `constants.ts`

### Phase 2: Core Detection Engine

Implement the four detection strategies (attribute-based, text matching, pattern matching, structural analysis) with parallel execution, deduplication, and parent container traversal.

**Files**: `google-detector.ts`

### Phase 3: Side Panel & Relocation

Create the fixed-position side panel with responsive behavior, dark mode support, and scrolling. Implement content cloning, relocation, and position tracking for restoration.

**Files**: `google-side-panel.ts`, `google-relocator.ts`, `google-reorganizer.css`

### Phase 4: Orchestrator & Integration

Build the main `GoogleReorganizer` class that coordinates detection, relocation, toggle state, MutationObserver, and ResizeObserver. Integrate into `content/index.ts`.

**Files**: `google-reorganizer.ts`, `content/index.ts`

### Phase 5: Toggle, Popup & State

Implement the popup UI with toggle, status indicator, item count, and refresh button. Wire state persistence and message passing between popup and content script.

**Files**: `popup-reorganizer.html`, `popup-reorganizer.ts`, `service-worker.ts`, `manifest.json`

### Phase 6: Testing & Polish

Write unit tests for detection, relocation, and panel logic. Write integration tests for the full flow. Add accessibility attributes. Performance validation.

**Files**: `tests/unit/*.test.ts`, `tests/integration/*.test.ts`

## Complexity Tracking

No constitution violations to justify. All design decisions align with established principles.
