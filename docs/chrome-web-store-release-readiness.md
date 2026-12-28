# AltView Chrome Web Store release readiness

Updated: December 27, 2026, for version 0.2.0.

**Status** — Preparing version 0.2.0 release candidate. Store metadata (`CHROMEWEBSTORE.md`), privacy policy (`PRIVACY.md`), build packaging (`pnpm run package`), and automated unit/integration/E2E suites are synced with the current codebase.

## Scope of 0.2.0

- **Built-in Google Search layout:** AI Overview beside search results (right by default, configurable), extra sections in a side column / Tools-row dropdowns / native position, optional hiding of AI source cards, compact or native result text, and optional wider layout.
- **Custom layouts on any website:** Visual layout editor to hide, collapse, move, resize, reposition, filter, or restyle blocks; save per-page, similar-pages, or whole-site layouts; fast `document_start` pre-paint CSS for simple edits; Reddit SPA navigation and sidebar anchoring/persistence support.
- **Self-healing views:** Local element fingerprinting and automatic repair when a site updates its DOM structure, with optional on-device Chrome `LanguageModel` tie-breaking.
- **Anonymous diagnostics & daily usage (PostHog):** Enabled by default and toggleable in the Configuration Center (**Diagnostic reporting**); sends only error/reason codes, site hostname (no path/query), coarse viewport bucket, extension version, non-personal preference summary, and consolidated daily usage counts under a random per-install ID.
- **Optional advanced editing:** Uses optional `userScripts` permission only when explicitly enabled by the user.

## Public pages and listing assets

- [Home](https://jhsenjaliya.github.io/AltView/), [Privacy policy](https://jhsenjaliya.github.io/AltView/privacy/), and [Support](https://jhsenjaliya.github.io/AltView/support/) are publicly reachable.
- **Action before publishing:** Sync the updated `PRIVACY.md` (effective December 27, 2026) to `https://jhsenjaliya.github.io/AltView/privacy/` so the live privacy policy matches the extension and dashboard disclosures.
- The [listing draft](../CHROMEWEBSTORE.md) contains updated store copy, permission justifications (`storage`, `sidePanel`, `activeTab`, `scripting`, optional `userScripts`, and per-site `optional_host_permissions`), privacy tab guidance, and reviewer instructions.

## Before Store submission

- Build the production ZIP with `pnpm run package` from the release candidate commit and record its SHA-256. Load its extracted `dist/` in a clean Chrome profile and verify:
  - Google Search with AI Overview, layout switches, and a no-overview query.
  - Creating, saving, scrolling, and reloading a custom layout (including a Reddit post with a moved right side pane).
  - Toggling **Diagnostic reporting** off and confirming no PostHog requests are sent.
- Confirm the publisher's developer registration, 2-Step Verification, verified contact email, trader declaration, and Privacy tab data-usage disclosures in the [Chrome Web Store dashboard](https://chrome.google.com/webstore/devconsole).
- Upload `extension/altview-v0.2.0.zip` and store assets, paste the updated listing/privacy fields from `CHROMEWEBSTORE.md`, and submit.
- Tag the release commit (`v0.2.0`) once ready to push.

## Official references

- [Developer registration](https://developer.chrome.com/docs/webstore/register)
- [Privacy fields, single purpose and permissions](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)
- [User data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)
- [Listing and assets](https://developer.chrome.com/docs/webstore/cws-dashboard-listing) ·
  [Images](https://developer.chrome.com/docs/webstore/images)
- [Distribution](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution) ·
  [Review process](https://developer.chrome.com/docs/webstore/review-process)
