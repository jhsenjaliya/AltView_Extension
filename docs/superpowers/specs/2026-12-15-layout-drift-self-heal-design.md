# Layout drift detection and self-healing

Date: 2026-12-15 · Status: draft for approval

## Why

Websites change their markup all the time, usually in small ways. On 2026-12-15 Google's results
page for "how solar panels work" no longer matched several assumptions the Google adapter was built
on (see "Drift seen today" below). Every such change currently means AltView silently stops working
until a release ships a fix. The same will happen to every custom view a user saves on any site.

AltView should notice when a page is no longer the page a view was built for, step aside cleanly,
and try to find its way back to a working view on its own, using rules first and Chrome's on-device
model for the cases rules cannot settle, within a strict resource budget.

## Goals

- Every view, built-in (Google) or user-made, carries a readable description of the page parts it
  depends on, captured when the view is created or saved.
- On each page load, AltView checks that description against the page and knows, per element, whether
  it still matches, drifted slightly, or broke.
- Slight drift is absorbed: the view applies, and the stored description follows the page.
- When something broke, the page stays as the site made it and AltView repairs in the background:
  rule-based matching first, the on-device model only to break ties between a few candidates.
- A repair is used automatically on later page loads (silent self-heal) once it passes the existing
  safety checks.
- Repairs are bounded by a hard budget and stop for a page shape after repeated failure.

## Non-goals

- No new edits. A repair only re-points the existing edits of a view at their elements again. It never
  adds, removes, or changes what a view does.
- No repair of the built-in Google layout's logic (column planning, geometry rules). Only the elements
  the logic is pointed at.
