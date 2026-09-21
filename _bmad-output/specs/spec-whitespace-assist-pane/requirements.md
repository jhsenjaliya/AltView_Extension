# Requirements: Adaptive Page Improvement and Whitespace Assistant

This companion preserves the complete user-scenario, functional-requirement, success-criterion, capability, and evidence contract derived from the canonical memlog and cited sources.

## Acceptance Scenarios

### User Story 1 - Detect Safe Whitespace And Render Non-Intrusive Panel (Priority: P1)

1. **Given** a page with a right-side whitespace region wider than the minimum threshold, **When** page layout stabilizes, **Then** the extension renders a panel in that region using the configured occupancy percentage of the selected whitespace candidate and adapts the shape to the whitespace geometry.
2. **Given** a tall narrow side whitespace rail similar to a native sidebar column, **When** the occupancy target is 50%, **Then** the extension renders a vertically expanded panel that fills most of the rail height without overlapping nearby content.
3. **Given** a page with no verified safe whitespace region and no verified safe compact slot, **When** detection runs, **Then** the extension does not inject any panel.
4. **Given** a page with dynamic layout changes, **When** content reflows, **Then** panel position updates or hides within the defined latency budget.
5. **Given** a user scrolls the page, **When** panel is already injected, **Then** panel scrolls with document content instead of floating fixed in the viewport.
6. **Given** new areas become visible while scrolling, **When** detection reruns, **Then** the extension shows one box by default and can render additional boxes up to user-configured maximum where safe non-overlapping whitespace exists.
7. **Given** user changes max-box setting to one, **When** detection reruns, **Then** only one assist box is rendered regardless of additional whitespace candidates.
8. **Given** user increases max-box setting above one, **When** multiple safe regions exist, **Then** extension renders up to configured limit (maximum five) without overlap.

### User Story 1A - Developer Debug Visualization Of Candidate Whitespace (Priority: P1)

1. **Given** debug mode is enabled, **When** detection completes, **Then** all candidate whitespace regions are outlined in-page.
2. **Given** debug mode is disabled, **When** detection completes, **Then** only the selected panel/compact UI is rendered.
3. **Given** dynamic page content changes, **When** re-detection runs, **Then** debug overlays update to match latest candidate set.

### User Story 2 - Show Rotating Contextual Assistance In The Panel (Priority: P2)

1. **Given** enabled content types include API-backed cards, **When** the configured daypart changes (morning, midday, evening, night), **Then** the content selector prefers the matching content category for that time of day (for example weather in the morning, headlines midday, joke later in the day) while honoring user-enabled tiles.
2. **Given** a page requests content and the selected source is ready, **When** the service worker returns content, **Then** the panel renders the returned card using the configured theme and always displays a source indicator for `remote` and `api` cards.
3. **Given** provider has no high-confidence recommendation or no remote endpoint is configured, **When** fallback strategy is evaluated, **Then** a local fallback card from the enabled content set is displayed.
4. **Given** the selected content type requires external APIs (weather, headlines, joke, quote, photo of the day, market, history, or ads feed), **When** required API credentials or feeds are missing, **Then** the panel renders a setup-safe local placeholder card instead of failing.
5. **Given** content loading is still in progress, **When** placement is ready but no card is available yet, **Then** the extension delays rendering the visible panel until content is ready so users do not see an empty shell.

### User Story 3 - User Control, Privacy, And Per-Site Behavior (Priority: P3)

