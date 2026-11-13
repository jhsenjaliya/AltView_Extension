# Google Search layout — implementation plan
Status: Tools-row section dropdowns, conservative recognition, and AI/related-search separation implemented; rendered Chrome and live verification remain blocked. Updated November 3, 2026.
Planning baseline: reviewed MyView Google Search Layout Proposal, draft 1.0, and the subsequent review.
This plan is a delivery and verification record, not a claim of universal Google compatibility.

## 1. Scope and invariants
- Preserve unknown modules in the native results flow. Never infer that an unrecognized module is disposable.
- At most two content columns: AI + results, or results + an auxiliary column when no usable AI exists.
- A usable AI answer includes visible answer content; an empty loader, error or unavailable notice does not qualify. A readable collapsed answer may qualify.
- Move complete native modules, preserving original links, metadata, event handlers and relative card order.
- A module has one active location. Disabling the view restores exact source positions and styles; native deletion must not resurrect stale content.
- Dedicated Images, Videos, News, Shopping, Web and AI Mode routes retain their specialist layouts.
- Unsupported direction, locale, ambiguous recognition or unsafe width preserves native presentation.
- Generic wrapper classes no longer trigger no-AI extraction. The supported destinations below are implemented; advanced capacity rules and interaction-stable late AI remain future phases.

## 2. Terms and decision order
Results column: native web results and unextracted modules, opposite AI when AI exists.
Auxiliary column: optional second column only when AI is absent.
Section dropdown: non-modal panel opened below a labelled control at the right of Google’s Tools row. The persisted `edge` setting now selects this presentation, preserving existing preferences.
Pin: keep a panel open for the current page/search. Remember: save a module-type placement for future Google searches; advanced AI-state-specific overrides follow later.
Original Google view: bypass all MyView presentation changes without deleting saved settings.
Decision order: explicit user choice, explicit task intent, supported recognition, available space, recommended default.
“Right when available” never creates a third column.

## 3. Delivery phases

### Phase 1 — complete first usable increment in this change
- Replace the inline collapsed Videos wrapper with an accessible edge panel containing the original video module.
- Share popup timing, pinning, dismissal, viewport positioning and cleanup between Questions and Videos.
- Add persistent supported controls: Questions edge/native, Videos edge/native, source-card visibility, result density.
- Use 250 ms hover opening and 1,000 ms hover-out closing as provisional defaults. Click and keyboard activation are immediate.
- Keep a pinned or focused panel open; native media playback pins it. Opening a second panel requires an explicit action if the first is pinned.
- Cover video-only pages, AI-present pages, existing fallback pages, late module insertion, re-entry, native handlers and exact restoration.
- Exclude specialist search routes and fail conservatively on RTL pages until that layout is validated.
- Preserve explicit video requests in the native results flow.
- Deliver deterministic tests, a candidate-query catalogue and an opt-in live extension test.

### Phase 2 — conservative module placement and available-space decisions
- [x] Replace broad .ULSxyf-based fallback relocation with explicit heading/structure recognition. Unknown modules stay native. Recognition remains provisional until live markup is observed.
- [x] Keep forums, images, news, maps, shopping and native task interfaces in results by default; add extraction only for tested types.
- [x] Related searches use an edge widget by default. The optional right-column placement requires no usable AI, an unoccupied visible right column, at least 1,100 px viewport width and 360 px available beside the native results after a 36 px gutter and 24 px outer margin. It does not resize native results. Existing context cards and hidden containers are preserved.
- Allow supplementary Videos in an auxiliary column only when measured readable widths and a viewport-height budget permit it; otherwise use the edge panel.
- [x] Use 1,100 px as the two-column viewport minimum (652 px results + 36 px gutter + 360 px auxiliary + outer margins). AI stays native below that width. Edge-only changes remain possible from 1,000 px. Native layout is retained below 1,000 px. More advanced per-column measurement remains deferred.
- Specify an anchor for standalone native knowledge cards; do not pretend they have an existing position within web results.
- Add measured width/overflow and existing-right-card fixtures before enabling automatic auxiliary placement.

### Phase 3 — initial load, late AI and recognition resilience
- Establish an initial automatic-placement window; initial candidate: 2 seconds after the usable results view appears, ending earlier on interaction.
- After scrolling, clicking or focusing, offer Open AI Overview for a late answer rather than introducing extension-driven column movement.
- Handle removed/replaced modules, new queries, Back/Forward cache and preference changes without stale content or duplicate panels.
- Validate placement invariants. A selector miss can mean “module absent”; it is not automatically an error.
- Capture representative current Google markup and compare rendered native/extension pages. Keep unsupported module/locale combinations native.

