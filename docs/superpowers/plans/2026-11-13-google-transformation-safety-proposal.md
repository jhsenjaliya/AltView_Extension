# Google transformation safety proposal

**Status:** Draft for review. This document authorizes no implementation.
**Date:** November 13, 2026
**Code reference:** `2c74a2f` on `main`, following the Google layout repairs.
**Goal:** Transform Google search only when the native base state satisfies an explicit contract, and retain the transformation only while its target state preserves content, placement, and native interactions.
**Architecture:** Read-only discovery → base-state validation → reversible application → target-state validation → monitoring. Abort before application when evidence is insufficient; restore and disable after a safety failure.
**Implementation constraint:** Reuse the existing TypeScript adapter, transaction ledger, runtime, toolbar, and panels. No new dependencies, remote selector service, or AI-based page reconstruction.

## 1. Core decision

The extension should depend on the meaning, relationships, and rendered behavior of components rather than a particular set of Google class names or IDs.

Selectors can help find candidates. They must not, by themselves, authorize a transformation. A selector match still has to satisfy structural, ownership, visibility, and geometry checks. A selector change should not prevent a structurally equivalent supported component from qualifying through other evidence.

Conversely, generic detection must not become a license to guess. A large text block with links is not sufficient evidence of an AI Overview. If the extension cannot establish both component identity and a safe movement boundary, it leaves the native page alone.

The governing rules are:

1. Define the base state required by an operation and the target state it promises.
2. Validate the base state without modifying the page.
3. Apply only the operations justified by that validated state.
4. Verify the resulting structure and user experience.
5. Restore and disable if a safety condition fails.

This aims for safe degradation when Google changes. It does not promise that every future Google layout will remain transformable.

## 2. Scope and initial failure boundary

The first implementation treats the Google adapter as one transaction. Its layout, relocated modules, toolbar controls, source-card hiding, and density changes share the same safety outcome.

An optional module being absent does not make the page invalid. For example, no visible People Also Ask section means there is no People Also Ask movement to perform. An ambiguous module candidate is different: the proposed movement cannot be justified and the adapter declines the transformation.

If application or ongoing validation fails, restore the transaction and disable the Google adapter for the current document. Do not automatically retry after a timer, preference refresh, mutation event, or same-document query navigation. A new document or full reload starts a new evaluation.

This trades some feature availability for a smaller, reviewable safety boundary. Independent per-feature transactions can be considered later if this boundary proves unnecessarily disruptive; they are not part of this proposal.

Existing unsupported surfaces, including AI Mode and specialist search routes, remain native. Do not revive the archived HTML reconstruction prototype or the older parallel layout engine.

## 3. Define the native base state

The base state is an observation of the current native page, not a saved HTML template or a hard-coded DOM shape.

Record only what the planned operations need:

- Current document, route, search roots, and transaction generation.
- Candidate AI component and the evidence identifying it.
- Native answer content, associated controls, and their ownership relationships.
- Result container and the relative order of affected result nodes.
- Optional visible modules selected for relocation.
- Connected original parents and exact restoration anchors.
- Relevant style values, priorities, attributes, and rendered rectangles.
- Focused element, live input values, and scroll position where relevant to preservation.

Keep this information in memory for the active document. Do not persist answer text, query text, page HTML, or screenshots.

### 3.1 Identify an AI Overview through independent evidence

Use a staged detector:

1. **Discover candidates.** Use available semantic headings, accessible names, component relationships, and known selectors as discovery hints. Prefer accessible labeling when it exists, but do not require a role Google does not consistently provide.
2. **Establish identity.** Require a supported combination of AI-specific evidence and substantive answer content. AI-specific evidence may include a recognized AI Overview label or a known component signature that remains valid under the structural checks. Neither a generic summary nor an arbitrary keyword occurrence qualifies.
3. **Establish the boundary.** Find the smallest complete native component containing the answer and any associated follow-up, expansion, or source controls. An inner answer node is insufficient if moving it would strand its controls. A larger ancestor is insufficient if it also contains unrelated search results or modules.
4. **Establish visibility and ownership.** Verify that the component is rendered, belongs to this search surface, and is not hidden inside a promotion, dialog, template, or unrelated widget.
5. **Resolve ambiguity.** Continue only when one candidate satisfies the supported identity and boundary contract. Otherwise decline.

