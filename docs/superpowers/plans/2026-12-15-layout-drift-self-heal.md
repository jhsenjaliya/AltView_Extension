# Layout Drift Detection and Self-Healing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Saved views and the built-in Google layout notice when the page they were built for has changed, step aside, and repair themselves in the background within a hard budget.

**Architecture:** Views store readable element fingerprints next to their hashed anchors. A detector classifies each expected element as match, soft drift or hard drift on load. Hard drift skips the view and schedules an idle-time repair: rule-based candidate scoring first, the on-device model only as a tie-break among the top 5. The result is a pending rebind that is confirmed or dropped on the next load. Google's assumptions become named roles that go through the same machinery.

**Tech Stack:** TypeScript, Chrome MV3 content scripts, `chrome.storage.local`, Chrome Prompt API (`LanguageModel`), vitest + jsdom, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-15-layout-drift-self-heal-design.md`

**Prerequisite (separate change, lands first):** a direct fix of the Google adapter for the 2026-12-15 markup. It adds the fixture `extension/tests/fixtures/google-search-2026-12-15.html` (the solar-panels page as Google serves it now). Task 8 depends on that fixture.

All paths below are relative to `extension/`. Run tests from `extension/`.

## Global Constraints

- Fail closed: on any doubt the site's own layout stays.
- The model returns only a candidate number or `"none"` under a `responseConstraint` schema. It never returns selectors, CSS, HTML or code.
- The model is used only when `LanguageModel.availability()` returns `"available"`. Self-healing never starts a download.
- Repairs only re-point existing edits. They never add, remove or change edits, and they never modify the saved view record's edits or as-saved fingerprints.
- No visible page change on the load where drift is found or repaired.
- Detection uses no layout reads. `box` and `shape` are captured at save and used only in repair.
- Thresholds: detect match ≥ 0.8; soft drift 0.5–0.8; hard drift < 0.5. Repair accept ≥ 0.75 with a lead ≥ 0.15 over the second candidate, or ≥ 0.6 with a lead ≥ 0.3 (a lone candidate leads by its whole score) and a label matching the saved, non-empty one by ≥ 0.5 (when the saved label is empty: classes matching the saved, non-empty ones by Jaccard ≥ 0.5), because a block that loses its id and gains one wrapper scores only about 0.65–0.75; otherwise the candidates ≥ 0.5 (at most 5) go to the model, and below 0.5 there is no repair.
- Budget per page shape: 3 attempts per episode, 5 model calls per attempt, 15 per episode, 10 s per attempt, attempts ≥ 60 s apart, give up after 3 failed attempts, no repair when more than 5 elements are broken. Global: 30 model calls per day.
- Expected element: resolved on ≥ 3 of the last 5 loads of the shape. Every anchor of an `appliesTo: "page"` view is always expected.
- Limits: label ≤ 80 chars, ≤ 5 class tokens, ≤ 50 candidates, `shape` counts capped at 50, outline ≤ 40 nodes.
- Storage keys: `altview_heal:<domain>` and `altview_heal_daily`.
- Nothing leaves the device. No new manifest permissions.
- Copy, verbatim: "Repaired automatically after the site changed", "Undo repair", "The site changed and this view could not be repaired", "Edit view", "Google changed its page; the alternate view is off until AltView can match it again", "Try again".

## Review Focus

- **Lazy-loading pages:** an anchored element that arrives a few seconds after load (feeds, streamed answers) must not count as missing. Hits and hard drift are recorded only at the idle check (≥ 2 s after load); earlier misses just skip the edit as today. Test in Task 5.
- **Two tabs of one site:** both may detect drift and try to repair at once. Each storage write re-reads the shape first, and an attempt starts only if `lastAttempt` is ≥ 60 s old in freshly read state, so the budget is not double-spent. Test in Tasks 3 and 6.
- **Corrupt or older storage:** malformed fingerprints, baselines, heal state or locators are dropped field by field without throwing; a view with a bad fingerprint behaves like a view without one. Test in Tasks 1 and 3.
- **User changes the view mid-repair:** switching to the original, turning the site off, or editing the view aborts the attempt through its `AbortSignal`, with no storage writes. Test in Task 6.
- **Non-English pages:** similarity compares labels without assuming English (normalized case and whitespace, Unicode-aware), and the model prompt says labels may be in any language. Test in Task 1.

---

### Task 1: Fingerprint model, similarity, and stored-view fields

**Files:**
- Create: `src/shared/fingerprint.ts`
- Modify: `src/shared/layout-authoring.ts` (`SavedLayout`, `readLayout`)
- Test: `tests/unit/fingerprint.test.ts`, `tests/unit/layout-edits.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface ElementFingerprint {
    tag: string; role: string | null;
    landmark: { tag: string; role: string | null; id: string | null } | null;
    label: string; stableId: string | null; classes: string[];
    parent: { tag: string; id: string | null };
    siblings: { count: number; index: number };
    shape?: { links: number; images: number; headings: number; items: number };
    box?: { left: number; width: number; top: number; height: "s" | "m" | "l" | "xl" };
  }
  export interface PageBaseline { kind: PageKind; viewportWidth: number; outline: { tag: string; role: string | null; label: string }[] }
  export const DETECT_MATCH = 0.8, DETECT_HARD = 0.5, REPAIR_ACCEPT = 0.75, REPAIR_LEAD = 0.15, REPAIR_CLEAR = 0.6, REPAIR_CLEAR_LEAD = 0.3, REPAIR_CLEAR_LABEL = 0.5;
  export function readFingerprint(value: unknown): ElementFingerprint | null;
  export function readBaseline(value: unknown): PageBaseline | null;
  export function similarity(saved: ElementFingerprint, current: ElementFingerprint, mode: "detect" | "repair"): number; // 0..1
  ```
  `SavedLayout` gains `fingerprints?: Record<string, ElementFingerprint>` (keyed by anchor `signature`) and `baseline?: PageBaseline`.

- [ ] **Step 1: Write the failing tests**

```ts
// tests/unit/fingerprint.test.ts
const base: ElementFingerprint = { tag: "div", role: "main", landmark: { tag: "main", role: null, id: "content" },
  label: "Web results", stableId: "rso", classes: ["dURPMd"], parent: { tag: "div", id: "search" },
  siblings: { count: 1, index: 0 } };
