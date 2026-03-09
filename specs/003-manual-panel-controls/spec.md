# Feature Specification: Manual Panel Controls, Layout Reuse, and Deferred Placement

**Feature Branch**: `003-manual-panel-controls`
**Created**: 2026-03-06
**Status**: Draft
**Input**: User description: "Update the whitespace-assistant box spec so the box becomes a user-controlled panel with four manual behaviors: resize, move, float, and close. Persist layout choices without query parameters, reuse them across same-domain pages when compatible, and delay first placement until the page is fully loaded and settled so the box never appears during initial load."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Manual Resize and Move with Persistent Layout (Priority: P1)

As a user, I want to resize and move the assistant panel to my preferred position on a page, and have the extension remember that layout so it restores automatically when I revisit.

**Why this priority**: Manual positioning is the core value proposition - users gain direct control over panel placement, replacing passive whitespace detection with intentional layout decisions that persist across visits.

**Independent Test**: Can be fully tested by dragging the panel to a new position, resizing it, navigating away, returning to the same page, and verifying the panel restores the saved layout.

**Acceptance Scenarios**:

1. **Given** the panel is rendered on a page, **When** the user drags the panel body more than 5px from the initial pointer position, **Then** the panel moves with the pointer until release and the final position is persisted as a page-level layout.
2. **Given** the panel is rendered, **When** the user clicks the panel body and releases without exceeding the 5px drag threshold, **Then** no move occurs and the click event propagates normally.
3. **Given** the panel is rendered, **When** the user drags a top-right or bottom-right resize handle, **Then** the panel resizes accordingly and the new dimensions are persisted as a page-level layout.
4. **Given** a page-level layout exists for the current page, **When** the user revisits that page (same origin + pathname, ignoring query and hash), **Then** the panel restores the saved width, height, position, anchor, and float state without running a fresh whitespace scan.
5. **Given** a saved page-level layout, **When** the saved rectangle no longer fits safely (overlaps visible content or extends beyond viewport), **Then** the system discards the saved layout for this visit and falls back to the next layout source.
6. **Given** the user moves the panel, **When** the final position is computed, **Then** position is stored as percentage-based coordinates (panelXPercent, panelYPercent) relative to the viewport for resolution independence.

---

### User Story 2 - Domain-Level Layout Reuse Across Pages (Priority: P1)

As a user, I want my last manual layout on a domain to automatically apply to new pages on the same domain so I do not have to reposition the panel on every page.

**Why this priority**: Domain reuse multiplies the value of a single manual layout across all pages on a site, dramatically reducing repeated positioning effort.

**Independent Test**: Can be tested by manually positioning the panel on one page of a domain, navigating to a different page on the same domain, and verifying the panel appears in the same layout if compatible.

**Acceptance Scenarios**:

1. **Given** the user saves a manual layout on `example.com/page-a`, **When** they visit `example.com/page-b` for the first time (no page-level layout exists), **Then** the domain-level remembered layout is attempted first.
2. **Given** a domain-level layout exists, **When** the saved side/anchor fits within the current viewport and the proposed rectangle passes the clear-rect safety check, **Then** the panel renders using the domain layout.
3. **Given** a domain-level layout exists, **When** the saved dimensions need to shrink by 20% or less to fit the current whitespace candidate, **Then** the system applies the shrunk dimensions and treats the layout as compatible.
4. **Given** a domain-level layout exists, **When** the saved dimensions would need to shrink more than 20%, **Then** the system treats the layout as incompatible, discards it for this page, and falls through to the next fallback source.
5. **Given** both a page-level layout and a domain-level layout exist, **When** the layout reuse precedence is evaluated, **Then** domain-level layout is attempted first, followed by exact-page layout, then existing domain presets, then fresh whitespace detection.

---

### User Story 3 - Float/Pin Toggle for Viewport-Fixed Positioning (Priority: P2)

As a user, I want to toggle the panel between scrolling with the page and staying fixed on screen so I can keep the panel visible while scrolling long pages.

**Why this priority**: Floating mode adds significant usability for long-scrolling pages but is not required for basic manual positioning to work.

