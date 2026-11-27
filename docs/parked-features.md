# Parked features

Code removed from the shipped extension because it is turned off in 0.1.0, kept recoverable so
it can come back in a later release.

## External content providers (remote endpoint, third-party APIs, ad feeds)

- **Parked in:** commit `4bfd271` — "refactor: park external content providers (remote, API
  and ad feeds)".
- **Pointer:** tag `parked/external-content-providers` marks the last commit that still has the
  code (`90e58fd`).
- **Why:** "My content" boxes are off by default behind `myContentEnabled` with no setting in
  0.1.0, so none of this code could run. Shipping it anyway would have meant justifying network
  access, API keys in synced storage and ad-feed headers to Chrome Web Store review, and
  disclosing data flows that never happen.

### What was removed

- `extension/src/background/content-api-server.ts` (whole file): the POST to a user-configured
  remote endpoint with page-context tokens; direct requests to OpenWeather, NewsAPI, API Ninjas,
  ZenQuotes, NASA APOD, CoinGecko and MuffinLabs; the configured ad feeds (Google Ad Manager,
  Media.net, Carbon Ads placeholders); the provider request serializer and response validator;
  the request queue.
- The service worker's `MYSPACE_ASSIST_CONTENT_REQUEST` handler. The content script now builds
  local cards itself.
- Preference fields `apiAccounts`, `remoteEndpoint`, `contentSource`,
  `providerRecommendationsEnabled`, and `isValidRemoteEndpoint`.
- Content types `weather`, `latest_news`, `photo_day`, `market`, `history`, `ads`, `remote`.
  The local types (`calendar`, `reminder`, `image`, `reddit`, `google_news`, `x_news`, `joke`,
  `quote`) remain.
- Their tiles, the External recommendations switch and the Remote endpoint field in
  `config.html`.
- Tests for the removed code: `content-api-server` unit tests, the provider-cards OpenAPI
  contract suite (`tests/contract/`), remote-source E2E tests and acceptance metric SC-005.

Still in the repository but unused: `specs/001-whitespace-assist-pane/contracts/provider-api.openapi.yaml`
and the spec text that refers to the contract suite.

### What stayed

The dormant "my content" engine (whitespace detection, placement, panels, page rules, local
cards) is still in the bundle, gated off by `myContentEnabled`. The shipped manifest only runs
on Google Search domains, so it cannot place boxes on other sites without a manifest change.

### How to restore

```bash
git revert 4bfd271          # brings the code, settings and tests back
pnpm install                 # if ajv / ajv-formats / yaml were removed, restore them for the contract suite
```

Expect conflicts in files that changed after the park. Before shipping it again:

- Restore `test:contract` in `extension/package.json` and the CI step.
- Add the provider hosts (or the remote endpoint's host) to `host_permissions`, and widen
  `content_scripts.matches` to the sites where boxes may appear. Prefer
  `optional_host_permissions` requested at the moment the user enables a site.
- Move any API keys out of `chrome.storage.sync`, and never default
  `providerRecommendationsEnabled` to true; external requests must be opt-in with the recipient
  and data shown first.
- Update `PRIVACY.md`, the store listing's data-usage answers and the website privacy page
  before release.