1. **Given** a hostname matches the blocklist, **When** the tab is activated, **Then** no panel injection occurs even if that hostname also matches the allowlist; otherwise a non-empty allowlist hides the panel on every nonmatching hostname.
2. **Given** a user disables external recommendations, **When** panel content is resolved, **Then** remote endpoints, API-backed sources, and configured ad feeds perform no network request and an enabled local card or setup-safe local placeholder is shown.
3. **Given** user opens extension settings, **When** they change panel occupancy target, whitespace envelope, enabled content tiles, or panel theme, **Then** new settings apply on next detection cycle.
4. **Given** the user clicks extension action icon, **When** config is requested, **Then** extension always opens the config surface inline without toggling enabled state.
5. **Given** user clicks extension icon while enabled, **When** config is requested, **Then** config UI opens inline in the action popup surface anchored below the icon.
6. **Given** config opens in popup width, **When** user reviews all settings, **Then** controls remain readable with no horizontal clipping and no overlap.
7. **Given** user scans settings, **When** sections render, **Then** fields are grouped by purpose with helper text so advanced options are understandable without external docs.
8. **Given** user selects the background-matched theme, **When** a panel renders, **Then** panel background color is sampled from the local page surface near placement so it blends with website whitespace.
9. **Given** a user saves a current-page placement preset for a stable domain layout, **When** the same host/path is visited later, **Then** the extension reuses that preset first and only falls back to whitespace detection if the preset is no longer safe.
10. **Given** a user manually resizes the injected panel on a specific page, **When** that same page is loaded again, **Then** the extension restores the user-sized panel from a local page-specific override if the resized rectangle still remains safe.

### User Story 3A - Rich And Responsive Inline Config Surface (Priority: P3)

1. **Given** a popup width between 480px and 560px (default 540px), **When** config loads, **Then** no control causes horizontal scrolling.
2. **Given** the config has more controls than visible height, **When** user scrolls, **Then** sections scroll smoothly and Save action remains consistently reachable.
3. **Given** theme options are configured, **When** user inspects appearance section, **Then** each theme tile uses its own full-tile background treatment so users can preview comfort before saving.
4. **Given** panel size configuration is needed, **When** user drags the blue handle, **Then** panel occupancy updates as one percentage of whitespace instead of separate width/height values.
5. **Given** whitespace envelope configuration is needed, **When** user drags the green handle, **Then** whitespace envelope size and derived outside padding update live.
6. **Given** side preference is configured, **When** user selects left or right screen tile, **Then** placement engine prioritizes that side when both are available.
7. **Given** user wants to dismiss settings quickly, **When** they click footer close or save, **Then** config popup closes without requiring outside click and without relying on a header close icon.
8. **Given** the injected panel is visible, **When** user uses the top-right or bottom-right resize dot, **Then** the panel height can be adjusted safely and the resize is persisted for that exact page URL if the resized panel remains clear.
9. **Given** panel envelope metrics are shown, **When** user changes occupancy or whitespace envelope, **Then** required outside padding (per-side horizontal and vertical) is shown in both px and %.

### User Story 4 — Improve a Certified Site Before Injecting (Priority: P1)

1. **Given** an enabled certified adapter proves the current page eligible, **When** a runtime cycle begins, **Then** the adapter transforms before whitespace detection or provider requests and active transformation suppresses generic injection.
2. **Given** the applicable adapter is disabled or returns `no-match` without mutation, **When** orchestration continues, **Then** generic whitespace detection starts from the original host DOM and may inject only under its existing safety contract.
3. **Given** no adapter qualifies and generic whitespace detection finds no safe placement, **When** the cycle completes, **Then** the host page remains unmodified.
4. **Given** a transformation is active, **When** the user disables **Improve supported sites** globally or for the current adapter/host, **Then** the exact original page is restored immediately and generic whitespace assistance remains independently enabled.
5. **Given** native interactive content is transformed or restored, **When** keyboard and accessibility-tree checks run, **Then** the same live nodes, event behavior, accessible names, roles, focus targets, keyboard order, and reading order remain intact.

### User Story 4A — Relocate Google Search AI Overview (Priority: P1)

