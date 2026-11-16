# Google transformation safety proposal

**Status:** Implemented on the author's instruction, November 13, 2026. Section 14 records what was built, where it differs from this text, and what has not been verified.
**Date:** November 13, 2026
**Code reference:** `2c74a2f` on `main`, following the Google layout repairs. Extension source is unchanged since.
**Goal:** Transform Google search only when the native base state satisfies an explicit contract, and retain the transformation only while its target state preserves content, placement, and native interactions.
**Architecture:** Read-only discovery → base-state validation → reversible application → target-state validation → monitoring. Abort before application when evidence is insufficient; restore and disable after a safety failure.
**Implementation constraint:** Reuse the existing TypeScript adapter, transaction ledger, runtime, toolbar, and panels. No new dependencies, remote selector service, or AI-based page reconstruction.

Revision 2 responds to the first review. It moves the decisions to the top, states the identity contract, defines the lifecycle as a transition table, and adds sections on current behavior, cost, user-visible outcome, and verification evidence. Revision 3 records four decisions the author made on the open questions; they are listed in section 13 with the two questions that remain.

## 1. Decisions for review

Approving this proposal means approving these decisions:

1. **Contract-based detection.** Component identity requires one recognized identity signal plus every mandatory structural check (section 4.1). Selectors are identity signals and discovery hints, never the only gate.
2. **One Google transaction, one document-wide failure latch.** Preconditions are judged per operation; postconditions are judged for the transaction as a whole (section 3).
3. **Planned re-plans are not retries.** A restore caused by a preference change, a route or viewport leaving support, or a newly arrived AI Overview returns to `idle` and may be evaluated again. A restore caused by a safety failure latches (section 8).
4. **No automatic expansion clicks or guessed repair actions.** This removes an existing feature and is its own decision and commit (section 9.1). *Reversed for expansion on 2026-11-14: see section 15.*
5. **Content-preserving partial restoration** when Google has removed the original destination, with reload required afterward (section 7.4).
6. **Geometry thresholds and cost budgets calibrated through rendered acceptance tests before release** (sections 6.2 and 6.4).

Review should challenge false positives in AI identification, whether the movement boundary preserves Google interactions, and whether the checks allow supported structural variation without accepting unsafe placement.

## 2. Current behavior and motivation

The adapter at the code reference behaves as follows. Each point is something this proposal changes.

| Area | Current behavior | Consequence |
|---|---|---|
| Probing | `probe()` writes to the page: while transformed it moves People Also Ask and related searches and attaches the time filter on every runtime cycle, and it restores the layout and removes detached nodes when the target changes | Discovery and mutation cannot be reviewed or tested separately |
| Identity | Any one known marker (`#Odp5De`, `.hdzaWe`, `data-attrid="AIOverview"`, `data-component="uni-ai-generated-summary"`, fixture ids) or an English "AI Overview" title, plus non-placeholder text and visibility | Markers are checked, but boundary and ownership are resolved by ancestor heuristics tied to Google class names |
| Ambiguity | Several candidates are resolved by preferring `#Odp5De` | One ID decides which component moves |
| Restoration | The ledger restores the whole `style` attribute, appends to the original parent when the anchor sibling is gone, and returns no outcome | Native style updates made while transformed are erased; order can drift silently |
| After application | The only postcondition is that the overview is still valid. No geometry check | Overlap or clipping stays active until the next repair |
| Failure | A failed `apply()` restores and returns `false`; the next runtime cycle probes and applies again | No latch; a persistent failure repeats |
| Expansion | The adapter clicks Google's "Show more" once per overview | A synthetic interaction that no DOM transaction can undo |

The layout repairs in `2c74a2f` (AI component placement, hidden search controls) are the most recent examples of the failure class this targets. The incidents are recorded in `docs/google-layout-regressions-2026-11-13.md`: a follow-up control split from its answer, source cards covering results, lost centering behind a `display: contents` wrapper, toolbar controls disappearing, and saved settings ignored on reload.

The costs of the proposal are: fewer pages transformed, loss of automatic expansion, and a refactor that touches roughly 170 write and record sites in a 2,400-line adapter.

## 3. Scope, operations, and failure boundary

The extension depends on the meaning, relationships, and rendered behavior of components rather than a particular set of Google class names or IDs. Generic detection is not a license to guess: a large text block with links is not an AI Overview. If the extension cannot establish both component identity and a safe movement boundary, it leaves the native page alone.

The governing rules are:

1. Define the base state required by an operation and the target state it promises.
2. Validate the base state without modifying the page.
3. Apply only the operations justified by that validated state.
4. Verify the resulting structure and user experience.
5. Restore and disable if a safety condition fails.

This aims for safe degradation when Google changes. It does not promise that every future Google layout will remain transformable.

### 3.1 Operation classes

The Google adapter is one transaction. Operations fall into three classes, which differ only in what a failed *precondition* does:

| Class | Operations | Failed precondition |
|---|---|---|
| Primary | Position the AI component (when a candidate exists); the layout, spacing, and source-card hiding that depend on it | Decline the whole page |
| Optional module | Move People Also Ask, related searches, or videos into a panel or column | Absent: nothing to do. Ambiguous or unqualified, at first evaluation or on late arrival: leave that module native; the rest of the plan proceeds |
| Additive | Toolbar controls, result density styling | Skip that operation; the rest of the plan proceeds |