No single ID, class, exact child count, paragraph count, citation count, or English phrase is a universal requirement. Known labels and languages remain explicit recognition rules: an unrecognized language must not be guessed from text shape alone.

An overview may legitimately omit citations, a follow-up input, or expansion controls. Validate the controls that exist rather than requiring every variant to contain all of them.

If the page has no qualifying AI Overview, the existing supported no-overview behavior may run only if its own module and layout contracts pass. Do not manufacture an overview from ordinary result content.

### 3.2 Conditions required before movement

| Contract | Required evidence | Failure outcome |
|---|---|---|
| Eligible surface | Supported route, direction, and viewport | Leave native |
| Component identity | Supported independent evidence; no unresolved candidate ambiguity | Leave native |
| Complete boundary | Answer and associated controls stay together; unrelated content is excluded | Leave native |
| Stable ownership | Nodes, original parents, and restoration anchors belong to the current document | Leave native |
| Available destination | Enough usable space; no need to conceal unknown native content | Leave native |
| Usable geometry | Measurable, finite rectangles and sufficient space for the planned columns and controls | Wait without writes, or decline |
| Active interaction | No movement that would interrupt typing, composition, selection, or a conflicting native interaction | Defer without writes |

Handle transparent wrappers such as `display: contents` through rendered layout relationships. Do not assume the direct DOM parent is the element participating in the grid.

Temporary loading or zero-size measurements can remain in a waiting state with bounded, event-driven reevaluation. Unsupported or ambiguous structure declines the attempt. Neither state permits speculative mutation.

## 4. Define the target state before applying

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

## 5. Verify the UX after application

### 5.1 Structural and content invariants

- The original answer, relevant result nodes, and associated controls remain connected.
- Result ordering and native node identity are preserved where relocation is not explicitly planned.
- Existing input values and focus survive; no native content is replaced with cloned HTML.
- The follow-up control, when present, remains in its complete native component and in its supported position after the answer.
- Only explicitly planned content becomes hidden.
- Native navigation and interactive controls retain usable targets.

Preserving nodes does not prove that every delegated Google event handler still works after movement. Native interactions therefore require rendered functional verification in the acceptance suite; runtime checks must not test them by synthesizing clicks or typing.

### 5.2 Geometry and visual invariants

- Main columns and extension controls do not introduce unintended overlap.
- Text is not clipped, squeezed into unusable widths, or positioned outside its intended pane.
- The extension does not introduce horizontal document overflow.
- Follow-up controls and native navigation are not obscured by extension placement.
- Toolbar controls and panel triggers fit within available space.
- Opened panels stay within usable viewport bounds.

Use element rectangles, computed visibility and overflow, and text line rectangles where needed for affected content. Compare relevant before/after observations to distinguish extension-introduced damage from an existing native condition. An already broken base state does not authorize an unsafe target state.

Do not flag every intersecting rectangle. Text naturally sits within containers, native elements may overlap intentionally, and a user-opened popover is expected to cover underlying content. Express checks between specific peers and against specific clipping or obstruction boundaries. Include relevant native fixed/sticky obstructions.

Use a small, documented tolerance for fractional pixels. Retain existing viewport limits initially. Proposed gap, minimum width, clipping, and overlap thresholds must be calibrated against rendered fixtures at normal and zoomed sizes; they are not settled values in this proposal.

### 5.3 Verification timing

Recheck node identity, ownership, and required measurements immediately before writes. Apply the synchronous transaction, then run immediate structural checks and geometry checks across settled animation frames.

Do not leave a visibly invalid arrangement active during a long settling timeout. Roll back immediately on a definite violation. A short bounded verification window can accommodate layout settling; if safety cannot be established within it, restore and disable.

There can still be a brief visual change before a rendered postcondition fails. The contract is bounded detection and restoration, not a guarantee of zero visible frames.

## 6. Make the transaction safely reversible

### 6.1 Property ownership

Record each changed style property separately: original presence, value, priority, and the extension's written value and priority. Apply equivalent ownership rules to changed attributes.

Restore a property only if its current value still matches the extension's write. Preserve a subsequent Google change. Avoid restoring entire style attributes, which can erase native updates made while the transformation was active.

### 6.2 Node ownership

For each relocation, retain a restoration anchor and the expected managed placement. Before restoring, verify that the original parent and anchor remain connected and that the node has not been taken over by a subsequent native relocation.