**Independent Test**: Can be tested by enabling float mode via the panel icon, scrolling the page, and verifying the panel stays in the same viewport position.

**Acceptance Scenarios**:

1. **Given** the panel is rendered in document-anchored (non-floating) mode, **When** the user clicks the float/pin icon on the panel chrome, **Then** the panel switches to fixed viewport positioning and stays in the same on-screen location during scroll.
2. **Given** the panel is in floating mode, **When** the user clicks the float/pin icon again, **Then** the panel returns to document-anchored positioning at its current document-space coordinates.
3. **Given** float mode is enabled, **When** the user scrolls the page, **Then** the panel remains at the same viewport coordinates.
4. **Given** float mode is toggled, **When** the state changes, **Then** the float preference is persisted as part of the page-level layout and the domain-level layout.
5. **Given** the panel is in float mode, **When** the user drags the panel, **Then** it moves within the viewport and the new viewport-relative position is saved.

---

### User Story 4 - Close with Timed Snooze (Priority: P2)

As a user, I want to close the panel on a page and have it stay hidden for a configurable snooze period or until I navigate to a different page, whichever comes first.

**Why this priority**: Close control is essential for user agency but depends on the panel being positionable first.

**Independent Test**: Can be tested by clicking the close control, verifying the panel disappears, waiting for the snooze to expire or navigating to a new pathname, and verifying the panel reappears.

**Acceptance Scenarios**:

1. **Given** the panel is visible, **When** the user clicks the close control on the panel chrome, **Then** the panel immediately hides and a snooze record is created for the current page key (origin + pathname).
2. **Given** a close snooze is active for the current page, **When** a detection cycle runs, **Then** the panel remains hidden.
3. **Given** a close snooze is active, **When** the snooze duration expires (default 10 minutes), **Then** the next detection cycle may render the panel again.
4. **Given** a close snooze is active on `example.com/page-a`, **When** the user navigates to `example.com/page-b` (different pathname), **Then** the snooze is cleared and the panel may appear on the new page.
5. **Given** a close snooze is active on `example.com/page-a`, **When** the user navigates to `example.com/page-a?q=different` (same pathname, different query), **Then** the snooze remains active because page key ignores query.
6. **Given** the user has configured `closeSnoozeMinutes` to 30, **When** the panel is closed, **Then** the snooze lasts 30 minutes instead of the default 10.
7. **Given** a close snooze is active on one page, **When** the user visits a different page on the same domain, **Then** the close state does not propagate - the new page may show the panel independently.

---

### User Story 5 - Deferred First Placement Until Page Settles (Priority: P1)

As a user, I want the panel to never appear during initial page loading so it does not cause visual jank or appear before the page layout is finalized.

**Why this priority**: Premature panel appearance during page load creates a poor first impression and can cause layout instability - this gate is fundamental to perceived quality.

**Independent Test**: Can be tested by loading pages with slow-loading resources and verifying no panel shell is visible until after the page is fully loaded and settled.

**Acceptance Scenarios**:

1. **Given** a page is loading, **When** the content script activates at document_idle, **Then** the extension does not run initial placement or render any visible panel shell.
2. **Given** a page finishes loading (window.load fires), **When** 300ms of DOM quiet (no layout-affecting mutations) elapses after load, **Then** the first placement cycle begins.
3. **Given** a page finishes loading, **When** DOM mutations continue beyond window.load, **Then** the extension waits for 300ms of mutation silence before running the first placement.
4. **Given** an SPA-style navigation occurs (URL changes without full page reload), **When** the navigation is detected, **Then** the extension waits for 500ms of mutation silence before placement, with a hard cap of 2 seconds.
5. **Given** the 2-second hard cap is reached during SPA navigation, **When** mutations are still occurring, **Then** placement runs anyway using the current DOM state.
6. **Given** no panel shell has been rendered yet, **When** the page is still within the quiet-period gate, **Then** no DOM nodes, shadow roots, or visible elements are injected by the extension.

---

### User Story 6 - Close Snooze Configuration (Priority: P3)

As a user, I want to configure how long the panel stays hidden after I close it so I can set a snooze duration that matches my workflow.

