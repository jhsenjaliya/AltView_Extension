# Create AltView Implementation Plan

> Steps use checkbox syntax so an executor can track progress task by task.

**Goal** — Let users point to parts of a website, arrange them by hand or with Chrome’s on-device model, preview the result live, and save a view that AltView reapplies on future visits. Give users a separate path to propose a reusable layout to the project.

**Architecture** — A side-panel editor and an in-page picker work with the same catalog of page sections and permissible placements. Manual edits and model suggestions produce a versioned layout profile. Bundled AltView code validates, previews, applies, and restores the profile. It can replay a saved view while the panel is closed and the model is unavailable.

**Tech stack** — Manifest V3, TypeScript and esbuild, Chrome Side Panel and Storage APIs, optional Chrome Prompt API, existing Vitest and Playwright infrastructure.

**Spec** — Sections 1–8 of this document. Section 9 is the implementation sequence.

**Status** — Proposal for review, December 5, 2026. Repository baseline `8ed2992`. Chrome API feasibility is documented by Google. AltView’s side-panel integration, model performance, and live authoring are untested.

## Global constraints

- Keep the current Chrome 120 extension floor. Offer AI assistance only when capability detection succeeds. Chrome documents the extension Prompt API from 138.
- Start with Google Search **All** and keep the shipped host scope for the first release. Treat each saved view as scoped to the exact HTTPS origin and a supported surface.
- Store layout profiles in `chrome.storage.local`. Keep preview state in memory and preserve existing Chrome Sync preferences.
- Package all page-changing behavior in the extension. Layout files contain bounded presentation settings and references to recognized sections. Reject arbitrary JS, CSS, HTML, selectors, conditions, external URLs, and unknown fields as layout inputs.
- Preserve native controls, source links, keyboard and reading order, and the ability to return to the original page. Each document has at most one layout owner.
- Personal use, backup, and contribution are separate user actions. AI is optional for creation and absent from replay.

## 1. What users do

Someone who reads the links first can open the AltView side panel on Google Search and choose **Create AltView** under **Site preferences**. They see the page and a list of sections AltView recognizes: Results, AI Overview, and Related sections. Hovering a row outlines the corresponding section on the page. **Pick on page** lets them do the reverse. Clicking a paragraph inside AI Overview selects the whole overview, including its controls, and highlights exactly what will move.

They can move AI Overview to the right using drag and drop or **Move to → Right of results**, or write, “Put the overview on the right, leave related sections with the results, and use Google’s normal spacing.” If they point to a section before typing, the editor attaches that section as a reference. AltView summarizes the proposed changes as editable rows. Each shows the section, current setting, and proposed setting. For an ambiguous request like “put that on the other side” with no selected section, the editor asks the user to pick a section. For “remove the search box,” it explains that the search box is fixed and retains the draft.

| Step | What the user sees | What changes |
| --- | --- | --- |
| Start | The exact site and page type, plus **Start from current view** or **Start from site defaults** | Open a draft for this tab and document. Existing personal and built-in settings remain in effect until a preview. Starting from site defaults initializes controls to **Keep on page**, **In results**, and **Site spacing**. An untouched default draft previews the native layout without a mutation. |
| Select | One highlight and matching row in the section list. **Select parent section** steps out to a recognized group when there is more than one eligible boundary. | Bind to a semantic block or named group, with a document-local handle. Escape ends picking and restores focus. Fixed or unsupported nodes are labeled with the reason. |
| Arrange | **Move to**, **Spacing**, undo, redo, and an optional **Describe a change** field | Manual edits immediately update the draft. A drop sets a named destination. A model response changes the draft only after **Use suggestion**. Undo and redo use the same history for both paths. |
| Preview | An inline **Previewing on this tab** status, a compact change summary, and **Show original** and **End preview** controls | Applying a preview runs the same deterministic renderer as replay and uses the current document only. After the first explicit **Preview**, manual changes update the live preview. If the available page width is too small, show the native page and explain why. |
| Save | A name, scope such as **www.google.com · All results**, and **Save** or **Save and use** | **Save** adds an inactive revision and restores the prior selected layout. **Save and use** commits the revision and selects it in one local transaction. Require a successful preview of the same draft revision on the current document. |
| Use | **Original**, **AltView default**, and named **My layouts** in Site preferences | Choose one view for the exact scope. Edit opens a new draft revision. **Restore previous version**, **Duplicate**, **Rename**, **Delete**, **Export** and **Import** are available from the saved layout list. |
| Share | **Contribute to AltView**, a package preview, then **Open GitHub** | Build a public contribution package from an allowed subset and show its exact contents. The browser’s GitHub session handles fork, branch, and PR creation. The local view continues working regardless of PR status. |