### Phase 4 — customization and international support
- Add advanced per-type AI-present / AI-absent overrides after both destinations are supported.
- Distinguish AI-only placement from the full Original Google recovery action.
- Define page-local pins and explicitly remembered preferences; no silent frequency-driven changes.
- Use page direction for logical defaults, preserving explicit physical side choices.
- Add tested localized labels/structural signals and RTL fixtures; do not infer UI language from the search query or IP address.
- Maps/shopping moves, sponsored hiding, Sources panels and right-column tabs remain deferred controls until their behavior is implemented.

### Phase 5 — comparison against native Google
- Start with a small formative study to find usability problems; do not treat it as proof of a small performance advantage.
- Predefine task-completion and timing criteria, then size a comparative study from pilot variability and the desired detectable difference.
- Measure successful tasks, source and module findability, time, accidental popups, unexpected movement, and recovery use.
- Optional MyView usage metrics stay on-device with no automatic upload. A later explicit export is a separate user action.
- Review low usage alongside discoverability; do not equate hidden content being unused with it being unhelpful.

## 4. Verification layers
1. Policy/unit tests: supported routes, placement choices, settings validation and migration, timing, focus, pinning, one-panel behavior, media and cleanup.
2. DOM integration tests: preserve identity/URLs/handlers, late modules, unknown content, no-AI/video-only cases, native restoration, no duplicate extraction.
3. Rendered extension fixtures: real Chrome with the built extension, screenshots, bounds/overlap checks, keyboard and storage changes.
4. Live Google smoke tests: candidate searches, actual module-presence checks, screenshots and report. Presence varies; absent/blocked cases are not passing coverage.
5. Manual usability comparison: matched tasks across native Google and MyView, with order varied to limit learning effects.

## 5. Live-query rules
The companion query catalogue lists candidate searches, not promises. Record locale, viewport, consent/challenge state, query and observed modules.
- “Candidate”: plausible query not observed in a live browser.
- “Observed”: the native section was found in the live run.
- “Extension verified”: the observed native section also passed the extension interaction/restoration checks.
- “Not observed”: query loaded but the expected section was not detected; no claim of coverage.
- “Blocked”: browser startup, consent, challenge or network prevented verification.
A Web-filter query (udm=14) removes rich features and is not a valid substitute for a no-AI page containing Videos, PAA or related searches.
Reddit links alone do not establish that the Discussions and forums module appeared.
Delayed AI, failures, removed modules and ambiguous markup are tested with deterministic fixtures rather than forced live queries.

## 6. Run commands
From extension/ with the installed Node tools on PATH:
- node scripts/build.mjs
- ./node_modules/.bin/vitest run tests/unit tests/integration tests/contract
- node node_modules/typescript/lib/tsc.js --noEmit -p tsconfig.json
- ./node_modules/.bin/playwright test tests/e2e/google-ai-overview.spec.ts
- MYVIEW_LIVE_GOOGLE=1 ./node_modules/.bin/playwright test --config=playwright.live.config.ts
Live tests are opt-in, isolated from regular CI, and must report absent/blocked sections explicitly.

## 7. Session verification record
- Browser preflight: Chromium launch failed with macOS MachPortRendezvousServer Permission denied.
- Direct Google result retrieval through the search tool also failed for the first three probes.
- Consequently, all newly listed live searches remain candidates until a browser run observes their sections.
- Implementation, automated-test totals and completion checkboxes are recorded below.

## 8. Implementation map and acceptance gates

