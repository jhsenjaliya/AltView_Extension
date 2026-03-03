# Feature Specification: Adaptive Whitespace Assistant Panel

**Feature Branch**: `[001-whitespace-assist-pane]`  
**Created**: 2026-02-25  
**Status**: Draft  
**Input**: User description: "Detect unused whitespace on rendered pages and inject an assistive panel in Chrome without disturbing site content"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Detect Safe Whitespace And Render Non-Intrusive Panel (Priority: P1)

As a browser user, I want the extension to detect all usable whitespace regions and render the panel in the best region so I can benefit from otherwise wasted area.

**Why this priority**: This is the core value proposition and the minimum viable outcome.

**Independent Test**: Can be fully tested by opening pages with known side whitespace (e.g., search results layouts) and verifying panel appears in whitespace without shifting page layout.

**Acceptance Scenarios**:

1. **Given** a page with a right-side whitespace region wider than the minimum threshold, **When** page layout stabilizes, **Then** the extension renders a panel in that region using the configured occupancy percentage of the selected whitespace candidate and adapts the shape to the whitespace geometry.
2. **Given** a tall narrow side whitespace rail similar to a native sidebar column, **When** the occupancy target is 50%, **Then** the extension renders a vertically expanded panel that fills most of the rail height without overlapping nearby content.
3. **Given** a page with no verified safe whitespace region and no verified safe compact slot, **When** detection runs, **Then** the extension does not inject any panel.
4. **Given** a page with dynamic layout changes, **When** content reflows, **Then** panel position updates or hides within the defined latency budget.
5. **Given** a user scrolls the page, **When** panel is already injected, **Then** panel scrolls with document content instead of floating fixed in the viewport.
6. **Given** new areas become visible while scrolling, **When** detection reruns, **Then** the extension shows one box by default and can render additional boxes up to user-configured maximum where safe non-overlapping whitespace exists.
7. **Given** user changes max-box setting to one, **When** detection reruns, **Then** only one assist box is rendered regardless of additional whitespace candidates.
8. **Given** user increases max-box setting above one, **When** multiple safe regions exist, **Then** extension renders up to configured limit (maximum five) without overlap.

---

### User Story 1A - Developer Debug Visualization Of Candidate Whitespace (Priority: P1)

As a developer, I want to visualize every detected usable whitespace candidate so I can validate ranking and placement decisions.

**Why this priority**: Placement quality depends on visibility into candidate generation, especially during tuning.

**Independent Test**: Can be tested by enabling debug mode and verifying overlays appear for all detected candidates with measurable geometry labels.

**Acceptance Scenarios**:

1. **Given** debug mode is enabled, **When** detection completes, **Then** all candidate whitespace regions are outlined in-page.
2. **Given** debug mode is disabled, **When** detection completes, **Then** only the selected panel/compact UI is rendered.
3. **Given** dynamic page content changes, **When** re-detection runs, **Then** debug overlays update to match latest candidate set.

---

### User Story 2 - Show Rotating Contextual Assistance In The Panel (Priority: P2)

As a user, I want relevant rotating assistance cards in the panel (calendar, reminders, news, weather, jokes, quotes, images, market updates, history, ads placeholders, or a user-selected fallback) so the panel adds useful context while I browse.

**Why this priority**: Value comes from useful content, not only from rendering a box.

**Independent Test**: Can be tested by enabling different content tiles, loading pages with distinct context and dayparts, and verifying the selected card type matches both user preferences and sourcing rules.

**Acceptance Scenarios**:

