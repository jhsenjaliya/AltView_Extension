# AltView Chrome Web Store release readiness

Audit date: November 13, 2026. Source baseline: `ac14ca8` on local `main`.

**Decision: prepare a private tester release; do not submit the existing listing or privacy declarations unchanged.** This audit changes documentation only. It does not authorize publication, change product behavior, or establish compliance approval from Google.

## What already exists

- The extension is branded **AltView**, version **0.1.0**, using Manifest V3 (`extension/manifest.json`). MyView is the checkout name, not the current manifest name.
- `pnpm run package` builds and packages `extension/altview-v0.1.0.zip`; the packaging script excludes source maps and macOS metadata.
- Icons exist at 16, 32, 48 and 128 pixels. Three existing store screenshots are 1280×800.
- `CHROMEWEBSTORE.md` and `PRIVACY.md` contain the September release preparation. They require reconciliation with current code before use.
- Local default content mode is `local`, the remote endpoint is empty, and no site catalog endpoint is compiled in by default. Content Boxes require site permission. These application rules do not narrow the browser permissions in the manifest.

## Release blockers and decisions

| Priority | Finding and evidence | Required completion |
| --- | --- | --- |
| Blocker | `CHROMEWEBSTORE.md` marks every data category as uncollected/untransmitted. `PRIVACY.md` says no webpage text is read and no data is shared. `extractPageContext()` reads the page title and recognized search parameters; `serializeProviderCardRequest()` includes title/query tokens and the domain in optional remote requests. | Replace blanket claims with an accurate data inventory. Reconcile the public privacy policy, listing, dashboard disclosures, and in-product disclosure/consent before enabling context transmission. Tokenization does not establish anonymity. |
| Blocker | `saveUserPreferences()` writes the complete sanitized preferences, including `apiAccounts`, to `chrome.storage.sync`. The privacy policy describes sync and local storage as exclusively on-device. | Explain Chrome Sync accurately. Review moving API credentials out of sync storage and limiting storage access to trusted extension contexts; do not promise encrypted secret storage without implementing and verifying it. Confirm actual deletion/reset behavior rather than assuming uninstall clears every synchronized copy. |
| Blocker | The settings hint permits remote/API/ad feeds but does not explain the title/query/domain fields sent to a configured remote endpoint (`extension/config.html`, `extension/src/settings/options.ts`). The external-recommendations switch defaults to true, although content mode defaults to local. | Verify informed opt-in before the first context-bearing request. Show the recipient and exact data categories. Test cancellation, switching sources, and disabling external requests. A configured endpoint plus a generic switch is not evidence that this disclosure requirement has been satisfied. |
| Decision | The manifest grants `http://*/*` and `https://*/*` host access and injects at `document_start` on all matching sites, plus `storage`, `tabs`, and `sidePanel`. | Either retain broad access with accurate, feature-specific justification, or design optional site access. Audit whether `tabs` is necessary given existing host access and the active-site settings picker. Do not remove permissions without checking callers. Broad access is a review concern, not automatically a rejection. |
| Blocker | `docs/google-layout-regressions-2026-11-13.md` records fixes and bounded live validation. `docs/superpowers/plans/2026-11-13-google-transformation-safety-proposal.md` explicitly remains a draft with no implementation authorization. | Decide whether the proposed safety work is required for v1. Verify unsupported/ambiguous layouts leave native content usable, disabling restores owned changes, native controls work, and failed transformations cannot repeatedly damage a page. Existing fixtures do not prove compatibility with all Google variants. |
| Blocker | Listing claims include calendar schedules, reminders, live social/news sources and a photo widget. `extension/src/shared/local-content.ts` implements several of these as prompts or setup placeholders; NASA currently produces text. | Describe demonstrated functionality precisely. Do not advertise calendar integration, scheduled reminders, real social feeds, or displayed photos without corresponding working behavior. Remove absolute guarantees such as “zero layout shifts” and “non-intrusive” where unverified. |
| Blocker | Existing copy says Google AI appears on the right and People Also Ask is bottom-right; current defaults place AI on the left and recent Google work uses Tools-row controls. The configuration screenshot visibly says “MYSPACE ASSISTANT.” | Capture new screenshots from the final candidate and reconcile README/store copy with the current side panel, independent per-site controls, and actual defaults. Existing dimensions are valid; content is stale. |
| Blocker | Submission contact is `support@altview.local (or your registered developer contact)`. Repository/homepage/privacy URLs and publisher-account state have not been verified live. | Supply a reachable verified email, final publisher identity, working support destination and public privacy URL. Confirm ownership of linked destinations and remove placeholder contact details. |
| Verification gap | CI specifies Node 20; installed Vitest 5.0.1 requires Node >=22.12 within supported release lines, and jsdom 30.1.0 requires Node >=22.22.2 within the Node 22 line. CI runs typecheck and non-browser suites only. | Align CI with a supported Node release and verify a clean frozen-lockfile install. Run the browser suites for the release candidate. Local checks reused existing dependencies and do not establish clean-install or remote CI success. |

