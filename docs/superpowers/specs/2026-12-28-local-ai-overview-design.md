# Local AI Overview (Phase 1) — Design Document

Date: 2026-12-28
Status: Draft (pending review & approval)
Scope: Phase 1 (strictly on-device) with Phase 2 (remote sources) extension seams

---

## 1. Intent and the Why

When Google Search does not show an AI Overview for a query, users are left scanning links, opening tabs, and piecing together an answer on their own—without any awareness of what they were researching five minutes ago or last week.

AltView already rearranges Google Search to keep AI Overview and regular results side by side, and already integrates Chrome's built-in on-device model (`LanguageModel` / Gemini Nano). This feature extends AltView to generate a **Local AI Overview** directly on the Google Search results page whenever Google's native AI Overview is absent:

- **Decision-oriented answers, not just links:** Synthesize the current search results together with the user's own historical search patterns and browsing context so the answer reflects what they are actually trying to figure out.
- **Interactive follow-up:** Include a follow-up chat box at the bottom of the Local AI Overview so the user can ask clarifying questions in the same context without starting a new search.
- **Strictly local-first (Phase 1):** Validate answer quality, latency, and UX using only Chrome's built-in on-device LLM and local data before introducing slower network-backed research providers (Exa, Perplexity, Reddit) in Phase 2.
- **Local-only privacy guarantee:** User search history and browsing history never leave the browser. Even in Phase 2, any remote provider will only receive impersonal, locally sanitized queries—never raw user history.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals (Phase 1)
1. Display a **Local AI Overview** card on Google Search **All** results pages whenever Google's native AI Overview is absent.
2. Match the visual grammar and ergonomics of Google's AI Overview (light/dark adaptive, readable hierarchy, clickable `[1]` citations pointing to organic results on the page, and a follow-up chat input at the bottom) while clearly labeling it **On-device**.
3. Use **Smart auto-trigger**: auto-generate on informational/research queries after a short settle check; show a lightweight one-click trigger on short/navigational queries.
4. Personalize answers locally using **both** AltView's own search & click log (always local, works from day one) and **Chrome's browsing history** (opt-in via `optional_permissions: ["history"]`).
5. Stream output token-by-token (`promptStreaming`) and keep the session open for follow-up chat on the same page.
6. Respect AltView's existing Google Search layout preferences (Left/Right side placement, clean `restore()` when disabled, yielding immediately if Google's native AI Overview arrives late).
7. Define clean `EvidenceSource` and `ModelRunner` interfaces so Phase 2 (Exa, Perplexity, Reddit, or a future downloadable lightweight model) plugs in without rewriting the UI or orchestration.
8. Update `PRIVACY.md` and product docs to explain local search/browsing history usage clearly.

### Non-Goals (Phase 1)
- No remote network calls for search/research (Exa, Perplexity, Reddit, or any backend proxy) in Phase 1.
- No downloadable third-party LLM weights (WebLLM / ONNX / Transformers.js) in Phase 1.
- No local vector embeddings database; lightweight keyword + recency + session-trail ranking is sufficient for Phase 1.
- No cross-device sync of search history (all history stays in `chrome.storage.local` on the current profile).
- No support for non-Google Search engines or non-"All" Google tabs (Images, News, Videos, Shopping).

### Anti-Goals (What would make this a failure even if it works technically)
- **Leaking history over the network:** Under no circumstances may search logs or Chrome history be sent to PostHog telemetry or any remote server.
- **Racing or breaking Google's native AI Overview:** If Google streams in a native AI Overview, AltView must abort the local run and yield cleanly without layout corruption or orphaned nodes.
- **Burning CPU/battery on trivial lookups:** Auto-running the LLM on `"gmail"`, `"youtube"`, or single-word navigational searches.
- **Silent large downloads:** Triggering Chrome's ~1.5GB on-device model download without an explicit user click.
- **Deceptive UI:** Making the card look indistinguishable from Google's own AI Overview without a clear **On-device** badge and context disclosure.
- **Context bloat / hallucination:** Dumping raw browsing history into Gemini Nano or answering purely from stale model weights instead of grounding in the current page's organic results.