1. **Given** `www.google.com/search` contains exactly one stable live AI Overview, the ordinary result stream, and a verified safe right rail, **When** the Google adapter applies, **Then** it moves that exact widget once into the right rail and ordinary results occupy the vacated top-left flow.
2. **Given** a qualifying AI Overview includes source cards and links, **When** relocation completes, **Then** the complete native widget and source area remain present and usable without cloning or normalization.
3. **Given** the relocated widget has Google's native **Show more** control, **When** safe relocation validates, **Then** the adapter invokes that control so the full overview uses the rail and any Google-owned follow-up input remains usable near the widget's lower portion.
4. **Given** Google supplies no native expansion or follow-up control, **When** relocation completes, **Then** MySpace adds no replacement input, AI generation, or chat behavior.
5. **Given** the target is missing, duplicated, ambiguous, or unstable, or the result stream/right rail is missing, narrow, dense, or unsafe, **When** the adapter probes, **Then** it performs no restructuring mutation and leaves the original Google DOM intact before generic detection.
6. **Given** the live target, restoration anchor, or safe destination is invalidated by mutation or resize, **When** the observer schedules re-evaluation, **Then** the transaction restores the exact node, attributes, styles, and original position before any re-probe.
7. **Given** Google performs SPA route or query navigation while relocation is active, **When** navigation is observed, **Then** the current transaction restores completely before eligibility is evaluated for the new route/query state.
8. **Given** preference disable, content-script teardown, or any apply, expansion, or validation failure occurs, **When** the transaction closes, **Then** the original layout is restored with no lost widget, duplicate content, or leftover adapter host.

## Functional Requirements

