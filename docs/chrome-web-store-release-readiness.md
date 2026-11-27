# AltView Chrome Web Store release readiness

Updated: November 27, 2026, for version 0.1.0. Supersedes the November 13 audit, whose
blockers are tracked in the "Resolved" table below.

**Status:** the code, manifest, tests, CI, privacy policy text and listing copy are ready. The
release is waiting on the publisher items under "Remaining before upload".

## Scope of 0.1.0

AltView 0.1.0 rearranges Google Search result pages: the AI Overview beside the results
(right by default, configurable), extra sections in a side column, Tools-row dropdowns or left in
place, optional hiding of AI source cards, compact result text and an optional wider layout.
It runs only on Google Search domains, makes no network requests of its own and stores settings
with Chrome storage.

"My content" (cards in page margins) is off with no setting, and its network-backed providers
were removed and parked: [parked-features.md](parked-features.md).

## Resolved since the November 13 audit

| Nov 13 finding | Resolution |
| --- | --- |
| Privacy policy and listing claimed no data handling while remote cards could send title/query tokens and API keys sat in synced storage | Remote endpoint, API and ad-feed code removed (`4bfd271`); no network path remains in a store build. `PRIVACY.md` and `CHROMEWEBSTORE.md` rewritten from the code. |
| External recommendations defaulted on without an informed opt-in | The switch and everything it controlled were removed with the parked code. |
| Broad `http://*/*`, `https://*/*` access, injection on every site, and `tabs` | Manifest now matches only Google Search domains (from `https://www.google.com/supported_domains`), drops `tabs`, and sets `minimum_chrome_version` 120. |
| Listing advertised calendar, reminders, social, photos and "zero layout shifts" | Listing describes only the Google layout features and their settings. |
| Copy and screenshots showed AI on the wrong side and "MYSPACE ASSISTANT" | Docs state the code's default (right) and that it is configurable. Mockup screenshots removed; labelled placeholders mark where real captures go. |
| Placeholder contact `support@altview.local`; repository URLs unverified | Contact is `jaysen@apache.org`; homepage, privacy and support URLs are on `altview.github.io` (see [website-requirements.md](website-requirements.md)); repository renamed to `jhsenjaliya/AltView_Extension`. |
| CI on Node 20 could not run Vitest 5 / jsdom 30; browser suites not in CI | CI uses Node 22 with pnpm from `packageManager`, builds the store ZIP as an artifact and runs the Playwright suite. |
| Test fixture hook (`localhost` pages named `google-search`) in the shipped adapter | Compiled only into test builds (`ALTVIEW_TEST_BUILD=1`); `pnpm run package` refuses to zip a test build. |

## Remaining before upload

Publisher (only you can do these):

- [ ] Publish `https://altview.github.io/`, `/privacy` and `/support` per
      [website-requirements.md](website-requirements.md).
- [ ] Replace the placeholder screenshots in `extension/assets/store-assets/` with real captures
      (instructions in `CHROMEWEBSTORE.md` → Graphics). Google blocks automated browsers, so
      these come from a normal Chrome profile.
- [ ] Chrome Web Store developer registration, 2-Step Verification, verified contact email,
      trader / non-trader declaration.
- [ ] Upload the ZIP from `pnpm run package` (or the CI artifact) as **Private**, paste the
      listing, privacy answers and reviewer notes from `CHROMEWEBSTORE.md`.

Verification on the release commit:

- [ ] Confirm the GitHub Actions run on `main` is green (not visible from this machine's GitHub
      account).
- [ ] `pnpm run test:live` against live Google from a normal network, plus a manual pass in a
      fresh Chrome profile: AI Overview present and absent, left/right switch, extra-section
      options, Alternate site view off/on, Enabled off/on, and a non-Google site to confirm
      AltView does nothing there.
- [ ] Record the ZIP's SHA-256 and source commit, then tag the release `v0.1.0`.

## Verification log

| Check | Result |
| --- | --- |
| Clean `pnpm install --frozen-lockfile` (Node 22.22.2, pnpm 12.5.1) | Passed |
| `pnpm run typecheck` | Passed |
| `pnpm test` (unit + integration) | 549 tests passed |
| `pnpm run test:e2e` (test build) | 83 tests passed locally |
| Production ZIP | 12 files; manifest has no local hosts or `tabs`; no network URLs in the bundle. Record the digest of the ZIP you upload. |
| Live Google, store dashboard, public website | Not verified yet |

## Official references

- [Developer registration](https://developer.chrome.com/docs/webstore/register)
- [Privacy fields, single purpose and permissions](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)
- [User data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)
- [Listing and assets](https://developer.chrome.com/docs/webstore/cws-dashboard-listing) ·
  [Images](https://developer.chrome.com/docs/webstore/images)
- [Distribution](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution) ·
  [Review process](https://developer.chrome.com/docs/webstore/review-process)