---

## 3. Constraints

- **Chrome Prompt API (`LanguageModel`) limits:** Small context window (~4k–6k tokens total across system prompt, evidence, answer, and follow-up turns) and English-first (`MODEL_OPTIONS` in `extension/src/shared/language-model.ts`). Prompt assembly must enforce a strict character budget (~8,000–10,000 chars total input) so follow-up turns remain reliable.
- **User activation for model download:** Chrome requires a user gesture to trigger downloading a `downloadable` on-device model.
- **Manifest V3 service worker lifecycle:** Service workers suspend when idle. Keeping a `chrome.runtime.connect` port open while streaming and chatting keeps the worker alive during active use, and the client must handle port disconnects gracefully (re-initializing a session with conversation summary if needed).
- **Chrome Web Store & permissions:** `chrome.history` must be declared in `optional_permissions` (not required `permissions`) so install-time warnings do not increase and users explicitly opt in.
- **Fail-closed Google Search adapter invariants:** `GoogleSearchAdapter` uses `TransactionLedger` for all DOM mutations so toggling AltView off (`restore()`) or hitting a safety violation leaves the page cleanly restored. All Local AI Overview DOM elements must be tracked and cleanly removed on `restore()` / teardown.

---

## 4. Approaches Considered

### Approach A: Background Service Worker Orchestrator + Port Streaming *(Selected)*
- **How it works:** Content script extracts SERP evidence, mounts the Local AI Overview UI, and connects via `chrome.runtime.connect` to the background service worker. The background worker runs the Research Engine (`EvidenceSource` providers, context ranker, `ModelRunner` wrapping `LanguageModel`), streams tokens back over the port, and holds the active chat session.
- **Trade-offs:** Requires port lifecycle and cancellation plumbing; requires verifying `LanguageModel` availability in the MV3 service worker. *(Our call)* If the verification spike finds Chrome restricts `LanguageModel` inside MV3 service workers, `ModelRunner` will use a minimal offscreen document (adding the `"offscreen"` manifest permission) rather than falling back to content-script isolated worlds—giving us a reliable extension-origin runtime that also prepares for future lightweight downloadable models.
- **Why selected:** `chrome.history`, local storage, and future Phase 2 remote API calls (which require background `fetch` to avoid page CORS) all belong in the background layer. Builds the exact Phase 2 pipeline from day one with no extra permissions.

### Approach B: Content-Script LLM + Background History Fetch *(Rejected)*
- **How it works:** Content script fetches matching history via `sendMessage`, calls `LanguageModel` directly on the Google page, and renders tokens inline.
- **Trade-offs:** Simpler initial wiring, but Prompt API availability in content-script isolated worlds is inconsistent across Chrome versions, and Phase 2 remote sources or a future downloadable model would force moving orchestration to the background anyway.

### Approach C: Dedicated Offscreen Document Engine *(Rejected for Phase 1)*
- **How it works:** Add `offscreen` permission and host the LLM, index, and chat sessions in a hidden extension HTML page.
- **Trade-offs:** Best home for future WebGPU/WASM model weights, but adds manifest permission and lifecycle complexity before validating Gemini Nano quality. Because Approach A hides the LLM behind `ModelRunner`, moving to an offscreen document later is a drop-in swap.

---

## 5. Phase 1 Architecture & Behavior

### 5.1 Two-Phase Boundary

```
Content Script (Google Search)          Background Service Worker
┌──────────────────────────────┐        ┌─────────────────────────────────────┐
│ GoogleSearchAdapter          │        │ Research Engine                     │
│  ├─ Settle & AIO check       │  Port  │  ├─ EvidenceSources:                │
│  ├─ Smart auto-trigger       │◄──────►│  │   • GoogleSerpSource (Phase 1)   │
│  ├─ SERP extractor           │ stream │  │   • LocalHistorySource (Phase 1) │
│  ├─ Click logger             │        │  │   • [Exa/Perplexity/Reddit Ph 2] │
│  └─ LocalAiOverviewView      │        │  ├─ ContextRanker & PromptBuilder   │
│     (streaming + chat + UI)  │        │  └─ ModelRunner (LanguageModel)     │
└──────────────────────────────┘        └─────────────────────────────────────┘
```