Once written, every operation belongs to the same transaction. A failed *postcondition* in any class restores the whole transaction and disables the adapter for the document. This keeps one reviewable rollback path while stopping a missing toolbar slot from preventing the layout.

Independent per-feature transactions can be considered later if this boundary proves unnecessarily disruptive; they are not part of this proposal.

### 3.2 Failure boundary

If application or ongoing validation fails, restore the transaction and disable the Google adapter for the current document. Do not automatically retry after a timer, preference refresh, mutation event, or same-document query navigation. A new document or full reload starts a new evaluation.

Existing unsupported surfaces, including AI Mode and specialist search routes, remain native. Do not revive the archived HTML reconstruction prototype or the older parallel layout engine.

## 4. Define the native base state

The base state is an observation of the current native page, not a saved HTML template or a hard-coded DOM shape.

Record only what the planned operations need:

- Current document, route, search roots, and transaction generation.
- Candidate AI component and the evidence identifying it.
- Native answer content, associated controls, and their ownership relationships.
- Result container and the relative order of affected result nodes.
- Optional visible modules selected for relocation.
- Connected original parents and exact restoration anchors.
- Relevant style values, priorities, attributes, and rendered rectangles.
- Focused element, selection, live input values, and scroll position where relevant to preservation.

Keep this information in memory for the active document. Do not persist answer text, query text, page HTML, or screenshots.

### 4.1 Identify an AI Overview

A candidate qualifies when it carries **at least one identity signal** and passes **every mandatory check**. No count of signals compensates for a failed mandatory check.

| Identity signal | Definition | Locale |
|---|---|---|
| I1 Recognized label | A heading or accessible name inside the component that matches a listed AI Overview title | English only in this proposal |
| I2 Semantic marker | A Google attribute that names the component: `data-attrid="AIOverview"`, `data-component="uni-ai-generated-summary"` | Independent of language |
| I3 Opaque marker | A known opaque ID or class such as `#Odp5De` or `.hdzaWe` | Independent of language |

| Mandatory check | Requirement |
|---|---|
| M1 Substantive answer | Rendered answer text that is not a loading, unavailable, or error placeholder |
| M2 Visibility | The component and its ancestors are rendered |
| M3 Ownership | Inside the search surface; not inside an ordinary result, a promotion, a dialog, a template, or an unrelated widget |
| M4 Complete boundary | The smallest native component that contains the answer and any associated follow-up, expansion, or source controls, and no unrelated results or modules |
| M5 Uniqueness | Exactly one candidate passes M1–M4. No marker breaks a tie |

Discovery may use semantic headings, accessible names, component relationships, and known selectors as hints. Prefer accessible labeling when it exists, but do not require a role Google does not consistently provide.

Consequences that should be explicit:

- If Google changes its IDs and classes, an English page still qualifies through I1 and a page that keeps its semantic attributes still qualifies through I2. A non-English page whose markers have all changed is declined. Text shape is never used to guess a language.
- I3 is the weakest signal, because an opaque marker can be reused for other content. It is sufficient on its own, as it is today, only because M1–M5 must also hold. This keeps pages in other languages working while their markers last.
- No exact child count, paragraph count, citation count, or English phrase is a universal requirement.
- An overview may legitimately omit citations, a follow-up input, or expansion controls. Validate the controls that exist.
- **Streaming.** A component that fails M1 because it is still loading is `waiting`, not declined. Controls that arrive after the boundary was chosen require the boundary to be re-established before any write.

If the page has no qualifying AI Overview, the existing supported no-overview behavior may run only if its own module and layout contracts pass. Do not manufacture an overview from ordinary result content.

### 4.2 Conditions required before movement

| Contract | Required evidence | Failure outcome |
|---|---|---|
| Eligible surface | Supported route, direction, and viewport | Decline |
| Component identity | Section 4.1 | Decline |
| Complete boundary | Answer and associated controls stay together; unrelated content is excluded | Decline |
| Stable ownership | Nodes, original parents, and restoration anchors belong to the current document | Decline |
| Available destination | Enough usable space; no need to conceal unknown native content | Decline |
| Usable geometry | Measurable, finite rectangles and sufficient space for the planned columns and controls | Wait, or decline |
| Active interaction | No movement that would interrupt typing, composition, selection, or a conflicting native interaction | Defer |

Handle transparent wrappers such as `display: contents` through rendered layout relationships. Do not assume the direct DOM parent is the element participating in the grid.

**Waiting.** Temporary loading or zero-size measurements keep the adapter in `waiting`. Re-evaluation is triggered only by a coalesced mutation of the known search roots, a viewport resize, or the document becoming visible. Waiting ends in `declined` with reason `WAIT_EXPIRED` after a fixed limit on elapsed time and on evaluation count. The limits are calibration values (section 6.4).

**Deferral.** A deferred move is re-evaluated on `focusout`, `compositionend`, or the selection collapsing, and is subject to the same limits as waiting. Deferral applies to proposed moves only; it never delays a rollback.

Neither state permits speculative mutation.

## 5. Define the target state before applying