| Step | Main files | Dependency | Acceptance gate |
| --- | --- | --- | --- |
| P1.1 Shared edge behavior | google-edge-panel.ts, google-edge-panel.test.ts | None | One open panel; hover delays, explicit pin, focus, Escape, viewport bounds and destroyed timers |
| P1.2 Native module integration | google-search-adapter.ts, site-adapters.test.ts | P1.1 | No inline Videos fold; preserve native identity, metadata, links, event handlers and order; exact restoration |
| P1.3 Supported preferences | shared types/constants/storage, site-preferences.ts, options.ts, both settings HTML files | P1.2 | Existing installs migrate safely; both settings surfaces persist choices; open Google tabs update |
| P1.4 Browser regression and live discovery | google-ai-overview.spec.ts, tests/live/google-search.spec.ts, query JSON | P1.2–3 | Fixtures render correctly; live cases require observed native modules and restoration evidence |
| P2.1 Conservative module classifier | Replace findCustomAnswerBlocks with explicit supported recognition | P1 plus current-page evidence | Unknown/mixed blocks remain native; ordinary result headings never qualify as modules |
| P2.2 Auxiliary placement | Pure placement policy plus geometry measurement in adapter | P2.1 | No third column; preserve existing context cards; safe fallback for insufficient capacity |
| P3.1 Stable loading lifecycle | Adapter state and page/interaction observers | P2 | Initial-window behavior tested; no extension-driven layout switch after interaction |
| P3.2 Recovery lifecycle | Adapter registry, observers and restoration ledger | P3.1 | Route changes, back/forward, module replacement and broken recognition recover without duplicates |
| P4.1 Advanced configuration | Storage, settings, policy | Implemented destinations from P2–3 | Only working destinations exposed; page pins distinct from remembered module preferences |
| P4.2 Locale expansion | Recognizer labels/structure, direction policy, locale fixtures | Fresh localized evidence | Tested locales supported; uncertain combinations stay native |
| P5 Comparison | Task protocol and optional local measurement | Browser release gates passed | Prespecified task criteria evaluated against native Google; no unsupported superiority claim |

Paths in this table are relative to extension/src/ or extension/tests/ as applicable. Tests run directly against production adapter/helper code; the live suite loads dist/ as an unpacked extension. No new runtime dependency is introduced.

### Proposed behavior versus delivered behavior

| Content | With usable AI | Without usable AI | Delivery status |
| --- | --- | --- | --- |
| AI Overview | Selected side, default left | No empty AI column | Existing behavior retained; late-load stability still P3 |
| Web results and unknown sections | Results column opposite AI | Native results flow | Conservative fallback classifier implemented |
| People also ask | Tools-row dropdown or native setting | Same setting; no dedicated content column needed | Shared toolbar implemented for recognized native modules |
| Supplementary Videos | Tools-row dropdown or native setting | Same dropdown by default; auxiliary placement only after capacity policy | Toolbar/native implemented; auxiliary option deferred |
| Explicit video requests | Native results | Native results | P1 provisional English intent heuristic; dedicated Videos tab always native |
| Related searches | Separate Tools-row dropdown by default | Same dropdown by default | Toolbar / native / right-when-available settings implemented; right option applies only without AI |
| Discussions, images, news, maps, shopping | Native results position | Native results position | Generic wrapper-based relocation removed |
| AI source cards | Hidden by default; native setting available; inline citations retained | Not applicable | P1 preference implemented; rendered live verification outstanding |
| Specialist tabs / RTL / narrow windows | Native fallback | Native fallback | P1 route and safety guards; locale expansion deferred |

### Regression coverage

| Risk | Deterministic verification | Live/manual verification |
| --- | --- | --- |
| Accidental hover, gap crossing, closing while engaged | Fake-clock open/close/re-entry, focus, pin, native media, Escape tests | Real mouse, keyboard, native controls and iframe playback |
| Moving the wrong section | Ordinary Videos article and mixed organic wrapper remain native | Before/after module screenshots, inspect headings and native ownership |
| Content loss or stale content | Native handler/identity/link/order checks; exact restoration; removed Questions/Videos not resurrected | Disable extension and compare original positions and links |
| Late insertion/repeated settings | Late Videos/source fixtures, repeated native/edge changes, no duplicate hosts | Observe streaming Google page and settings changes |
| Unsafe layout | Boundary/RTL/specialist-route tests; popup positioning code | Bounds and overlap at wide/narrow widths and zoom; RTL smoke cases |
| No-AI false coverage | Video-only and fallback DOM fixtures | Actually observed no-AI All page with rich modules; Web tab is a separate case |
| Google markup changes | Recognition guards plus unknown/mixed fixtures | Not-observed reports require screenshot review; do not silently count them as passing |
| Persistence/migration | Supported values, invalid imports, round-trip storage, both settings surfaces | Reload browser and check saved settings |

### Release gates

P1 is implemented but remains **awaiting rendered Chrome and live-page verification**. A green DOM test suite does not satisfy that gate. Broader automatic module extraction must not be described as universally safe while live recognition and late-AI behavior remain unvalidated. Keep the existing native/extension disable controls available throughout rollout. Do not claim “bug free in every scenario”; maintain a supported-scenario matrix and attach evidence to each release.

## 9. First increment verification record (historical)