- **`EvidenceSource` interface:**
  - `id: string`, `kind: "serp" | "local-history" | "remote"`
  - `gather(request: ResearchRequest, signal: AbortSignal): Promise<EvidenceItem[]>`
  - Phase 1 ships `GoogleSerpSource` (data passed from content script) and `LocalHistorySource` (AltView search/click log + optional `chrome.history`).
  - Phase 2 will add `ExaSource`, `PerplexitySource`, `RedditSource` plus a local `QuerySanitizer` that turns private context into impersonal web queries before any remote call.
- **`ModelRunner` interface:**
  - Encapsulates `availability()`, `createSession(systemPrompt, signal)`, `promptStreaming(session, input, signal)`, and `destroy()`.
  - Phase 1 implementation wraps Chrome's `LanguageModel` (`extension/src/shared/language-model.ts`, extended with `promptStreaming` and `initialPrompts`/`systemPrompt`).

### 5.2 Triggering, Timing, and Yielding to Google

1. **Eligibility:** Runs only on Google Search **All** results pages where AltView is enabled, `googleSearchLocalAiOverview` preference is enabled (default: `true`), and `findAiOverviewContainers(doc)` returns empty.
2. **Settle window:** Wait briefly (~900ms after initial DOM readiness / adapter probe) to confirm Google is not streaming in a native AI Overview before starting model inference.
3. **Smart auto-trigger classifier:**
   - **Auto-generate** when the query looks informational/research-oriented:
     - 3 or more words, OR
     - Contains question/research/comparison signals (`how`, `why`, `what`, `which`, `vs`, `versus`, `best`, `compare`, `review`, `price`, `alternative`, `error`, `fix`, `?`), OR
     - Continues a recent search thread (shares meaningful keywords with a search from the last 15 minutes).
   - **Manual 1-click card** when the query looks navigational or trivial:
     - 1–2 words without research signals (e.g., `"gmail"`, `"github"`, `"weather"`), URLs/domains, or bare brand names.
     - Displays a compact card: *"✦ Ask on-device AI about this search"* with a **Generate** button.
4. **Late native AI Overview yield:**
   - Existing `GoogleSearchAdapter` monitoring already detects when `findAiOverviewContainers(doc).length > 0`.
   - When a native AI Overview appears, immediately send `abort` over the port, unmount the Local AI Overview card cleanly via the ledger, and let `GoogleSearchAdapter` apply its normal native AI Overview layout.

### 5.3 Placement & Visual Design

1. **Placement rules (respecting `googleSearchAiOverviewSide`, strictly 2-column in Phase 1):**
   - **No native `#rhs` (standard fallback):** Mount Local AI Overview at the top of `#myspace-google-side` (the side column created by `attachSideHost`). When `googleSearchAiOverviewSide === "left"`, place the side column on the left side of results (matching native AI Overview Left behavior). Note: `GoogleSearchAdapter.probe()` must treat Local AI Overview eligibility as sufficient to activate the side column even when there are no other fallback sections (People Also Ask, etc.) to move.
   - **Native `#rhs` Knowledge Panel present (no AI Overview):**
     - Configurable via a user setting (**When a Knowledge Panel is present:** *Show Local AI Overview above it* [default] vs. *Keep Knowledge Panel only*).
     - When set to show above it, insert the Local AI Overview card **above** the native Knowledge Panel inside `#rhs` (recorded in `TransactionLedger` so `restore()` removes it cleanly without disturbing Google's panel). Even if `googleSearchAiOverviewSide === "left"`, keep the page strictly 2-column rather than introducing a 3-column grid engine in Phase 1.
   - **Insufficient viewport width:** Follow existing `hasSideColumnSpace` / `hasAiTwoColumnSpace` fail-closed guards; do not overlap results or break narrow viewports.
2. **Visual design:**
   - Adapts automatically to Google's light/dark theme (reading computed background/text colors from the page, matching Google's typography, spacing, subtle card surface, and divider hairlines).
   - **Header:** Sparkle icon (`✦`), title **AI Overview**, subtle **On-device** pill badge, **Regenerate** (`↻`) button, and **Hide** button (collapses/dismisses for the current page).
   - **Body:** Streams formatted markdown-lite output (short lead paragraph + bullet takeaways + inline clickable citation chips `[1]`, `[2]` that jump/highlight or open the corresponding organic result on the page).
   - **Context disclosure bar:** Collapsible single line below the answer, e.g., `▸ Context: 6 page results · 3 past searches` — expanding it lists the exact past queries/pages used, with a one-click toggle *"Retry without history"* for the current query.
   - **Follow-up chat bar (at the bottom of the card):** Text input (`Ask a follow-up…`) + Send button (and Enter-to-submit). Follow-up Q&A turns append cleanly inside the card above the input box, streaming in place, with a **Stop** button while generating.