**Why this priority**: Configurability is a refinement on top of the core close behavior.

**Independent Test**: Can be tested by changing the snooze duration in settings, closing the panel, and verifying it reappears after the configured duration.

**Acceptance Scenarios**:

1. **Given** the user opens extension settings, **When** they view the panel behavior section, **Then** a `closeSnoozeMinutes` control is visible with a default value of 10.
2. **Given** the user sets `closeSnoozeMinutes` to 60, **When** they close the panel, **Then** the snooze lasts 60 minutes.
3. **Given** the user attempts to set `closeSnoozeMinutes` below 1 or above 240, **When** validation runs, **Then** the value is clamped to the nearest valid bound.

---

### Edge Cases

- User drags the panel off-screen or beyond viewport bounds: panel position must be clamped to remain at least partially visible (minimum 50px visible edge).
- Viewport resizes after a layout is saved: saved percentage-based coordinates adapt, but the resulting rectangle must still pass the clear-rect check or be discarded.
- Domain layout becomes incompatible after a site redesign: the 20% shrink tolerance prevents minor changes from breaking reuse, but major layout changes correctly trigger fresh detection.
- Close snooze expires while the tab is in the background: the snooze check runs on the next detection cycle when the tab becomes active, not on a timer.
- Rapid SPA navigations (user clicking back/forward quickly): each navigation resets the mutation-silence timer; the 2-second hard cap prevents indefinite deferral.
- Float mode on pages with position:fixed content (sticky headers, footers): the panel's z-index must ensure it renders above page-fixed elements without blocking critical controls.
- User resizes the panel to extremely small dimensions: minimum panel dimensions (200px x 150px from existing spec) still apply as a floor.
- Multiple tabs on the same page: close snooze is persisted by page key and shared across all tabs visiting the same pathname. If tab A closes the panel, tab B's next detection cycle will also see the snooze. Reopening the same page in a new tab checks the stored snooze record.

## Requirements *(mandatory)*

### Functional Requirements

#### Manual Panel Controls

- **FR-001**: System MUST enable whole-panel dragging by treating the panel body as the drag handle, with a 5px drag threshold so normal clicks still propagate.
- **FR-002**: System MUST preserve the existing resize behavior on top-right and bottom-right corner handles for width and height adjustment.
- **FR-003**: System MUST provide a float/pin icon toggle on the panel chrome that switches between document-anchored positioning (scrolls with page) and fixed viewport positioning (stays in place during scroll).
- **FR-004**: System MUST provide a close control on the panel chrome that hides the panel and creates a page-level snooze record.
- **FR-005**: System MUST clamp panel position during drag so that at least 50px of the panel remains visible within the viewport.

#### Page Identity and Layout Persistence

- **FR-006**: System MUST define page identity (page key) as origin + pathname, ignoring query string and hash fragment.
- **FR-007**: System MUST persist a per-page panel layout containing: width, height, panelXPercent, panelYPercent, horizontal anchor, vertical anchor, floatEnabled, and updatedAt.
- **FR-008**: System MUST persist a per-domain remembered layout containing the same geometry fields as the page-level layout, updated whenever a user manually adjusts the panel on any page of that domain.
- **FR-009**: System MUST update the page-level layout record whenever the user manually resizes, moves, or toggles float mode on the panel.
- **FR-010**: System MUST update the domain-level remembered layout whenever the user manually adjusts the panel on any page within that domain.

#### Layout Reuse Precedence

- **FR-011**: System MUST evaluate layout sources in the following precedence order: (1) current-page close snooze check, (2) domain-level remembered layout, (3) exact-page remembered layout, (4) existing explicit domain preset logic, (5) fresh whitespace detection.
- **FR-012**: System MUST treat a layout as compatible when: the saved side/anchor fits inside the current viewport, the proposed rectangle passes the existing clear-rect safety check, and any required dimension shrinkage is 20% or less.
- **FR-013**: System MUST discard an incompatible layout for the current visit and continue to the next fallback source without error.

#### Close and Snooze Behavior