## Actual data and network inventory

| Path | Data involved | Destination / condition |
| --- | --- | --- |
| Layout and context analysis | Rendered geometry, page title tokens, recognized URL query tokens, hostname, URL classification, language | Local content runtime; used when building contextual cards. Recognized query parameters include `q`, `query`, `search`, `keyword`, and `term`. |
| Remote cards | Request ID, domain, URL classification, up to 12 title and query tokens each, language, panel geometry, content preferences | POST to the user-configured HTTPS endpoint when external recommendations and remote content are active. The serializer does not include the API-account object or full page HTML. These limits do not make sensitive query text safe or anonymous. |
| API content | Configured city and OpenWeather key; NewsAPI key/country; API Ninjas key; NASA key; selected market asset/currency; ordinary request metadata such as IP address | Optional direct requests to OpenWeather, NewsAPI, API Ninjas, ZenQuotes, NASA, CoinGecko and MuffinLabs. Some sources need no user key. Distinguish a configured weather location from GPS/device-location permission. |
| Ad feeds | Configured feed/publisher values and ordinary request metadata | Optional code-configured feeds; bundled profiles contain placeholders. Do not imply live monetization or tracking integrations are active. Audit separately before configuring any feed. |
| Preferences | Site rules, content choices, API-account settings and keys, endpoint, themes, dimensions | `chrome.storage.sync`, potentially synchronized by Chrome when enabled. |
| Exact-page panel overrides | Page key, size and update timestamp, capped at 120 entries | `chrome.storage.local`; URLs/page keys require accurate retention disclosure. |
| Site catalog | Catalog requests, ordinary request metadata, cached descriptive data | Optional build-time HTTPS endpoint, unset in the audited candidate; cache uses local storage. Its refresh is separate from the content-provider switch. Turning off content recommendations is not a universal network-off switch if a catalog endpoint is compiled in later. |

Relevant source: `extension/src/content/context-extractor.ts`, `extension/src/content/index.ts`, `extension/src/background/content-api-server.ts`, `extension/src/shared/storage.ts`, `extension/src/shared/constants.ts`, `extension/src/shared/site-view-catalog.ts`.

A targeted source and compiled-JavaScript scan found no `eval`, `new Function`, `importScripts`, or WebAssembly execution path. This is a bounded static check, not a security certification or a live network trace. Remote JSON content is distinct from remotely downloaded executable code.

## What the publisher needs to provide

- [ ] Final publisher identity and product name; current candidate uses AltView.
- [ ] Google account with 2-Step Verification and Chrome Web Store developer registration. Google currently states a $5 one-time registration fee.
- [ ] Verified contact email and accurate trader/non-trader declaration, with applicable identity/contact verification. Do not infer trader status solely from whether the extension is free.
- [ ] Public privacy policy matching the final product, plus a working support destination. A full marketing website is optional.
- [ ] First-release scope and single-purpose statement. Suggested starting point: “Customize supported website layouts and use permitted page margins for content you choose.” Review whether every retained feature supports this purpose.
- [ ] Distribution choice. Recommend **Private** for selected testers, then Public. **Unlisted** allows installation by anyone with the link; it is not access control. All three modes undergo policy review.
- [ ] Final listing text, category/language, 128×128 icon and current screenshots. Prepare a 440×280 promotional tile as well; confirm the current dashboard's asset requirements at upload.
- [ ] Reviewer instructions covering fresh install, Google AI Overview present/absent, left/right layout, site exclusions, allowlisted Content Boxes, external requests and disabling/restoration. Provide test access if retained features need it.

