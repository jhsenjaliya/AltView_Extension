# Research: Manual Panel Controls, Layout Reuse, and Deferred Placement

## R1: Page Key Normalization Strategy

**Decision**: Use `origin + pathname` only, stripping query string and hash fragment.

**Rationale**: The spec explicitly requires that `example.com/search?q=a` and `example.com/search?q=b` share the same layout and snooze state. This aligns with the mental model that page layout is tied to page structure (which is pathname-determined) not query parameters (which affect content but rarely layout).

**Alternatives considered**:
- Keep current behavior (origin + pathname + search): Rejected because the spec explicitly requires query-agnostic identity and users expect layout consistency across query variations.
- Use only hostname: Too coarse — different paths on the same domain can have very different layouts (e.g., `github.com/user` vs `github.com/settings`).

**Migration impact**: Existing `PagePanelOverride` entries keyed with query strings will be migrated by stripping the query portion. Collisions resolved by keeping the most recently updated entry.

## R2: Drag Interaction Pattern in Shadow DOM

**Decision**: Use pointer events (`pointerdown`, `pointermove`, `pointerup`) with `setPointerCapture` on the Shadow DOM panel body element.

**Rationale**: Pointer events work correctly within Shadow DOM without event retargeting issues. `setPointerCapture` ensures the panel receives all move events even if the pointer leaves the element during drag. The 5px threshold is implemented by tracking `startX/startY` and only entering drag mode after distance exceeds 5px from initial pointer position.

**Alternatives considered**:
- Mouse events: Less reliable on touch devices and don't support pointer capture as cleanly.
- HTML Drag and Drop API: Designed for data transfer, not visual repositioning. Shows ghost image, doesn't support real-time visual movement.
- Touch events + mouse events separately: More code, pointer events unify both.

**Key detail**: During drag, apply `user-select: none` on the host document body via a temporary class and remove on pointer up to prevent text selection during drag.

## R3: Fixed vs Absolute Positioning for Float Mode

**Decision**: Float mode uses `position: fixed` with viewport-relative coordinates. Non-float mode uses `position: absolute` with document-relative coordinates (existing behavior).

**Rationale**: `position: fixed` is the standard way to keep an element visible at a consistent viewport location during scroll. It's what users expect from "floating" behavior. The coordinate conversion between document and viewport space is straightforward: `viewportX = docX - scrollX`, `viewportY = docY - scrollY`.

**Alternatives considered**:
- `position: sticky`: Only works within a scrolling container, not for arbitrary viewport positioning. Cannot be positioned freely.
- Scroll event listener to continuously update `position: absolute`: Causes visible jitter during fast scrolling and is less performant.

**z-index concern**: Fixed-position panel must render above page fixed elements (sticky headers, cookie banners). Use `z-index: 2147483646` (one below max) on the host element, matching the existing pattern for the panel.

## R4: Deferred Placement Gate Implementation

**Decision**: Replace immediate start + warmup reruns with a load + mutation-silence gate.

**Rationale**: The spec requires no visible extension elements before the page is fully loaded and settled. The current approach of running at `document_idle` with warmup reruns at 450ms/1100ms/1900ms can render the panel before `window.load` on slow-loading pages.

**Implementation approach**:
1. Content script still loads at `document_idle` (manifest unchanged).
2. `ContentRuntime.start()` registers a `window.load` listener instead of immediately running the first cycle.
3. After `load` fires, a `MutationObserver` watches `document.body` for layout-affecting mutations (subtree, childList, attributes on layout-relevant properties).
4. Each mutation resets a 300ms timer. When the timer fires without reset, the gate opens.
5. If `load` has already fired by the time the content script runs (possible on very fast pages), start the mutation observer immediately.
6. `scheduleWarmupReruns()` is removed entirely — the quiet-period gate replaces its purpose.

**SPA navigation**: The existing `pushState`/`replaceState`/`popstate` interception in the observers module detects URL changes. On SPA navigation, reset the gate with 500ms silence requirement and 2s hard cap.

**Alternatives considered**:
- Delaying content script injection via manifest `run_at: "document_end"` + explicit load listener: Still doesn't prevent rendering before load settles. Same gate logic would be needed regardless.
- Using `requestIdleCallback` as the gate: Doesn't guarantee DOM stability, just CPU availability. Mutations could still be in flight.

## R5: Layout Compatibility Check

**Decision**: A saved layout is compatible when (1) the saved side/anchor fits within current viewport, (2) the proposed rectangle passes `panelRectIsClear`, and (3) any required dimension shrinkage is ≤20% per axis.

**Rationale**: The 20% shrink tolerance handles minor viewport differences (e.g., different browser chrome, slightly different window size) without forcing a full whitespace rescan. Beyond 20%, the layout divergence is significant enough that the saved position likely doesn't match the page's whitespace geometry anymore.

**Implementation**: Reuse existing `panelRectIsClear` from `detector.ts` for the overlap check. Add a `checkLayoutCompatibility` function in `manual-layout.ts` (already exists as an untracked file) that:
1. Computes the absolute rectangle from percentage-based coordinates + current viewport dimensions.
2. Checks viewport containment (at least 50px visible).
3. Checks if shrinkage needed exceeds 20% on either axis.
4. Calls `panelRectIsClear` on the resulting rectangle.

**Alternatives considered**:
- No shrink tolerance (exact match only): Too brittle — minor viewport differences would cause unnecessary fallbacks.
- Higher tolerance (e.g., 40%): Risk of placing panel in a significantly different position than where the user put it, which feels wrong.

## R6: Storage Entity Design for Multiple Record Types

**Decision**: Use three separate storage keys in `chrome.storage.local`: `myspace_page_panel_layouts`, `myspace_domain_layouts`, `myspace_close_snoozes`.

**Rationale**: Separating concerns into distinct storage keys allows independent capacity management and lifecycle rules. Close snoozes expire and should be auto-pruned; layouts are long-lived. Domain layouts have different capacity limits (60) than page layouts (120).

**Alternatives considered**:
- Single storage key with nested objects: Harder to manage capacity per type and increases read/write amplification when only one type needs updating.
- IndexedDB: Overkill for this data volume. Extension storage API is simpler and already used throughout the project. Max storage.local is 10MB, more than sufficient.

## R7: Close Snooze Lifecycle

**Decision**: Snooze records are persisted by page key with a `hiddenUntil` timestamp. Checked at the start of each detection cycle. Cleared when pathname changes. Auto-pruned from storage when expired.

**Rationale**: Persisting snooze in storage (not just in-memory) allows snooze to survive tab close/reopen. The pathname-change clear is checked by comparing the current page key against the stored snooze's page key — if they differ, the snooze doesn't apply.

**Capacity management**: 60 entries maximum. On write, prune all expired entries first. If still over limit, evict oldest by `updatedAt`.
