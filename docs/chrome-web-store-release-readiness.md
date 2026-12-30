# AltView Chrome Web Store release readiness

Updated: December 29, 2026, for version 0.4.0.

**Status** — Preparing version 0.4.0 release candidate. Store metadata (`CHROMEWEBSTORE.md`), privacy policy (`PRIVACY.md`), build packaging (`pnpm run package`), and automated unit/integration suites are synced with the current codebase.

## Scope of 0.4.0

- **News, Forums, and Shopping Local AI Overview + per-tab caching (new in 0.4.0):** On-device AI Overviews now run on Google Search **News**, **Forums**, and **Shopping** tabs as well as **All**, grounded in each tab's results with independent per-tab session caching (`chrome.storage.session`) while keeping specialist result layouts intact.
- **Resizable AI Overview & performance polish (new in 0.4.0):** Persistent dual-edge drag handles for resizing the AI Overview card (stored as a viewport percentage + offset), keep-warm on-device model session pooling, getting-ready toolbar indicator, and refined Maximize content space centering.

- **On-device Local AI Overview (new in 0.3.0):** When Google Search does not show a native AI Overview, AltView synthesizes a concise, citation-linked summary right in the side column using Chrome's built-in `LanguageModel` API—grounded in the current page's organic results, AltView's bounded local search/click log (`chrome.storage.local`), and optional opt-in Chrome browsing history (`optional_permissions: ["history"]`), with an interactive follow-up chat box and expandable `Context` drawer. All inference and history stay strictly on-device (disabled in Incognito).
- **Configurable Knowledge Panel placement (new in 0.3.0):** Choose whether Local AI Overview appears above a Google Knowledge Panel or keeps the Knowledge Panel only, plus Settings controls to clear local search history, toggle Chrome browsing history, and verify on-device AI (`Test AI`).
- **Built-in Google Search layout:** AI Overview beside search results (right by default, configurable), extra sections in a side column / Tools-row dropdowns / native position (including *Find related products & services*), optional hiding of AI source cards, compact or native result text, and optional wider layout.
- **Custom layouts on any website:** Visual layout editor to hide, collapse, move, resize, reposition, filter, or restyle blocks; save per-page, similar-pages, or whole-site layouts; fast `document_start` pre-paint CSS for simple edits; Reddit SPA navigation and sidebar anchoring/persistence support; per-site `optional_host_permissions` instead of broad install-time host permissions.
- **Self-healing views:** Local element fingerprinting and automatic repair when a site updates its DOM structure, with optional on-device Chrome `LanguageModel` tie-breaking.
- **Anonymous diagnostics & daily usage (PostHog):** Enabled by default and toggleable in the Configuration Center (**Diagnostic reporting**); sends only error/reason codes, site hostname (no path/query), coarse viewport bucket, extension version, non-personal preference summary, and consolidated daily usage counts under a random per-install ID (never search queries, history, or prompts).
- **Optional advanced editing:** Uses optional `userScripts` permission only when explicitly enabled by the user.

## Public pages and listing assets

- [Home](https://jhsenjaliya.github.io/AltView/), [Privacy policy](https://jhsenjaliya.github.io/AltView/privacy/), and [Support](https://jhsenjaliya.github.io/AltView/support/) are publicly reachable.
- **Action before publishing:** Sync the updated `PRIVACY.md` (effective December 29, 2026) to `https://jhsenjaliya.github.io/AltView/privacy/` so the live privacy policy matches the extension and dashboard disclosures.
- The [listing draft](../CHROMEWEBSTORE.md) contains updated store copy, permission justifications (`storage`, `sidePanel`, `activeTab`, `scripting`, optional `userScripts`, optional `history`, and per-site `optional_host_permissions`), privacy tab guidance, and reviewer instructions.

## Before Store submission

- Build the production ZIP with `pnpm run package` from the release candidate commit and record its SHA-256. Load its extracted `dist/` in a clean Chrome profile and verify:
  - Google Search with native AI Overview, layout switches, and a no-overview query generating a Local AI Overview with follow-up chat and expandable `Context`.
  - Settings **Test AI**, **Use Chrome browsing history** opt-in, and **Clear search history**.
  - Creating, saving, scrolling, and reloading a custom layout (including a Reddit post with a moved right side pane).
  - Toggling **Diagnostic reporting** off and confirming no PostHog requests are sent.
- Confirm the publisher's developer registration, 2-Step Verification, verified contact email, trader declaration, and Privacy tab data-usage disclosures in the [Chrome Web Store dashboard](https://chrome.google.com/webstore/devconsole).
- Upload `extension/altview-v0.4.0.zip` and store assets, paste the updated listing/privacy fields from `CHROMEWEBSTORE.md`, and submit.
- Tag the release commit (`v0.4.0`) once ready to push.

## Official references

- [Developer registration](https://developer.chrome.com/docs/webstore/register)
- [Privacy fields, single purpose and permissions](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)
- [User data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)
- [Listing and assets](https://developer.chrome.com/docs/webstore/cws-dashboard-listing) ·
  [Images](https://developer.chrome.com/docs/webstore/images)
- [Distribution](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution) ·
  [Review process](https://developer.chrome.com/docs/webstore/review-process)