The target state is a set of invariants, not a pixel-perfect screenshot. The plan must say what will move, what remains together, what may be hidden, and which layout relationships must hold afterward.

For each operation, define the base-state requirement, owned writes, inverse operation, and target-state check. Examples:

| Operation | Required base state | Required target state |
|---|---|---|
| Position AI component | Complete component and available destination | Answer and controls remain together; columns fit and do not unintentionally overlap |
| Adjust spacing or padding | Valid layout participant and measurable result/overview boundaries | Usable gap exists without clipping text or pushing content outside the viewport |
| Move a native module into a panel | Visible, unambiguous, self-contained module | Same native node remains available through an accessible, usable panel |
| Hide source cards | Precisely bounded supported source group; no answer/input content included | Only the intended group is hidden; answer and native controls remain usable |
| Attach toolbar controls | Measurable free space in the supported toolbar area | Controls do not cover native tabs, Tools, or each other |

Do not silently hide an occupied native sidebar to create room. An unexpected destination occupant invalidates the proposed move.

## 6. Verify the UX after application

### 6.1 Structural and content invariants

- The original answer, relevant result nodes, and associated controls remain connected.
- Result ordering and native node identity are preserved where relocation is not explicitly planned.
- Existing input values survive; no native content is replaced with cloned HTML.
- Focus and selection are in the same element after a move as before it (section 7.3).
- The follow-up control, when present, remains in its complete native component and in its supported position after the answer.
- Only explicitly planned content becomes hidden.
- Native navigation and interactive controls retain usable targets.

Preserving nodes does not prove that every delegated Google event handler still works after movement. Runtime checks must not test interactions by synthesizing clicks or typing. Section 10 states what evidence stands in for that proof.

### 6.2 Geometry and visual invariants

- Main columns and extension controls do not introduce unintended overlap.
- Text is not clipped, squeezed into unusable widths, or positioned outside its intended pane.
- The extension does not introduce horizontal document overflow.
- Follow-up controls and native navigation are not obscured by extension placement.
- Toolbar controls and panel triggers fit within available space.
- Opened panels stay within usable viewport bounds.

Use element rectangles, computed visibility and overflow, and text line rectangles where needed for affected content. Compare relevant before/after observations to distinguish extension-introduced damage from an existing native condition. An already broken base state does not authorize an unsafe target state.

Do not flag every intersecting rectangle. Text naturally sits within containers, native elements may overlap intentionally, and a user-opened popover is expected to cover underlying content. Express checks between specific peers and against specific clipping or obstruction boundaries. Include relevant native fixed/sticky obstructions.

Growth of the answer after application, whether from streaming or from the user expanding it, is not a failure in itself. It triggers revalidation against the same invariants.

Use a small, documented tolerance for fractional pixels. Retain existing viewport limits initially. Proposed gap, minimum width, clipping, and overlap thresholds must be calibrated against rendered fixtures at normal and zoomed sizes, in both collapsed and expanded overview states; they are not settled values in this proposal.

### 6.3 Verification timing

Recheck node identity, ownership, and required measurements immediately before writes. Apply the synchronous transaction, then run immediate structural checks and geometry checks across settled animation frames.

Do not leave a visibly invalid arrangement active during a long settling timeout. Roll back immediately on a definite violation. A short bounded verification window can accommodate layout settling; if safety cannot be established within it, restore and disable.

There can still be a brief visual change before a rendered postcondition fails. The contract is bounded detection and restoration, not a guarantee of zero visible frames.

### 6.4 Cost budget

Geometry checks force layout, and Google mutates the observed roots heavily while an answer streams. Validation therefore has a budget, set during calibration and enforced by the acceptance suite:

- At most one validation pass per animation frame, and a minimum interval between passes.
- A ceiling on the time one pass may take, measured on the reference fixtures.
- Text line rectangles are read only for content the transaction affected, never for the whole page.
- Fixed limits on waiting time and evaluation count per document (section 4.2).

Use or extend the existing resource measurement script in `extension/scripts/` so a regression fails a check instead of being noticed by hand.

## 7. Make the transaction safely reversible

### 7.1 Property ownership

Record each changed style property separately: original presence, value, priority, and the extension's written value and priority. Apply equivalent ownership rules to changed attributes, dataset entries, injected stylesheets, listeners, and created hosts.

Several properties are written repeatedly, for example column tracks on resize and panel position on scroll. Ownership tracks the **latest** written value; the original is recorded once, at the first write.

Restore a property only if its current value still matches the extension's latest write. Preserve a subsequent Google change. Avoid restoring entire style attributes, which can erase native updates made while the transformation was active.

A preserved Google change may itself be a reaction to the extension's layout, such as a measured inline height. The extension cannot tell. Any property left in a non-original state makes the restoration outcome `ownership conflict`, never `complete`.

### 7.2 Node ownership

For each relocation, retain a restoration anchor and the expected managed placement. Before restoring, verify that the node is still where the extension put it and has not been taken over by a subsequent native relocation.

| Situation at restore | Action | Outcome |
|---|---|---|
| Original parent and anchor connected | Reinsert before the anchor | Complete |
| Parent connected, anchor removed or moved elsewhere | Reinsert at the nearest surviving recorded neighbor, else at the end of the parent | Ownership conflict (order may differ) |
| Parent disconnected | Leave the node in a retained neutral container (section 7.4) | Ownership conflict |
| Node no longer in the managed placement | Leave it where Google put it | Ownership conflict |
| Node detached by Google | Do not reinsert | Complete |

