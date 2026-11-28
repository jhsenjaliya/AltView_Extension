# AltView Chrome Web Store release readiness

Updated: November 27, 2026, for version 0.1.0. Supersedes the November 13 audit, whose
blockers are tracked in the "Resolved" table below.

**Status** — Preparing version 0.1.0 for Private review. The public Privacy and Support pages and the three listing screenshots are in place. The publisher account and submission are still open.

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
| Copy and screenshots showed AI on the wrong side and "MYSPACE ASSISTANT" | The listing shows the default right-side overview, a real Tools dropdown, and the current Configuration Center. |
| Placeholder contact `support@altview.local`; repository URLs unverified | Contact is `jaysen@apache.org`; homepage, privacy and support URLs use the public GitHub Pages project site (see [website-requirements.md](website-requirements.md)); repository renamed to `jhsenjaliya/AltView_Extension`. |
| CI on Node 20 could not run Vitest 5 / jsdom 30; browser suites not in CI | CI uses Node 22 with pnpm from `packageManager`, builds the store ZIP as an artifact and runs the Playwright suite. |
| Test fixture hook (`localhost` pages named `google-search`) in the shipped adapter | Compiled only into test builds (`ALTVIEW_TEST_BUILD=1`); `pnpm run package` refuses to zip a test build. |

## Public pages and listing assets

- [Home](https://jhsenjaliya.github.io/altview.github.io/), [Privacy policy](https://jhsenjaliya.github.io/altview.github.io/privacy/), and [Support](https://jhsenjaliya.github.io/altview.github.io/support/) are publicly reachable. The published policy matches `PRIVACY.md`.
- The [listing draft](../CHROMEWEBSTORE.md) names the three store screenshots, links to the public pages, and contains the reviewer instructions and proposed privacy answers.
- The signed-out Google captures document the layouts observed for “how solar panels work” and “why do cats purr.” The home page also compares left/right placement and shows a Marie Curie results example. Google can vary the layout or omit AI Overview.
- [The previous GitHub Actions run](https://github.com/jhsenjaliya/AltView_Extension/actions/runs/45969759711) passed type-check, unit, integration, end-to-end and ZIP generation. GitHub refused artifact upload because the account had reached its Actions artifact storage quota. A local ZIP can be prepared independently of that upload.

## Before Private review

- Build the production ZIP with `pnpm run package` from the release candidate commit and record its SHA-256. Load its extracted contents in a clean test installation. Check a supported Google results page with AI Overview, the layout switches, a no-overview query, and a non-Google page. Record any Google challenge or absent feature separately from an extension failure.
- Confirm the publisher’s developer registration, 2-Step Verification, verified contact email, trader declaration and trusted tester list in the [Chrome Web Store dashboard](https://chrome.google.com/webstore/devconsole).
- Upload the verified ZIP and real screenshots. Use the listing draft to fill out Store listing, Privacy and reviewer instructions. Confirm the disclosure choices in the dashboard before certification.
- Submit with **Private** visibility for trusted testers and wait for Chrome’s review. Tag the source commit when the submitted ZIP is identified.

## Official references

- [Developer registration](https://developer.chrome.com/docs/webstore/register)
- [Privacy fields, single purpose and permissions](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)
- [User data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)
- [Listing and assets](https://developer.chrome.com/docs/webstore/cws-dashboard-listing) ·
  [Images](https://developer.chrome.com/docs/webstore/images)
- [Distribution](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution) ·
  [Review process](https://developer.chrome.com/docs/webstore/review-process)