- **FR-001**: System MUST run as a Chrome Extension Manifest V3 implementation.
- **FR-002**: System MUST detect candidate whitespace regions from rendered viewport occupancy using browser hit-testing (`elementsFromPoint`) with DOM/style-based occupancy classification.
- **FR-002A**: System MUST enumerate all usable whitespace candidates (not only a single side strip) for ranking and debugging.
- **FR-003**: System MUST compute safe placement regions that do not overlap visible interactive page elements.
- **FR-004**: System MUST inject panel UI in an isolated Shadow DOM container using document-anchored positioning so host layout is not reflowed and panel scrolls with page content.
- **FR-004A**: System MUST preserve existing injected panel coordinates in document space (no viewport-fixed drift) unless a visible region becomes invalid.
- **FR-004D**: When a large stable side-rail whitespace region remains available during scroll, system SHOULD allow the primary panel to track that rail so it stays visible without jitter.
- **FR-004B**: System MUST render at most one panel by default and up to user-configured maximum panel count when additional safe non-overlapping candidates exist.
- **FR-004C**: System MUST default to a single panel and allow users to configure maximum panel count from 1 to 5 in config page.
- **FR-005**: System MUST enforce minimum panel dimensions before rendering full panel mode.
- **FR-005A**: System MUST size the panel according to a single user-configured whitespace occupancy percentage interpreted as target area usage, bounded by safety margins.
- **FR-005B**: System MUST support adaptive minimum panel thresholds so medium whitespace regions render full panel mode instead of compact mode when safe.
- **FR-005C**: System MUST convert occupancy percentage into adaptive panel geometry based on candidate shape so tall side rails expand vertically and wide bands expand horizontally while preserving visual breathing room.
- **FR-005D**: System MUST bias panel placement away from nearby content edges so text is not visually crowded.
- **FR-005E**: System MUST infer panel aspect from whitespace geometry and prefer rail-like vertical panels for tall side columns while respecting safety limits.
- **FR-005F**: System MUST support user-selectable side preference (`right` default, `left` optional) and prioritize candidate ranking accordingly when both sides are viable.
- **FR-005G**: System MUST treat padding as reserved clearance from nearby content, not as a direct reduction of the configured occupancy target, except when the candidate cannot physically fit the requested area.
- **FR-006**: System MUST only render compact fallback mode when a compact rectangle is explicitly verified as clear; otherwise it MUST render hidden.
- **FR-007**: System MUST re-evaluate placement on resize, orientation change, significant DOM mutation, and tab activation.
- **FR-007B**: System MUST re-evaluate placement on significant scroll movement and recompute visible panel placement(s) for newly rendered viewport regions.
- **FR-007C**: System MUST re-check the currently held placement on every detection cycle and immediately hide or relocate it if page mutations make that rectangle overlap visible content.
- **FR-007A**: System MUST provide a developer mode that overlays all detected whitespace candidates with visual boundaries and dimensions.
- **FR-008**: System MUST rank and render assistive cards using page context, user-enabled content tiles, and daypart-aware source rotation.
- **FR-008A**: System MUST expose an internal extension content API service (message-based) that queues content requests and serves local content, remote endpoint content, or API-backed content based on user preference.
- **FR-008B**: System MUST support built-in API-backed content types for weather, latest news, joke of the day, inspirational quote, photo of the day, market price, history/fun fact, and ads-feed placeholders, while still supporting calendar, reminder, image, Reddit, Google News, X news, and remote URL cards.
- **FR-009**: System MUST support fallback card strategy when recommendation confidence is low, provider is unavailable, or required API credentials/feeds are missing.
- **FR-009A**: System MUST delay showing the visible panel shell until content is available for the selected card, rather than flashing an empty box.
- **FR-010**: System MUST allow user preferences for enable/disable, editable site allowlist and blocklist, single percentage-based panel occupancy, percentage-based outside padding, fallback content type, user-selectable maximum panel count, and external recommendations. A blocklist match MUST win; otherwise a non-empty allowlist MUST suppress nonmatching domains.
- **FR-010A**: System MUST provide a dedicated configuration page for placement and content-source controls, including an external-recommendations toggle, both domain lists, local/remote/hybrid content-source selection, tile-based content-type preferences, an optional blank-or-HTTPS remote endpoint URL, and API-account placeholder inputs for supported sources. When external recommendations are disabled, all remote, API-backed, and configured-ad network fetches MUST be skipped and an enabled local card or placeholder MUST be returned.
- **FR-010B**: System MUST provide multiple low-stress themes including a website-matched mode and allow users to switch theme from configuration.
- **FR-010C**: Config UI MUST be popup-safe and responsive for widths from 480px to 560px (default 540px) without horizontal clipping, truncation overlap, or layout breakage.
- **FR-010D**: Config UI MUST group controls into purposeful sections with inline helper text for advanced settings (placement, sourcing, appearance, site/dev).
- **FR-010E**: Config UI MUST maintain vertical usability through internal scrolling and persistent save affordance in constrained popup heights.
- **FR-010F**: Panel occupancy in config MUST use direct manipulation inside the preview surface rather than detached text or slider-only controls.
- **FR-010G**: Config UI MUST provide interactive preview controls with one blue handle for panel occupancy and one green handle for whitespace envelope sizing.
- **FR-010H**: Config UI MUST provide tile-based multi-select content type controls covering calendar, reminder, image, Reddit, Google News, X news, weather, latest news, joke, quote, photo of the day, market, history, ads, and remote URL rather than single-select dropdown.
- **FR-010I**: Config UI MUST provide tile-based side preference selection and footer close/save actions inside popup surface.
- **FR-010J**: Config UI MUST display explicit outside-padding metrics (per-side horizontal and vertical) in both pixels and percentages derived from the chosen whitespace envelope and occupancy settings.
- **FR-010K**: Visual-comfort theme selection MUST render each option as a full-tile preview background instead of a dot-only indicator.
- **FR-010L**: Config UI MUST expose current-site preset controls so users can save the current safe panel placement for the active host/path and clear that override later.
- **FR-010M**: System MUST allow the injected panel itself to be manually resized by the user and MUST persist the resulting size as a page-specific local override.
- **FR-010N**: Manual panel resize UI MUST expose compact resize dots at the top-right and bottom-right corners of the panel, allowing safe vertical resizing from either edge.
- **FR-010O**: Config UI MUST use footer-based dismissal (`Save` and `Close`) and MUST NOT rely on a header cross-button for the primary close flow.
- **FR-011**: System MUST minimize captured data. External requests MAY contain only a generated request ID, coarse URL class, hostname, at most 12 lowercase title tokens and 12 lowercase recognized-query tokens of at most 64 Unicode letter/number characters each, language, placement mode/dimensions, and content preferences. They MUST NOT contain the full URL, full document title, raw query string, DOM text, form values, endpoint configuration, or API credentials.
- **FR-012**: System MUST show an in-panel source indicator whenever a `remote` or `api` card uses external data; this disclosure MUST NOT be user-disableable. Local cards require no external-source indicator.
- **FR-013**: System MUST degrade gracefully on blocked, unsupported, full-screen, media-dominated, or injection-hostile pages by destroying partial injected state, rendering hidden, and logging only the first failure for the page until navigation.
- **FR-014**: System MUST keep panel and config interactions keyboard-accessible and screen-reader navigable with logical focus order, accessible names, complete keyboard resizing, and reduced-motion behavior.
- **FR-015**: System MUST support at least one local-only widget that does not require network calls.
- **FR-016**: System MUST maintain cleanup for injected nodes on unload/navigation and prevent panel-host accumulation across detection cycles.
- **FR-017**: Panel visuals MUST avoid artificial cards/chrome by using page-native background and no forced border styling in integrated/matched modes.
- **FR-017A**: In `matched` theme mode, system MUST sample rendered background color near panel placement (excluding extension-injected nodes) and apply adaptive text contrast tokens.
- **FR-018**: Extension action icon click MUST open `config.html` through the manifest-declared action popup and MUST NOT toggle enable/disable state by itself.
- **FR-018A**: Config surface MUST provide an explicit top-level enable/disable control so users can toggle extension state from configuration.
- **FR-019**: Config surface opened from the action icon MUST render only as the manifest-owned action popup anchored to the icon; unsupported programmatic popup paths MUST NOT open `config.html` in a detached tab or window.
- **FR-020**: System MUST support built-in per-domain placement presets and user-saved per-domain placement presets that can bypass whitespace detection when the preset rectangle still passes the no-overlap safety check.
- **FR-020A**: System MUST persist page-specific user resize overrides in local storage keyed by exact page URL without hash and apply them only when the resized rectangle still passes the no-overlap safety check.