- [x] Shared Questions/Videos edge-panel implementation; native Videos cards replace the old inline fold.
- [x] 250 ms opening, 1,000 ms closing, gap re-entry, click pinning, focus/Escape behavior and cleanup.
- [x] Native module identity, link URLs, metadata and event handlers retained.
- [x] Removed native Questions/Videos do not reappear during restoration; empty panels are removed.
- [x] Mixed organic wrappers and ordinary articles named Videos are excluded from video extraction.
- [x] Supported settings in both configuration surfaces, storage validation/migration and repeated preference changes.
- [x] Specialist-route, RTL and narrow-window native fallback regression coverage.
- [x] Built unpacked extension in extension/dist/.
- [x] Candidate catalogue: 37 searches, machine-readable JSON and opt-in extension smoke tests.
- [x] Unit, integration and contract suites: **298 tests passed across 25 files**.
- [x] TypeScript check and git diff whitespace check passed.
- [x] Live-suite opt-out verified: **37 skipped**, with no Google browser session started. These are not 37 passing live tests.
- [ ] Rendered extension fixture: attempted, but Chromium aborted during launch before the test could execute (SIGABRT). Earlier preflight also reported macOS MachPortRendezvousServer Permission denied.
- [ ] Live Google module observations: none newly verified; candidates remain unverified.
- [ ] At this checkpoint, phases 2–5 remained outstanding. The current phase-2 and related-widget work is recorded below.

The latest rendered test attempted was “hides the separate AI source list and opens native videos from the edge panel”. Its startup failure is infrastructure evidence, not a product test pass or a confirmed product failure. Do not report screenshots or live behavior as checked.

Gortex post-edit change detection could not run because its graph remained stale. Guarded edits committed to disk; local TypeScript, DOM regression tests and build checks completed independently. No universal-compatibility claim follows from those checks.

Remaining behavioral limits are explicit: English module headings and a provisional English video-intent heuristic; unsupported RTL layouts stay native; iframe video playback still needs a manual browser check; advanced auxiliary capacity and late-AI column takeover remain phase-2/3 work. This increment starts the reviewed proposal and supplies its verification tools; it does not implement every proposed placement option.

## 10. Previous increment — conservative placement and the related-search report

Completed November 3, 2026. The original implementation/test increment was completed before evaluating the follow-up report about AI appearing on the right with related searches above it.

### Reproduction and findings

Deterministic tests reproduced three failure paths:

1. A dedicated AI container inside `#rso` was ignored, allowing related searches to become the no-AI fallback.
2. A native AI answer already inside `#rhs` was ignored because the whole native right column was excluded from recognition.
3. Related searches sharing an AI layout wrapper remained above the AI answer when that wrapper was placed.

These are confirmed code/fixture failures, not a verified diagnosis of the user's current live page. Chromium could not start, so that live comparison remains outstanding.

### Implemented decisions

- Strong AI IDs, explicit component markers and native answer structure work in results and the native right column. Ordinary web-result containers remain excluded; weak class/text heuristics retain stricter location guards.
- The selected AI side remains authoritative, defaulting to left. Saved right-side preferences are retained.
- People also search for / Related searches use a separate **Related** edge widget by default with or without AI. It shares Questions/Videos timing, pinning, keyboard behavior, viewport positioning and restoration.
- Related searches are extracted from a shared AI pane before placement. Native module links and handlers are retained.
- Related placement settings are Edge, Native, or Right when available without AI. The right option leaves the module native when AI exists, the right column is occupied/hidden, or capacity is insufficient. It never creates a third column.
- Unknown rich modules, forums, images, shopping and task interfaces no longer move merely because Google uses `.ULSxyf`.
- Mixed module wrappers are preserved. Removed related modules are not resurrected, and empty edge widgets are cleaned up.
- New configuration values validate/migrate on load and persist from both settings surfaces.

### Evidence and verification

| Verification | Result |
| --- | --- |
| Unit, integration and contract suites | **344 passed across 26 files** |
| TypeScript | Passed, including the live Playwright configuration |
| Build | Passed; unpacked extension refreshed in `extension/dist/` |
| Whitespace check | Passed |
| Browser fixture | Added `google-search-ai-related.html` with both AI-side tests and full restoration assertions; not executed in Chrome |
| Live query coverage | 37 candidates; related queries now have automated edge-widget checks |
| Browser retry | Opt-in solar case failed at Chromium launch with SIGABRT, before visiting Google |
| Direct result-page retry | Cats, tie and standing-desk Google result URLs were inaccessible through the web tool |