Record the previous sibling as well as the next one, since Google re-renders result children often and a single anchor is fragile.

Do not append to a guessed parent, resurrect detached native trees, clone the old answer, or reconstruct stale result HTML.

### 7.3 Interaction state across moves

Moving a subtree with ordinary DOM insertion drops focus and selection inside it, restarts animations, and reloads frames and media. Both application and rollback are moves, so:

- Before a move, record the focused element, its selection range, and the scroll position of affected scrollers.
- After the move, restore focus and selection if the element is still connected and was inside the moved subtree. Do not restore focus the user has since moved elsewhere.
- Prefer a state-preserving move primitive where the browser provides one. Stage 2 confirms availability against the extension's minimum Chrome version; the record-and-restore path stays as the fallback.
- Do not relocate a module while media inside it is playing. Treat that as an active interaction and defer.
- An IME composition cannot survive a move. A proposed move waits for it. A rollback required by a definite safety failure proceeds, and the limitation is recorded.

### 7.4 Conflicts and partial restoration

Attempt all safe inverse operations even if one fails. Restoration is idempotent and returns an explicit outcome: complete, ownership conflict, or operation failure.

If an original destination has disappeared or Google has taken ownership:

1. Stop observers, scheduled work, and further transformations.
2. Restore remaining properties and placements only where ownership is established.
3. Never remove an extension-created container while it still contains native content that could not be restored.
4. Remove safe extension styling from retained containers where ownership permits.
5. Record incomplete restoration and require reload before another attempt.

This preserves content instead of pretending exact restoration is always possible. A retained neutral container can still differ from native placement; report that limitation rather than attempting another repair.

## 8. Lifecycle and monitoring

### 8.1 States and transitions

| State | Meaning | Writes present | Leaves to |
|---|---|---|---|
| `idle` | Nothing applied, no latch | No | `waiting`, `applying`, `declined` |
| `waiting` | Evidence incomplete but may arrive; deferral is a waiting reason | No | `applying`, `declined` |
| `applying` | Synchronous writes and the verification window | Yes | `active`, `disabled`, `restoration-incomplete` |
| `active` | Target state verified and monitored | Yes | `idle` (planned restore), `disabled`, `restoration-incomplete` |
| `declined` | Contract not met; page native | No | `idle`, on a listed trigger only |
| `disabled` | Safety failure, fully restored | No | Terminal for the document |
| `restoration-incomplete` | Safety failure, some native content could not be restored | Possibly | Terminal for the document |

Only a fresh, valid preflight permits a move into `applying`. A definite failure after writes requires restoration and a terminal state.

`declined` is quiet but not terminal. It returns to `idle` for a fresh evaluation only on: a viewport resize, a preference change, a same-document navigation, a back/forward-cache resume, or replacement of a known search root. It never re-evaluates on a timer, and mutations inside unchanged roots do not wake it. Re-evaluations count against the per-document evaluation limit.

### 8.2 Planned restore, re-plan, and amendment

A **planned restore** is a restore with no safety failure. It leaves `active` for `idle`, and a new evaluation may follow under a new generation. The causes are a closed list:

- The user disables the extension or the adapter, or changes a Google layout preference.
- The route or viewport leaves the supported range.
- The page navigates within the same document.
- A qualifying AI Overview arrives while the no-overview plan is active, so the plan must change.

If a planned restore returns anything other than `complete`, it is treated as a safety failure and latches.

Re-plans for the last cause are limited per document, so that a component which repeatedly appears and disappears cannot drive a loop. On reaching the limit the adapter declines with a stable reason.

An **amendment** adds an optional module that arrived late to an `active` transaction. It runs the same preflight as any other operation. A module that does not qualify is left native and the transaction is unaffected. A module that qualifies is written into the same transaction; a failed postcondition afterward fails the whole transaction.

### 8.3 Monitoring

All callbacks carry a generation token. Navigation, teardown, or restoration cancels pending verification, timers, and observer work from the previous transaction. Before any callback writes, it must confirm that its generation and node ownership are still current.

While active, observe known native roots, relevant structural/attribute changes, affected element sizes, and viewport changes. Coalesce work into a single scheduled validation pass within the budget of section 6.4. Revalidate before changing anything in response to newly arriving modules.

Do not use continuous whole-page scanning. Do not assume all changes under a managed container are extension-generated: Google can update content there. Avoid observer feedback loops by skipping redundant writes and checking actual owned values, rather than blindly suppressing every callback during application.

Suspend geometry decisions while the document is hidden. On visibility or back/forward-cache restoration, revalidate before further writes. Root replacement invalidates the active transaction; do not reuse saved node references or treat replacement as automatic permission to retry.

The runtime currently restores the active adapter and resets its own state when the URL changes. That path must not clear the failure latch: the latch belongs to the adapter and the document, not to the runtime cycle.

When the Google adapter declines or disables, retain the existing exclusion that prevents the generic assistant from being injected into that search surface as an alternative fallback.

### 8.4 Document marker

