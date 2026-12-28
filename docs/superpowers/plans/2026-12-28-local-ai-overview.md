# Local AI Overview (Phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a strictly on-device Local AI Overview with follow-up chat to Google Search **All** pages whenever Google's native AI Overview is absent, grounded in the current page's organic results plus local search/click history and optional Chrome browsing history.

**Architecture:** The Google Search content script extracts SERP evidence, mounts an adaptive Local AI Overview card in the side column (or above `#rhs` Knowledge Panel when configured), and streams responses over a `chrome.runtime.connect` port (`altview-local-ai-overview`) from a modular Background Research Engine (`EvidenceSource` + `ContextRanker` + `ModelRunner` wrapping Chrome's `LanguageModel`). Clean `EvidenceSource` and `ModelRunner` interfaces leave Phase 2 remote providers (Exa/Perplexity/Reddit) and future local runtimes (offscreen/WebGPU) as drop-in extensions.

**Tech Stack:** TypeScript, Chrome Manifest V3 (`chrome.storage.local`, `chrome.storage.sync`, `chrome.runtime.connect`, optional `chrome.history`, Chrome Prompt API `LanguageModel`), esbuild, Vitest + jsdom.

**Spec:** `docs/superpowers/specs/2026-12-28-local-ai-overview-design.md`

## Global Constraints

- **Strictly local in Phase 1:** Zero network requests for search, research, or LLM inference; PostHog telemetry must never receive search queries, history, or prompts.
- **Permissions:** `history` must be declared in `optional_permissions` (never required `permissions`); never trigger `LanguageModel` download without direct `UserActivation` in an extension page.
- **Fail-closed Google Search layout:** All DOM mutations on `google.com` must be recorded in `TransactionLedger` and cleanly removed on `restore()` or when Google's native AI Overview arrives late.
- **Context budget:** Prompt input must stay within ~9,000 characters total so Gemini Nano (~4k–6k token window) retains headroom for follow-up chat turns.
- **Safe rendering:** Never pass model output or page snippets to `innerHTML`; build all UI nodes via `createElement` / `textContent`.
- **Incognito boundary:** When `chrome.extension.inIncognitoContext` is true, disable both reading and writing `altview_local_search_log` and `chrome.history`.

## Review Focus

1. **Streaming chunk variance:** Chrome's `promptStreaming()` may yield either incremental deltas or cumulative full strings; `ModelRunner` must normalize both without duplicating text (tested in Task 5).
2. **Adversarial / HTML content in SERP snippets or model output:** Raw `<script>`, `<img onerror=...>`, or `javascript:` links must render as harmless text and never execute (tested in Task 6).
3. **Late-arriving native Google AI Overview mid-stream:** Must immediately send `ABORT`, cancel the settle/stream, and remove the Local AI Overview cleanly via `TransactionLedger` so Google's native overview takes over with zero orphan DOM (tested in Task 7).
4. **MV3 service worker / port disconnect before follow-up:** If the port drops between the initial overview and a follow-up question, the client must reconnect and re-seed context so follow-up chat still works (tested in Task 5 & Task 6).
5. **Incognito & opt-out enforcement:** Turning off `googleSearchLocalAiOverview` or browsing in Incognito must immediately prevent history reads and search/click writes (tested in Task 2 & Task 4).

---

### Task 1: Shared Preferences, Protocol Contracts, and Prompt API Streaming Typings

**Files:**
- Modify: `extension/manifest.json`
- Modify: `extension/src/shared/types.ts:217-275`
- Modify: `extension/src/shared/storage.ts`
- Modify: `extension/src/shared/language-model.ts`
- Create: `extension/src/shared/local-ai-protocol.ts`
- Test: `extension/tests/unit/local-ai-preferences.test.ts`

**Interfaces:**
- Produces in `extension/src/shared/types.ts`:
  - `UserPreferences.googleSearchLocalAiOverview: boolean` (default `true`)
  - `UserPreferences.googleSearchKnowledgePanelMode: "above" | "keep-only"` (default `"above"`)
- Produces in `extension/src/shared/storage.ts`:
  - `STORAGE_KEYS.LOCAL_SEARCH_LOG = "altview_local_search_log"`
- Produces in `extension/src/shared/language-model.ts`:
  - `ModelSession.promptStreaming(input: string, options?: { signal?: AbortSignal }): AsyncIterable<string>`
  - `PromptApi.create(options: ModelOptions & { signal?: AbortSignal; monitor?: (target: EventTarget) => void; initialPrompts?: Array<{ role: "system" | "user" | "assistant"; content: string }> }): Promise<ModelSession>`
- Produces in `extension/src/shared/local-ai-protocol.ts`:
  - `LOCAL_AI_PORT_NAME = "altview-local-ai-overview"`
  - Types: `SerpResult`, `LocalHistoryItem`, `SearchLogEntry`, `ResearchRequest`, `EvidenceItem`, `EvidenceSource`, `ModelRunner`, `LocalAiClientMessage`, `LocalAiServerMessage`

- [ ] **Step 1: Write the failing test**

Create `extension/tests/unit/local-ai-preferences.test.ts` asserting:
- `DEFAULT_PREFERENCES.googleSearchLocalAiOverview === true`
- `DEFAULT_PREFERENCES.googleSearchKnowledgePanelMode === "above"`
- `normalizeUserPreferences({ googleSearchLocalAiOverview: false, googleSearchKnowledgePanelMode: "keep-only" })` preserves both values, and invalid values fall back to defaults.
- `STORAGE_KEYS.LOCAL_SEARCH_LOG === "altview_local_search_log"`.
- `extension/manifest.json` includes `"history"` in `optional_permissions` and NOT in `permissions`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter altview exec vitest run tests/unit/local-ai-preferences.test.ts`
Expected: FAIL (missing fields / key / permission).

- [ ] **Step 3: Implement manifest, preferences, Prompt API typings, and protocol contracts**

- Add `"history"` to `optional_permissions` in `extension/manifest.json`.
- Add `googleSearchLocalAiOverview` and `googleSearchKnowledgePanelMode` to `UserPreferences` in `extension/src/shared/types.ts` and defaults + normalization in `extension/src/shared/storage.ts`, plus `LOCAL_SEARCH_LOG: "altview_local_search_log"` in `STORAGE_KEYS`.
- Extend `extension/src/shared/language-model.ts` with `promptStreaming` on `ModelSession` and optional `initialPrompts` on `PromptApi.create`.
- Create `extension/src/shared/local-ai-protocol.ts` exporting `LOCAL_AI_PORT_NAME`, `SerpResult`, `LocalHistoryItem`, `SearchLogEntry`, `ResearchRequest`, `EvidenceItem`, `EvidenceSource`, `ModelRunner`, `LocalAiClientMessage` (`START`, `FOLLOW_UP`, `ABORT`, `OPEN_SETTINGS`), and `LocalAiServerMessage` (`AVAILABILITY`, `CONTEXT_SUMMARY`, `CHUNK`, `DONE`, `ERROR`).

- [ ] **Step 4: Run test and typecheck**

Run: `pnpm --filter altview exec vitest run tests/unit/local-ai-preferences.test.ts && pnpm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/manifest.json extension/src/shared/types.ts extension/src/shared/storage.ts extension/src/shared/language-model.ts extension/src/shared/local-ai-protocol.ts extension/tests/unit/local-ai-preferences.test.ts
git commit -m "feat(local-ai): add preferences, optional history permission, and protocol types"
```

---

### Task 2: Local Search & Click Log Store

**Files:**
- Create: `extension/src/shared/local-search-log.ts`
- Test: `extension/tests/unit/local-search-log.test.ts`

**Interfaces:**
- Consumes: `STORAGE_KEYS.LOCAL_SEARCH_LOG` (`storage.ts`), `SearchLogEntry` (`local-ai-protocol.ts`)
- Produces in `extension/src/shared/local-search-log.ts`:
  - `tokenizeQuery(text: string): string[]` (lowercased, punctuation-stripped, stopwords removed, unique tokens)
  - `recordSearchQuery(query: string, opts?: { now?: number; incognito?: boolean }): Promise<SearchLogEntry | null>`
  - `recordResultClick(query: string, click: { title: string; domain: string; url: string }, opts?: { now?: number; incognito?: boolean }): Promise<void>`
  - `getSearchLog(opts?: { now?: number; incognito?: boolean }): Promise<SearchLogEntry[]>`
  - `clearSearchLog(): Promise<void>`

- [ ] **Step 1: Write the failing test**

Create `extension/tests/unit/local-search-log.test.ts` covering:
- `recordSearchQuery` appends a normalized entry and returns it; repeated identical query within 5 minutes updates timestamp instead of duplicating.
- `recordResultClick` attaches clicked `{ title, domain, url }` to the matching recent query entry (capped at 5 unique clicks per entry).
- Pruning enforces max **500 entries** and drops entries older than **90 days**.
- `clearSearchLog` empties `altview_local_search_log`.
- Review Focus #5: when `incognito: true`, `recordSearchQuery` returns `null`, `recordResultClick` is a no-op, and `getSearchLog` returns `[]` without touching storage.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter altview exec vitest run tests/unit/local-search-log.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `extension/src/shared/local-search-log.ts`**

Implement `tokenizeQuery`, `recordSearchQuery`, `recordResultClick`, `getSearchLog`, and `clearSearchLog` using `chrome.storage.local` under `STORAGE_KEYS.LOCAL_SEARCH_LOG`, enforcing the 500-entry ring buffer, 90-day TTL (`90 * 24 * 60 * 60 * 1000`), and `incognito ?? chrome.extension?.inIncognitoContext` guard.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter altview exec vitest run tests/unit/local-search-log.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/src/shared/local-search-log.ts extension/tests/unit/local-search-log.test.ts
git commit -m "feat(local-ai): add bounded local search and click log store"
```

---

### Task 3: Smart Auto-Trigger Classifier & Google SERP Extractor

**Files:**
- Create: `extension/src/content/local-ai-query.ts`
- Create: `extension/src/content/local-ai-serp.ts`
- Test: `extension/tests/unit/local-ai-query.test.ts`
- Test: `extension/tests/unit/local-ai-serp.test.ts`

**Interfaces:**
- Consumes: `tokenizeQuery` (`local-search-log.ts`), `SerpResult` (`local-ai-protocol.ts`)
- Produces in `extension/src/content/local-ai-query.ts`:
  - `extractSearchQuery(doc: Document): string | null` (reads `?q=` URL param, falling back to `textarea[name="q"], input[name="q"]`)
  - `classifyQueryTrigger(query: string, recentQueries?: Array<{ query: string; timestamp: number }>, now?: number): "auto" | "manual"`
- Produces in `extension/src/content/local-ai-serp.ts`:
  - `extractSerpEvidence(doc: Document, maxResults?: number): { serpResults: SerpResult[]; paaQuestions: string[] }`
  - `attachResultClickTracker(doc: Document, query: string, onClick: (click: { title: string; domain: string; url: string }) => void): () => void`

- [ ] **Step 1: Write the failing tests**

- `extension/tests/unit/local-ai-query.test.ts`:
  - `"gmail"`, `"github"`, `"amazon.com"`, `"weather"` → `"manual"`.
  - `"best ergonomic chair under 500"`, `"vitest vs jest"`, `"how to fix chrome mv3 port disconnect"`, `"excalidraw alternative"` → `"auto"`.
  - Short 2-word query `"standing desk"` returns `"auto"` when a query from 10 minutes ago shares a meaningful token (e.g. `"ergonomic desk review"`), and `"manual"` if the prior query was > 15 minutes ago or unrelated.
- `extension/tests/unit/local-ai-serp.test.ts`:
  - Extracts top 6–8 organic results (`index` 1-based, `title`, `url`, `domain`, `snippet`) from realistic Google result markup, skipping ads/sponsored links and non-HTTP URLs, and extracts up to 4 People Also Ask questions.
  - `attachResultClickTracker` fires `onClick` on organic `#search a[href]` clicks and cleans up listener when the returned detach function is called.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter altview exec vitest run tests/unit/local-ai-query.test.ts tests/unit/local-ai-serp.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `local-ai-query.ts` and `local-ai-serp.ts`**

- Implement `extractSearchQuery` and `classifyQueryTrigger` using the spec's rules: 3+ words, OR research/question signals (`how`, `why`, `what`, `which`, `vs`, `versus`, `best`, `compare`, `review`, `price`, `alternative`, `error`, `fix`, `?`), OR keyword overlap with a search in the last 15 minutes; bare domains/URLs return `"manual"`.
- Implement `extractSerpEvidence` (default `maxResults = 8`, max 4 PAA questions, truncating individual snippets to 280 chars) and `attachResultClickTracker`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter altview exec vitest run tests/unit/local-ai-query.test.ts tests/unit/local-ai-serp.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/src/content/local-ai-query.ts extension/src/content/local-ai-serp.ts extension/tests/unit/local-ai-query.test.ts extension/tests/unit/local-ai-serp.test.ts
git commit -m "feat(local-ai): add smart query classifier and SERP evidence extractor"
```

---

### Task 4: Evidence Sources, Context Ranker, and Prompt Builder

**Files:**
- Create: `extension/src/background/research/evidence-sources.ts`
- Create: `extension/src/background/research/context-ranker.ts`
- Test: `extension/tests/unit/local-ai-research-context.test.ts`

**Interfaces:**
- Consumes: `EvidenceSource`, `EvidenceItem`, `ResearchRequest`, `LocalHistoryItem` (`local-ai-protocol.ts`), `getSearchLog`, `tokenizeQuery` (`local-search-log.ts`)
- Produces in `extension/src/background/research/evidence-sources.ts`:
  - `createGoogleSerpSource(): EvidenceSource`
  - `createLocalHistorySource(deps?: { hasHistoryPermission?: () => Promise<boolean>; searchChromeHistory?: (q: chrome.history.HistoryQuery) => Promise<chrome.history.HistoryItem[]> }): EvidenceSource`
  - `isNoisyHistoryUrl(url: string): boolean`
- Produces in `extension/src/background/research/context-ranker.ts`:
  - `rankHistoryItems(query: string, items: LocalHistoryItem[], now?: number): { sessionTrail: LocalHistoryItem[]; relevantMatches: LocalHistoryItem[] }`
  - `buildResearchPrompts(request: ResearchRequest, evidence: EvidenceItem[], now?: number): { systemPrompt: string; userPrompt: string; usedHistory: LocalHistoryItem[] }`

- [ ] **Step 1: Write the failing test**

Create `extension/tests/unit/local-ai-research-context.test.ts` testing:
- `GoogleSerpSource` converts `request.serpResults` (up to 8) + `request.paaQuestions` (up to 4) into `EvidenceItem[]`.
- `LocalHistorySource`:
  - Returns `[]` when `request.useHistory === false` or `request.incognito === true` (Review Focus #5).
  - Combines AltView search log with `chrome.history.search` results only when `hasHistoryPermission()` resolves `true`.
  - Filters out noisy/private URLs (`chrome://`, `/login`, `/signin`, `/oauth`, `google.com/search`, `google.com/url`).
- `rankHistoryItems`:
  - Separates recent session trail (up to 4 searches from last 30 minutes) from top 3–5 keyword-matched historical items scored by token overlap × recency decay + click/visit boost.
- `buildResearchPrompts`:
  - Total `systemPrompt.length + userPrompt.length <= 9000` even when fed 8 huge snippets and 50 history items.
  - Numbers SERP results `[1]`..`[N]` and instructs the model to cite them inline and only use history when genuinely relevant.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter altview exec vitest run tests/unit/local-ai-research-context.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `evidence-sources.ts` and `context-ranker.ts`**

Implement both modules with strict character budgets (SERP section capped at 3,500 chars, history section capped at 2,000 chars, overall prompt <= 9,000 chars).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter altview exec vitest run tests/unit/local-ai-research-context.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/src/background/research/evidence-sources.ts extension/src/background/research/context-ranker.ts extension/tests/unit/local-ai-research-context.test.ts
git commit -m "feat(local-ai): add evidence sources, context ranker, and prompt builder"
```

---

### Task 5: `ModelRunner` & Background Research Engine (Port Streaming)

**Files:**
- Create: `extension/src/background/research/model-runner.ts`
- Create: `extension/src/background/research/research-engine.ts`
- Modify: `extension/src/background/service-worker.ts`
- Test: `extension/tests/unit/local-ai-research-engine.test.ts`

**Interfaces:**
- Consumes: `languageModel`, `MODEL_OPTIONS` (`language-model.ts`), `LOCAL_AI_PORT_NAME`, `ModelRunner`, `EvidenceSource`, `LocalAiClientMessage`, `LocalAiServerMessage` (`local-ai-protocol.ts`), `createGoogleSerpSource`, `createLocalHistorySource` (`evidence-sources.ts`), `buildResearchPrompts` (`context-ranker.ts`)
- Produces in `extension/src/background/research/model-runner.ts`:
  - `normalizeStreamChunk(accumulated: string, chunk: string): { delta: string; fullText: string }`
  - `createChromeModelRunner(): ModelRunner`
- Produces in `extension/src/background/research/research-engine.ts`:
  - `createResearchPortHandler(deps: { runner: ModelRunner; sources: EvidenceSource[]; openSettings: () => void }): (port: chrome.runtime.Port) => void`
  - `installLocalAiOverview(): void`

- [ ] **Step 1: Write the failing test**

Create `extension/tests/unit/local-ai-research-engine.test.ts` testing:
- Review Focus #1: `normalizeStreamChunk` produces identical `delta` and `fullText` for both incremental chunks (`"Hello"`, `" world"`) and cumulative chunks (`"Hello"`, `"Hello world"`).
- On port connect, immediately posts `{ type: "AVAILABILITY", state }`.
- On `START`: gathers evidence, posts `CONTEXT_SUMMARY`, creates a session with `systemPrompt`, streams `CHUNK` messages, and posts `DONE`.
- On `FOLLOW_UP`: reuses the open session for multi-turn chat, streams `CHUNK` + `DONE`.
- Review Focus #4: if `FOLLOW_UP` arrives on a fresh/reconnected port with `priorSummary` (no active session), creates a new session seeded with the original query + `priorSummary` and answers the follow-up.
- On `ABORT` or `port.onDisconnect`: aborts the active `AbortController` and destroys the model session.
- On `OPEN_SETTINGS`: calls `openSettings()` (`chrome.runtime.openOptionsPage()`).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter altview exec vitest run tests/unit/local-ai-research-engine.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `model-runner.ts`, `research-engine.ts`, and wire into `service-worker.ts`**

- Implement `normalizeStreamChunk` and `createChromeModelRunner` (with `availability`, `createSession`, `promptStreaming`, `destroy`). Note: if `promptStreaming` is absent on a session mock/build, gracefully fall back to `prompt()` as a single chunk.
- Implement `createResearchPortHandler` and `installLocalAiOverview` registering `chrome.runtime.onConnect` for `LOCAL_AI_PORT_NAME`.
- Call `installLocalAiOverview()` in `extension/src/background/service-worker.ts`.

- [ ] **Step 4: Run test and typecheck**

Run: `pnpm --filter altview exec vitest run tests/unit/local-ai-research-engine.test.ts && pnpm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/src/background/research/model-runner.ts extension/src/background/research/research-engine.ts extension/src/background/service-worker.ts extension/tests/unit/local-ai-research-engine.test.ts
git commit -m "feat(local-ai): add streaming model runner and background research engine"
```

---

### Task 6: Local AI Overview UI Component

**Files:**
- Create: `extension/src/content/local-ai-view.ts`
- Test: `extension/tests/unit/local-ai-view.test.ts`

**Interfaces:**
- Consumes: `SerpResult` (`local-ai-protocol.ts`)
- Produces in `extension/src/content/local-ai-view.ts`:
  - `interface LocalAiViewCallbacks { onGenerate(): void; onRegenerate(): void; onRetryWithoutHistory(): void; onFollowUp(message: string): void; onStop(): void; onHide(): void; onOpenSettings(): void; onCitationClick(index: number): void }`
  - `class LocalAiOverviewView`:
    - `readonly root: HTMLElement` (marked `data-myspace-managed="true"`, `data-altview-local-ai="true"`)
    - `renderManualPrompt(): void`
    - `renderDownloadablePrompt(): void`
    - `renderDownloading(progress?: number): void`
    - `beginOverviewStream(): void`
    - `updateOverviewText(fullText: string, serpResults: SerpResult[]): void`
    - `finishOverviewStream(): void`
    - `setContextSummary(serpCount: number, historyItems: Array<{ label: string; source: "search-log" | "chrome-history" }>, historyConnected: boolean, usedHistory: boolean): void`
    - `appendFollowUpUser(message: string): void`
    - `updateFollowUpAnswer(fullText: string, serpResults: SerpResult[]): void`
    - `finishFollowUpStream(): void`
    - `renderError(message: string): void`
    - `destroy(): void`

- [ ] **Step 1: Write the failing test**

Create `extension/tests/unit/local-ai-view.test.ts` testing:
- Header renders `AI Overview` title, `On-device` badge, Regenerate button, and Hide button; clicking Hide calls `onHide`.
- Review Focus #2: `updateOverviewText` with `"<img src=x onerror=alert(1)> **Bold** [1]\n- Item <script>evil()</script> [2]"` renders safe DOM nodes (`<strong>`, `<ul>/<li>`, clickable `[1]`/`[2]` citation buttons) with zero `<script>` or `<img>` elements created.
- Clicking citation `[1]` invokes `onCitationClick(1)`.
- Context disclosure bar toggles open/closed, lists history labels, shows *"Retry without history"* (calls `onRetryWithoutHistory`), and shows *"Include Chrome history → Settings"* link when `historyConnected === false` (calls `onOpenSettings`).
- Follow-up chat input submits on button click or Enter key (calls `onFollowUp`), shows Stop button while streaming (calls `onStop`), and ignores empty/whitespace submissions.
- `renderManualPrompt()` and `renderDownloadablePrompt()` wire Generate (`onGenerate`) and Enable in Settings (`onOpenSettings`).
- `destroy()` removes `root` from the DOM.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter altview exec vitest run tests/unit/local-ai-view.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `extension/src/content/local-ai-view.ts`**

Build `LocalAiOverviewView` using safe DOM creation (`createElement` / `textContent`), adaptive light/dark styling derived from Google's computed page colors (`color-mix` / inherited text color + subtle Google-like surface & border), markdown-lite parser (paragraphs, bullet lists, `**bold**`, inline `[1]` citation buttons), and accessible ARIA labels.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter altview exec vitest run tests/unit/local-ai-view.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/src/content/local-ai-view.ts extension/tests/unit/local-ai-view.test.ts
git commit -m "feat(local-ai): add adaptive Local AI Overview UI and follow-up chat view"
```

---

### Task 7: `GoogleSearchAdapter` Integration (Settle, Placement, Yield, Restore)

**Files:**
- Create: `extension/src/content/adapters/google-local-ai.ts`
- Modify: `extension/src/content/adapters/google-search-adapter.ts`
- Test: `extension/tests/unit/google-local-ai-adapter.test.ts`

**Interfaces:**
- Consumes: `LocalAiOverviewView` (`local-ai-view.ts`), `extractSearchQuery`, `classifyQueryTrigger` (`local-ai-query.ts`), `extractSerpEvidence`, `attachResultClickTracker` (`local-ai-serp.ts`), `recordSearchQuery`, `recordResultClick`, `getSearchLog` (`local-search-log.ts`), `LOCAL_AI_PORT_NAME`, `LocalAiClientMessage`, `LocalAiServerMessage` (`local-ai-protocol.ts`)
- Produces in `extension/src/content/adapters/google-local-ai.ts`:
  - `class GoogleLocalAiController`:
    - `mount(doc: Document, container: HTMLElement, opts: { prepend?: boolean; recordCreated: (el: HTMLElement) => void; settleMs?: number }): void`
    - `unmount(): void` (cancels settle timer, sends `ABORT`, disconnects port, detaches click tracker, destroys view)

- [ ] **Step 1: Write the failing test**

Create `extension/tests/unit/google-local-ai-adapter.test.ts` testing:
- On a Google Search **All** page with NO native AI Overview and NO other fallback modules (no People Also Ask), `GoogleSearchAdapter.probe()` returns `eligible` when `googleSearchLocalAiOverview === true`, mounts `#myspace-google-side`, and starts `GoogleLocalAiController` after the settle window (~900ms).
- Respects `googleSearchAiOverviewSide === "left"` when no native `#rhs` Knowledge Panel is present.
- When a native `#rhs` Knowledge Panel is present:
  - With `googleSearchKnowledgePanelMode === "above"`, inserts Local AI Overview **above** the Knowledge Panel inside `#rhs` (keeping 2-column layout even if `aiOverviewSide === "left"`).
  - With `googleSearchKnowledgePanelMode === "keep-only"`, does not insert Local AI Overview into `#rhs`.
- Review Focus #3: When a native Google AI Overview streams into the DOM mid-stream, `GoogleSearchAdapter` detects invalidation, calls `unmount()` (sending `ABORT` and removing the Local AI Overview card), and leaves zero orphan `[data-altview-local-ai]` elements.
- `restore()` cleanly removes the Local AI Overview card and restores `#rhs` / `#rcnt` via `TransactionLedger`.
- When `googleSearchLocalAiOverview === false`, adapter behaves identically to prior release (no Local AI Overview mounted, no search logged).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter altview exec vitest run tests/unit/google-local-ai-adapter.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `google-local-ai.ts` and integrate into `google-search-adapter.ts`**

- Implement `GoogleLocalAiController` handling settle timer, `chrome.runtime.connect({ name: LOCAL_AI_PORT_NAME })`, reconnect with `priorSummary` on follow-up if port dropped, availability rendering (`available` / `downloadable` / `downloading` / silent hide on `unavailable`), citation click scroll + brief highlight on the matching organic result, search/click logging (gated by `enabled && googleSearchLocalAiOverview && !incognito`), and clean `unmount()`.
- Update `GoogleSearchAdapter`:
  - Store `localAiOverviewEnabled` and `knowledgePanelMode` in `configure(prefs)`.
  - Log search queries + clicks on eligible Google Search pages (including native AIO pages) when `localAiOverviewEnabled` is on.
  - In `probe()` and `applyFallback()`: allow Local AI Overview to activate the side host when no native AIO is present; support left-column placement when `aiOverviewSide === "left"` and no `#rhs`; support prepending into `#rhs` when `knowledgePanelMode === "above"`.
  - Ensure `teardown()` / `restore()` always calls `this.localAi?.unmount()`.

- [ ] **Step 4: Run new and existing Google adapter tests**

Run: `pnpm --filter altview exec vitest run tests/unit/google-local-ai-adapter.test.ts tests/unit/google-*.test.ts`
Expected: PASS (all new and existing Google Search tests pass with zero regressions).

- [ ] **Step 5: Commit**

```bash
git add extension/src/content/adapters/google-local-ai.ts extension/src/content/adapters/google-search-adapter.ts extension/tests/unit/google-local-ai-adapter.test.ts
git commit -m "feat(local-ai): integrate Local AI Overview into GoogleSearchAdapter"
```

---

### Task 8: Configuration Center UI, Optional `history` Permission, Model Download, and Privacy Docs

**Files:**
- Modify: `extension/config.html`
- Modify: `extension/src/settings/site-preferences.ts`
- Modify: `extension/src/settings/options.ts`
- Modify: `PRIVACY.md`
- Modify: `docs/product-principles.md`
- Test: `extension/tests/unit/local-ai-settings.test.ts`

**Interfaces:**
- Consumes: `UserPreferences` (`types.ts`), `clearSearchLog` (`local-search-log.ts`), `languageModel`, `MODEL_OPTIONS` (`language-model.ts`)

- [ ] **Step 1: Write the failing test**

Create `extension/tests/unit/local-ai-settings.test.ts` testing:
- Toggling `googleSearchLocalAiOverview` and switching `googleSearchKnowledgePanelMode` persists preferences.
- Toggling **Use Chrome browsing history** calls `chrome.permissions.request({ permissions: ["history"] })` on enable (reverts checkbox if denied) and `chrome.permissions.remove({ permissions: ["history"] })` on disable.
- Clicking **Clear local search history** calls `clearSearchLog()` and updates status text.
- On-device AI status displays `Ready` (`available`), `Download required` + visible **Download on-device AI** button (`downloadable`, clicking invokes `LanguageModel.create` with `monitor`), or `Unavailable on this browser` (`unavailable`).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter altview exec vitest run tests/unit/local-ai-settings.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement settings UI and update `PRIVACY.md` + `docs/product-principles.md`**

- Add controls to the Google Search preferences section in `extension/config.html` and bind them in `extension/src/settings/site-preferences.ts` (and `options.ts` if needed).
- Update `PRIVACY.md` to clearly document:
  - `altview_local_search_log` in `chrome.storage.local` (capped at 500 entries / 90 days, clearable, disabled in Incognito, never synced, never transmitted).
  - Optional `history` permission used strictly on-device for Local AI Overview relevance, never transmitted.
  - Confirmation that PostHog diagnostic reporting never includes search queries, history, or prompts.
- Update `docs/product-principles.md` to describe Local AI Overview and its local-only Phase 1 boundary.

- [ ] **Step 4: Run tests and typecheck**

Run: `pnpm --filter altview exec vitest run tests/unit/local-ai-settings.test.ts && pnpm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/config.html extension/src/settings/site-preferences.ts extension/src/settings/options.ts PRIVACY.md docs/product-principles.md extension/tests/unit/local-ai-settings.test.ts
git commit -m "feat(local-ai): add settings controls, optional history opt-in, and privacy docs"
```

---

### Task 9: End-to-End Integration Test & Full Build Verification

**Files:**
- Create: `extension/tests/integration/local-ai-overview.test.ts`

**Interfaces:**
- Exercises full pipeline: `GoogleSearchAdapter` + `GoogleLocalAiController` ↔ simulated `chrome.runtime.Port` ↔ `createResearchPortHandler` + `GoogleSerpSource` + `LocalHistorySource` + `LocalAiOverviewView`.

- [ ] **Step 1: Write the integration test**

Create `extension/tests/integration/local-ai-overview.test.ts` covering:
- Full search → settle → `START` → `CONTEXT_SUMMARY` → streamed `CHUNK`s → `DONE` → citation click → `FOLLOW_UP` → streamed follow-up answer → `restore()` clean teardown.
- Late native AI Overview injection mid-stream → immediate `ABORT` + clean yield.

- [ ] **Step 2: Run full verification suite**

Run: `pnpm run typecheck && pnpm run test && pnpm run build`
Expected: All unit tests, integration tests, typecheck, and `dist/` build pass with zero errors.

- [ ] **Step 3: Commit**

```bash
git add extension/tests/integration/local-ai-overview.test.ts
git commit -m "test(local-ai): add end-to-end integration test for Local AI Overview"
```

> **Post-build manual check in Chrome:** Load `extension/dist` unpacked in Chrome and test a research query without a Google AI Overview. If Chrome's current build restricts `LanguageModel` inside MV3 service workers (returns `unavailable` in worker while `available` in `config.html`), swap `ModelRunner` in `extension/src/background/research/model-runner.ts` to delegate to a minimal offscreen document (`"offscreen"` permission) per the design spec.
