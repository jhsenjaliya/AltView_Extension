# Create AltView Implementation Plan

> Steps use checkbox syntax so an executor can track progress task by task.

**Goal** — Let people edit a website directly on the page, move the live elements they select, describe additions or improvements to those elements, and save the result as a reusable personal view.

**Architecture** — An in-page editor inspects the live DOM and shares a reversible draft across **Rearrange** and **Enhance**. A packaged content runtime applies both manual edits and validated Gemini Nano suggestions. The side panel launches the editor, manages saved layouts, and provides a secure fallback for AI input.

**Tech stack** — Chrome Manifest V3, TypeScript, esbuild, pointer events and DOM layout, Chrome Prompt API, Chrome Storage and Scripting APIs, Vitest and Playwright.

**Spec** — Sections 1–8 define the experience and behavior. Section 9 sequences implementation.

**Status** — Revised proposal, December 5, 2026. It supersedes the side-panel-first, Google-first authoring design. Reddit is the first site for the new editor. The existing Google Search layout remains available. The concept visual is illustrative. Live editing and model feasibility inside the proposed prompt surface still require qualification.

## Global constraints

- The main editor lives on the page. Users can inspect rendered HTML elements and climb to their parent component or group. Available moves depend on the selected element, destination and live page structure.
- Keep Chrome 120 for existing/manual features. Offer AI only when `LanguageModel` and the needed session capabilities are available. Google documents Chrome 138 as the extension Prompt API floor. [Chrome Prompt API](https://developer.chrome.com/docs/ai/prompt-api)
- Keep drafts and layouts on the device. Run suggestions locally. Apply and replay through packaged code with a finite set of typed operations. Accept no generated scripts, markup, stylesheets, raw selectors, network commands or executable imports.
- Save, use, back up and contribute are explicit actions. Preview is reversible. Preserve the original page, links, actions, keyboard access and accessibility semantics.
- Start with the exact origin `https://www.reddit.com` on public desktop community feeds. Exercise a generic picker and operation model on Reddit while qualifying that site’s component boundaries. Additional pages and hosts enter through the same runtime when qualified.

## 1. The end-to-end experience

The user opens Reddit and clicks **Create AltView** from the extension. After Chrome grants access to **www.reddit.com**, a floating editor bar appears on the webpage. The side panel can close. The toolbar has **Rearrange**, **Enhance**, undo/redo, **Show original**, and **Finish**. A page-level status identifies the origin and page type. Draft changes in either mode are visible on the page.

| Moment | What the person does | What AltView does |
| --- | --- | --- |
| Inspect | Hover a post title, image, card, sidebar widget or broader section. Click to select. Use the breadcrumb or arrow keys to step between the leaf and its ancestors. | Draw the exact boundary, show a readable label and HTML tag, and show when the nearest independently movable unit is an ancestor. Highlight eligible destinations only for the selected level. |
| Rearrange | Grab the selected element’s handle and drag through the page. Drop above or below a peer, or into a compatible zone when supported. | Neighboring content makes room as the pointer crosses a destination. A labeled insertion line and placeholder show where the element will land. Escape or an invalid drop restores the previous order. A valid drop records one reversible edit. |
| Enhance | Select a different element or keep the current selection. Describe the desired addition or change in a popover anchored to the element. | Show what page context will be used, ask the local model for a feasible edit, then show the change in place. Explain any missing capability or ask a focused clarification. **Keep change** adds it to the draft, and **Revert** restores the prior draft. |
| Finish | Compare with the original, name the view, check the scope and select **Save and use**. | Commit one version containing both modes’ edits. Exit authoring and keep the saved view applied. A later eligible visit replays it without the editor or model. |
| Manage or share | Open **My layouts** to edit, switch to **Original**, restore a version, back up, or contribute. | Keep personal activation independent of GitHub. Review a public-safe preset separately before opening the contribution workflow. |

The user can go back and forth between modes. For example, they can select a post card and move it up in the current preview, then select a title, step up to the feed, and say, “Add a jump bar here with links to the next few discussion titles.” The model proposes an AltView-owned block above the feed using headings visible on that page. At replay, the block derives links from the current page and skips itself when the source headings cannot be resolved. A one-off post move is portable across visits only if its anchor can be found again safely. For a reusable example, reorder the community sidebar’s widgets or change the position of a verified section.

**Cancel edit** restores the layout the user started from. **Show original** temporarily restores the site’s native layout for comparison, then reapplies the draft when toggled back. Undo/redo works across both modes. The keyboard equivalent of drag uses **Move before**, **Move after**, and any qualified named destinations, with announcements and focus restoration. The editor catches page interaction only while picking or dragging. A user can leave selection mode to test native links and controls while the draft remains visible.

## 2. Rearrange mode

### Selection and destinations

1. The top-frame content script uses hit testing, a bounded DOM walk and the event’s composed path to identify a rendered target. Start with the nearest real element. A breadcrumb such as `main › feed › article › h2` allows selecting its ancestors and shows where the selection stopped. Use appropriate DOM and accessibility semantics and measure the visible box. Collapse layout-transparent wrappers when proposing peers. The UI can show a leaf or an inspect-only boundary even when moving it would break the page.
2. Determine valid destinations from structure, rendered order and ownership. For a selected card, compute before/after positions among compatible siblings. For a selected group, look for validated group peers in the same layout. Future cross-container drops require a packaged zone contract with compatible children, valid markup, a responsive destination, a proven ownership boundary and meaningful tab order. Show a reason when a move is unavailable, such as “The post title is part of this card” with **Select card**.
3. Show lightweight outlines on demand, including scrollable areas just outside the viewport as the user drags. Use a browser-native pointer capture interaction with an overlay, a drag ghost and insertion marks. Dedicate drag handles to the editor so ordinary page content remains usable. The existing geometry inventory can assist overlap checks. It cannot infer framework state or stable origin of a component. [AltView content map](../../../extension/src/content/content-map.ts)

### How the page shuffles

- Treat every drag as a disposable preview transaction. Prefer verified in-flow displacement with temporary, layout-shaped placeholders or scoped layout properties and a ghost. Re-evaluate one new destination per animation frame at most, batch geometry reads before writes, animate neighboring rectangles if motion is enabled, and support controlled autoscroll. Keep the original node attached during hover for framework-owned components. A hover does not write a saved edit.
- On drop, preflight the candidate again. For qualified native moves, move the whole node once using AltView’s ledger and a verified state-preserving primitive where supported. Verify topology and accessibility reading order. `Element.moveBefore()` can preserve more native state than remove/reinsert and is constrained to the same document and connectivity. It cannot certify event delegation or application ownership. CSS-only reordering requires verification of reading and focus order. [State-preserving DOM moves](https://developer.mozilla.org/en-US/docs/Web/API/Element/moveBefore) · [AltView transaction ledger](../../../extension/src/content/adapters/transaction-ledger.ts)
- Cancel on Escape, lost pointer capture, tab changes or navigation, transient overlay dismissal, and host invalidation. Clean up preview-owned styles and placeholders. If a framework replaces the element during the drag, return to the draft before the drag and allow the user to select the replacement. After a failed committed edit, restore and surface a short reason.
- The visual editor covers the page. Inline text nodes, protected forms, interactive descendants in composite widgets, foreign frames, closed shadow roots and pages outside permission can be inspect-only or inaccessible. Use supported open shadow trees for inspection when feasible, while keeping moves within the tested root. Place extension overlays outside page-owned components. Support multi-select or free-form positioning only after proving group semantics and responsive behavior.

### Tool choice

Use Agentation’s hover, parent selection and drag-to-prompt ideas as interaction references. It already supports structured feedback and section rearranging. AltView needs to actually apply and replay edits on a third-party DOM. Start with a small pointer-based controller so drop eligibility and the transaction lifecycle stay under AltView control. Evaluate a framework-agnostic drag library if it improves gestures without making DOM ownership decisions. Canvas builders operate on their own templates and are useful UI references for a component hierarchy. [Agentation Layout Mode](https://www.agentation.com/blog/layout-mode) · [Pragmatic Drag and Drop](https://github.com/atlassian/pragmatic-drag-and-drop) · [GrapesJS component model](https://grapesjs.com/docs/modules/Components.html)

## 3. Enhance mode

### What the user can ask for

The input is free text tied to one or more explicitly selected page regions. A composable component catalog and typed page data sources give the model several ways to solve the request.

| Intent | Example | First pilot building blocks |
| --- | --- | --- |
| Improve a selected element | “Make these post titles easier to scan and give them more space.” | Apply a bounded title or spacing preset to an eligible target. Preserve its text, links and semantic role. |
| Add context next to it | “Add a short note above this section with the posting checklist I wrote.” | Compose an extension-owned note from explicitly supplied text. Review the text before saving it. |
| Embed additional UI | “Add a jump bar here for the first four visible post titles.” | Mount a packaged heading index above, below, or in a certified child slot of the selection. Resolve matching headings and destinations locally at render time. Preserve existing site interactions. |

Supported building blocks can be composed within the extension’s size and placement limits. An external embed or network-dependent widget needs a packaged provider integration, permission and explicit use of a trusted data source. For the first release, offer a local note or a reviewed link when a requested remote embed is unsupported. Keep arbitrary HTML, iframes and third-party scripts outside the renderer. A replacement of native interactive UI requires a separately qualified operation. First-release enhancements improve presentation or add companion UI.

### How a request becomes a visible edit

1. **Bind the request to a selection.** Send a local capability description with the selected handle, the tag and role, nearby eligible destinations, structural facts and supported component/data-source types. Default to structural metadata and the user’s text. If the user wants the model to use actual page text, show the selected excerpts and include only what they explicitly allow. Never send full DOM, credentials, form values, hidden content, raw attributes, or a page-wide scan. Treat any page content as untrusted data. Use browser-owned local extraction at render time when model access to the text is unnecessary.
2. **Ask Chrome’s on-device model.** Call `LanguageModel.availability()`, let the user initiate the model download via a trusted gesture when needed, use constrained JSON output and cancel superseded requests. Use outcome shapes `plan`, `clarify`, and `unsupported`. A plan binds operations to the offered handles and insertion points. A supported operation is still only a suggestion until validated. On unsupported hardware or browser versions, **Rearrange** and manual additions continue to work. No automatic cloud fallback. [Structured output and Chrome device requirements](https://developer.chrome.com/docs/ai/prompt-api#pass-a-json-schema) · [Model availability](https://developer.chrome.com/docs/ai/get-started)
3. **Check feasibility deterministically.** Parse and validate the strict output schema independently of the model. Resolve the selection and route again. Check eligibility, layout space, conflicts, data policy, component limits and native accessibility. The model gets zero browser tools or permissions. If a request cannot fit, say why, offer a valid variation when one exists, or ask a focused question. A malformed or outdated response leaves the draft intact.
4. **Act in the live page.** When the user has requested an edit and the validated plan is a low-risk presentation change, show it automatically in a temporary preview. For a note containing generated text, show the text in preview as generated. Give the user **Keep change**, **Adjust**, and **Revert**. Unaccepted plans are discarded on context loss and cannot enter a saved layout. A later instruction edits the draft through the same engine.

### Browser context and trust boundary

An isolated-world content script draws the editor overlay, selection outlines and drag affordances. The webpage and its DOM are untrusted. Keep free-text prompts and review of sensitive excerpts inside an extension-origin surface. First qualify an anchored extension frame as the prompt surface. Use the packaged extension side panel as the direct-gesture fallback where frame policy, model exposure or lifecycle prevents it from working. Frame-based APIs may depend on Permissions Policy and user activation. The extension must work with the host’s policy. The selected target and preview stay on the page in either case. [Chrome Prompt API frame access](https://developer.chrome.com/docs/ai/prompt-api)

Keep prompt, save and permission actions behind validated extension messaging, accepted tab/document scope, and appropriate user gestures. Verify sender context in the worker, reject page messages and stale sessions, and avoid exposing privileged commands to a frame just because the frame URL is web-accessible. If the embedded frame cannot prove its editor binding and avoid spoofed initiation, use the browser-owned panel for those actions. Revalidate a confirmed operation in the content runtime before changing the page. Keep prompt text, raw model output and page extracts out of persistent records and diagnostic logs.

## 4. Layout profile and replay contract

A portable profile stores a schema version, exact scope, stable anchor references and the ordered set of edits. IDs for saved revisions, editor leases and pointers to current DOM nodes are local metadata. Scope defaults to the current qualified page type. **This community only** narrows it to a validated public community route. **Supported Reddit community feeds** broadens it only if all operations resolve safely using reusable anchors. URL matching is enforced by packaged route classifiers. It never uses user-supplied regular expressions.

An example below composes a move and a heading index. The anchor table shows IDs from a certified Reddit capability pack. Generic personal anchors use a distinct structural reference type derived from the editor, with tightly bounded properties and no selector strings or captured content.

```json
{
  "schemaVersion": 1,
  "name": "A better Reddit feed",
  "scope": {
    "origin": "https://www.reddit.com",
    "surface": "reddit-community-feed"
  },
  "anchors": {
    "rules": { "kind": "certified", "id": "reddit.community-rules" },
    "bookmarks": { "kind": "certified", "id": "reddit.community-bookmarks" },
    "feed": { "kind": "certified", "id": "reddit.community-feed" }
  },
  "operations": [
    { "kind": "move", "target": "rules", "position": "before", "relativeTo": "bookmarks" },
    {
      "kind": "insert",
      "target": "feed",
      "position": "before",
      "component": { "kind": "heading-index", "source": "feed", "limit": 4 }
    }
  ]
}
```

First-release `move` uses before/after positions within a qualified container. `appearance` uses a finite preset set and `insert` uses a finite component catalog such as `heading-index` and `note`. Canonicalize and validate insert component schemas. Validate cross-references, placement, source kind, permitted text, cap counts, detect cycles and reject incompatible overlapping operations. Validate nested keys and ensure duplicate inserts do not multiply on repeated evaluation. Use stable operation IDs or canonical derivation for extension-owned nodes.

For personal picks, resolve against bounded stable role/tag and anchor relationships in the scoped layout, with uniqueness, ownership and visible-boundary checks. Use volatile post IDs, exact text, or coordinates only as session context, never as sole evidence to move a later node. If a specific post can only be found on the current visit, mark it **This visit only** and show it as excluded before saving the reusable layout. Do not substitute a sibling for an ambiguous or missing reference. A packaged Reddit capability pack should supply recognizable regions and vetted rules as the editor qualifies them, while leaving the UI generic.

## 5. Permissions, preview, and rollback

- **Permission and injection.** Add an optional host grant for `https://www.reddit.com/*` and the required Scripting capability for the pilot. Ask on **Allow on Reddit**. Inject a packaged, isolated-world top-frame content script and register it for future authorized visits as needed. Keep production subdomain and page checks exact. Reconcile registration on permission removal and extension startup. Unregistering stops future injection. Existing documents receive a restore signal and recheck authority on activation and BFCache restore. [Optional permissions](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions) · [Dynamic content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts#dynamic-declarative)
- **Session ownership.** Match tab, document ID, route epoch, draft generation and selection. Allow one authoring session per document. Keep one layout owner at a time. Global/site off stops both preview and replay. Otherwise the in-page draft can temporarily supersede the local saved selection for that tab. **Original** clears the active draft preview when chosen as the saved view. The existing Google adapter continues its current route behavior.
- **Validation.** Normalize the base before authoring and use the same preflight and renderer on preview and replay. Resolve anchors, ready state, DOM ownership, structure, and geometry. After application, verify visibility, overlap/clipping, order, focus/reading sequence, and expected ownership. Check document generation after async work. Use a per-operation failure reason and skip a missing independent enhancement where explicitly allowed. If the remaining plan is invalid or rollback fails, stop writes, show the native page if restoration succeeds, and offer reload if recovery needs it.
- **Rollback and monitoring.** Reuse the existing `TransactionLedger` for owned styles and moves, and reuse observer patterns in `ContentRuntime`. Compare restored DOM against existing host writes and respect ownership conflicts. Coalesce invalidations and latch structural failures per document and revision. Re-evaluate modestly for content that can arrive late, and respect narrow layout constraints. Do not run inference on reload, mutations or background tabs. [AltView runtime](../../../extension/src/content/index.ts) · [AltView Google safety proposal](2026-11-13-google-transformation-safety-proposal.md) · [Manifest V3 code requirements](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements)

## 6. Finish, save, use, and recover

- **Finish** shows the scope, committed moves, kept enhancements and visit-only edits. Offer **Back to editing**, **Save for later**, and **Save and use**. Verify the combined draft on the bound document before saving. Saving for later restores the chosen previous view. Save and use atomically writes the new revision and updates the active selection. If the write fails, preserve the previous selection and keep the draft recoverable.
- Store drafts and versioned records in `chrome.storage.local`, separate from existing synced preferences. A worker-mediated serialized writer checks a revision generation and client commit token. Stale edits offer **Save as copy** or **Reload saved version**. Store one keyed record per exact origin and surface, apply sensible byte/revision caps, validate migrations, and reserve headroom for existing preferences.
- Apply the selected profile on future eligible visits, even with the side panel closed, and when the AI model is unavailable. A layout that cannot resolve cleanly reports **Original layout · Needs review**. The user can **Rebind element**, **Restore previous version**, or choose another layout from **My layouts**. Recover pending draft changes after restart without restoring transient previews.
- Local data persists through ordinary browser restarts and extension updates in the same profile. Uninstalling or removing that profile can clear it. Export a versioned backup. Validate imports before review and save imported layouts inactive until the user previews and activates them. Import grants no host permissions. [Chrome extension storage](https://developer.chrome.com/docs/extensions/reference/api/storage)

## 7. Contribute a layout on GitHub

From **My layouts**, choose **Contribute to AltView**. Show the exact JSON, destination and public scope. A public preset uses approved site IDs, certified anchors, reviewed labels and allowed component settings. Strip private origins and routes, generic fingerprint metadata, notes or generated text containing private material, prompt history, page content, and local identifiers. If a user selects an addition that cannot be exported safely or reused publicly, show it as excluded. Require at least one independently valid public operation before exporting a runnable preset. A general request for a new block can be submitted separately as a feature proposal with user-written text.

Example path `extension/layouts/reddit.com/a-better-reddit-feed.json`. Offer **Copy JSON** and **Download preset**, then **Open GitHub**. The user forks the repository, adds the preset on a branch and reviews a draft PR in GitHub. CI validates schema, domain path, approved anchor references and replay fixtures. Ship accepted presets through reviewed builds. Personal saves remain independent of review, merge and updates. Verify repo public access, the project license and the fork flow before enabling the button. The configured repo was not verifiable as public when last checked and the inspected tree had no top-level LICENSE. [GitHub fork pull requests](https://docs.github.com/en/pull-requests/how-tos/create-pull-requests/creating-a-pull-request-from-a-fork)

## 8. Reddit pilot and acceptance

The pilot uses `r/MechanicalKeyboards` and at least one other public community with a different sidebar and feed composition. Reddit documents that sidebar widgets vary by community and exposes native feed and sidebar controls on desktop. Pin sanitized synthetic fixtures for common, absent and reorganized regions, and qualify actual components on Stable Chrome. Do not infer arbitrary drag support from a screenshot or text view. [Sample community](https://www.reddit.com/r/MechanicalKeyboards/) · [Reddit community sidebar](https://support.reddithelp.com/hc/en-us/articles/28621482218260-What-is-the-community-sidebar)

| Check | Acceptance |
| --- | --- |
| Arbitrary picking | Point to a nested title, move the selection up to its card, choose another section, and inspect its actual HTML tag. No fixed list is needed to pick. Unsafe destinations visibly explain their limits. |
| Actual live reflow | Drag across two valid destinations in a live DOM fixture and observe surrounding elements change position before pointer-up. Escape and an invalid drop restore exactly. Valid drop writes one edit. Keyboard placement produces the same profile. |
| Native behavior | Test scrolling and late-loaded content, dimensions and layout after native mutations, native menus, links, media state and focus in supported components. Test same-document navigation, Back, reduced motion, wide/narrow widths, several communities, repeated loads and AltView disabled. Record unsupported variants explicitly. |
| Free-form enhancement | Use different user wordings for visual improvement, a locally authored note, and a navigable heading index. Test valid, ambiguous, unsupported and hostile-looking page data. Assert a plan can only choose the permitted operations and that invalid, canceled, stale or unauthorized outputs produce no page writes. |
| Model surfaces | Verify real Chrome on-device cold setup with direct user gesture, warm inference offline, absent model, frame-policy failure and side-panel fallback. Record browser, OS, session state, latency and prompt correctness. Separate local model success from the effect being feasible. |
| Finish and replay | Compose both modes, undo/redo, compare with Original, save, close editing and reload twice. Re-evaluate an index from current headings. Verify exact origin and surface gating, missing anchors, no repeated inserts, restored native page, inactive import, conflict between two editors and quota/write failure. |
| Contribution | Validate the reviewed payload contains only public settings, synthetic fixtures consume it, and a contributor can open a draft PR without exposing a prompt or any captured page content. |
| Existing Google Search | Run the existing Google safety, side switching and AI Mode handoff suites. Check the manual editor’s absence on unsupported Google routes and preserve existing behavior on Google Search. |

Initial release gate for AI: at least 17 of 18 supported prompts yield the intended effect across the three pilot capabilities, at least 11 of 12 ambiguous or unsupported cases avoid misleading previews, and zero invalid proposals reach the renderer. Record warm median and p95 on a supported desktop, aiming for a p95 under five seconds for short requests. If AI qualification fails, keep manual editing available and retain the AI flag during iteration. A failure to preserve native page behavior blocks the affected operation.

## 9. Implementation sequence

Paths are repository-relative. Proposed new modules or fixtures can land behind a feature flag. Update tests with each stage.

### Task 0 — Qualify the pilot surfaces

**Touches** — A disposable unpacked prototype, synthetic `extension/tests/fixtures/reddit-community-feed.html`, and this plan or a referenced evidence log.

- [ ] Inspect the live Reddit feed, sidebar, open shadow boundaries, dynamic updates and desktop variants. Identify generic selection and at least two safe drop boundaries. Manually exercise reordered groups, tab order, native menus and links.
- [ ] Prove pointer-capture live displacement before pointer-up without repeatedly moving a framework-owned node. Check reload and repeat count on two communities and a constrained width.
- [ ] Test the packaged extension frame for Prompt API availability, permissions policy and input isolation, and the side panel for both cold and warm flows. If the frame is ineligible, retain the in-page editor with a browser-owned prompt surface. Capture the results and commit the evidence.

### Task 1 — Build the editor overlay and Rearrange

**Touches** — Add `extension/src/content/layout-editor.ts`, `layout-picker.ts`, `layout-drag.ts`, `extension/src/content/adapters/reddit-authoring.ts`, and fixture E2E tests. Extend `extension/src/content/index.ts`, `extension/src/settings/options.ts`, and `extension/config.html`.

- [ ] Test a nested selection and parent climb, before/after live reflow, invalid drop, cancellation and keyboard placement.
- [ ] Implement the document-bound overlay, picker, available-target API and temporary preview transaction. Reuse `TransactionLedger` for validated writes; clean up all ephemeral state on exit.
- [ ] Run the focused fixture suite, `pnpm typecheck`, and `pnpm test`. Commit the manual in-page editor.

### Task 2 — Persist combined layouts and enable exact-origin replay

**Touches** — Add `extension/src/shared/layout-profile.ts`, `extension/src/background/layout-store.ts`, `layout-host-access.ts`, and `extension/src/content/layout-runtime.ts`. Modify the manifest, service worker, build entry points, active layout UI and replay fixtures.

- [ ] Test strict parsing, generic/certified anchor resolution, one-owner replay, concurrent saving, uninstall/reinstall through backup, stale navigation and permission revocation.
- [ ] Add the versioned profile, local single writer, optional Reddit grant, Finish, library and replay. Confirm the test build can use a fixture-only origin and that packaged production grants no blanket host access.
- [ ] Run `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, and validate package scope. Commit pilot persistence and replay.

### Task 3 — Add composable Enhance operations and local AI

**Touches** — Add `extension/src/content/layout-enhancements.ts`, `extension/src/settings/layout-ai.ts`, and `extension/src/shared/layout-messages.ts`. Extend the picker, renderer, editor overlay, prompt surface and tests.

- [ ] Test appearance, notes and live heading references separately. Test that manual add and a validated AI plan resulting in the same operation serialize identically.
- [ ] Implement the component catalog, allowed source extraction, output shape, trusted input surface, preflight validator, preview acceptance and cancellation. Use extension-owned rendering with `textContent` or equivalent safe text sinks.
- [ ] Run `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, and the live/prompt acceptance cases. Commit AI separately from the manual component renderer so each can be qualified.

### Task 4 — Add public contributions and qualify release

**Touches** — Add `extension/src/shared/layout-contribution.ts`, preset fixtures under `extension/layouts/reddit.com/`, and `CONTRIBUTING.md`. Update packaging, privacy and store disclosures as part of the release.

- [ ] Generate the public payload in a golden fixture seeded with private local fields, confirm only approved fields survive, and validate package and replay in CI.
- [ ] Add explicit review and copy/download actions, rehearse the GitHub fork workflow against an accessible repository and verify final repo terms before enabling the button.
- [ ] Run `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, `pnpm package`, real Chrome acceptance and existing Google live checks. Record findings for supported Reddit scopes and operation classes. Commit the reviewed release candidate.

## Decisions to validate in the pilot

1. How fine a selectable region can be while remaining a safe movable unit. The UI can expose HTML leaves immediately and offer the nearest viable component for a move.
2. Whether Reddit’s post cards can retain native state when moved. Begin with safe siblings and section groups, and certify cross-container destinations only when the live site supports them.
3. Whether the anchored extension frame supports the model and trusted input on Stable Chrome. Use the panel for unavailable contexts without losing the on-page editor.
4. Which enhancements generalize across Reddit feed variants. Require each packaged component to supply validation, render, restore and replay behavior.