The in-memory latch is lost if the content script is injected again into the same document, for example after an extension update. Extend the existing `data-myspace-adapter-state` marker on the document element to carry `disabled` and `restoration-incomplete`.

Before any evaluation, a starting runtime reads the marker and looks for managed nodes it did not create. If it finds either a terminal marker or orphaned managed nodes, it takes the terminal state and performs no writes. The marker holds a state name only, no page content.

## 9. Native interactions, diagnostics, and the user

### 9.1 Remove automatic expansion

> **Superseded on 2026-11-14.** Automatic expansion was restored as a bounded step (section 15). The rest of this section records the original decision.

Remove automatic "Show more" clicking from the transformation lifecycle. Synthetic clicks can change Google state or initiate requests, and a DOM transaction cannot undo them. Observe user-triggered expansion and revalidate afterward. Also avoid automatic scrolling, navigation, or reload as recovery actions.

This removes a feature users have today. After the change, the overview appears in its pane in Google's collapsed state until the user expands it. Geometry thresholds are calibrated for both states. The removal ships as its own commit so it can be reviewed, and reverted, separately from the read-only refactor.

### 9.2 Diagnostics

Keep diagnostics local, bounded, and content-free. Record adapter version, lifecycle stage, transaction generation, and a stable reason such as `AMBIGUOUS_AI_COMPONENT`, `UNSAFE_MOVEMENT_BOUNDARY`, `INSUFFICIENT_LAYOUT_SPACE`, `WAIT_EXPIRED`, `POST_APPLY_OVERLAP`, or `RESTORE_OWNERSHIP_CONFLICT`. Emit one summarized failure rather than repeated warnings on every runtime cycle.

No remote telemetry, automatically persisted site denylist, or new configuration system is needed.

### 9.3 What the user sees

After a decline the user sees native Google, which needs no explanation. After a failure the layout visibly returns to native, and in `restoration-incomplete` a reload is needed. The extension shows a badge on its toolbar icon for that tab, and the popup shows one status line with the plain-language reason and, where relevant, "Reload to try again". No in-page banner.

The badge is set per tab by the background script on a message from the content script that carries only the state name and reason code. It clears when the tab loads a new document. A decline sets no badge.

## 10. Verification evidence

Each claim is proved by the cheapest suite that can actually prove it.

| Suite | Can establish | Cannot establish |
|---|---|---|
| Unit (`tests/unit`, synthetic DOM) | Contract logic, signal and check combinations, ledger ownership rules, lifecycle transitions | Any rendered layout property |
| Rendered fixtures (`tests/e2e`, `tests/acceptance`, built extension) | Geometry invariants, zero writes on decline, fault injection, restoration outcomes, focus and value preservation, cost budget | Behavior of Google's own event handlers |
| Live structure (`tests/live`, run by hand) | That current Google markup still matches the fixtures; which variants were observed | A repeatable gate; anything about unobserved variants |
| Manual interaction checklist on live Google | That follow-up input, expansion, source links, tabs, and Tools work after movement, for the recorded date, Chrome version, and queries | Future Google changes |

Fixtures should attach delegated listeners at the document level, the way Google does, so that a move which breaks delegation is caught for the fixture. That still does not prove Google's handlers survive. Native interaction on real Google is therefore release evidence recorded by a person, not an automated guarantee, and the release notes must say so.

Rendered tests must assert geometry and native interactions, not only successful return values or DOM snapshots. Include fault injection after application. Unit tests with synthetic rectangles cannot establish real layout safety.

## 11. Proposed implementation sequence

Each stage is an independently reviewable commit with focused tests. All stages are implemented; section 14 lists the differences.

### Stage 1: Codify contracts and representative fixtures

- [x] Add supported and rejected fixture variants for each identity signal, each mandatory check, complete movement boundaries, and geometry.
- [x] Introduce a small Google-specific safety helper only for independently testable contract logic, proposed at `extension/src/content/adapters/google-search-safety.ts`.
- [x] Represent evaluation as `ready` with a plan, `waiting` with a reason, or `declined` with a reason. Do not introduce a numeric confidence score that can compensate for a failed mandatory check.
- [x] Verify that unsupported and ambiguous cases perform zero DOM writes and no synthetic interactions.

### Stage 2: Strengthen restoration before adding more mutation paths

- [x] Inventory every write in the Google adapter, toolbar, and edge panel by kind: style property, attribute, dataset, stylesheet, listener, created host, relocation. Attach the inventory to the commit.
- [x] Update `extension/src/content/adapters/transaction-ledger.ts` to record property ownership with latest-write tracking, two-sided relocation anchors, and restoration outcomes.
- [x] Add focus, selection, and scroll preservation around moves; confirm the minimum Chrome version and whether a state-preserving move primitive can be used.
- [x] Migrate every affected caller so writes use the ownership-aware transaction operations.
- [x] Verify native style updates, repeated writes to one property, node takeovers, missing anchors, missing destinations, exceptions, repeated restoration, and retention of native descendants in managed hosts.

### Stage 3: Separate discovery from application

- [x] Refactor `extension/src/content/adapters/google-search-adapter.ts` so probing and candidate discovery are read only, including the per-cycle module moves and the restore that `probe()` performs today.
- [x] Build the operation plan from validated native state, with each operation assigned its class from section 3.1.
- [x] Recheck the plan immediately before application.
- [x] Verify selector churn, transparent wrappers, hidden promotion content, streaming placeholders, and complete AI ownership boundaries.