Opening the standalone options page shows the library and import/export. Creating or previewing a layout requires the side panel beside the intended tab. Site preferences can still browse another domain, but the editor always shows the origin and surface of its bound tab. It never chooses the most recent web tab as a fallback. Switching tabs suspends the editor, restores the prior layout in the preview tab, and preserves the draft. Returning to a matching page rebinds on explicit request and requires a fresh preview. Closing the panel ends picking and preview. An explicit discard removes the draft. A user can reopen and resume an autosaved draft after a browser restart.

Use keyboard-operable lists and destination menus with the same capabilities as drag and drop. Keep focus on the acted-on row and announce a completed move or validation error. Dismiss the overlay while users test native links and controls. Show a minimal wireframe in the side panel from the section list when useful. The actual page is the acceptance preview.

## 2. Chrome’s on-device model

Chrome’s Prompt API exposes Gemini Nano through `LanguageModel`. Google’s official MV3 sample uses the side panel and sets Chrome 138 as its minimum. AltView can keep 120 for manual mode and check the API in the panel. Chrome documents platform, CPU/GPU, disk and initial connectivity requirements. Chrome specifies 22 GB of free space on the Chrome profile volume. The download size varies by model version. Chrome manages the model and may evict it. Once ready, inference can run offline. [Prompt API](https://developer.chrome.com/docs/ai/prompt-api) · [Chrome sample](https://github.com/GoogleChrome/chrome-extensions-samples/tree/main/functional-samples/ai.gemini-on-device) · [Device requirements](https://developer.chrome.com/docs/ai/get-started)

| Capability state | Panel behavior |
| --- | --- |
| API absent or `unavailable` | Keep manual Pick, Move, Preview, Save, and existing profiles available. Show **On-device suggestions unavailable**. |
| `downloadable` or `downloading` | Show **Set up on-device AI**. Call `create({ monitor })` directly from the button gesture with matching text language options and report download progress. Cancel generation/setup locally when possible and let Chrome own its download lifecycle. |
| `available` | Enable **Suggest layout**. Check real availability again on error or reopen. An active request can be canceled and its eventual result is discarded if the draft changed. |

Use an English text session for the first release. Read `availability()` before rendering the action so an awaited request does not consume the gesture used for `create()`. Use `AbortSignal` and destroy the session after the request or on teardown. Use `prompt()` with `responseConstraint` for a small JSON response. Measure context usage where supported and bound the prompt. Process each request with a fresh session and show a spinner or explicit progress status while waiting. [Structured output and cancellation](https://developer.chrome.com/docs/ai/prompt-api#pass-a-json-schema)

### Structured input and output

Send the user’s instruction, an enumerated list of currently selectable sections and allowed values, the chosen section IDs, and current settings. An example input is `selected: ["ai-overview"]`, `sections: ["ai-overview", "results", "related-sections"]`, `overviewPlacement: "left"`, followed by the user’s instruction. Display human labels from the packaged catalog. Keep page text, search queries, URLs, screenshots, form contents, DOM attributes, and child document contents outside the model boundary. Use the same minimal context for any later generic mode, with anonymous block IDs and structural affordances. Free text and document measurements are session-only. Autosave the resulting edits and selected semantic references, with no transcript.

The model can return `{ kind: "suggestion", changes: [...] }` or `{ kind: "needs-input", reason: "pick-section" | "pick-placement" | "unsupported" }`. A change has a known field and an allowed value drawn from that field’s enum. For example:

```json
{
  "kind": "suggestion",
  "changes": [
    { "field": "overviewPlacement", "value": "right" },
    { "field": "relatedPlacement", "value": "results" },
    { "field": "resultSpacing", "value": "site" }
  ]
}
```

Use the schema to constrain output, then independently parse and validate with the capability table. Reject repeated fields, unsupported values, empty suggestions, unknown keys, changes that conflict with a locked user selection, and references from a different draft or document. Turn validated enums into the diff text locally. The envelope carries the editor session ID, context generation, and draft revision outside the model result. For a bad response, keep the edit history and offer manual controls or **Try again**. The model has zero tools, permissions, and page mutation capabilities.

## 3. Page picker and rearrangement tools

| Tool or technique | What it offers | Proposed use |
| --- | --- | --- |
| **Agentation Layout Mode** | Hover outlines, element and group selection, section rearrangement, and structured placement annotations. The documented integration is a React component with optional MCP sync. | Use its interaction pattern. AltView’s editor sends a section ID and named destination to its own runtime. The extension currently bundles plain TypeScript, and consumer replay has a different job from supplying coordinates and code context to a developer. [Layout Mode](https://www.agentation.com/blog/layout-mode) · [Installation](https://www.agentation.com/install) |
| **AltView adapter with a light overlay** | Already knows some site-specific boundaries and can justify whether a section can move. Pointer hit testing plus a managed outline gives users direct selection. | Preferred for the actual page. Render pointer-free highlights and dedicated handles in an extension-owned isolated overlay. Drag a ghost or handle to a valid drop zone and commit one edit on drop. |
| **Pragmatic Drag and Drop** | Framework-agnostic drag primitives with a separate accessibility recipe. | Candidate if the side-panel ordering interactions outgrow a small pointer implementation. Evaluate bundle and focus behavior against the same keyboard menus. [Core library](https://github.com/atlassian/pragmatic-drag-and-drop) · [Accessibility](https://atlassian.design/components/pragmatic-drag-and-drop/accessibility-guidelines/) |
| **Moveable and GridStack** | Handle-based transforms and resizing, or managed responsive dashboard grids respectively. | Use as references for interaction. If a later extension-owned canvas needs resized cards, evaluate GridStack there. Pixels or transforms from these tools do not establish safe boundaries or responsive behavior on a third-party page. [Moveable](https://daybrush.com/moveable/) · [GridStack](https://gridstackjs.com/) |
| **GrapesJS** | An HTML/component model and editor canvas for editable templates. | Useful reference for a block hierarchy. Recreating a live page in a template canvas loses native site state and interaction ownership. [Component model](https://grapesjs.com/docs/modules/Components.html) |

### How the page becomes blocks

For Google Search, the trusted adapter exposes a read-only list from its existing detection boundaries. Reuse or extract pure discovery from the adapter. The picker asks for the innermost *registered block* containing the hit node and shows its full boundary. It reads the adapter’s cached base inventory while a preview owns the DOM. Prefer moving a certified native unit over targeting a heading, a result link, or a child of a composite control. Discovery and validation remain separate. The native page supplies behavior and content. The profile supplies presentation choices.

For a new domain, a later version can build a bounded candidate tree from landmarks, heading-led sections, repeated sibling groups and rendered geometry. Use `elementsFromPoint()` and ancestor traversal for a user pick, and treat `display: contents` wrappers according to their rendered children. Rank a region for selection using semantics, uniqueness, visibility, and stable parent/sibling relationships. Present the proposed group and neighboring blocks to the user before accepting it. Skip extension UI, frames, shadow trees, overlays, fixed/sticky areas, and regions that contain forms or other protected controls. Ordinary links may be part of a movable section if their reading and tab order remain coherent.

The current `content-map.ts` provides geometry of occupied space by content type. It does not carry persistent element identity or safe movement boundaries. Use it where a measurement is needed, and build block identity separately. General DOM/CSS and visual grouping can suggest sections. A generic tool cannot infer a site’s JavaScript ownership or guarantee that a node continues to work after moving it. The generic release starts with same-container sibling sections on public HTTPS pages and strict preflight. Treat arbitrary cross-container layout as adapter work.

## 4. Layout format and scope

A layout profile is the durable representation of the generated layout. Use plain JSON with an explicit version and a discriminated settings object. V1 defines the Google shape below. The shipped validator accepts a short name (1–80 characters), one exact canonical HTTPS origin with no port, the registered surface, and all three setting enums. Limit an individual imported document to 16 KiB before parsing. Assign local IDs and storage revision numbers outside the portable object.

```json
{
  "schemaVersion": 1,
  "name": "Links first",
  "scope": {
    "origin": "https://www.google.com",
    "surface": "google-search-all"
  },
  "settings": {
    "kind": "google-search",
    "overviewPlacement": "right",
    "relatedPlacement": "results",
    "resultSpacing": "site"
  }
}
```

| Field | Accepted values | Effect |
| --- | --- | --- |
| `overviewPlacement` | `keep`, `left`, `right` | `keep` leaves the native overview in place. Left/right use the existing adapter boundaries and preflight. |
| `relatedPlacement` | `results`, `side`, `edge` | In results stays native. Side or edge moves the certified Google grouping as a unit when a qualified destination exists. |
| `resultSpacing` | `site`, `compact` | Apply the adapter’s native/compact density within supported results. |

Profiles pin what the editor previews. For this first schema, the personal view uses native source-card visibility and the adapter’s standard width policy. **Start from current view** captures only the three supported dimensions and labels any bundled preferences outside the new editor. In personal mode, suppress automatic native clicks, including the existing Google expansion behavior. Preserve user-initiated interactions. An all-native profile bypasses the adapter and receives a valid no-op preview receipt. If a left/right overview is missing or the width is too narrow, the page remains native for that evaluation and the selection stays saved. Overview arrival can trigger bounded reevaluation. Independent spacing-only and related-section-only requests are supported if their own required containers qualify. Add operation-specific preflight for these paths because the current adapter’s primary flow centers on a recognized overview. If the release cannot certify those paths, expose only the qualified combinations and reject unsupported ones in manual edits, model generation, and import.

Folder and catalog grouping may use `google.com`, but replay requires the exact origin in the profile. `www.google.com`, `google.com`, and `www.google.co.uk` are separate scopes. Reuse the packaged page classifier to check the All surface. Do not store full search URLs or design a user-provided route regex. Paths and query parameters used by a classifier are evaluated locally. The existing settings normalizer strips `www.` and supports subdomains. That behavior is useful for settings lookup and is unsuitable for authorizing a layout.

A later generic schema version adds a finite set of allowed placements, beginning with ordered same-parent siblings. Personal anchors carry constrained structural fingerprints produced by the picker, with no user-provided selector or arbitrary page strings. One durable ID maps to a fingerprint over eligible tag/landmark shape, parent and sibling signatures and allowed structural attributes. Exact path matching is explicit and must use a reviewed page type or a user-reviewed public route scope with literal segments and no private IDs. The default is a single approved page scope. Use exact origin, route, structural guards and uniqueness to re-resolve on each visit. Screen coordinates are for the interaction only. When anchors are ambiguous, leave the page native and offer **Rebind section** with a fresh preview. Add responsive slots or density choices only as packaged capabilities with tests. Retain personal fingerprints for backup. Contributions use only reviewed public identifiers. For example, on a public documentation page, a user picks the **Examples** section and moves it ahead of **Reference**. The preview checks that both are distinct siblings in the same content container. On a return visit, AltView verifies both roles and their common container before replay. If a redesign makes Examples ambiguous, the original order stays visible until the user rebinds it.

## 5. Replay, live preview, and restoration

The repository already hosts `extension/config.html` as both options and side-panel UI. `options.ts` tracks the active tab for settings, with a latest-HTTP-tab fallback. The editor gets its own strict binding. `ContentRuntime` handles tab messages, preference changes and SPA reevaluation, owns one `SiteAdapterRegistry` selection at a time, and has page lifecycle hooks for BFCache. The registry includes Google and VedaPath adapters. The shipping manifest and build currently inject on Google hosts, with local hosts added for test builds. The inventory comes from runtime capability and permission checks. [Settings entry point](../../../extension/config.html) · [Content runtime](../../../extension/src/content/index.ts) · [Google adapter](../../../extension/src/content/adapters/google-search-adapter.ts) · [Transaction ledger](../../../extension/src/content/adapters/transaction-ledger.ts)

```text
Side panel + picker → draft → validated profile → preview or save
                                                ↓
Local selected revision → match scope → discover → validate base
                                      → apply → validate rendered result → monitor
                                               ↘ restore and report on failure
```

- **Binding.** Use the panel sender’s document ID and Chrome’s extension contexts to confirm `SIDE_PANEL` and determine the owning window. Require a top-frame handshake from the active tab in that window. Bind `tabId`, `documentId`, exact origin, surface, a generated edit session ID and a content-runtime route epoch. The worker verifies the Chrome sender metadata on content-originated messages. Use typed, internal messages and `tabs.connect()` targeted to the verified document where supported. Validate each request’s binding and revision. Check the current route again before applying. A different query or a same-document tab navigation changes the epoch even if the surface name is unchanged. If a receive endpoint is missing or an options tab is open, disable live editing and show the recovery action. Never fall back to a prior tab. [Chrome runtime contexts](https://developer.chrome.com/docs/extensions/reference/api/runtime#method-getContexts) · [Chrome tab messaging](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-connect)
- **Ownership and precedence.** Global or site off blocks preview and replay. Otherwise a valid preview takes temporary precedence over the stored selection. The stored selection is **Original**, a saved personal revision for the exact scope, or **AltView default**. **Start from site defaults** initializes a draft without changing that selection. Choosing Original while editing ends preview and selects the native view. A subsequent explicit Preview can start a fresh trial from Original. For a preview, restore the prior owner before applying the draft. For a user profile that cannot apply, preserve native behavior and report the reason instead of silently substituting AltView default. Reuse the active Google adapter with profile-specific effective settings without writing its global Sync settings. On edit exit, restore or re-evaluate the previously selected profile from the native base. No double application.
- **Transactions.** Extract read-only selection boundaries. Reuse `TransactionLedger` for ownership-aware property changes and native node relocation when the adapter authorizes it. The preview and replay share the exact validator and applicator. Check connected, unique, complete regions, interaction state, allowed destinations, available width and protected boundaries before writing. After writing, check that changes preserved control reachability, reading/tab order, native links, no unexpected scroll width, overlap or clipping, and local layout invariants. Enforce postconditions using DOM and layout measurements and qualify actual controls in browser tests. Focusable siblings require DOM order consistent with the rendered order or rejection. Use native state-preserving move operations where supported and validated. Reject a move when existing state or native event delegation cannot be preserved.
- **Lifecycle.** Restart evaluation on known lifecycle boundaries and meaningful invalidation, coalescing mutations and resize events. Treat brief loading or a too-narrow viewport as an ineligible evaluation. For live preview with the side panel open, measure actual available *content* width, show its limit, and require a wide-enough live validation before saving a side-by-side profile. Monitor postconditions, cap reevaluations, and latch a hard failure for that document and revision. Restore only changes the ledger owns. A partial restore shows **Reload original page** and stops writes. Respect buffered storage changes and revalidate permission and current revision on BFCache return. A panel port disconnect, navigation, tab switch or master disable restores preview immediately. Use an expiring preview lease as a secondary guard for lost messages. Remove picker handlers and outlines on the same paths. Other tabs can receive a newly saved selection via storage, but never receive a draft preview.
- **Effect boundary.** Supported page scope is an authorization check, independent of whether HTML looks familiar. User selection and model suggestions can only choose allowed capabilities. Exclude browser internals, Chrome Web Store, inaccessible frames, account flows, editing forms, payment and other protected site controls. Use text rendering for user labels and diagnostics. Layout data itself initiates zero browser navigation, requests, or synthetic site interactions. Evaluate behavior under Manifest V3 policy and show reviewers how all logic is packaged. [Manifest V3 code requirements](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements)

### Persistence for newly added sites

Later, declare optional HTTPS host access and the Scripting API. Request only the current exact origin from **Allow AltView on this site**, under a direct user gesture. Chrome optional host permission applies at the origin level, so independently enforce the narrower page scope in the runtime. `activeTab` is useful for a one-time toolbar gesture and cannot provide persistent visits; opening an editor control inside the side panel does not grant it. Store scope and permission intent separately. Register only the packaged generic script for granted origins with an enabled personal layout. Use an explicit script injection for the current tab after grant when necessary, with a per-document guard and without duplicating the static Google script. Reconcile registrations on install/update/startup, permission changes, and selection changes. Unregistering prevents future injection. Signal existing tabs to restore, and have a bounded authority check for missed revocations. When Chrome withholds host access, report **Allow on this site** while retaining any local profile. [Optional permissions](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions) · [activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) · [Dynamic content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts#dynamic-declarative)

## 6. Local persistence, versions, and recovery

Use `chrome.storage.local` in the extension profile. Keep the existing Sync preference record for its current settings. Use a worker-mediated single writer and a single record per scope, keyed by validated origin and packaged surface. A record contains a monotonically increasing generation, layout IDs, a small revision history, recovered drafts, and the active selection. A save-and-select writes the new revision and its selector in one `set` on that scope record. The worker serializes complete read/validate/write operations, including global budget accounting, compares the caller’s generation with the stored one, reads from durable storage after restart, and checks a client-generated commit token to make retry idempotent. On a stale editor conflict, offer **Reload latest** or **Save as copy**. If the write fails, keep the draft in memory, report the failure, and leave the preceding selection in effect.

Set practical starting bounds of 20 layouts per scope, 5 saved revisions per layout, and a 1 MiB budget for all Create AltView records. Measure against real Chrome quota and existing usage, and keep transient content out of records. When growth reaches the bound, preserve active revisions and saved layouts. Offer export, deletion or explicit history trimming to make room. Use the existing global/site enabled settings as gates. In the first release `storage.local` is readable by AltView’s content scripts for replay. Store only presentation data there and have the content runtime read the current scope’s key. A change for another scope does not schedule work. If migrating to trusted-context-only access, move the pre-existing content script local storage consumers first and return only the resolved profile from the worker.

Versions persist across browser restarts and normal updates in the same Chrome profile. Uninstalling AltView, removing the profile, or clearing its extension data can remove them. Provide a downloadable **Back up layouts** JSON containing local profiles and active choices as backup metadata, with a clear notice that it contains website scopes. **Import** validates the file and version, previews names and target origins, resolves name collisions as new copies, and saves all imported layouts as inactive until the user previews and selects them. Any backed-up active choice appears as a label in the import summary. Backups carry no chrome permissions. Unknown future versions surface **Update AltView to open this layout**. Copy before migration, retain prior data on error, and test older versions. [Chrome extension storage](https://developer.chrome.com/docs/extensions/reference/api/storage)

## 7. GitHub contribution

**Contribute to AltView** starts from a saved layout and previews a deterministic public payload. Use a separate exporter that constructs data from a public allowlist. For an approved public site and editor schema, include the chosen public domain, surface, public name, validated settings and schema version. Ask the user to enter the PR explanation on GitHub or explicitly approve independently typed public notes. Never copy the prompt, private origin or route, title, page text, selectors/fingerprints, account identifiers, browser state, screenshots, or diagnostics. Let users rename a layout or remove identifying text before export. In v1 the public domain list contains only qualified Google origins. The output for the example is a validated JSON preset under `extension/layouts/google.com/links-first.json`. These example directories and the format are proposed.

1. Show the exact export and its public destination. Offer **Copy layout JSON** and **Download contribution** after that review. Open only the configured upstream GitHub repository link via **Open GitHub**.
2. In GitHub, sign in, fork the upstream repo, create a branch in the fork, add the JSON at the suggested path, commit, then use **Compare & pull request** against upstream `main`. The user reviews the public diff and creates the draft PR. Supply the title and test notes as text the user can paste. A robust fork and branch handoff is preferable to assuming a compare URL will create a branch or upload a file. [GitHub fork PR flow](https://docs.github.com/en/pull-requests/how-tos/create-pull-requests/creating-a-pull-request-from-a-fork)
3. CI validates the schema, scope, filename, unique preset name for that scope and packaged capability compatibility, then runs fixtures. It accepts profile data only in this contribution path. Maintainers review native controls, wide/narrow behavior, repeat visits, exact scope, and public data. They may request a synthetic fixture and a code-reviewed adapter as a separate change if the request introduces a new site. CI does not need contributor secrets. Review and merge publish a preset through a reviewed extension build. Users keep their own local copy and opt in when choosing the community preset.

For personal layouts on sites outside the public adapter list, offer a local backup. A shareable proposal about a new **public** site can use a separate, explicitly reviewed contribution with safe semantic descriptions only. Its reviewer must define and certify the site adapter before a runnable preset exists. Do not add GitHub OAuth to the first release. If a later integration automates the write, it needs a separate design with narrowly scoped GitHub authorization and a review step for the exact file, repository and branch. Before enabling the GitHub button in a release, verify repository visibility/forking, publish the project license and contribution terms, and add a short contribution template. The origin is configured as `jhsenjaliya/AltView_Extension`. Web and connected GitHub checks could not confirm public access, and the inspected tree has no top-level LICENSE.

## 8. Release acceptance

| Check | Required result |
| --- | --- |
| Manual creation on Chrome with AI unavailable | Pick, move, undo, preview, save, close the panel, reload twice, and see the saved layout. **Original** restores site order and controls. Tests repeat for fresh and legacy preferences. |
| Available and cold Chrome AI | From real Stable Chrome, measure the full side-panel flow with an already downloaded model and an expressly initiated first download on an eligible profile. Also check an unavailable environment, offline warm inference and offline replay. Record build, OS, availability, latency and exact errors. |
| Ambiguity or model failure | Ambiguous and unsupported prompts leave the draft intact. Schema-invalid, duplicate, unsafe, late and canceled outputs cannot mutate the draft or page. Blank and unsupported-page inputs remain usable in manual mode. |
| Live editing and keyboard | Page picking highlights the same block as the keyboard list. Drag and keyboard move create the same edit. Escape, tab or route changes, panel close and bfcache traversal restore or rebind correctly. An old preview cannot save in a new document. |
| Native behavior | Across targeted Google fixtures and real All results, test wide and narrow widths with the panel open and closed, both sides, late or missing AI Overview, alternate Google markup, source links, Related sections, search controls, query changes, Back and AI Mode handoff. Check focus, reading order, no overlap or clipping, and rollback after DOM replacement. Pin realistic fixture assertions and record live coverage separately. |
| Storage and failures | Two editors save simultaneously, a worker restarts during a save retry, persistence fails, history reaches its bound, an import is corrupt or future-versioned, settings are migrated, and permissions disappear. Durable state and app display agree after reopening. Other origins and tabs never receive the draft. |
| Share | Proposed PR JSON imports in CI, contains only reviewed fields, survives fixture replay, and matches the payload preview. Rehearse fork-to-draft-PR against an accessible test repository before launch. Backups stay local by default and imports never auto-activate. |
| Performance | First paint and page scrolling stay comparable to current fixtures with the panel closed. The runtime never calls the model during navigation. Use a bounded scan while editing and measure pointer handling and candidate discovery against a large page fixture. |

Initial AI qualification target on one documented eligible desktop: 30 scripted cases (18 supported, 6 ambiguous, 6 unsupported), at least 17 of 18 supported suggestions with all expected fields and values, at least 11 of 12 ambiguous/unsupported cases handled without a misleading suggestion, and zero invalid responses reaching the renderer. Record warm timing including median and p95, with a provisional p95 target of 5 seconds for these short requests. Investigate slow or low-quality behavior before exposing it by default. If AI misses qualification, release the manual editor with profiles and keep AI behind a development flag. If previews or restore fail qualification, hold the editor feature.

## 9. Implementation sequence

Paths named below are relative to the repository. Proposed new files are explicitly marked. Each task can land independently behind a feature gate if its UI requires later work.

### Task 0 — Prove Chrome capability

**Files** — Temporarily add a developer-only diagnostic to `extension/src/settings/options.ts` and `extension/config.html`, or use a disposable unpacked sample. Record evidence in this plan. Use the existing esbuild Chrome 120 target.

- [ ] On Stable Chrome with a fresh eligible profile, test API detection, `availability({ expectedInputs, expectedOutputs })`, direct-gesture `create()`, progress, typed prompt, JSON schema, cancel and session teardown in the panel. Use a short enum schema with `left`, `right`, and `keep`. Test with a warm model and offline. Confirm the extension itself never sends a request to a model endpoint.
- [ ] Feed the same input to the documented sample and the temporary AltView panel if their behavior differs. Capture the browser, device, initial and warm state, exact outputs, and whether Chrome flagged activation. Verify that the manual entry point can render on a Chrome 120-compatible build without `LanguageModel`.
- [ ] Keep diagnostics outside the shipped feature. Commit the qualification evidence.

### Task 1 — Define profiles and the local store

**Files** — Create `extension/src/shared/layout-profile.ts`, `extension/src/background/layout-store.ts`, `extension/tests/unit/layout-profile.test.ts`, and `extension/tests/unit/layout-store.test.ts`. Extend `extension/src/background/service-worker.ts` with internal request routing, reusing existing storage conventions.

**Interfaces** — `parseLayoutProfile(input: unknown): LayoutProfile | null`, `layoutScopeKey(scope: LayoutScope): string`, and `commitLayout(scope: LayoutScope, command: LayoutCommit): Promise<LayoutCommitResult>`. `LayoutCommit` carries expected generation, client commit token, revision data and selection intent. The result is success with new generation, conflict with current generation, or a typed storage error.

- [ ] Write table-driven tests for the example profile, a trailing dot or deceptive origin suffix, additional keys, invalid values, oversized imports, different regional origins, and future versions. Simulate two edits from generation 4. The first receives generation 5 and the second conflicts. Repeat the first commit token after a worker restart and assert that the stored revision count stays at one. Run the two focused tests with `cd extension && pnpm exec vitest run tests/unit/layout-profile.test.ts tests/unit/layout-store.test.ts`.
- [ ] Implement the exact scope and strict discriminated profile from section 4. Use one per-scope storage write, local revision caps, serialized commit logic and idempotent retries. Add the library read, draft recovery and import/export commands through the same validation path. Keep the runtime disconnected until task 2.
- [ ] Run the focused tests, `pnpm typecheck` and `pnpm test` from the workspace root. Commit profile and storage support.

### Task 2 — Certify deterministic replay on Google

**Files** — Create `extension/src/content/adapters/google-layout-authoring.ts` and `extension/tests/e2e/create-altview-replay.spec.ts`. Modify `extension/src/content/index.ts`, `extension/src/content/adapters/google-search-adapter.ts`, and `extension/src/content/adapters/registry.ts`. Reuse the existing transaction and safety helpers and extend tests only where the new paths diverge.

**Interfaces** — `listAuthorableBlocks(doc: Document): readonly LayoutBlock[]` from read-only discovery. Blocks expose an ID, label, supported values and outline rectangle. `resolveLayoutSelection(scope, preferences, savedSelection, preview): LayoutSelection` yields original, default, or a validated personal profile. Content runtime is the sole consumer applying the selection.

- [ ] Test synthetic local profile replay on load, exact-scope negative cases, stale route revisions, preference gates and restoration. In the wide Search fixture, seed the left/right profile, reload twice, require the native overview root and original controls to move as one unit and assert the result and overview rectangles do not intersect. Assert no duplicate nodes or synthetic native clicks. In the narrow fixture assert native layout and a recoverable width status. Cover missing/late blocks, unchanged AltView default, and adapter isolation.
- [ ] Expose qualified blocks from pure detection, define relative placement mappings using adapter configuration, and enforce one owner. Run storage-triggered replay through `ContentRuntime` with generation checks, exact scope matching, restore and post-validation. Audit `configure()`, `probe()`, and `amend()` paths for implicit mutation before qualification.
- [ ] Run `pnpm typecheck`, `pnpm test`, and `cd extension && ALTVIEW_TEST_BUILD=1 pnpm build && pnpm exec playwright test tests/e2e/create-altview-replay.spec.ts tests/e2e/google-safety.spec.ts tests/e2e/google-ai-mode-handoff.spec.ts`. Run the Chrome live acceptance cases from section 8. Commit replay behind the editor feature gate.

### Task 3 — Ship the manual editor and activation flow

**Files** — Create `extension/src/settings/create-altview.ts`, `extension/src/content/layout-picker.ts`, `extension/src/shared/layout-messages.ts`, and `extension/tests/e2e/create-altview-editor.spec.ts`. Modify `extension/config.html`, `extension/src/settings/options.ts`, `extension/src/settings/site-preferences.ts`, and the existing runtime and worker.

**Interfaces** — The editor port accepts `begin-pick`, `end-pick`, `preview`, `end-preview` and `confirm-preview`, each bound to the current document and route epoch. It emits a block selection, accepted preview revision with status, or a typed invalidation. `confirm-preview` verifies the live receipt before either save action calls `commitLayout`. The worker checks the receipt’s binding, revision and generation, then persists only the original scope. Concurrent navigation invalidates preview and cannot extend where the saved profile applies.

- [ ] Test the full manual flow with a fixture. Start from current view, use keyboard controls to place AI Overview right, edit Related placement, preview, undo, then drag to create the same right-placement change. Save and use, open a second tab and reload. Assert only saved revisions affect other tabs. Test that closing the panel, switching tabs, navigating and entering/leaving BFCache release preview ownership. Test full options mode, duplicate names, previous revision, delete, backup and inactive import.
- [ ] Build the side-panel list and ghost/outline picker. Cap pointer work to one animation frame and compute drop destinations from immutable capabilities. Add connection cleanup, focus restoration, validation errors and preview status. Build the layout library in the existing site settings and connect it to the single-writer store.
- [ ] Run `pnpm typecheck`, `pnpm test` and `pnpm test:e2e`. Manually exercise the actual Chrome side panel in addition to fixture messaging, since extension-page test harnesses may simulate the panel. Commit the manual path.

### Task 4 — Add optional on-device suggestions

**Files** — Create `extension/src/settings/layout-ai.ts` and `extension/tests/unit/layout-ai.test.ts`. Extend `extension/src/settings/create-altview.ts` and `extension/tests/e2e/create-altview-editor.spec.ts`.

**Interfaces** — `getLayoutAiAvailability(): Promise<LayoutAiAvailability>` and `suggestLayout(request: LayoutSuggestionRequest, signal: AbortSignal): Promise<LayoutSuggestionResult>`. The request contains the sanitized layout context and draft revision from section 2. The result is a validated candidate diff, a typed needs-input result, or an error state.

- [ ] Mock every capability state and schema error. Assert that selecting a newer section, changing the draft, navigating or closing the panel drops a previously in-flight response. Send the same action by template, manual control and prompt result and assert equivalent profile settings. Inspect the prompt mock to verify it contains only the fields in section 2.
- [ ] Wire capability detection, opt-in download, constrained output, cancellation and suggestion review to the existing editor. The editor owns the sole path from `Use suggestion` to draft history and preview.
- [ ] Run `pnpm typecheck`, `pnpm test` and `pnpm test:e2e`. Run the real-model acceptance set from section 8 against Stable on an eligible device. Commit the AI path gated on qualification.

### Task 5 — Add the contribution handoff

**Files** — Create `extension/src/shared/layout-contribution.ts`, `extension/tests/unit/layout-contribution.test.ts`, `extension/layouts/google.com/` and `CONTRIBUTING.md`. Extend the saved-layout list, existing build and CI, and update `PRIVACY.md` and `CHROMEWEBSTORE.md` when preparing the feature release.

- [ ] Test canonical public export of the sample. Seed unrelated local metadata with private values, including an account-like layout name and a query string. Assert none appear in the package after public naming and confirmation. Reject private origins, mismatched domain folders and unknown capabilities. Run a preset through fixture replay in CI.
- [ ] Build the reviewed payload, copy/download actions, GitHub handoff and public preset packaging. Document the fork workflow, fixture expectations and licensing terms. Verify a contributor can follow it using an accessible test repository and the final upstream repository is eligible.
- [ ] Run `pnpm test`, `pnpm test:e2e`, `pnpm package` and inspect the packaged manifest and JSON catalog. Commit the contribution feature after the visibility, license and reviewer checks pass.

### Task 6 — Add user-authorized origins

**Files** — Create `extension/src/content/generic-layout-discovery.ts`, `extension/src/content/generic-layout-adapter.ts`, `extension/src/background/layout-host-access.ts`, `extension/tests/fixtures/layout-authoring-generic.html`, and `extension/tests/e2e/create-altview-generic.spec.ts`. Extend the schema, `extension/manifest.json`, and `extension/scripts/build.mjs` for optional host access and the packaged generic script.

- [ ] Test an eligible public fixture shape and several unsafe shapes, including duplicate landmarks, a form inside a candidate, a missing anchor after navigation, framework replacement, a width change, cross-origin navigation and revoked access. Test the same route with dynamic nodes rebuilt between visits. Confirm a generic profile never applies to a similar-looking sibling subdomain.
- [ ] Implement candidate discovery with strict same-parent authorization and structural re-resolution. Wire exact-origin grant, script registration and startup/revocation reconciliation. Use the same editor and storage with an explicit generic schema version. Model suggestions remain bounded to anonymous enrolled blocks.
- [ ] Run `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, and `pnpm package`. Verify real Chrome grants/revocation and safe replay on a small set of public target sites from the pilot, plus native keyboard and link behavior. Commit separately from the Google release and qualify the new permission UX before publishing.

## Review decisions

1. Approve Google Search as the proving ground, with user-authorized origins as the next release. This lets us test the editor and replay architecture on a site with existing boundary detection before relying on generic anchors.
2. Approve personal layout files as declarative, exact-origin profiles and explicit **Save and use** as the activation action. Autosave draft edits so authoring still feels immediate.
3. Approve the GitHub-hosted fork workflow for the first contribution release. Make publishing eligibility depend on an accessible upstream, license and working contributor path.
4. Calibrate the viewport thresholds and whether spacing or related placement can apply independently in task 2. Qualify the model and gesture in task 0. These are the implementation questions that most affect the proposed first release.