3. **Model availability states:**
   - `available`: Runs normally (smart auto-trigger or manual button).
   - `downloadable`: Never downloads silently. Shows a compact setup card: *"Enable Local AI Overview — uses Chrome's built-in on-device AI (one-time download)"* with an **Enable in Settings** button. *(Our call — MV3 `UserActivation` constraint)* Because `LanguageModel.create()` requires active `UserActivation` in an extension window and gestures do not cross ports into a service worker, clicking **Enable in Settings** sends `OPEN_SETTINGS` to open AltView's settings page (`chrome.runtime.openOptionsPage()`), where a direct button triggers the download and displays progress (`monitor` `downloadprogress` event).
   - `downloading`: Shows a compact progress indicator until ready, then runs.
   - `unavailable`: Hidden silently on the Google page (no broken card or clutter); Configuration Center shows a muted status note explaining on-device AI is unavailable in this browser.

### 5.4 Local History, Click Logging, and Context Ranking

1. **AltView Search & Click Log (`chrome.storage.local`):**
   - **What is recorded (strictly local):**
     - Search entries: `{ id, query, normalizedTokens, timestamp, clickedResults: [{ title, domain, urlHash/url }] }`.
     - Click tracking: Lightweight delegated click listener on organic Google result links (`#search a[href]`) records which result title/domain the user clicked for the current query.
   - **When logging runs & Incognito boundary *(our call)*:**
     - Records Google Search queries and organic clicks only when AltView is enabled (`enabled === true`), `googleSearchLocalAiOverview === true`, and `chrome.extension.inIncognitoContext === false`.
     - Logs visits even when Google shows a native AI Overview, so multi-step research threads that mix native and local overviews keep full session continuity. Stops recording immediately if the user disables Local AI Overview.
     - In Incognito windows (`inIncognitoContext === true`), both writing to `altview_local_search_log` and reading from `altview_local_search_log` or `chrome.history` are disabled; Local AI Overview uses only the current page's SERP results.
   - **Retention & bounds:** Ring buffer capped at **500 entries** (or 90 days, whichever comes first), kept in `chrome.storage.local` under a dedicated key (`altview_local_search_log`). Never synced to `chrome.storage.sync`.
2. **Optional Chrome Browsing History (`optional_permissions: ["history"]`):**
   - Disabled by default until the user opts in via Configuration Center / Settings (**Use Chrome browsing history**). *(Our call — MV3 gesture constraint)* Because `chrome.permissions.request()` must run from a direct user click inside an extension page, the context disclosure bar on Google Search shows a lightweight link (*"Include Chrome history → Settings"*) that opens the settings page rather than requesting permission from the content script.
   - When granted, `LocalHistorySource` calls `chrome.history.search({ text, startTime: now - 30d, maxResults: 15 })` using the top 1–2 distinctive keywords from the current query.
   - Filters out noisy/private URLs (e.g., `chrome://`, auth/login URLs, Google Search redirect URLs, duplicate current-page URLs) and extracts only `{ title, domain, lastVisitTime, visitCount }`.