### Stage 4: Remove automatic expansion

- [x] Remove the expansion click path and its watchers, including the runtime's call that starts the watcher before relocation.
- [x] Observe user-triggered expansion and revalidate.
- [x] Verify that no synthetic click is dispatched in any state.

### Stage 5: Add the lifecycle, target-state verification, and the failure latch

- [x] Implement the states and transitions of section 8.1, the closed list of planned-restore causes, the re-plan limit, and amendments.
- [x] Add structural and rendered postconditions, bounded scheduled verification, and cancellation tokens.
- [x] Update `extension/src/content/index.ts` and `extension/src/content/adapters/registry.ts` so runtime cycles, preference refreshes, URL changes, teardown, and page lifecycle events respect terminal states.
- [x] Add the document marker and the re-injection check.
- [x] Change shared adapter types only if required to carry explicit outcomes; keep signatures consistent with their callers.
- [x] Verify that one injected failure restores once, disconnects work, and cannot trigger repeated application.

### Stage 6: Validate toolbar, panel, and dynamic-content behavior

- [x] Apply the same contract to `extension/src/content/adapters/google-search-toolbar.ts` and the existing edge-panel implementation.
- [x] Observe supported native updates without observer feedback loops or unbounded scans, within the cost budget.
- [x] Show the per-tab toolbar badge and the popup status line for terminal states; verify the badge clears on a new document and never appears for a decline.
- [x] Verify manual expansion, typing, focus, menus, panel positioning, late modules, resize, zoom, and root replacement.

### Stage 7: Complete acceptance and packaging checks

- [x] Run the unit, integration, contract, rendered, type, build, and package checks, then the manual checklist of section 10 on current Chrome with the solar-panel query and additional variants. Record observed and unobserved variants separately.
- [x] Confirm the generated extension loaded by Chrome matches the tested source, and follow the repository workflow.

## 12. Acceptance matrix

| Scenario | Expected behavior |
|---|---|
| IDs/classes change; a recognized label or semantic marker remains; mandatory checks pass | Still qualifies |
| IDs/classes change on a non-English page with no semantic marker | Decline |
| Only an opaque marker identifies the component; mandatory checks pass | Qualifies |
| Familiar IDs remain but now wrap unrelated content | Decline before writes |
| Large summary resembles an answer but carries no identity signal | Decline; do not treat it as an overview |
| Multiple visible plausible overview components | Decline; no marker breaks the tie |
| Overview still loading at first evaluation | Wait without writes; apply when it qualifies, or decline when the limit expires |
| Overview missing, optional visible modules safely supported | Apply only the supported no-overview plan after its own checks |
| Overview arrives while the no-overview plan is active | Planned restore, then a fresh evaluation; bounded by the re-plan limit |
| Optional module is ambiguous at first evaluation | Leave it native; apply the rest of the plan |
| Late optional module does not qualify | Leave it native; the active transaction is unaffected |
| No free toolbar space | Skip the toolbar controls; apply the rest of the plan |
| Hidden People Also Ask inside an AI Mode promotion | Leave hidden and native |
| Complete overview uses transparent wrappers | Validate rendered layout participants; do not assume direct-parent grid ownership |
| Input or sources sit outside the selected inner answer | Select the justified complete component or decline |
| Text or columns overlap after placement | Restore and disable; badge the toolbar icon for the tab |
| Answer grows after application without violating an invariant | Remain active |
| User opens an intentional popover | Validate its own bounds; do not reject merely because it overlays content |
| Native input is active during a proposed move | Defer; re-evaluate when the interaction ends |
| Native input is active when an unsafe layout requires rollback | Roll back; preserve the node and value and restore focus and selection |
| Window narrows below the supported width while active, then widens | Planned restore, then a fresh evaluation; no latch |
| User changes a Google layout preference while active | Planned restore, then a fresh evaluation |
| User changes a preference after a failure | Remain disabled |
| Google changes an owned property or moves a managed node | Preserve native ownership; report `ownership conflict` |
| Anchor sibling is gone but the original parent remains | Reinsert at the nearest recorded neighbor; report `ownership conflict` |
| Original native parent disappears | Do not resurrect it or destroy stranded native descendants |
| Repeated mutation events after failure | No reapplication and no repeated repair loop |
| Same-document query navigation after failure | Remain disabled until a new document or reload |
| Back/forward-cache resume or visibility change | Revalidate before writes; preserve an existing failure latch |
| Content script injected again into a document with a terminal marker or orphaned managed nodes | Take the terminal state; perform no writes |
| Google adapter declines | Native search remains; generic assistant is not injected as a recovery substitute |

## 13. Open questions and limits

Decided in review:

- **Opaque markers.** I3 alone is a sufficient identity signal when M1–M5 hold.
- **Languages.** The label signal recognizes English titles only.
- **Ambiguous modules.** An ambiguous or unqualified optional module is left native, at first evaluation and on late arrival alike. It never declines the page.
- **User-visible status.** A per-tab toolbar badge plus a popup status line for terminal states.

Resolved during implementation:

- **Motivating incidents.** `docs/google-layout-regressions-2026-11-13.md`.
- **Calibration values.** Section 14.

## 14. Implementation record

Commits on `main`, in order: contracts (stage 1), ownership-aware ledger (stage 2), removal of automatic expansion (stage 4), read-only discovery with lifecycle, verification and latch (stages 3 and 5 together, because the lifecycle is what makes read-only probing usable), user-visible status (stage 6), and rendered acceptance tests (stage 7).

### Where the implementation differs from this document

| Section | This document says | What was built, and why |
|---|---|---|
| 5 | Do not hide an occupied native sidebar to make room | The native `#rhs` occupants are still hidden, as an owned and reversible operation. Every AI Overview fixture, including the solar-panel page, has an occupied sidebar; declining them would have turned the feature off on its main case |
| 7.2, 7.4 | A node whose original parent is disconnected stays in a retained container, and that is a conflict | The node is returned to its own parent even when Google detached that parent. That is the exact inverse, the detached parent is never reattached, and it avoids showing a stale copy beside Google's fresh one. A container is retained only when moving a node home throws |
| 4.1 | A loading component is `waiting` | The no-overview plan may run while the answer loads. When the answer arrives the layout is restored and re-planned, at most 8 times per search |
| 6.2 | Text line rectangles where needed | Clipping is judged from scroll width against client width of the two panes when they clip overflow. Line rectangles are not read |
| 6.2 | Unmeasurable geometry waits or declines | When the document has no rendered viewport at all, geometry checks are skipped: nothing is visible, so nothing can overlap |
| 9.3 | Badge plus popup status line | The extension has no popup; its icon opens the settings side panel. The tab gets a `!` badge and a tooltip, and the side panel shows the status line |
| 8.1 | `applying` covers the verification window | Structure and geometry are checked synchronously inside `apply`; later passes run in `active`. A failure in either latches the same way |

### Calibration values

| Value | Setting |
|---|---|
| Waiting and deferral limit | 20 s per search |
| Evaluations per document | 240 |
| Re-plans per search | 8 |
| Validation passes | At most one per 250 ms, on an animation frame; settle passes at 0, 300 and 1200 ms after application |
| Pixel tolerance | 2 px |
| Narrowest usable pane | 240 px |
| State-preserving move | Used when the browser has it; the build targets Chrome 120, so focus and selection are also recorded and restored |

These held on the rendered fixtures at 1920, 1536, 1280 and 1100 CSS pixels (1920 px at 100% to about 175% zoom) with no false latch.

### Verification and what is not verified

- 421 unit, integration and contract tests, 62 rendered tests in Chromium with the built extension, and the acceptance suite pass.
- The rendered tests cover fault injection after application, rollback while typing, ambiguity, selector churn, a summary without an identity signal, no synthetic interaction, resize out and back, answer growth, and the badge.
- **Not run:** `tests/live` against google.com, and the manual interaction checklist of section 10 on live Google. Native interaction on real Google is therefore not yet evidenced for this change.
- **Not measured:** the per-pass time ceiling of section 6.4. The pass interval is enforced by a unit test; pass duration is not.

The implementation cannot prove arbitrary future native event delegation, guarantee exact restoration after native ownership changes, or eliminate every visible frame before a geometry failure is detected. Those limits must remain explicit in the implementation and release evidence.

## 15. Amendment (2026-11-14): automatic expansion restored

The removal in section 9.1 was reversed at the owner's request: the AI Overview should appear expanded in its pane. The click still cannot be undone by the ledger, so it is bounded instead of reversible. It lives in `extension/src/content/adapters/google-ai-expansion.ts`.

| Scenario | Behavior |
|---|---|
| Layout not active (declined, waiting, disabled, narrow viewport, fallback modules) | No click. The overview stays native. |
| Overview already expanded by Google | No click. |
| Collapsed overview, expander present | One `click` event on Google's expander, after the layout is active and verified. |
| Expander arrives late (streaming) | Watched for 20 s per overview, by mutation observer and a 250 ms poll. |
| Answer not yet rendered into its clamp | Waits. A click before that is swallowed by Google and can leave the control dead. |
| User is typing or selecting inside the overview | Waits. |
| Google ignores the click | One retry after 3 s, only while the control still declares `aria-expanded="false"`. Then the control is left for the user. |
| Google reports expansion late | Accepted with no second click. |
| User collapses the overview again | Left collapsed: a control that expanded once is never clicked again. |
| Overview re-rendered in the same search | The new control may be clicked, up to 4 clicks per search. |
| New search or new document | State is reset. |
| Layout restored or disabled | Watching stops. |

Rules that make the click safe to repeat: only a control inside the identified overview that declares `aria-expanded="false"` is clicked, and the declared state is read immediately before each click, so a click cannot collapse an expanded overview. Menus, feedback, and other disclosure buttons are never candidates. Expansion asks the layout monitor to revalidate.

Evidence: unit tests in `tests/unit/google-ai-expansion.test.ts`; rendered tests in `tests/e2e` assert exactly one synthetic click on a transformed page and none on a declined page. On live Google (2026-11-14, query "github") a single `click` event on `[jsname="rPRdsc"]` flipped `aria-expanded` synchronously and the layout stayed `transformed`.