- **FR-021**: The runtime MUST attempt an enabled certified adapter before generic whitespace detection; adapter `no-match`, disabled, or fully restored outcomes MAY continue to generic detection; an active transform MUST suppress generic injection.
- **FR-022**: Restructuring adapters MUST be bundled, explicitly registered, uniquely identified, versioned, and covered by deterministic fixtures; runtime-downloaded adapters are forbidden.
- **FR-023**: An adapter MUST prove all required landmarks conjunctively—supported route, exactly one target widget, expected result stream, safe destination, and stable target identity. Missing, duplicate, or ambiguous proof MUST return `no-match` without mutating the page.
- **FR-024**: Applying a transform MUST create one idempotent transaction that records the exact native node plus restoration parent/sibling anchor and every attribute/style value the adapter changes.
- **FR-025**: Safety loss, target/anchor replacement, route/query navigation, adapter disable, teardown, or any apply/validation error MUST restore the transaction completely before re-probing or entering generic whitespace detection.
- **FR-026**: `UserPreferences` MUST include default-enabled global site restructuring and a local per-adapter/per-host disable; disabling either during an active transform MUST restore immediately and MUST NOT disable the independent generic whitespace capability.
- **FR-027**: Transformations MUST preserve the live native interactive nodes, event behavior, accessible names/roles, focusability, keyboard order, and screen-reader reading semantics; cloning native interactive content is forbidden.
- **FR-028**: Every adapter decision MUST expose a bounded reason code (`transformed`, `disabled`, `route-mismatch`, `target-missing`, `target-ambiguous`, `destination-unsafe`, `target-invalidated`, `restored`, or `apply-failed`) to existing debug/acceptance instrumentation without collecting page content.
- **FR-029**: The first adapter MUST target only `www.google.com/search` and MUST require one live AI Overview, the ordinary result stream, and a verified safe right rail before transforming.
- **FR-030**: The Google adapter MUST relocate the entire live AI Overview widget exactly once, including its existing source-card/link area, remove it from normal left flow, and allow ordinary results to occupy the vacated position; it MUST NOT clone or normalize Google content.
- **FR-031**: After safe relocation, the adapter MUST invoke Google's native expansion control when present so the full overview uses the rail; any Google-owned follow-up input present after expansion MUST remain usable at the lower portion of the widget. MySpace MUST add no replacement input or AI behavior when Google provides none. Failed expansion/validation MUST restore the original layout.
- **FR-032**: If the Google adapter does not qualify or an active transaction is restored, the original Google DOM MUST be intact before the existing generic whitespace path is considered.