Do not append to a guessed parent, resurrect detached native trees, clone the old answer, or reconstruct stale result HTML.

### 6.3 Conflicts and partial restoration

Attempt all safe inverse operations even if one fails. Restoration is idempotent and returns an explicit outcome: complete, ownership conflict, or operation failure.

If an original destination has disappeared or Google has taken ownership:

1. Stop observers, scheduled work, and further transformations.
2. Restore remaining properties and placements only where ownership is established.
3. Never remove an extension-created container while it still contains native content that could not be restored.
4. Remove safe extension styling from retained containers where ownership permits.
5. Record incomplete restoration and require reload before another attempt.

This preserves content instead of pretending exact restoration is always possible. A retained neutral container can still differ from native placement; report that limitation rather than attempting another repair.

## 7. Lifecycle and monitoring

Use explicit states: `waiting`, `applying`, `active`, `declined`, `disabled`, and `restoration-incomplete`. Only a fresh, valid preflight permits `waiting → applying`. A definite failure after writes requires restoration and a terminal disabled state for that document.

All callbacks carry a generation token. Navigation, teardown, or restoration cancels pending verification, timers, and observer work from the previous transaction. Before any callback writes, it must confirm that its generation and node ownership are still current.

While active, observe known native roots, relevant structural/attribute changes, affected element sizes, and viewport changes. Coalesce work into a single scheduled validation pass. Revalidate before changing anything in response to newly arriving modules.

Do not use continuous whole-page scanning. Do not assume all changes under a managed container are extension-generated: Google can update content there. Avoid observer feedback loops by skipping redundant writes and checking actual owned values, rather than blindly suppressing every callback during application.

Suspend geometry decisions while the document is hidden. On visibility or back/forward-cache restoration, revalidate before further writes. Root replacement invalidates the active transaction; do not reuse saved node references or treat replacement as automatic permission to retry.

When the Google adapter declines or disables, retain the existing exclusion that prevents the generic assistant from being injected into that search surface as an alternative fallback.

## 8. Native interactions and diagnostics

Remove automatic “Show more” clicking from the transformation lifecycle. Observe user-triggered expansion and revalidate afterward. Synthetic clicks can change Google state or initiate requests, and a DOM transaction cannot undo them. Also avoid automatic scrolling, navigation, or reload as recovery actions.

Keep diagnostics local, bounded, and content-free. Record adapter version, lifecycle stage, transaction generation, and a stable reason such as `AMBIGUOUS_AI_COMPONENT`, `UNSAFE_MOVEMENT_BOUNDARY`, `INSUFFICIENT_LAYOUT_SPACE`, `POST_APPLY_OVERLAP`, or `RESTORE_OWNERSHIP_CONFLICT`. Emit one summarized failure rather than repeated warnings on every runtime cycle.

No remote telemetry, automatically persisted site denylist, or new configuration system is needed.

## 9. Proposed implementation sequence

Each stage is an independently reviewable commit with focused tests. These checkboxes describe future work; none has been implemented by this document.

### Stage 1: Codify contracts and representative fixtures

- [ ] Add supported and rejected fixture variants for component identity, complete movement boundaries, and geometry.
- [ ] Introduce a small Google-specific safety helper only for independently testable contract logic, proposed at `extension/src/content/adapters/google-search-safety.ts`.
- [ ] Represent evaluation as `ready` with a plan, `waiting` with a reason, or `declined` with a reason. Do not introduce a numeric confidence score that can compensate for a failed mandatory check.
- [ ] Verify that unsupported and ambiguous cases perform zero DOM writes and no synthetic interactions.

### Stage 2: Strengthen restoration before adding more mutation paths

- [ ] Update `extension/src/content/adapters/transaction-ledger.ts` to record property ownership, safe relocation anchors, and restoration outcomes.
- [ ] Migrate every affected caller in the Google adapter so writes use the ownership-aware transaction operations.
- [ ] Verify native style updates, node takeovers, missing destinations, exceptions, repeated restoration, and retention of native descendants in managed hosts.

### Stage 3: Separate discovery from application