it("scores an identical fingerprint 1 in both modes", () => {
  expect(similarity(base, base, "detect")).toBe(1);
  expect(similarity({ ...base, shape: { links: 9, images: 1, headings: 9, items: 0 } }, { ...base, shape: { links: 9, images: 1, headings: 9, items: 0 } }, "repair")).toBe(1);
});
it("stays a match when only classes change", () => {
  expect(similarity(base, { ...base, classes: ["x1", "x2"] }, "detect")).toBeGreaterThanOrEqual(DETECT_MATCH);
});
it("is soft drift when the id is gone but label, role and landmark hold", () => {
  const s = similarity(base, { ...base, stableId: null, classes: [] }, "detect");
  expect(s).toBeGreaterThanOrEqual(DETECT_HARD); expect(s).toBeLessThan(DETECT_MATCH);
});
it("is hard drift for a different element", () => {
  expect(similarity(base, { ...base, tag: "section", role: null, label: "People also ask", stableId: null, classes: [], landmark: null }, "detect")).toBeLessThan(DETECT_HARD);
});
it("ignores box and shape in detect mode", () => {
  expect(similarity({ ...base, box: { left: 0.1, width: 0.4, top: 200, height: "l" } }, { ...base, box: { left: 0.6, width: 0.2, top: 2200, height: "s" } }, "detect")).toBe(1);
});
it("compares non-English labels case- and whitespace-insensitively", () => {
  expect(similarity({ ...base, label: "Résultats  Web" }, { ...base, label: "résultats web" }, "detect")).toBe(1);
  expect(similarity({ ...base, label: "ウェブ検索結果" }, { ...base, label: "ウェブ検索結果" }, "detect")).toBe(1);
});
it("reads valid fingerprints and drops malformed ones", () => {
  expect(readFingerprint(base)).toEqual(base);
  for (const bad of [null, "x", { ...base, tag: 3 }, { ...base, label: "x".repeat(81) }, { ...base, classes: ["a","b","c","d","e","f"] },
    { ...base, box: { left: "0", width: 1, top: 0, height: "m" } }, { ...base, shape: { links: 51, images: 0, headings: 0, items: 0 } }])
    expect(readFingerprint(bad), JSON.stringify(bad)).toBeNull();
});
it("caps the baseline outline at 40 nodes", () => {
  const outline = Array.from({ length: 41 }, () => ({ tag: "h2", role: null, label: "x" }));
  expect(readBaseline({ kind: "search", viewportWidth: 1665, outline })).toBeNull();
});
```

```ts
// tests/unit/layout-edits.test.ts — add
it("keeps fingerprints only for the layout's own anchors and drops bad ones", () => {
  const fp = { tag: "article", role: null, landmark: null, label: "Post", stableId: null, classes: [], parent: { tag: "div", id: null }, siblings: { count: 3, index: 1 } };
  const read = readLayout({ version: 1, name: "L", edits: [{ kind: "hide", target }],
    fingerprints: { [target.signature]: fp, "ffffffff.ffffffff": fp, "0123abcd.00000000": { tag: 1 } } });
  expect(read?.fingerprints).toEqual({ [target.signature]: fp });
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run tests/unit/fingerprint.test.ts tests/unit/layout-edits.test.ts`
Expected: FAIL (module `src/shared/fingerprint` not found).

- [ ] **Step 3: Implement `src/shared/fingerprint.ts` and extend `readLayout`**

Weights: strong (`stableId`, `label`, `role`, `landmark`) 3 each; medium (`tag`, `parent`, `siblings`) 2 each; weak (`classes`, Jaccard) 1; repair mode adds `shape` 2 and `box` 1. A field missing on both sides is left out of the denominator. A `stableId` present on only one side scores 0. Labels are compared after `normalize("NFKC")`, lower-casing and whitespace collapse. Tune the weights only as far as these tests require. `readLayout` keeps a fingerprint only if its key is a signature from `editAnchors` of a kept edit.

- [ ] **Step 4: Run the tests and see them pass**

Run: `pnpm vitest run tests/unit/fingerprint.test.ts tests/unit/layout-edits.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/fingerprint.ts src/shared/layout-authoring.ts tests/unit/fingerprint.test.ts tests/unit/layout-edits.test.ts
git commit -m "Add element fingerprints and similarity scoring"
```

### Task 2: Capture fingerprints at save, and backfill

**Files:**
- Create: `src/content/fingerprint-capture.ts`
- Modify: `src/content/layout-dom.ts` (add `resolveAnchorDetailed`), `src/content/layout-authoring.ts` (`save()`)
- Test: `tests/unit/fingerprint-capture.test.ts`, `tests/unit/layout-authoring-content.test.ts`

**Interfaces:**
- Consumes: `ElementFingerprint`, `PageBaseline`, `readFingerprint` (Task 1); `anchorFor`, `isPageElement`, `editAnchors`.
- Produces:
  ```ts
  export function resolveAnchorDetailed(anchor: LayoutAnchor): { element: HTMLElement | null; count: number }; // layout-dom.ts; resolveAnchor becomes count === 1 ? element : null
  export function captureFingerprint(node: HTMLElement, withGeometry: boolean): ElementFingerprint;
  export function capturePageBaseline(doc: Document): PageBaseline;
  export function captureLayoutFingerprints(edits: LayoutEdit[]): { fingerprints: Record<string, ElementFingerprint>; baseline: PageBaseline } | null; // null when any anchor fails to resolve uniquely
  ```

- [ ] **Step 1: Write the failing tests**

`fingerprint-capture.test.ts`, on a small jsdom page (`<main id="content"><div id="search"><div id="rso" class="dURPMd"><h2>Web results</h2>…`):
- `captureFingerprint(rso, false)` equals `{ tag: "div", role: null, landmark: { tag: "main", role: null, id: "content" }, label: "Web results", stableId: "rso", classes: ["dURPMd"], parent: { tag: "div", id: "search" }, siblings: { count: 1, index: 0 } }`, with no `box` or `shape`.
- With `withGeometry: true` and stubbed `getBoundingClientRect` (left 226, width 708, top 2200, height 2227, `innerWidth` 1665): `box` is `{ left: 0.136, width: 0.425, top: 2200, height: "xl" }` (fractions rounded to 3 places), and `shape` counts links, images, headings and items, each capped at 50.
- Labels are cut to 80 chars, classes to 5, and generated ids (`ember12`, `:r1:`) give `stableId: null`.
- `capturePageBaseline` stops at 40 outline nodes.
- `captureLayoutFingerprints` returns `null` when one anchor matches two elements.

`layout-authoring-content.test.ts`: saving a view stores `fingerprints` for every anchor and a `baseline`.

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run tests/unit/fingerprint-capture.test.ts tests/unit/layout-authoring-content.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Height buckets: `s` < 100 px, `m` < 400, `l` < 1200, `xl` otherwise. `role` is the explicit `role` attribute or the implicit role for `main/nav/aside/header/footer/article/section/form/ul/ol/li`. `stableId` reuses the generated-id rule from `identity()` in `layout-dom.ts`. In `save()`, after the existing `applyView() !== this.draft.length` check, call `captureLayoutFingerprints(layout.edits)` and assign both fields when it returns non-null.

- [ ] **Step 4: Run the tests and see them pass**

Run: `pnpm vitest run tests/unit && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/content/fingerprint-capture.ts src/content/layout-dom.ts src/content/layout-authoring.ts tests/unit/fingerprint-capture.test.ts tests/unit/layout-authoring-content.test.ts
git commit -m "Capture element fingerprints when a view is saved"
```

### Task 3: Heal store and budget

**Files:**
- Create: `src/shared/heal-store.ts`
- Test: `tests/unit/heal-store.test.ts`

**Interfaces:**
- Consumes: `ElementFingerprint`, `readFingerprint` (Task 1); `LayoutAnchor`.
- Produces:
  ```ts
  export type RoleLocator = { kind: "id"; id: string } | { kind: "path"; tag: string; landmarkId: string | null; nth: number };
  export type FailureKind = "missing" | "ambiguous" | "changed";
  export interface Rebind { target: LayoutAnchor | RoleLocator; fingerprint: ElementFingerprint; state: "pending" | "confirmed" }
  export interface ShapeState {
    rebinds: Record<string, Rebind>; attempts: number; failedAttempts: number; modelCalls: number; lastAttempt: number;
    givenUpAt?: number; givenUpVersion?: string; lastFailure?: { kind: FailureKind; at: number };
    overrides: Record<string, ElementFingerprint>; hits: Record<string, number[]>;
  }
  export interface HealState { version: 1; shapes: Record<string, ShapeState> }
  export interface DailyCalls { day: string; modelCalls: number }
  export const MAX_ATTEMPTS = 3, MAX_CALLS_PER_ATTEMPT = 5, MAX_CALLS_PER_EPISODE = 15, ATTEMPT_TIMEOUT_MS = 10_000,
    ATTEMPT_GAP_MS = 60_000, DAILY_MODEL_CALLS = 30, MAX_BROKEN = 5, HIT_WINDOW = 5, HIT_REQUIRED = 3;
  export function healKey(domain: string): string;                     // "altview_heal:" + domain
  export const HEAL_DAILY_KEY = "altview_heal_daily";
  export function shapeKey(domain: string, kind: PageKind, template: string, viewId: string): string; // viewId "google" for the built-in layout
  export function readHealState(value: unknown): HealState;              // never throws; bad shapes/fields dropped
  export function readRoleLocator(value: unknown): RoleLocator | null;   // id must match /^[A-Za-z][\w-]{0,63}$/, tag /^[a-z][a-z0-9-]{0,39}$/, nth 0..199
  export function emptyShape(): ShapeState;
  export function recordHit(shape: ShapeState, id: string, resolved: boolean): ShapeState;   // keeps the last HIT_WINDOW
  export function isExpected(shape: ShapeState, id: string, appliesTo: AppliesTo | "google"): boolean;
  export function mayAttempt(shape: ShapeState, now: number, version: string, daily: DailyCalls, today: string):
    "ok" | "wait" | "given-up" | "episode-limit" | "daily-limit";
  export function startAttempt(shape: ShapeState, now: number): ShapeState;
  export function addModelCalls(shape: ShapeState, daily: DailyCalls, today: string, calls: number): { shape: ShapeState; daily: DailyCalls };
  export function failAttempt(shape: ShapeState, now: number, version: string): ShapeState; // gives up at MAX_ATTEMPTS failures
  export function giveUp(shape: ShapeState, now: number, version: string): ShapeState;
  export function confirmRebinds(shape: ShapeState): ShapeState;   // pending -> confirmed, ends the episode (attempt counters reset)
  export function undoRepair(shape: ShapeState): ShapeState;       // drops rebinds and overrides
  export function resetBudget(shape: ShapeState): ShapeState;      // "Try again"
  ```

- [ ] **Step 1: Write the failing tests**

- `isExpected`: `appliesTo "page"` is always true; for `"similar"`, hits `[1,1,0,1,0]` is true and `[1,0,0,1,0]` is false; no history is false; `"google"` is always true.
- `mayAttempt`: `"wait"` when `now - lastAttempt < 60_000`; `"given-up"` after three `failAttempt` calls with the same version, and `"ok"` again when the version differs; `"episode-limit"` when `modelCalls >= 15` or `attempts >= 3`; `"daily-limit"` when `daily.modelCalls >= 30` on the same day, and `"ok"` on a new day.
- `readHealState`: `undefined`, `"x"`, `{ version: 2 }` and a shape with `hits: { a: "x" }` all read without throwing; bad fields are dropped and good ones kept.
- `readRoleLocator` rejects `{ kind: "id", id: "a b" }`, `{ kind: "id", id: "#rso" }`, `{ kind: "path", tag: "DIV", landmarkId: null, nth: 0 }` and `nth: 200`.
- Two-tab case: given a shape whose `lastAttempt` another tab just wrote, `mayAttempt` on that freshly read state returns `"wait"`.

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run tests/unit/heal-store.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/shared/heal-store.ts`**

All functions are pure and return new objects. The day is a local `YYYY-MM-DD` string passed in by the caller.

- [ ] **Step 4: Run the tests and see them pass**

Run: `pnpm vitest run tests/unit/heal-store.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/heal-store.ts tests/unit/heal-store.test.ts
git commit -m "Add heal store state and repair budget"
```

### Task 4: Drift detection

**Files:**
- Create: `src/content/drift.ts`
- Test: `tests/unit/drift.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3; `resolveAnchorDetailed`.
- Produces:
  ```ts
  export type ElementHealth =
    | { id: string; state: "match" | "soft"; element: HTMLElement; current: ElementFingerprint }
    | { id: string; state: "hard"; failure: FailureKind }
    | { id: string; state: "absent" };   // missing but not expected: behaves as today
  export function checkElement(id: string, element: HTMLElement | null, count: number,
    saved: ElementFingerprint | undefined, override: ElementFingerprint | undefined, expected: boolean): ElementHealth;
  export function checkView(layout: SavedLayout, shape: ShapeState, appliesTo: AppliesTo): ElementHealth[]; // one per anchor, rebinds substituted
  export function viewBlocked(health: ElementHealth[]): boolean; // any "hard"
  ```

- [ ] **Step 1: Write the failing tests**

- `count === 0` and expected gives `hard/missing`; not expected gives `absent`; `count > 1` and expected gives `hard/ambiguous`.
- A resolved element with similarity ≥ 0.8 to the saved fingerprint is `match`; 0.5–0.8 is `soft`; < 0.5 is `hard/changed`.
- When an override exists, it is compared instead of the saved fingerprint.
- No saved fingerprint (old view) is always `match` when resolved and `absent` when not, so old views behave exactly as today.
- `checkView` uses a confirmed or pending rebind's anchor in place of the original.

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run tests/unit/drift.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/content/drift.ts`**

`checkElement` calls `captureFingerprint(element, false)` only. No geometry.

- [ ] **Step 4: Run the tests and see them pass**

Run: `pnpm vitest run tests/unit/drift.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/content/drift.ts tests/unit/drift.test.ts
git commit -m "Detect drift between saved fingerprints and the page"
```

### Task 5: Wire detection into saved views

**Files:**
- Create: `src/content/heal-runtime.ts`
- Modify: `src/content/layout-authoring.ts` (`applyView`, where `this.entries` is loaded, `save()`)
- Test: `tests/unit/heal-runtime.test.ts`, `tests/unit/layout-authoring-content.test.ts`

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces:
  ```ts
  export class HealRuntime {
    constructor(storage: chrome.storage.LocalStorageArea, now: () => number, version: string);
    load(domain: string): Promise<void>;
    shape(key: string): ShapeState;
    /** Synchronous, called from applyView; decides apply or skip and remembers the health for the idle check. */
    beforeApply(key: string, layout: SavedLayout, appliesTo: AppliesTo): { apply: boolean; anchors: Map<string, LayoutAnchor> };
    /** Called once all edits were tried: confirms pending rebinds when every edit using them applied, else fails the attempt. */
    afterApply(key: string, appliedSignatures: Set<string>): Promise<void>;
    /** At idle (≥ 2 s after load): records hits, stores soft-drift overrides, records hard drift and schedules repair (Task 6). */
    idleCheck(key: string, layout: SavedLayout, appliesTo: AppliesTo): Promise<void>;
    backfill(entry: LayoutEntry): Promise<void>; // writes fingerprints/baseline into an old view once all anchors resolve
    clearView(viewId: string): Promise<void>;   // on save or delete of a view
    abort(): void;                               // view toggled, site turned off, editor opened
  }
  ```

- [ ] **Step 1: Write the failing tests**

- A view with fingerprints whose expected anchor is missing at the idle check is skipped: the page is unchanged, and the shape records `lastFailure.kind === "missing"`.
- The same anchor missing in an earlier `applyView` call but present at the idle check is applied, and no failure is recorded (lazy-loading case).
- Soft drift applies the view and writes an override only for that shape; another shape of the same view still compares against the as-saved fingerprint.
- A pending rebind whose edits all apply is confirmed by `afterApply`; one whose edit fails is dropped and counts one failed attempt.
- An old view without fingerprints applies exactly as before; it is backfilled once all its anchors resolve, and the layout's `edits` are unchanged.
- Saving or deleting a view clears its shapes.
- Every write re-reads `altview_heal:<domain>` before merging (two-tab case).

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run tests/unit/heal-runtime.test.ts tests/unit/layout-authoring-content.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

In `applyView`, for each entry with `layout.fingerprints`, call `beforeApply` before its edits. Skip the entry when `apply` is false, and pass the substituted anchors into `tryEdit`. Entries with fingerprints skip the `pageStructure(...) === entry.layout.structure` match and are matched by `appliesTo` and kind only. Entries without fingerprints keep today's path. Schedule `idleCheck` with `requestIdleCallback` (timeout 5 s), no earlier than 2 s after load.

- [ ] **Step 4: Run the tests and see them pass**

Run: `pnpm vitest run tests/unit && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/content/heal-runtime.ts src/content/layout-authoring.ts tests/unit/heal-runtime.test.ts tests/unit/layout-authoring-content.test.ts
git commit -m "Skip drifted saved views and absorb small changes"
```

### Task 6: Rule-based repair

**Files:**
- Create: `src/content/repair.ts`
- Modify: `src/content/heal-runtime.ts` (`idleCheck` starts an attempt)
- Test: `tests/unit/repair.test.ts`

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces:
  ```ts
  export type Chooser = (saved: ElementFingerprint, candidates: ElementFingerprint[], signal: AbortSignal) => Promise<number | "none" | "unavailable">; // 1-based
  export function candidatesFor(saved: ElementFingerprint, doc: Document): HTMLElement[]; // same tag family, inside the landmark if it still exists, isPageElement, ≤ 50
  export function ruleChoice(saved: ElementFingerprint, candidates: HTMLElement[]): { element: HTMLElement } | { tie: HTMLElement[] } | null; // tie = top candidates ≥ 0.5, at most 5
  export function runRepairAttempt<T>(broken: { id: string; saved: ElementFingerprint }[], choose: Chooser,
    locate: (element: HTMLElement) => T | null, signal: AbortSignal):
    Promise<{ rebinds: Record<string, { target: T; fingerprint: ElementFingerprint }>; modelCalls: number } | null>;
  ```
  Tag families: `div/section/article/aside/main` together; `ul/ol` together; any other tag only matches itself.

- [ ] **Step 1: Write the failing tests**

- On a page where `#rso` lost its id and gained a wrapper, `ruleChoice` returns that element (≥ 0.75 and lead ≥ 0.15, or ≥ 0.6, lead ≥ 0.3 and label match ≥ 0.5) with zero model calls; so does a lone candidate at about 0.65 with the same label (a block that lost its id and gained one wrapper), while a lone look-alike with a different label, any candidate when the saved label is empty, one between 0.6 and 0.75 without a 0.3 lead, and one between 0.5 and 0.6 are a tie for the model, and one below 0.5 is no repair.
- With two near-identical candidates it returns a `tie` of at most 5, and `runRepairAttempt` calls `choose` once for that element.
- `choose` returning `"none"`, `"unavailable"`, an out-of-range number or throwing fails that element, and the attempt returns `null` when any element fails.
- More than 5 broken elements: no attempt, and `heal-runtime` calls `giveUp`.
- `locate` returning `null` (not uniquely resolvable) fails the attempt.
- Aborting the signal mid-attempt resolves to `null` with no storage writes.
- An attempt that runs past 10 s is aborted.
- A rebind from a successful attempt is stored as `pending`, and the page's DOM is unchanged after the attempt.

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run tests/unit/repair.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

For saved views, `locate` is `anchorFor`. The chooser in this task always returns `"unavailable"`; Task 7 replaces it. `heal-runtime` checks `mayAttempt` on freshly read state, calls `startAttempt`, runs the attempt with `AbortSignal.any([own, AbortSignal.timeout(ATTEMPT_TIMEOUT_MS)])`, stops after `MAX_CALLS_PER_ATTEMPT` model calls, and records `addModelCalls`.

- [ ] **Step 4: Run the tests and see them pass**

Run: `pnpm vitest run tests/unit && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/content/repair.ts src/content/heal-runtime.ts tests/unit/repair.test.ts
git commit -m "Repair drifted views by rule-based candidate scoring"
```

### Task 7: On-device model tie-break

**Files:**
- Create: `src/content/repair-model.ts`
- Modify: `src/content/heal-runtime.ts` (use `chooseCandidate` as the chooser)
- Test: `tests/unit/repair-model.test.ts`

**Interfaces:**
- Consumes: `Chooser` (Task 6).
- Produces:
  ```ts
  export function describeFingerprint(fp: ElementFingerprint): string; // plain text, ≤ 300 chars, no class names beyond the 5 stored
  export const chooseCandidate: Chooser;
  ```

- [ ] **Step 1: Confirm the round trip in real Chrome**

Build with `pnpm run build`, load `dist` unpacked in Chrome stable, and from a temporary content-script call on `google.com/search` run `LanguageModel.availability()`, `create()` and one `prompt()` with a `responseConstraint`. Record the result and timings in the PR description. If `create()` or `prompt()` fails from the content script's isolated world, stop this task: ship with the `"unavailable"` chooser and report back. An offscreen document is a separate, approved change.

- [ ] **Step 2: Write the failing tests** (stub `globalThis.LanguageModel`)

- `availability()` returning `"downloadable"`, `"downloading"` or `"unavailable"`, or no `LanguageModel` at all, gives `"unavailable"`, and `create` is never called.
- The prompt includes the saved description and numbered candidates `1.` to `n.`, and says labels may be in any language. The `responseConstraint` is `{ type: "object", properties: { choice: { enum: [1, …, n, "none"] } }, required: ["choice"], additionalProperties: false }`.
- `{"choice":2}` gives `2`; `{"choice":"none"}`, `{"choice":9}`, non-JSON and a rejected promise give `"none"`.
- The session is destroyed in every case, and the signal is passed to `create` and `prompt`.

- [ ] **Step 3: Run them and see them fail**

Run: `pnpm vitest run tests/unit/repair-model.test.ts`
Expected: FAIL.

- [ ] **Step 4: Implement `src/content/repair-model.ts`**

Use the same `ModelOptions` (`en` text in and out) as `settings/layout-ai.ts`.

- [ ] **Step 5: Run the tests and see them pass**

Run: `pnpm vitest run tests/unit && pnpm typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/content/repair-model.ts src/content/heal-runtime.ts tests/unit/repair-model.test.ts
git commit -m "Break repair ties with the on-device model"
```

### Task 8: Google roles and baseline check

**Files:**
- Create: `src/content/adapters/google-roles.ts`
- Modify: `src/content/adapters/google-search-adapter.ts` (`probe`, the role entry points, remove `.g` fallbacks), `src/content/adapters/google-search-safety.ts` (new reason), the content startup that creates the adapter (pass learned locators)
- Test: `tests/unit/google-roles.test.ts`, `tests/unit/google-live-structure.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 3, 6, 7; fixture `tests/fixtures/google-search-2026-12-15.html` (prerequisite).
- Produces:
  ```ts
  export type GoogleRole = "resultsGrid" | "centerColumn" | "resultsList" | "resultItem" | "rightRail";
  export const REQUIRED_ROLES: readonly GoogleRole[]; // all but rightRail
  export const GOOGLE_ROLE_FINGERPRINTS: Record<GoogleRole, ElementFingerprint>; // captured from the 2026-12-15 fixture
  export function resolveRole(doc: Document, role: GoogleRole, learned?: RoleLocator): HTMLElement[];
  export function checkBaseline(doc: Document, learned: Partial<Record<GoogleRole, RoleLocator>>):
    { ok: true; elements: Partial<Record<GoogleRole, HTMLElement>> } | { ok: false; role: GoogleRole; failure: FailureKind };
  export function roleLocatorFor(element: HTMLElement): RoleLocator | null; // id when stable, else path under the nearest landmark with an id
  ```
  New `SafetyReason` `"BASELINE_DRIFT"` with text "Google changed this page's layout, so its own layout was kept."
  Primary locators: `resultsGrid` `#rcnt` (computed `display: grid`), `centerColumn` `#center_col`, `resultsList` `#rso`, `resultItem` `.tF2Cxc, [data-snc]` (≥ 3), `rightRail` `#rhs`.

**As built:** see the spec, section 2, "As built". In short: primary selector first and learned locators only as a fallback; nesting checks; `#rcnt` may be grid, flex or block; `resultItem` is `.tF2Cxc, [data-snc], .g` judged against the list's titled blocks rather than a flat "≥ 3" (older supported fixtures carry one or two results, some pages none); `.g` stays (seven of ten fixtures use only `.g`), so the "no `.g`" assertion below was dropped; role fingerprints ship with empty labels; path locators are child paths; drift is recorded only after the adapter's 20 s readiness wait; heal writes hold a Web Lock per storage key. The repair glue lives in `src/content/adapters/google-heal.ts`.

- [ ] **Step 1: Write the failing tests**

- On the 2026-12-15 fixture, `checkBaseline` is ok.
- With `#rso` renamed, it fails with `resultsList/missing`; with a learned `{ kind: "id", id: <new id> }`, it is ok.
- With two `.tF2Cxc` items it fails `resultItem/missing`; with no `#rhs` it is still ok.
- `resolveRole` with a `path` locator walks children by tag and never calls `querySelector` with stored text (spy on `querySelector`).
- In `google-live-structure.test.ts`: when `checkBaseline` fails, `probe` declines with `BASELINE_DRIFT`, the page is untouched, and the heal shape `shapeKey(domain, "search", "/search", "google")` records the failure.
- No adapter code path references `.g` (assert on the source with `readFileSync`).

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run tests/unit/google-roles.test.ts tests/unit/google-live-structure.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Call `checkBaseline` at the start of `probe`, before `findAiOverviewContainers`. The adapter's lookups of these five elements go through the elements returned by `checkBaseline`; other selector uses stay as they are. Google repair uses `runRepairAttempt` with `locate = roleLocatorFor`. A role's saved fingerprint is the matching entry in `GOOGLE_ROLE_FINGERPRINTS`.

- [ ] **Step 4: Run all tests and see them pass**

Run: `pnpm test && pnpm typecheck`
Expected: PASS, including existing Google suites.

- [ ] **Step 5: Commit**

```bash
git add src/content/adapters tests/unit/google-roles.test.ts tests/unit/google-live-structure.test.ts
git commit -m "Check Google's page against named roles and heal them"
```

### Task 9: Configuration Center states

**Files:**
- Modify: `src/settings/layout-library.ts` (view cards, delete path), `src/settings/site-preferences.ts` (Google section)
- Test: `tests/unit/layout-library.test.ts`, `tests/unit/google-layout-settings.test.ts`

**Interfaces:**
- Consumes: `readHealState`, `healKey`, `undoRepair`, `resetBudget`, `shapeKey` (Task 3).

- [ ] **Step 1: Write the failing tests**

- A view with any confirmed rebind shows "Repaired automatically after the site changed" and an "Undo repair" button. Clicking it applies `undoRepair` to every shape of that view.
- A view whose shape is given up shows "The site changed and this view could not be repaired" and "Edit view", which opens the editor the same way the existing edit action does.
- The Google section shows "Google changed its page; the alternate view is off until AltView can match it again" with "Try again" when the `google` shape is given up; clicking it applies `resetBudget`.
- Deleting a view removes its shapes from `altview_heal:<domain>`.
- Nothing is shown when the heal store is empty.

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run tests/unit/layout-library.test.ts tests/unit/google-layout-settings.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Use the existing card and section markup patterns. Add no new styles beyond one status line.

- [ ] **Step 4: Run the tests and see them pass**

Run: `pnpm test && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/settings tests/unit/layout-library.test.ts tests/unit/google-layout-settings.test.ts
git commit -m "Show repaired and given-up views in the Configuration Center"
```

### Task 10: End-to-end survival and privacy note

**Files:**
- Create: `tests/e2e/layout-drift.spec.ts`, `tests/fixtures/drift-feed-before.html`, `tests/fixtures/drift-feed-after.html`
- Modify: `../PRIVACY.md` (local storage section)

- [ ] **Step 1: Write the e2e test**

1. Save a view on `drift-feed-before.html` that hides one block.
2. Load the same URL serving `drift-feed-after.html`, where the block lost its id and gained a wrapper. Assert the block is visible (view skipped) and stays visible for 5 s (no late rearrangement).
3. Reload after 61 s of mocked time. Assert the block is hidden (pending rebind applied) and the Configuration Center shows "Repaired automatically after the site changed".

- [ ] **Step 2: Run it**

Run: `pnpm test:e2e -- layout-drift`
Expected: PASS.

- [ ] **Step 3: Add one sentence to `PRIVACY.md`**

"To keep your views working when a site changes, AltView stores short labels from the page parts a view uses (such as headings) in your browser's local extension storage; they never leave your device."

- [ ] **Step 4: Full check**

Run: `pnpm typecheck && pnpm test && pnpm test:e2e`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tests/e2e/layout-drift.spec.ts tests/fixtures/drift-feed-*.html ../PRIVACY.md
git commit -m "Add end-to-end drift repair test and privacy note"
```