## Success Criteria

- **SC-001**: Across eligible fixture runs, a candidate MUST meet the active minimum width/height and no-overlap rules, and full panel mode MUST be selected in at least 90% of those eligible runs.
- **SC-002**: Panel injection must not increase CLS by more than 0.01 on median tested pages.
- **SC-003**: Elapsed time from observer scheduling to completed placement decision, including debounce but excluding asynchronous content retrieval, MUST be `<150ms` p95 on the recorded host hardware.
- **SC-004**: User-visible overlap incidents with host interactive controls occur in less than 2% of sessions.
- **SC-005**: At least 80% of provider request failures are recovered by local fallback within 500ms.
- **SC-006**: At least 85% of beta users report panel relevance or usefulness as neutral-or-better in feedback prompt.
- **SC-007**: In popup-based usability checks, config surface renders with zero horizontal overflow incidents across tested widths (480px, 540px, 560px).
- **SC-008**: CIEDE2000 color difference between the sampled page background and matched panel background MUST be `ΔE <= 3.0` in at least 90% of captures.
- **SC-009**: On tall sidebar-style whitespace rails (for example, social/news layouts), the panel renders in full panel mode rather than compact mode in at least 85% of evaluated sessions.
- **SC-010**: On dense application pages with no verified safe whitespace, the extension renders hidden instead of overlapping content in at least 98% of evaluated sessions.
- **SC-011**: On pages with saved per-domain presets or per-page resize overrides, the extension restores the saved geometry without falling back to a full whitespace scan in at least 90% of cases where the saved rectangle is still safe.

- **SC-012**: In deterministic orchestration fixtures, 100% of eligible transforms run before provider requests/whitespace injection, while 100% of disabled/no-match cases enter generic detection from original DOM and terminal no-op cases mutate nothing.
- **SC-013**: Across missing, duplicate, ambiguous, and unstable-landmark fixtures, the adapter performs zero host mutations before returning `no-match`.
- **SC-014**: Across mutation, resize, SPA navigation, preference disable, teardown, and injected failure fixtures, restoration returns the exact native node to its original parent/sibling position with original changed attributes/styles and leaves zero duplicate adapter hosts.
- **SC-015**: In the supported Google safe-rail fixture, the same live AI Overview node appears once in the right rail, web results begin in the vacated left position, the full widget/source cards render, and every existing Google control remains operable; narrow/dense/ambiguous variants retain the original layout.
- **SC-016**: Keyboard-only and accessibility-tree browser checks show no lost native control, accessible name/role, focus target, or reading-order relationship after transform and restore.

## Capability Mapping