1. **Given** enabled content types include API-backed cards, **When** the configured daypart changes (morning, midday, evening, night), **Then** the content selector prefers the matching content category for that time of day (for example weather in the morning, headlines midday, joke later in the day) while honoring user-enabled tiles.
2. **Given** a page requests content and the selected source is ready, **When** the service worker returns content, **Then** the panel renders the returned card using the configured theme and source badge behavior.
3. **Given** provider has no high-confidence recommendation or no remote endpoint is configured, **When** fallback strategy is evaluated, **Then** a local fallback card from the enabled content set is displayed.
4. **Given** the selected content type requires external APIs (weather, headlines, joke, quote, photo of the day, market, history, or ads feed), **When** required API credentials or feeds are missing, **Then** the panel renders a setup-safe local placeholder card instead of failing.
5. **Given** content loading is still in progress, **When** placement is ready but no card is available yet, **Then** the extension delays rendering the visible panel until content is ready so users do not see an empty shell.

---

### User Story 3 - User Control, Privacy, And Per-Site Behavior (Priority: P3)

As a user, I want to control where and when this panel appears and what data is shared so I can trust and personalize the feature.

**Why this priority**: Adoption depends on control, transparency, and low friction.

**Independent Test**: Can be tested by toggling site allowlist/blocklist settings and content preferences, then confirming behavior changes immediately.

**Acceptance Scenarios**:

1. **Given** a blocked site, **When** the tab is activated, **Then** no panel injection occurs.
2. **Given** a user disables external recommendations, **When** panel loads, **Then** only local cards (for example calendar, reminder, image, or locally generated placeholders for enabled sources) are shown.
3. **Given** user opens extension settings, **When** they change panel occupancy target, whitespace envelope, enabled content tiles, or panel theme, **Then** new settings apply on next detection cycle.
4. **Given** the user clicks extension action icon, **When** config is requested, **Then** extension always opens the config surface inline without toggling enabled state.
5. **Given** user clicks extension icon while enabled, **When** config is requested, **Then** config UI opens inline in the action popup surface anchored below the icon.
6. **Given** config opens in popup width, **When** user reviews all settings, **Then** controls remain readable with no horizontal clipping and no overlap.
7. **Given** user scans settings, **When** sections render, **Then** fields are grouped by purpose with helper text so advanced options are understandable without external docs.
8. **Given** user selects the background-matched theme, **When** a panel renders, **Then** panel background color is sampled from the local page surface near placement so it blends with website whitespace.
9. **Given** a user saves a current-page placement preset for a stable domain layout, **When** the same host/path is visited later, **Then** the extension reuses that preset first and only falls back to whitespace detection if the preset is no longer safe.
10. **Given** a user manually resizes the injected panel on a specific page, **When** that same page is loaded again, **Then** the extension restores the user-sized panel from a local page-specific override if the resized rectangle still remains safe.

---

### User Story 3A - Rich And Responsive Inline Config Surface (Priority: P3)

As a user, I want a polished inline configuration surface that fits extension popup constraints so I can tune settings without cramped or cut-off controls.

**Why this priority**: Configuration quality directly affects discoverability and trust for all advanced placement/content features.

**Independent Test**: Open config from action icon across common popup widths and confirm no clipping, rich sectioned layout, and accessible scrolling.

**Acceptance Scenarios**:

1. **Given** a popup width between 480px and 560px (default 540px), **When** config loads, **Then** no control causes horizontal scrolling.
2. **Given** the config has more controls than visible height, **When** user scrolls, **Then** sections scroll smoothly and Save action remains consistently reachable.
3. **Given** theme options are configured, **When** user inspects appearance section, **Then** each theme tile uses its own full-tile background treatment so users can preview comfort before saving.
4. **Given** panel size configuration is needed, **When** user drags the blue handle, **Then** panel occupancy updates as one percentage of whitespace instead of separate width/height values.
5. **Given** whitespace envelope configuration is needed, **When** user drags the green handle, **Then** whitespace envelope size and derived outside padding update live.
6. **Given** side preference is configured, **When** user selects left or right screen tile, **Then** placement engine prioritizes that side when both are available.
7. **Given** user wants to dismiss settings quickly, **When** they click footer close or save, **Then** config popup closes without requiring outside click and without relying on a header close icon.
8. **Given** the injected panel is visible, **When** user uses the top-right or bottom-right resize dot, **Then** the panel height can be adjusted safely and the resize is persisted for that exact page URL if the resized panel remains clear.
9. **Given** panel envelope metrics are shown, **When** user changes occupancy or whitespace envelope, **Then** required outside padding (per-side horizontal and vertical) is shown in both px and %.