- [ ] Refactor `extension/src/content/adapters/google-search-adapter.ts` so probing and candidate discovery are read only.
- [ ] Build the operation plan from validated native state; include optional module movements, source-card hiding, spacing, and toolbar work in the same contract.
- [ ] Recheck the plan immediately before application and stop automatic expansion behavior.
- [ ] Verify selector churn, transparent wrappers, hidden promotion content, and complete AI ownership boundaries.

### Stage 4: Add target-state verification and the failure latch

- [ ] Add structural and rendered postconditions, bounded scheduled verification, and cancellation tokens.
- [ ] Update `extension/src/content/index.ts` and `extension/src/content/adapters/registry.ts` so runtime cycles, preference refreshes, teardown, and page lifecycle events respect terminal safety states.
- [ ] Change shared adapter types only if required to carry explicit outcomes; keep signatures consistent with their callers.
- [ ] Verify that one injected failure restores once, disconnects work, and cannot trigger repeated application.

### Stage 5: Validate toolbar, panel, and dynamic-content behavior

- [ ] Apply the same contract to `extension/src/content/adapters/google-search-toolbar.ts` and the existing edge-panel implementation.
- [ ] Observe supported native updates without observer feedback loops or unbounded scans.
- [ ] Verify manual expansion, typing, focus, menus, panel positioning, late modules, resize, zoom, and root replacement.

### Stage 6: Complete acceptance and packaging checks

- [ ] Run existing unit, integration, contract, rendered Google tests, type checks, build, and package agreement checks appropriate to the implementation.
- [ ] Test current Chrome with the solar-panel query and additional supported search variants; record observed variants and unobserved cases separately.
- [ ] Confirm the generated extension loaded by Chrome matches the tested source.
- [ ] Follow the repository worktree, review, commit, rebase, main verification, and cleanup workflow.

## 10. Acceptance matrix

| Scenario | Expected behavior |
|---|---|
| IDs/classes change but semantic identity, ownership, and geometry remain supported | Still qualifies through independent evidence |
| Familiar IDs remain but now wrap unrelated content | Decline before writes |
| Large summary resembles an answer but lacks AI-specific evidence | Decline; do not treat it as an overview |
| Multiple visible plausible overview components | Decline |
| Overview missing, optional visible modules safely supported | Apply only the supported no-overview plan after its own checks |
| Hidden People Also Ask inside an AI Mode promotion | Leave hidden and native |
| Complete overview uses transparent wrappers | Validate rendered layout participants; do not assume direct-parent grid ownership |
| Input or sources sit outside the selected inner answer | Select the justified complete component or decline |
| Text or columns overlap after placement | Restore and disable |
| User opens an intentional popover | Validate its own bounds; do not reject merely because it overlays content |
| Native input is active during a proposed move | Defer without interrupting interaction |
| Native input is active when an unsafe layout requires rollback | Preserve the live node/value and restore safely; do not defer a definite safety failure indefinitely |
| Google changes an owned property or moves a managed node | Preserve native ownership; report any restoration conflict |
| Original native parent disappears | Do not resurrect it or destroy stranded native descendants |
| Repeated mutation events after failure | No reapplication and no repeated repair loop |
| Same-document query navigation after failure | Remain disabled until a new document or reload |
| Back/forward-cache resume or visibility change | Revalidate before writes; preserve an existing failure latch |
| Google adapter declines | Native search remains; generic assistant is not injected as a recovery substitute |

Rendered tests must assert geometry and native interactions, not only successful return values or DOM snapshots. Include fault injection after application, and preserve actual native nodes and event behavior in fixtures. Unit tests with synthetic rectangles cannot establish real layout safety.

## 11. Review decisions and limits

The recommended decisions are:

1. Contract-based detection using independent semantic, structural, and geometric evidence; exact selectors remain hints rather than the only gate.
2. One Google transaction and one document-wide failure latch initially.
3. No automatic expansion clicks or guessed repair actions.
4. Content-preserving partial restoration when Google has removed the original destination, with reload required afterward.
5. Geometry thresholds calibrated through rendered acceptance tests before release.

Review should challenge false positives in AI identification, whether the movement boundary preserves Google interactions, and whether the checks allow supported structural variation without accepting unsafe placement.

This proposal has not implemented or validated those behaviors. It also cannot prove arbitrary future native event delegation, guarantee exact restoration after native ownership changes, or eliminate every visible frame before a geometry failure is detected. Those limits must remain explicit in the implementation and release evidence.