Stage 4's checkbox "no synthetic click is dispatched in any state" no longer holds and is replaced by the two rendered tests above.

## 16. Amendment (2026-11-14): extra sections use the free column

Approved by the user on 2026-11-14. One setting, `googleSearchExtraSections`, replaces the three
per-section placements: `side` (default), `edge` (Tools row dropdowns), `results` (leave in place).
Saved settings migrate to `results` only when all three old placements were "results"; otherwise `side`.

Decision tree:

| Page | Left | Right | Extra sections |
|---|---|---|---|
| Narrower than 1100 px | Google's layout | — | stay in results |
| AI Overview present (default right) | results | overview (expanded) | non-video sections below the overview, same column; Videos stays inline with results |
| No overview, ≥ 360 px free beside results | results | Google's own side panel if shown, then sections | in the right column (`#myspace-google-side`, or appended to `#rhs`) |
| No overview, not enough room | results | — | Tools row dropdowns (Videos, People also ask, Related searches); others stay |

Priority (`google-sections.ts`): 1 Google's side panel (never moved), 2 Videos / Short videos,
3 products (Popular products, More products, Find related products & services), 4 Top stories,
5 People also ask, 6 Images, 7 What people are saying / Discussions and forums / Latest posts from …,
8 Songs, Albums and similar carousels, 9 People also search for / Related searches.

Always stay with results: web results, spelling corrections, sponsored text ads (`#tads`), the
local business list, Recipes, "In this video", anything unrecognized, a wrapper holding two
recognized sections, Videos when the query asks for videos, Images when it asks for images.

Late sections join their priority slot through `amend` and the results watcher. A resize re-checks
the plan: losing room restores and falls back to dropdowns; gaining room replaces dropdowns with
the column. Sections are recognized by English headings only, matching section 3.

Moves use the ledger as before. A subtree containing `<details>` is moved by plain insertion,
because Chromium 153 left a `<details>` moved with `moveBefore` from the content script rendering
closed after it opened (reproduced in `tests/e2e/google-ai-overview.spec.ts`, "stacks a late
Questions section below the overview").

Follow-ups from live checks on 2026-11-14:

- People also search for / Related searches keep their Tools row dropdown in `side` mode too, with
  or without an AI Overview (the user's request: a list of links reads best as a pop-up). They fall
  back to the side column only when the Tools row has no room. A page whose only extra section is
  related searches gets the dropdown and no side column.
- `#Odp5De` alone is no longer an AI Overview signal. Google also puts other top modules in it
  (the Businesses map on "plumber near me"); it counts only with `#eKIzJc`, `.hdzaWe`, or an
  "AI Overview" lead inside.
- A section whose content is hidden (a content blocker hid People also ask with a rule on what it
  contains) stays where it is.

## 17. Amendment (2026-11-16): Videos placement, native top-bar toolbar behavior, and non-AI fallback stability

Follow-up fixes committed on `main` (`95699cd`..`f34a018`) refine section placement, non-AI fallback detection, and top-bar toolbar UX (see [Spec 004](../../../specs/004-google-search-sections-and-toolbar/spec.md)):

- **Videos follow presence of AI Overview:** When an AI Overview is active (`mode === "ai-overview"`), `Videos` / `Short videos` (`rule.kind === "videos"`) stays inline inside `#rso` alongside organic links, while non-video sections stack below the overview (on the overview side configured by `googleSearchAiOverviewSide`, defaulting to `"right"`). When no AI Overview is active (`mode === "custom-answers"`), organic links stay in `#center_col` on the left and `Videos` extracts to the right side column (`#myspace-google-side` or below `#rhs`) with other non-link sections.
- **Strict AI Overview & spell-correction filtering:** Hidden AI markers (`isRendered` across `matchesOrContains`, `identitySignals`, `answerContent`), `.bzXtMb` in Strategy 3, and spell-correction / suggestion banners (`#topstuff`, `#taw`, `.spell`, `.spell_orig`) are excluded so non-AI pages never move organic links right or leave `#center_col` empty. When a real AI Overview coexists with `#taw` / `#topstuff` inside `.bzXtMb.M8OgIe`, the banner moves into `#center_col` above results and `.YNk70c` grids are clamped.
- **Native, document-anchored top-bar toolbar:** `#myspace-google-search-options` right-aligns (`right: 24px`) and vertically centers (`docMiddle`) along Google's tab row (excluding `#rcnt, #center_col, #rso, #rhs, #botstuff`), anchored in document space (`position: absolute; right: 24px; z-index: 1`) so scrolling and pull-down overscroll track native tabs and slide under the sticky header. Triggers match native tab typography with transparent backgrounds (`"transparent"`) across resting, hover, and open states, and `"Any time"` / `GoogleEdgePanel` popups close mutually exclusively via `registerOpenGoogleToolbarPopup`.
- **Non-AI blink / replan loop prevention:** Explicit `sectionTarget: "side" | "edge" | null`, lazy `#myspace-google-side` attachment (`attachSideHost`), consistent `hasRenderedContent` checks, and `isExtensionOverlayNode` filtering in `DetectionObservers.hasUrgentMutation` eliminate the 8-cycle `SafetyLifecycle` blink loop when only `Related searches` initially renders in `side` mode.