---

### Edge Cases

- Pages with sticky sidebars or ads occupying the right edge but with fragmented gaps.
- Busy application pages with drawers, inspectors, or transactional side panels that frequently mutate and leave no safe whitespace.
- Very small viewports where minimum panel size cannot be satisfied.
- Full-screen media apps and canvas-heavy apps that should be excluded.
- Single-page apps with frequent DOM mutations triggering rapid re-detection.
- RTL pages where most whitespace may be on the left.
- Zoom levels above 150% or below 80% that alter bounding geometry.
- Pages with strict CSP and shadow-root hostile style resets.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST run as a Chrome Extension Manifest V3 implementation.
- **FR-002**: System MUST detect candidate whitespace regions from rendered viewport occupancy using browser hit-testing (`elementsFromPoint`) with DOM/style-based occupancy classification.
- **FR-002A**: System MUST enumerate all usable whitespace candidates (not only a single side strip) for ranking and debugging.
- **FR-003**: System MUST compute safe placement regions that do not overlap visible interactive page elements.
- **FR-004**: System MUST inject panel UI in an isolated Shadow DOM container using document-anchored positioning so host layout is not reflowed and panel scrolls with page content.
- **FR-004A**: System MUST preserve existing injected panel coordinates in document space (no viewport-fixed drift) unless a visible region becomes invalid.
- **FR-004D**: When a large stable side-rail whitespace region remains available during scroll, system SHOULD allow the primary panel to track that rail so it stays visible without jitter.
- **FR-004B**: System MUST render at most one panel by default and up to user-configured maximum panel count when additional safe non-overlapping candidates exist.
- **FR-004C**: System MUST default to a single panel and allow users to configure maximum panel count from 1 to 5 in config page.
- **FR-005**: System MUST enforce minimum panel dimensions (200px wide x 150px tall) before rendering full panel mode.
- **FR-005A**: System MUST size the panel according to a single user-configured whitespace occupancy percentage interpreted as target area usage, bounded by safety margins, and MUST convert this percentage into adaptive panel geometry based on candidate shape (tall side rails expand vertically, wide bands expand horizontally) while inferring panel aspect ratio from whitespace geometry (preferring rail-like vertical panels for tall side columns) and preserving visual breathing room.
- **FR-005B**: System MUST support adaptive minimum panel thresholds so medium whitespace regions render full panel mode instead of compact mode when safe.
- **FR-005D**: System MUST bias panel placement at least 12px away from nearby content edges so text is not visually crowded.
- **FR-005F**: System MUST support user-selectable side preference (`right` default, `left` optional) and prioritize candidate ranking accordingly when both sides are viable. *(Config UI: see FR-010I.)*
- **FR-005G**: System MUST treat padding as reserved clearance from nearby content, not as a direct reduction of the configured occupancy target, except when the candidate cannot physically fit the requested area.
- **FR-006**: System MUST only render compact fallback mode when a compact rectangle is explicitly verified as clear; otherwise it MUST render hidden.
- **FR-007**: System MUST re-evaluate placement on resize, orientation change, significant DOM mutation (subtree structural changes affecting layout-relevant elements or > 10 layout-affecting attribute mutations within a debounce window), and tab activation.
- **FR-007B**: System MUST re-evaluate placement on significant scroll movement (vertical delta > 200px from last evaluation) and recompute visible panel placement(s) for newly rendered viewport regions.
- **FR-007C**: System MUST re-check the currently held placement on every detection cycle and immediately hide or relocate it if page mutations make that rectangle overlap visible content.
- **FR-007A**: System MUST provide a developer mode that overlays all detected whitespace candidates with visual boundaries and dimensions.
- **FR-008**: System MUST rank and render assistive cards using page context, user-enabled content tiles, and daypart-aware source rotation.
- **FR-008A**: System MUST expose an internal extension content API service (message-based) that queues content requests and serves local content, remote endpoint content, or API-backed content based on user preference.
- **FR-008B**: System MUST support built-in API-backed content types for weather, latest news, joke of the day, inspirational quote, photo of the day, market price, history/fun fact, and ads-feed placeholders, while still supporting calendar, reminder, image, Reddit, Google News, X news, and remote URL cards.
- **FR-009**: System MUST support fallback card strategy when recommendation confidence is low, provider is unavailable, or required API credentials/feeds are missing.
- **FR-009A**: System MUST delay showing the visible panel shell until content is available for the selected card, rather than flashing an empty box.
- **FR-010**: System MUST allow user preferences for enable/disable, site allowlist/blocklist, single percentage-based panel occupancy, percentage-based outside padding, and user-selectable maximum panel count. *(Placement and behavioral preferences only; content-source preferences are defined in FR-010A.)*
- **FR-010A**: System MUST provide content-source controls in the configuration page, including local/remote/hybrid content source selection, tile-based content-type preferences, fallback content type, optional remote endpoint URL, and API-account placeholder inputs for supported sources. *(Content and sourcing preferences only; placement preferences are defined in FR-010.)*
- **FR-010B**: System MUST provide multiple low-stress themes including a website-matched mode and allow users to switch theme from configuration.
- **FR-010C**: Config UI MUST be popup-safe and responsive for widths from 480px to 560px (default 540px) without horizontal clipping, truncation overlap, or layout breakage.
- **FR-010D**: Config UI MUST group controls into purposeful sections with inline helper text for advanced settings (placement, sourcing, appearance, site/dev).
- **FR-010E**: Config UI MUST maintain vertical usability through internal scrolling and persistent save affordance in constrained popup heights.
- **FR-010F**: Panel occupancy in config MUST use direct manipulation inside the preview surface rather than detached text or slider-only controls.
- **FR-010G**: Config UI MUST provide interactive preview controls with one blue handle for panel occupancy and one green handle for whitespace envelope sizing.
- **FR-010H**: Config UI MUST provide tile-based multi-select content type controls covering calendar, reminder, image, Reddit, Google News, X news, weather, latest news, joke, quote, photo of the day, market, history, ads, and remote URL rather than single-select dropdown.
- **FR-010I**: Config UI MUST provide tile-based side preference selection *(implements UI for FR-005F)* and footer close/save actions inside popup surface.
- **FR-010J**: Config UI MUST display explicit outside-padding metrics (per-side horizontal and vertical) in both pixels and percentages derived from the chosen whitespace envelope and occupancy settings.
- **FR-010K**: Visual-comfort theme selection MUST render each option as a full-tile preview background instead of a dot-only indicator.
- **FR-010L**: Config UI MUST expose current-site preset controls so users can save the current safe panel placement for the active host/path and clear that override later.
- **FR-010M**: System MUST allow the injected panel itself to be manually resized by the user and MUST persist the resulting size as a page-specific local override.
- **FR-010N**: Manual panel resize UI MUST expose compact resize dots at the top-right and bottom-right corners of the panel, allowing safe vertical resizing from either edge.
- **FR-010O**: Config UI MUST use footer-based dismissal (`Save` and `Close`) and MUST NOT rely on a header cross-button for the primary close flow.
- **FR-011**: System MUST minimize captured data by sending only required context fields to provider APIs.
- **FR-012**: System MUST show an in-panel indicator when external data is used to generate recommendations.
- **FR-013**: System MUST degrade gracefully on unsupported/blocked pages without console error spam.
- **FR-014**: System MUST keep panel interactions keyboard-accessible and screen-reader navigable.
- **FR-014A**: System MUST respect `prefers-reduced-motion` by disabling or reducing all panel transitions, animations, and card rotation effects when the user's OS or browser indicates a preference for reduced motion.
- **FR-015**: System MUST support at least one local-only widget that does not require network calls.
- **FR-016**: System MUST maintain cleanup for injected nodes on unload/navigation and prevent panel-host accumulation across detection cycles.
- **FR-017**: Panel visuals MUST avoid artificial cards/chrome by using page-native background and no forced border styling in matched theme mode.
- **FR-017A**: In `matched` theme mode, system MUST sample rendered background color near panel placement (excluding extension-injected nodes) and apply adaptive text contrast tokens.
- **FR-018**: Extension action icon click MUST open config inline and MUST NOT toggle enable/disable state by itself.
- **FR-018A**: Config surface MUST provide an explicit top-level enable/disable control so users can toggle extension state from configuration.
- **FR-019**: Config surface opened from action icon MUST render inline as action popup (anchored to icon), not as detached window.
- **FR-020**: System MUST support built-in per-domain placement presets and user-saved per-domain placement presets that can bypass whitespace detection when the preset rectangle still passes the no-overlap safety check.
- **FR-020A**: System MUST persist page-specific user resize overrides in local storage keyed by exact page URL without hash and apply them only when the resized rectangle still passes the no-overlap safety check.
- **FR-021**: System MUST inject panel using CSP-compatible techniques (inline styles via Shadow DOM, no external stylesheet injection on the host page) and degrade gracefully on pages with restrictive Content Security Policies.
- **FR-022**: System MUST support RTL page layouts by detecting document direction and adjusting candidate ranking so whitespace on the logical trailing side (typically left in RTL) is evaluated correctly.
- **FR-023**: System MUST account for browser zoom levels between 80% and 150% when computing candidate geometry, adjusting bounding rectangles by the effective device pixel ratio.