- No sharing of repairs between users or with any server.
- No on-page notice of drift or repair. (The Configuration Center shows repairs; see "What the user
  sees".)

## Anti-goals (failure even if it technically works)

- The page visibly jumps or rearranges seconds after load because a repair finished.
- A repair makes the extension behave noticeably differently from the view the user saved.
- Self-healing slows page loads, starts the multi-GB model download, or keeps the model busy.
- The model writes selectors, CSS, HTML, or code that runs on the page.
- Page text leaves the device.

## Constraints

- **Fail closed** (product principle): when in doubt, the site's own layout stays.
- **The model picks, the extension builds.** The existing rule in `settings/layout-ai.ts` holds: the
  model returns schema-constrained data only, and never names an element by selector. Here it returns
  the number of a candidate the extension listed.
- **No silent download.** Self-healing uses the model only when `LanguageModel.availability()` is
  `"available"`. Otherwise only rule-based repair runs.
- `minimum_chrome_version` is 120; the Prompt API needs a newer Chrome. Everything must work, minus the
  model step, without it.
- Detection runs on every page load of a page with a view, so it must be cheap: no full-document walks
  beyond what `resolveAnchor` already does, and no layout reads outside the existing measurement pass.
- Storage is `chrome.storage.local`, alongside the layout store (`shared/layout-store.ts`).

## What exists today

- **Saved views** store each element as a `LayoutAnchor` `{ tag, signature }`, where `signature` is
  `hash(identity) + "." + hash(structure)` (`content/layout-dom.ts`: `anchorFor`, `resolveAnchor`).
  Hashes can confirm an element but say nothing about what it was, so a broken anchor cannot be found
  again. `SavedLayout.structure` is a hash of the whole set.
- **Applying** a saved view (`content/layout-authoring.ts`, around the "Pages like this" matching) tries
  each edit; an edit whose anchor does not resolve is skipped. A view matched by exact structure needs
  every edit; one matched by page kind needs at least one.
- **The Google adapter** (`content/adapters/google-search-adapter.ts`) looks for hard-coded ids and
  classes (`#rcnt`, `#center_col`, `#rso`, `#rhs`, `#eKIzJc`, `.hdzaWe`, `.g`, `.tF2Cxc`, …) in `probe`.
  `content/adapters/google-search-safety.ts` decides whether the AI Overview is really one (label,
  semantic or opaque markers), checks interaction and geometry after applying, and runs the per-document
  lifecycle with `SafetyReason` codes. These checks catch failures but do not record which assumption
  about the page failed.
- **On-device model**: `settings/layout-ai.ts` wraps `LanguageModel` (availability, structured output
  via `responseConstraint`). It is called from the settings / side panel pages, not from content
  scripts.

### Drift seen today (Google's own page, extension not running, 1665px wide)

- The AI Overview (`#eKIzJc`) spans about 1212px across three grid tracks with its own sources rail on
  the right; organic results start below it at about y=2200.
- `[data-attrid="AIOverview"]` and `#Odp5De` are gone; only the "AI Overview" label and `.hdzaWe` remain.
- `#rso .g` matches nothing (`.tF2Cxc` still does); several adapter fallbacks still rely on `.g`.
- No `#rhs`; a new sticky "Ask anything" follow-up bar.
- The `#rcnt` five-track grid is unchanged.

## Approaches considered

1. **Snapshot at save, rule-based matching first, model only for ties (chosen).** Capture a readable
   description of every element a view depends on. Detect by comparing; repair by scoring candidates;
   ask the model only to choose among the top few when the scores are close. Most repairs never call
   the model, it works without the model installed, and the model's job is small and checkable. Costs
   more code up front.
2. **Model-first.** On any drift, give the model the saved description and a page outline and let it map
   every element. Less code, but seconds per call, burns the budget fast, and does nothing without the
   model.
3. **Rules only.** Cheapest, but gives up on the ambiguous cases the model is good at.

The user chose 1.

## Design

### 1. Element fingerprint (captured at save)

For every anchor a view depends on (`editAnchors`), store an `ElementFingerprint` next to it:

| Field | Content | Bound |
|---|---|---|
| `tag` | local name | — |
| `role` | explicit or implicit ARIA role | — |
| `landmark` | nearest `main/nav/aside/header/footer/[role]` ancestor: tag, role, stable id | — |
| `label` | heading text, `aria-label`, or first text, whitespace-collapsed | 80 chars |
| `stableId` | the element's id when not generated (same rule as `identity`) | — |
| `classes` | up to 5 class tokens, as written | 5 |
| `parent` | parent tag + stable id | — |
| `siblings` | count of same-tag siblings and this one's index | — |
| `shape` | counts of links, images, headings, list items inside (capped at 50 each) | — |
| `box` | left and width as fractions of viewport width; top in px; height bucket | — |

A `PageBaseline` is stored once per view: page kind (`shared/page-kind.ts`), viewport width at capture,
and a landmark outline (up to 40 landmark/heading nodes as tag + role + label).

Storage: `SavedLayout` gains optional `fingerprints: Record<signature, ElementFingerprint>` and
`baseline: PageBaseline`, read and validated like the other fields in `readLayout`. These are the
**as-saved** fingerprints and are written only when the view is saved or backfilled; self-healing never
rewrites them (it keeps its own per-shape copies in the heal store, section 7). Existing views without
them are **backfilled** the first time all their anchors resolve on a page, so old views gain
protection without re-saving.

*Detection vs repair fields (builder's-plan decision):* detection compares only the cheap fields
(`tag`, `role`, `landmark`, `label`, `stableId`, `classes`, `parent`, `siblings`), which need no
layout reads. `shape` and `box` are used only during repair, so the detection thresholds (section 3)
and the repair thresholds (section 4) are calibrated separately.

### 2. Built-in Google baseline

The Google adapter's assumptions become named **roles**, each with today's selector as its primary
locator and a fingerprint shipped in code:

- Required: `resultsGrid` (`#rcnt`, display grid), `centerColumn` (`#center_col`), `resultsList`
  (`#rso`), `resultItem` (`.tF2Cxc, [data-snc]`, count ≥ 3).
- Optional: `rightRail` (`#rhs`).
- Not a role: the AI Overview. Whether a search has one varies by query, and its identity already has
  several independent signals in `google-search-safety.ts`. It stays there unchanged.

At the start of `probe`, a `checkBaseline(doc)` resolves each required role. Any required role that is
missing or ambiguous is hard drift and turns the whole Google view off for that page (the site's layout
stays, as today). The adapter's entry points for these roles read their elements through the role
lookup, so a learned locator replaces the hard-coded selector without touching column or geometry
logic. Other direct selector uses inside the adapter are left alone in this work.

A learned Google locator is a new, small, validated type, read from storage like any other stored
value and never containing free text that is passed to `querySelector`:

```
type RoleLocator =
  | { kind: "id"; id: string }                       // id matches /^[A-Za-z][\w-]{0,63}$/
  | { kind: "path"; tag: string; landmarkId: string | null; nth: number;
      via?: { tag: string; nth: number }[] }        // child path, at most 12 steps before the last
```

The extension builds it from the chosen element; it is resolved with `getElementById` or by following
direct children (at each step the nth child with that tag) from the landmark, not with a selector
string. A child path cannot be shifted by query-dependent content elsewhere on the page.

**As built (Task 8 and its review), differences from the above:**

- *Primary first.* A role is resolved by its primary selector; a learned locator is used only when the
  primary does not hold, and only if the learned element passes the same checks. So a confirmed repair
  never overrides Google's own markup if Google goes back to it.
- *Nesting.* `#rcnt` must contain the center column, the center column must contain the results list,
  and a right rail is used only inside the grid. Google's own `#rso` is trusted as the list once it sits
  in the column (the column may also show stray result blocks or titles elsewhere); a *learned* list
  that holds no result titles while the column shows them, or that leaves result items outside it, is
  `changed`.
- *`#rcnt` display.* `grid`, `flex` or `block` all hold: older pages the adapter still supports (and its
  fixtures) lay `#rcnt` out as flex or block. Anything else (`contents`, `none`, inline) is `changed`.
- *`resultItem`* is `.tF2Cxc, [data-snc], .g` and is judged against the list's blocks (its children)
  that show a linked h3 title: drift when no item is found but such a block exists, or when fewer than
  3 items are found while 3 or more such blocks hold none. A fixed "≥ 3 items" would reject supported
  pages with one or two results and pages with no organic results at all. A page with neither `#rso`
  nor result titles is a page without results, not drift.
- *`.g` is kept,* in `resultItem` and in the adapter's existing fallbacks: seven of the ten Google
  fixtures mark results only with `.g`, and the baseline would reject them without it.
- *Empty labels.* The shipped role fingerprints have empty labels: on these containers the label is the
  first result's title, which changes with every query. Detection does not compare Google fingerprints
  (only resolution, ambiguity, nesting and display); they are used for repair.
- *Settling.* Drift is recorded only at an idle check after the adapter's readiness wait (20 s) is over;
  until then a failing baseline only waits, untouched. A pending locator is confirmed only when the layout
  applied with the learned locators read and the role resolved through that locator to the element the
  adapter used; otherwise it is dropped as a failed attempt. The learned locators are read from
  document_start, next to the settings; the first cycle does not wait for them.
- *Lock visibility.* Heal writes from content scripts hold a Web Lock per storage key, shared by every
  script and tab of the page's origin. The Configuration Center runs in the extension's origin and cannot
  share those locks: its Undo repair and Try again read the state back after writing and write once more
  if another writer put an older copy over it. This is left as is.

### 3. Detection

**Which views are checked.** Detection runs for views that apply to this page by their `appliesTo`
and page kind (`pageContext`, `samePageKind`), *before* the exact-structure match. Views without
stored fingerprints keep today's structure-hash matching unchanged. For views with fingerprints, the
structure hash is no longer used for matching; confirmed rebinds are substituted for their original
anchors before edits are tried.

**Expected elements.** A missing element is only drift if it was expected on this page. For a view
that applies to one page (`appliesTo: "page"`), every anchor is expected. For "Pages like this" and
site-wide views, an anchor is expected on a page shape once it has resolved on at least 3 of the last
5 loads of that shape (a per-anchor hit history in the heal store). Anchors that are not expected
behave exactly as today: their edit is skipped, nothing is recorded, no repair runs. A brand-new
shape with no history therefore never triggers repair.

For each expected anchor or role on page load:

- **Match**: resolves uniquely and the fingerprint similarity is ≥ 0.8. Apply normally.
- **Soft drift**: resolves uniquely, similarity between 0.5 and 0.8. Apply normally; after the view
  passes the existing post-apply checks, store the current fingerprint as this shape's override in the
  heal store. Later loads of the shape compare against the override; other shapes still compare against
  the as-saved fingerprint. This is how small, inevitable changes are absorbed without repair.
- **Hard drift**: an expected element does not resolve, resolves to more than one element, or its
  similarity is < 0.5. The whole view is not applied on this page. The heal store records the failure
  kind (`missing`, `ambiguous`, `changed`) and time for that shape; nothing else, and no page content.

Similarity is a weighted sum over the fingerprint fields (strong: `stableId`, `label`, `role`,
`landmark`; medium: `tag`, `parent`, `shape`, `siblings`; weak: `classes`, `box`). Weights are the
builder's call, tuned on fixtures.

The **page-shape key** is site + page kind + path template (`pathTemplate`) + view id (or `google`
for the built-in layout).

### 4. Repair

Runs only after hard drift, in the background, on the drifted page itself, after the page is idle
(`requestIdleCallback`, at least 2 s after load). It makes no visible change to the page.

1. **Candidates.** Elements of the same tag family inside the fingerprint's landmark (or the document
   when the landmark is gone), filtered to page elements (`isPageElement`), capped at 50.
2. **Rule score.** Similarity to the saved fingerprint. Choose the best when it is ≥ 0.75 and leads the
   second by ≥ 0.15, or when it is ≥ 0.6, leads the second by ≥ 0.3 (a lone candidate leads by its
   whole score) and its label matches the saved, non-empty label by ≥ 0.5 (so a lone look-alike left
   behind after the real element was removed is not taken for it); when the saved label is empty (Google's
   roles, whose text changes with every query, and elements without text) its classes must match the saved,
   non-empty ones instead, with a Jaccard index ≥ 0.5 (`REPAIR_CLEAR_CLASSES`), so a look-alike of other
   classes still goes to the model. The second rule exists because the commonest drift, a block that loses its id and
   gains one wrapper, scores only about 0.65–0.75 (its parent and sibling count change), so under the
   first rule alone it was never repaired even when nothing else came close. When look-alike siblings
   stay behind (same tag, classes and old parent) they score close to it, and the model judges.
   When the best is < 0.5 the element is not repaired.
3. **Model tie-break.** Otherwise (best ≥ 0.5 but not a clear winner), if the model is available,
   prompt once per broken element with the saved fingerprint and the top candidates that score ≥ 0.5
   (at most 5, possibly just one) as numbered, plain-text descriptions. The response
   schema allows `{ "choice": 1-5 }` or `{ "choice": "none" }`. Anything else counts as `"none"`.
4. **Build the locator.** For the chosen element the extension (not the model) builds a new anchor
   with `anchorFor`, or for Google roles a locator from its stable id or tag + landmark path. If it
   does not resolve uniquely back to the element, the repair fails.
5. **Store as pending.** The new anchor is stored as a *pending rebind* `{ original signature → new
   anchor, new fingerprint }`. The saved view itself is not modified.

On the **next** page load of the same shape, pending rebinds are applied through the normal path. If
the view applies and passes every existing post-apply check, the rebind is promoted to *confirmed* and
used from then on. If it fails a check, the page is restored as today, the rebind is dropped, and the
attempt counts as failed.

### 5. Budget

Per page-shape key (a confirmed or given-up shape starts a new drift episode only when a confirmed
anchor later hits hard drift again):

- At most **3 repair attempts** per drift episode. An attempt is one pass of step 4 over the broken
  elements plus its next-load verification.
- At most **5 model calls per attempt** (one per broken element). A view with more than 5 broken
  elements is a redesign, not drift: record it and do not attempt repair.
- At most **15 model calls per drift episode** in total.
- **10 s** wall-clock limit per attempt; the model call is aborted with its `AbortSignal`.
- Attempts at least **1 minute** apart.
- After **3 failed attempts**, the shape is marked *given up* until the extension version changes or
  the user edits or re-saves the view.

Global: at most **30 model calls per day** across all sites.

A drift episode ends when a rebind is confirmed or the shape is given up.

### 6. What the user sees

- On the page: nothing new. A drifted page shows the site's own layout; a repaired view simply works
  on a later load.
- In the Configuration Center layout list: a view with confirmed rebinds shows one line, "Repaired
  automatically after the site changed", with **Undo repair** (drops the rebinds). A given-up view
  shows "The site changed and this view could not be repaired" with **Edit view**.
- The Google site preferences show the same two states for the built-in layout. Since there is no
  view to edit, the given-up line there reads "Google changed its page; the alternate view is off until
  AltView can match it again" with **Try again**, which resets that shape's budget once.

### 7. Storage

`chrome.storage.local` key `altview_heal:<domain>`:

```
{
  version: 1,
  shapes: {
    [shapeKey]: {
      rebinds: { [signatureOrRole]: { anchor, fingerprint, state: "pending" | "confirmed" } },
      attempts: number, modelCalls: number, lastAttempt: number,
      givenUpAt?: number, givenUpVersion?: string,
      lastFailure?: { kind: "missing" | "ambiguous" | "changed"; at: number },
      overrides: { [signatureOrRole]: ElementFingerprint },   // soft-drift fingerprints
      hits: { [signatureOrRole]: number[] }                   // last 5 loads, 1 = resolved
    }
  }
}
```

Plus `altview_heal_daily: { day, modelCalls }`. Deleting a view deletes its shapes.

### 8. Where the model runs

In the content script, with no new permission.

- Chrome documents the Prompt API for extensions from Chrome 138 with no manifest permission (the old
  `aiLanguageModelOriginTrial` permission has expired). It is not available in workers, so the
  background service worker cannot host it.
- Checked on 2026-12-15 on `google.com/search` in Chrome 159: `LanguageModel` is exposed to the page,
  the page's permissions policy allows `language-model`, and `availability()` returns `"available"`.
  Content scripts share the frame's window interfaces and permissions policy, so they get the same.
- User activation is needed only to start a download (`"downloadable"` / `"downloading"`). Self-healing
  only runs when the model is already `"available"`, so it needs none. Downloading stays where it is
  today: the user starts it from the Configuration Center.
- First build step: confirm a full `create()` + `prompt()` round trip from the content script's
  isolated world and measure its time. If that fails on stable Chrome, fall back to rule-only repair.
  An offscreen document would be added only as a separate, approved change, since it needs the
  `offscreen` permission.
- On sites whose permissions policy blocks `language-model`, or on devices that do not meet the model's
  hardware requirements, `availability()` is `"unavailable"` and only rule-based repair runs.

### 9. Privacy

Fingerprints hold short labels taken from the page (headings, aria-labels, up to 80 chars) and are
stored only in local extension storage. Model prompts contain the same labels and run on-device.
Nothing is sent off the device. The privacy policy's local-storage section gains one sentence about it.

## Testing

- Unit: fingerprint capture and similarity; detection thresholds; budget counters and give-up rules;
  storage read/validate.
- Fixtures: the saved Google fixture plus mutated copies (classes renamed, `.g` removed, extra wrapper
  `div`, AI Overview moved and widened as seen today, `#rhs` removed) must each be detected, and the
  rule-only ones repaired without the model.
- Model step with a deterministic stub for the `LanguageModel` global: picks, `"none"`, invalid output,
  timeout.
- E2E: a saved custom view on a fixture page survives a markup change across two loads (drift, then
  confirmed rebind), and a drifted page is never visibly rearranged on the load where drift is found.

## Left to the builder

- Similarity weights and the exact candidate tag families.
- The prompt wording within the stated schema and facts.
- How the role lookup is threaded through the Google adapter.
- Whether backfill happens on apply or in idle time.
- UI copy beyond the two lines above.

## Order of work

The Google page has already drifted (above). A direct fix of the adapter for today's markup lands
**first**, as its own change: it restores the Google view now and produces the current-markup fixture
that section 2's roles and the drift tests are built on. This design is built after it.