3. **Context Ranker & Prompt Budget:**
   - **Current page (`GoogleSerpSource`):** Top 6–8 organic results (`[1] Title (domain): snippet`), capped at ~3,500 chars total, plus up to 4 People Also Ask questions.
   - **Session trail:** Last 3–5 searches from the past 30 minutes (captures multi-step research momentum even if wording changed).
   - **Relevant historical matches:** Top 3–5 items across AltView's search log + optional Chrome history, scored by keyword overlap (TF/token match) × recency decay + boost for clicked results / higher visit count.
   - **Prompt instructions:**
     - Ground factual claims in the numbered Google Search results and cite them as `[1]`, `[2]`.
     - Use the historical context only when genuinely relevant to personalize framing, comparisons, or next steps—never force-mention unrelated history.
     - Keep initial overview concise (~120–180 words: 1–2 sentence direct answer + 3–5 scannable bullets).

### 5.5 Port Protocol (Content Script ↔ Service Worker)

Port name: `altview-local-ai-overview`

- **Content → Background:**
  - `{ type: "START", requestId, query, serpResults, paaQuestions, useHistory }`
  - `{ type: "FOLLOW_UP", requestId, message }`
  - `{ type: "ABORT", requestId }`
  - `{ type: "OPEN_SETTINGS", section?: "local-ai-overview" }` (opens extension settings page for model download or `history` permission opt-in)
- **Background → Content:**
  - `{ type: "AVAILABILITY", state: Availability, downloadProgress?: number }`
  - `{ type: "CONTEXT_SUMMARY", requestId, serpCount, historyItems: Array<{ label, source: "search-log" | "chrome-history", timestamp }> }`
  - `{ type: "CHUNK", requestId, delta, fullText }`
  - `{ type: "DONE", requestId }`
  - `{ type: "ERROR", requestId, code, message }`

### 5.6 Settings & Privacy Updates

- **Configuration Center / Settings (Google Search section):**
  - Toggle: **Local AI Overview** (on by default when Google Search view is enabled).
  - Select/Toggle: **When a Knowledge Panel is present** (*Show Local AI Overview above it* [default] / *Keep Knowledge Panel only*).
  - Toggle: **Use Chrome browsing history** (off by default; enabling calls `chrome.permissions.request({ permissions: ["history"] })`; disabling calls `chrome.permissions.remove({ permissions: ["history"] })`).
  - Action: **Clear local search history** (clears `altview_local_search_log` from `chrome.storage.local`).
  - Status & Action: Shows on-device AI availability (`Ready`, `Download required` with a direct **Download on-device AI** button that satisfies `UserActivation`, or `Unavailable on this browser`).
- **Privacy & Docs:**
  - Update `PRIVACY.md` to document:
    - Local search & click log stored in `chrome.storage.local` (capped, clearable, never synced, never transmitted).
    - Optional Chrome browsing history permission used strictly on-device to personalize Local AI Overviews, never transmitted.
    - Explicit statement that PostHog diagnostic reporting never includes search queries, history, or prompts.
  - Update `docs/product-principles.md` to reflect the Local AI Overview capability and the local-only data boundary.

---

## 6. What's Left to the Builder

- Exact CSS styling tokens and markdown-lite renderer (safe DOM construction via `createElement`/`textContent`, never `innerHTML` with raw model output).
- Exact token/stopword list for the smart auto-trigger heuristic and keyword overlap scorer.
- Exact `promptStreaming` chunk-diffing helper (Chrome's `promptStreaming()` has varied between returning cumulative text vs incremental chunks across Chrome versions; handle both defensively).
- Unit tests (query classifier, context ranker, prompt builder, history ring buffer, port protocol) and Playwright E2E/integration tests with a mocked `LanguageModel` / port stream.
- Verification spike during early implementation confirming `LanguageModel` execution inside the MV3 service worker (and falling back cleanly if an offscreen shim is needed on the target Chrome version).