#### Ad Integration & Browser AI Context (Phase 7)

- **FR-024**: System MUST render ad creatives (headline, body, optional image, click-through URL, advertiser attribution) from a configurable JSON endpoint within the panel Shadow DOM, using native rendering without iframes or injected ad scripts.
- **FR-025**: System MUST extract page context for ad targeting using a 3-tier browser AI fallback chain: Chrome Prompt API (tier 1, confidence 0.9) → Chrome Summarizer API (tier 2, confidence 0.6) → heuristic context-extractor (tier 3, confidence 0.3). Only keywords (max 5) and a one-sentence topic summary leave the browser in ad requests.
- **FR-026**: System MUST display multiple ads (1-5) in an auto-rotating carousel with configurable interval (5/8/10/15/20 seconds), left/right arrow navigation, dot indicators, and pause on hover/interaction with auto-resume after 15 seconds idle.
- **FR-027**: System MUST support a configurable ad endpoint URL with built-in mock ads as fallback when the endpoint is empty, unreachable, or returns invalid data. Ad fetch timeout is 2500ms.
- **FR-028**: System MUST adapt ad layout based on panel dimensions: tall panels (height > 2x width) stack image above text, wide panels (width > 2x height) show image left and text right, small panels (area < 40000px or width < 240px) hide image and show text only.
- **FR-029**: System MUST fire impression tracking pixel URL (if provided) when an ad is rendered, and open the ad click URL in a new tab on user click.
- **FR-030**: System MUST respect `prefers-reduced-motion` for carousel transitions, using instant slide switching instead of crossfade animation when the user preference indicates reduced motion.