`playwright.live.config.ts` has no local fixture server and separate report/output directories. It avoids the existing process on port 4173 without terminating it. Live opt-out must skip all queries without starting a browser; opt-in startup failure is an infrastructure failure, never a passing module test.

### Remaining delivery work

- [ ] Rendered Chrome fixture and live Google verification, including current user-page evidence and both saved AI sides.
- [ ] Videos auxiliary-column option and measured vertical capacity, beyond the delivered edge/native choices.
- [ ] Initial-placement window, interaction-stable late AI, Back/Forward recovery and full module replacement coverage.
- [ ] Localized recognition, validated RTL layouts, zoom and expanded native/iframe media checks.
- [ ] Existing native right-column cards during AI placement need a separate preservation review; this change protects occupied context columns for the no-AI auxiliary option.
- [ ] Advanced settings and the comparative usability study from phases 4–5.

To test the built changes manually, reload the unpacked extension from `extension/dist/` and then reload the Google results tab so the previous content script and its DOM changes do not remain active. Use the query catalogue and record actual sections rather than assuming every candidate produces its target section.

## 11. Current presentation — dropdowns on the Tools row

Updated November 3, 2026 from user feedback about the left-side controls.

- People also ask, Videos, Related searches and Any time share one row aligned to the right of Google's native tabs/Tools. Native navigation stays in its original DOM position and order.
- Section controls use small, plain text buttons with downward carets. Existing `edge` preferences map to this row; settings now call the destination “Tools row dropdown”.
- Each panel opens below its own button, aligned to its right edge and constrained to the viewport. Native section contents, links, handlers and metadata are retained.
- Hover opening remains 250 ms and closing remains 1,000 ms. Click pinning, Escape, keyboard access and native-media behavior remain available. Pinned panels remain visible when the navigation scrolls out of view.
- One shared toolbar handles late controls, native header changes, scroll, resize and teardown. Visual and keyboard order agree even when modules arrive in a different order.
- Crowded rows constrain the added controls to horizontal scrolling within spare space. With less than 88 px spare space, or no measurable native navigation on a rendered page, toolbar-bound modules remain native. AI placement and supported right-side extraction work independently of toolbar availability.
- Native restoration removes all added controls, the shared toolbar and its listeners/observers.

Verification: **351 unit/integration/contract tests passed across 27 files**, TypeScript and build checks passed. The new tests cover below-button placement, shared alignment, zero-height native wrappers, late native controls, overflow, keyboard order, pinning while scrolling and no-room fallback. Three rendered Playwright tests were attempted; all failed at Chromium startup with SIGABRT before reaching UI assertions. No rendered screenshot or live Google validation is claimed for this change.

## 12. Tie-query correction — AI boundaries and native fallback

Reported query: `how to tie a tie`, viewport 1657 × 996, with `newwindow=1`. This reproducer is modeled with structural fixtures; the live Google page could not be retrieved by the web tool.

- AI detection now requires answer content rather than an empty title, loading message, error or disclaimer. Exact AI titles and known component markers are used instead of image-caption mentions.
- An Images/result module sharing a wrapper with AI is not promoted into the AI pane. Only the bounded answer component moves; independent modules join the results column when AI is present. Native image nodes, links and event handlers are retained.
- Embedded entity cards retain their context and pictures with results while the answer component is extracted independently.
- No-AI extraction has a separate execution path. It preserves native results widths, grid, spacing, font styles and image placement. Only explicitly supported sections move.
- The optional no-AI related-search fallback uses an independently positioned aside beside the measured native results column. It requires 360 px free space after a 36 px gutter and 24 px outer margin. It does not widen/regrid/recenter the native page. Losing that space restores the module.
- Lack of toolbar space no longer disables AI placement or the supported right-side fallback. Toolbar-bound sections remain native when their controls cannot be shown.
- Root and `dist/` JavaScript bundles are rebuilt and verified byte-for-byte against the ZIP, allowing either existing unpacked-extension location to be reloaded.

Verification: **369 unit/integration/contract tests passed across 28 files**; TypeScript, build and whitespace checks passed. A new rendered fixture covers AI present, missing and unavailable, with image-column bounds and native-style preservation assertions. The rendered present-AI test was attempted and failed at Chromium startup with SIGABRT before reaching assertions. Live rendering therefore remains unverified.

Built content bundle SHA-256: `ec38b845237c277af28dc6b782da409219466fad27b7ad1e6ac4e7e1414dfaa1`.