## Verification in this audit

All checks use an isolated worktree based on `ac14ca8`, reusing the existing dependency installation; no packages or browsers were installed. Runtime checks use the explicit installed Node 22.22.2 executable because the worktree's default Volta routing selected Node 18.2.0. The repository declares pnpm 12.5.1; the available default pnpm reports 8.5.1, so package-manager execution was not treated as validated.

| Check | Result |
| --- | --- |
| TypeScript (`node node_modules/typescript/bin/tsc --noEmit`) | Passed |
| Unit, integration and contract suites (Vitest) | 374 tests across 29 files passed |
| Production build and package scripts | Passed with `MYSPACE_ACCEPTANCE` and `ALTVIEW_SITE_CATALOG_URL` unset |
| ZIP structure | Manifest at root; all referenced files present; source maps/macOS metadata excluded; description is 129 characters |
| Store asset dimensions | Three existing screenshots confirmed at 1280×800; visual review identified stale branding/layout |
| Full rendered E2E suite | 47 tests passed against the production build; all 30 packaged files matched the tested `dist` byte for byte |
| Acceptance suite | 1 test passed in 29.5 seconds; instrumented test build, distinct from production candidate; results retained in `/private/tmp/altview-release-audit/acceptance-results.json` |
| Fresh live Google, external API credentials/endpoints, Chrome Sync behavior, public URLs, publisher account and remote CI | Not verified in this audit |

The production ZIP is a **candidate for inspection**, not an approved upload artifact. It is 720,213 bytes, with SHA-256 `cc6b80ce5f4e0f848849698304b6de16901526e1caac595ed5c302d976f35fef`. The retained local copy is `/private/tmp/altview-release-audit/altview-v0.1.0-candidate.zip`; the E2E HTML report is in `/private/tmp/altview-release-audit/e2e-report/`. These temporary artifacts are not repository history or hosted downloads. Passing fixtures does not resolve the disclosure, publisher, scope or live Google gates above.

## Completion order

1. Decide the v1 scope and the Google safety gate.
2. Resolve remote-context disclosure/consent and credential-storage behavior, then rewrite `PRIVACY.md`, `CHROMEWEBSTORE.md` and README claims together.
3. Align the toolchain/CI and run a clean install plus all release checks; build production without acceptance instrumentation or an unintended catalog endpoint.
4. Capture current screenshots and finalize publisher details, public URLs, permission justifications and reviewer steps.
5. Test the final ZIP in a fresh browser profile, including negative cases and observed live Google variants; retain its digest and source revision.
6. Upload for Private review only after these gates pass. Account registration, fee payment, uploads and publishing remain separate external actions.

## Official references checked for this preparation

- [Developer registration](https://developer.chrome.com/docs/webstore/register) and [current registration fee](https://developer.chrome.com/blog/cws-role-expansion-developer-dashboard)
- [Account security prerequisite](https://developer.chrome.com/docs/webstore/using-api) and [trader verification](https://developer.chrome.com/docs/webstore/program-policies/trader-verification-faq)
- [Privacy fields, single purpose and permissions](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)
- [User-data policy FAQ, including local processing and disclosure](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)
- [Manifest V3 requirement](https://developer.chrome.com/docs/webstore/best-practices) and [remotely hosted code](https://developer.chrome.com/docs/extensions/develop/migrate/remote-hosted-code)
- [Listing and assets](https://developer.chrome.com/docs/webstore/cws-dashboard-listing), [distribution](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution), [review](https://developer.chrome.com/docs/webstore/review-process), and [publishing](https://developer.chrome.com/docs/webstore/publish)
