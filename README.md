# AltView

> Choose a view that works for you.

AltView is a Chrome extension (Manifest V3) that lets you adjust supported website layouts in
your browser. A website’s default layout has to work for many people. Your own layout can help
you get to the information and controls you use every day. See the
[product principles](docs/product-principles.md) for how AltView chooses what to support.

Google Search is the first supported site. On supported result pages with an AI Overview,
AltView uses the space beside the result list to put the overview and links side by side. You
can choose the overview’s side, adjust where extra sections such as People also ask appear,
and switch back to Google’s layout.

Website: <https://jhsenjaliya.github.io/altview.github.io/> · Privacy policy: <https://altview.github.io/privacy>

---

## What it does

- **AI Overview beside the results.** The AI Overview moves into its own column, on the right
  by default. You can switch it to the left.
- **Extra sections out of the way.** Videos, products, People also ask and similar blocks move
  into the side column (default), into dropdowns on Google's Tools row, or stay where Google put
  them.
- **Fewer duplicate links.** Google's separate AI source cards are hidden by default; the
  sources stay linked inside the AI Overview. You can show them again.
- **Slightly compact results.** Result text is a little smaller by default so more fits on
  screen; you can return to Google's native size.
- **Optional wider layout.** "Maximize content space" shifts the results and header left to give
  the side column more room. Off by default.
- **Safe by design.** AltView only changes Google's **All** results tab, on Google Search
  domains. If a page doesn't look like a layout it recognises, or a change fails, it leaves the
  page exactly as Google made it and shows a **!** badge on its toolbar icon for that tab. Turning
  AltView off restores Google's own layout without a reload.
- **Local only.** AltView makes no network requests of its own. Settings live in Chrome
  storage. See [PRIVACY.md](PRIVACY.md).

## Configuration

Click the AltView toolbar icon to open the **Configuration Center** in Chrome's side panel.
Every change saves immediately and applies to open Google tabs live; there is no Save button.

| Setting | Options | Default |
| --- | --- | --- |
| **Enabled** (header switch) | On / Off for the whole extension. The toolbar badge shows ON or OFF. | On |
| **Website** | `google.com`. One setting covers every Google Search domain (google.co.uk, google.de, …). It is preselected when the active tab is a Google page. | — |
| **Alternate site view** | Turns the rearranged layout on or off for the selected site. | On |
| **Google Search AI Overview** | Left / Right | Right |
| **Extra sections** | Side column / Tools row dropdowns / Keep in search results | Side column |
| **AI source cards** | Hide separate source cards / Show native source cards | Hide |
| **Search result text** | Slightly compact / Native Google size | Slightly compact |
| **Maximize content space** | On / Off | Off |

The Google layout options appear whenever `google.com` is selected.

### Not in this release

Earlier builds also experimented with "my content": cards placed in empty page margins, fed by
local prompts or optional third-party APIs. That feature is turned off and has no setting in this
release, and its network code has been removed from the extension. See
[docs/parked-features.md](docs/parked-features.md) for what was parked and how to restore it.

---

## Install for development

```bash
pnpm install
pnpm run build
```

1. Open `chrome://extensions/` and turn on **Developer mode**.
2. Click **Load unpacked** and choose `extension/dist`.

Requirements: Node.js 22.12 or later and pnpm 12 (the version is pinned in `package.json`).
Chrome 120 or later.

## Development and testing

```bash
pnpm run typecheck       # TypeScript
pnpm test                # unit and integration suites (Vitest)
pnpm run test:e2e        # Playwright suite against a test build and local fixture pages
pnpm run test:live       # opt-in: production build against live Google (MYVIEW_HEADED=1 to watch)
pnpm run package         # production build + extension/altview-v<version>.zip for the store
```

Build modes:

- `pnpm run build` and `pnpm run package` produce the shipped build. Its manifest matches only
  Google Search domains.
- `ALTVIEW_TEST_BUILD=1` (set by `test:e2e`) also matches `127.0.0.1` and `localhost` and lets
  the Google adapter run on the local fixture pages. `pnpm run package` refuses to zip a test
  build.
- `MYSPACE_ACCEPTANCE=1` (set by `test:acceptance`) is a test build with acceptance
  instrumentation.
- `ALTVIEW_SITE_CATALOG_URL=https://…` compiles in an optional remote catalog of site
  descriptions (below). It is unset for store builds.

### Site description catalog

The site descriptions and tags shown in the Configuration Center come from a catalog bundled
in the extension. A build made with `ALTVIEW_SITE_CATALOG_URL` can refresh that catalog over
HTTPS when the Configuration Center opens, at most once an hour, with a five-second timeout and
a 32 KiB response limit; a failed refresh keeps the last good copy. The catalog only changes
display text: it never changes your settings and never downloads code. New layouts always
require a new extension version. No catalog endpoint is configured in store builds.

```json
{
  "version": 1,
  "sites": [{
    "domain": "google.com",
    "alternateView": {
      "description": "Show the AI Overview beside the search results, with extra sections in a side column.",
      "tags": ["AI Overview"],
      "adapterIds": ["google-search-ai-overview"]
    },
    "contentBoxes": { "description": "Use whitespace to display content you choose." }
  }]
}
```

## Chrome Web Store

- Listing copy, permission justifications, privacy answers and asset checklist:
  [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md)
- Privacy policy source: [PRIVACY.md](PRIVACY.md)
- Pages the website must host: [docs/website-requirements.md](docs/website-requirements.md)
- Release status and remaining steps:
  [docs/chrome-web-store-release-readiness.md](docs/chrome-web-store-release-readiness.md)

## Support

Email <jaysen@apache.org> or see <https://altview.github.io/support>.