- **FR-014**: System MUST hide the panel immediately when the close control is activated and record a snooze with the current page key and a hide-until timestamp based on `closeSnoozeMinutes`.
- **FR-015**: System MUST default `closeSnoozeMinutes` to 10, with a user-configurable range of 1 to 240 minutes.
- **FR-016**: System MUST clear a page-level close snooze when the user navigates to a different pathname (even on the same domain).
- **FR-017**: System MUST NOT propagate close state domain-wide; closing on one page does not affect other pages on the same domain.
- **FR-018**: System MUST treat an expired snooze (current time past hiddenUntil) as if no snooze exists, allowing the panel to render on the next detection cycle.

#### Deferred First Placement

- **FR-019**: System MUST NOT run initial placement at document_idle and MUST NOT render any visible panel shell before the placement gate opens.
- **FR-020**: System MUST start the first placement cycle only after window.load fires AND 300ms of DOM quiet (no layout-affecting mutations) elapses.
- **FR-021**: For SPA-style navigations (URL change without full page reload), system MUST wait for 500ms of mutation silence before placement, with a hard cap of 2 seconds after the navigation is detected.
- **FR-022**: No DOM nodes, shadow roots, or visible elements from the extension may be present in the page before the placement gate opens.

#### Configuration

- **FR-023**: System MUST expose `closeSnoozeMinutes` as a numeric setting in the extension configuration, within the panel behavior section, with min 1, max 240, and default 10.

### Key Entities

- **PagePanelLayout**: Full per-page panel layout record. Key attributes: pageKey (origin + pathname), width, height, panelXPercent, panelYPercent, horizontalAnchor (left/right), verticalAnchor (top/bottom), floatEnabled, updatedAt. Replaces and extends the existing `PagePanelOverride` entity from spec 001.
- **DomainRememberedLayout**: Per-domain remembered panel layout for reuse on new pages within the same hostname. Key attributes: hostname, width, height, panelXPercent, panelYPercent, horizontalAnchor, verticalAnchor, floatEnabled, updatedAt. Distinct from the existing `DomainPlacementPreset` (which is explicit user presets).
- **PageCloseSnooze**: Per-page snooze record created when the user closes the panel. Key attributes: pageKey (origin + pathname), hiddenUntil (timestamp), updatedAt. Separate from layout persistence.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On pages where a saved layout exists and the page structure has not materially changed, the panel restores from the saved layout without a visible whitespace scan in at least 95% of revisits.
- **SC-002**: Domain-level layout reuse successfully applies to at least 70% of new pages visited on the same domain when the domain layout is compatible.
- **SC-003**: The panel never renders any visible element before the page is fully loaded and settled, verified across 100% of tested page loads.
- **SC-004**: Users can complete a drag-to-reposition action in under 2 seconds with the panel landing within 5px of the intended position.
- **SC-005**: Close snooze correctly prevents panel render for the configured duration, and the panel reappears after expiry in at least 95% of test cases.
- **SC-006**: Layout reuse correctly rejects incompatible layouts (requiring >20% shrink or failing clear-rect check) in at least 98% of evaluated cases, preventing content overlap.
- **SC-007**: Float mode preserves on-screen panel position within 2px during page scroll in at least 95% of tested scroll interactions.

## Assumptions

- This specification targets the whitespace assistant panel only; the Google Search reorganizer side panel (spec 002) is not affected.
- Dragging uses the whole panel body as the drag surface, distinguished from clicks by a 5px movement threshold.
- "Floating" means CSS fixed positioning relative to the viewport, not sticky or document-relative positioning.
- Domain-level layout reuse is preferred over exact-page layout in the precedence order (Domain First strategy).
- Close is a page-local snooze that defaults to 10 minutes and is cleared by pathname navigation, not a permanent dismissal.
- The float/pin toggle uses an icon rather than a text button on the panel chrome.
- Page key normalization (ignoring query/hash) means `example.com/search?q=a` and `example.com/search?q=b` share the same layout and snooze state.
- The existing 200px x 150px minimum panel dimensions from spec 001 remain in effect as a floor for resize operations.
- The 20% shrink tolerance for layout compatibility is applied to both width and height independently.
- SPA navigation detection uses URL change observation (History API / popstate) rather than relying solely on DOM mutations.