| Capability | Contract | Requirement IDs |
|---|---|---|
| CAP-1 | Candidate detection and re-evaluation | FR-002, FR-002A, FR-003, FR-007, FR-007A, FR-007B, FR-007C, FR-013 |
| CAP-2 | Safe adaptive rendering and lifecycle | FR-004, FR-004A, FR-004B, FR-004C, FR-004D, FR-005, FR-005A, FR-005B, FR-005C, FR-005D, FR-005E, FR-005F, FR-005G, FR-006, FR-016, FR-017, FR-017A |
| CAP-3 | Contextual content and fallback | FR-008, FR-008A, FR-008B, FR-009, FR-009A, FR-015 |
| CAP-4 | User, site, privacy, and restructuring control | FR-010, FR-011, FR-012, FR-018A, FR-026 |
| CAP-5 | Popup configuration and appearance | FR-010A, FR-010B, FR-010C, FR-010D, FR-010E, FR-010F, FR-010G, FR-010H, FR-010I, FR-010J, FR-010K, FR-010O, FR-018, FR-019 |
| CAP-6 | Presets and page-specific resize recall | FR-010L, FR-010M, FR-010N, FR-020, FR-020A |
| CAP-7 | Accessibility and measurable verification | FR-014, FR-027, SC-001–SC-016 |
| CAP-8 | Ordered page-improvement orchestration | FR-021, FR-022, FR-023, FR-025, FR-028, FR-032, SC-012, SC-013, SC-014 |
| CAP-9 | Transactional native-page transformation | FR-023, FR-024, FR-025, FR-026, FR-027, FR-028, FR-032, SC-013, SC-014, SC-016 |
| CAP-10 | Google Search AI Overview relocation | FR-029, FR-030, FR-031, FR-032, SC-015, SC-016 |

**Platform constraint**: FR-001 remains the Chrome desktop Manifest V3 constraint and is intentionally not mapped as a capability.

## Test And Evidence Links

Existing paths identify current executable evidence; entries prefixed **Required** are acceptance evidence this unimplemented increment must add.

| Capability | Evidence |
|---|---|
| CAP-1 | `extension/tests/integration/detector.test.ts`; `extension/tests/unit/observers.test.ts`; `extension/tests/e2e/panel-placement.spec.ts`; acceptance SC-001/003/004/010 |
| CAP-2 | `extension/tests/unit/placement-engine.test.ts`; `extension/tests/integration/injector.test.ts`; placement E2E; acceptance SC-002/008/009/010 |
| CAP-3 | `extension/tests/unit/content-api-server.test.ts`; `extension/tests/contract/provider-cards.contract.test.ts`; source E2E; acceptance SC-005 |
| CAP-4 | `extension/tests/unit/context-extractor.test.ts`; domain/storage tests; source-disclosure E2E; **Required:** global and adapter/host disable restoration fixtures |
| CAP-5 | `extension/tests/e2e/action-popup.spec.ts`; acceptance SC-007 |
| CAP-6 | `extension/tests/unit/domain-placement-presets.test.ts`; `extension/tests/unit/storage.test.ts`; persisted-override E2E; acceptance SC-011 |
| CAP-7 | Keyboard/reduced-motion E2E; `extension/test-results/acceptance-results.json` when generated; **Required:** transform/restore keyboard and accessibility-tree checks for SC-016; SC-006 beta procedure remains pending |
| CAP-8 | **Required:** deterministic ordering, clean-DOM fallback, terminal no-op, landmark, and bounded-reason fixtures for SC-012/013 |
| CAP-9 | **Required:** mutation, resize, SPA navigation, disable, teardown, injected-failure, exact-restoration, and accessibility fixtures for SC-013/014/016 |
| CAP-10 | **Required:** supported, missing, duplicate, ambiguous, narrow, dense, native-control, and safe-rail Google fixtures plus real-browser checks for SC-015/016 |

SC-006 is not repository-automatable. Its required in-panel prompt, five-point scale, minimum sample of 30 beta users, and 85% neutral-or-better rule remain pending in `../../../specs/001-whitespace-assist-pane/quickstart.md` and `tasks.md`. Repository fixtures also do not product-validate the new layout's user-value hypothesis.