### Key Entities *(include if feature involves data)*

- **ViewportSnapshot**: Captures viewport size, scroll state, zoom estimate, and candidate empty rectangles at a point in time.
- **WhitespaceCandidate**: Represents a computed empty rectangle with score attributes (area, stability, overlap risk, edge affinity).
- **PlacementDecision**: Final selected mode and coordinates (`panel`, `compact`, `hidden`) with reason codes.
- **PanelPlacement**: Document-anchored panel placement (`id`, mode, geometry) for current render cycle with configurable max-count policy (1-5).
- **PageContext**: Sanitized page metadata used for card ranking (URL class, title tokens, query tokens, heading snippets).
- **AssistContentCard**: Renderable unit in panel (content type, title, body, source metadata, optional CTA, relevance score, expiry).
- **ApiAccountSettings**: User-managed placeholder credentials and source settings for supported API-backed content (weather location, OpenWeather key, News API key/country, API Ninjas key, NASA key, market asset/currency).
- **UserPreference**: Persisted per-user settings including site rules, panel/whitespace size envelope, fallback mode, and privacy toggles.
- **ThemePreset**: Visual preset tokens for low-stress backgrounds (`matched`, `mist`, `warm`, `sage`, `cloud`).
- **BackgroundSample**: Sampled background color candidates near panel coordinates used to compute matched theme tokens.
- **SidePreference**: User-selected horizontal placement bias (`right`, `left`) used during candidate ranking.
- **PanelOccupancyPreference**: User-selected target percentage of whitespace area that the panel should occupy; placement engine maps this to actual width/height based on candidate shape.
- **ContentRequestPayload**: Internal API payload sent from content script to service worker with URL, query hints, and sourcing preference.
- **ContentResponsePayload**: Queued API response containing selected assist card and source metadata.
- **ProviderRequestLog**: Non-PII telemetry of request timing/status used for performance and reliability monitoring.
- **ConfigSurfaceState**: Runtime UI state for config rendering constraints and live sizing-preview metrics (viewport width class, scrollable sections, save status feedback, outside-padding readouts).
- **DomainPlacementPreset**: Persisted per-host/path viewport-relative placement rectangle used to reuse known-safe layouts before running whitespace detection.
- **PagePanelOverride**: Persisted per-page local size override used to restore a user-resized panel size on subsequent loads of the exact same page URL (excluding hash).
- **AdCreative**: Ad unit with id, headline (max 90 chars), body (max 180 chars), optional image URL, click URL, advertiser name, ad size, and optional impression tracking URL.
- **AdCarouselState**: Runtime carousel state tracking active ad index, pause state, and rotation interval.
- **PageAdContext**: Browser AI-extracted page context containing keywords (max 5), topic summary, URL classification, confidence score, and extraction tier.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On pages with at least 320px horizontal whitespace, panel mode is selected correctly in at least 90% of evaluated sessions.
- **SC-002**: Panel injection must not increase CLS by more than 0.01 on median tested pages.
- **SC-003**: Placement decision latency (from layout-stable signal to render) is less than 150ms p95 on target hardware.
- **SC-004**: User-visible overlap incidents with host interactive controls occur in less than 2% of sessions.
- **SC-005**: At least 80% of provider request failures are recovered by local fallback within 500ms.
- **SC-006**: *(Deferred to post-MVP)* At least 85% of beta users report panel relevance or usefulness as neutral-or-better in feedback prompt. Feedback collection mechanism is not in scope for initial implementation; metric will be measured via a separate lightweight survey or in-extension prompt added after core features stabilize.
- **SC-007**: In popup-based usability checks, config surface renders with zero horizontal overflow incidents across tested widths (480px, 540px, 560px).
- **SC-008**: In matched-theme checks on representative sites, rendered panel background color differs from locally sampled page background by less than CIEDE2000 deltaE 5.0 in at least 90% of captures.
- **SC-009**: On tall sidebar-style whitespace rails (for example, social/news layouts), the panel renders in full panel mode rather than compact mode in at least 85% of evaluated sessions.
- **SC-010**: On dense application pages with no verified safe whitespace, the extension renders hidden instead of overlapping content in at least 98% of evaluated sessions.
- **SC-011**: On pages with saved per-domain presets or per-page resize overrides, the extension restores the saved geometry without falling back to a full whitespace scan in at least 90% of cases where the saved rectangle is still safe.
