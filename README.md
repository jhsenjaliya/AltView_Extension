# AltView

> Choose how you see the web.

AltView is a Chrome extension that lets you rearrange information on supported websites in
your own browser. A website’s default serves a broad audience. AltView gives you a choice
when your preferences call for a different view. See the
[product vision and principles](docs/product-principles.md).

Google Search is the first supported site. When Google shows an AI Overview on a supported
results page, AltView can place it beside the regular links. Choose its side, decide where
related sections such as People also ask appear, or switch back to Google’s layout.

Website: <https://jhsenjaliya.github.io/AltView/> · Privacy policy: <https://jhsenjaliya.github.io/AltView/privacy/>

---

## What it does

- **AI Overview beside the results.** The AI Overview moves into its own column, on the right
  by default. You can switch it to the left.
- **Local AI Overview (on-device).** When Google does not show a native AI Overview on **All**,
  **News**, **Forums**, or **Shopping** tabs, AltView can synthesize an on-device overview
  directly in Chrome using Chrome's built-in model—grounded in that tab's results, clickable
  citations, your local search/click history, and optional Chrome browsing history, cached
  per tab with an interactive follow-up chat input at the bottom. Everything stays strictly on-device.
- **Extra sections out of the way.** Videos, products, People also ask and similar blocks move
  into the side column (default), into dropdowns on Google's Tools row, or stay where Google put
  them.
- **Fewer duplicate links.** Google's separate AI source cards are hidden by default; the
  sources stay linked inside the AI Overview. You can show them again.
- **Compact results, if you want them.** A smaller result text option fits more on
  screen; you can return to Google's native size.
- **Optional wider layout.** "Maximize content space" shifts the results and header left to give
  the side column more room. Off by default.
- **Safe by design.** AltView restructures Google's **All** results tab and adds on-device AI
  summaries on **News**, **Forums**, and **Shopping** tabs while leaving other specialist
  verticals (Images, Videos, Web, AI Mode) native. If a page doesn't look like a layout it
  recognises, or a change fails, it leaves the page exactly as Google made it and shows a **!**
  badge on its toolbar icon for that tab. Turning AltView off restores Google's own layout
  without a reload.
- **On-device privacy.** Local AI Overviews, search logs, and optional Chrome history run strictly
  on-device and never leave your browser. By default, AltView sends anonymous layout-error and
  daily usage counts to PostHog (toggleable in Settings). See [PRIVACY.md](PRIVACY.md).

## Configuration

Click the AltView toolbar icon to open the **Configuration Center** in Chrome's side panel.
Every change saves immediately and applies to open Google tabs live; there is no Save button.

| Setting | Options | Default |
| --- | --- | --- |
| **Enabled** (header switch) | On / Off for the whole extension. The toolbar badge shows ON or OFF. | On |
| **Website** | `google.com`. One setting covers every Google Search domain (google.co.uk, google.de, …). It is preselected when the active tab is a Google page. | — |
| **Alternate site view** | Turns the rearranged layout on or off for the selected site. | On |
| **Google Search AI Overview** | Left / Right | Right |
| **Extract non-link results** | Side column / Tools row dropdowns / Keep in search results | Side column |
| **AI source cards** | Hide separate source cards / Show native source cards | Hide |
| **Search result text** | Slightly compact / Native Google size | Native Google size |
| **Maximize content space** | On / Off | Off |
| **Local AI Overview** | On / Off | On |
| **Knowledge Panel** | Show above / Keep only | Show above |
| **Use history to improve results** | On / Off (optional `history` permission) | Off |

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

Requirements: Node.js 22.22.2 on the Node 22 release line, and pnpm 12 (the version is pinned in `package.json`).
Chrome 120 or later.

## Try Create AltView on Reddit

Open the webpage you want to edit, click the AltView toolbar icon, and choose **Create AltView** above **Site preferences**. The Configuration Center closes when editing starts. Click a block to show its controls. Use **Select parent** to move up one level or **Select main section** to select the whole feed from a post. **Reorder** moves compatible siblings within the same container. Click **× AltView** in the page toolbar to exit and discard unsaved edits.

In **Rearrange**, use **Position** to slide a selected card into nearby unused space, or drag any edge or corner to resize it. AltView can borrow space from an empty neighboring grid track, flex item, vertical spacer, or the open margin beside a clipped sidebar. Changed elements keep a solid outline. Select a changed block and click **Reset** to restore it, or **Undo** to reverse the reset. Click outside the selection to pick again. AltView checks for overlap and clipping before keeping an adjustment, and it skips saved adjustments when the viewport can no longer fit them. Use arrow keys on a handle for small changes or hold Shift for larger steps.

Choose **Enhance** to reopen the Configuration Center to describe a change for the selected element or the whole page. Chrome runs suggestions on-device when available. The manual controls can add a heading index, emphasize headings, or add a note without a model. Keep or revert the preview before using **Finish** and **Save and use**. The layout is saved in this Chrome profile for the exact URL, including its query parameters. The Configuration Center can switch back to the original page.

## Development and testing

```bash
pnpm run typecheck       # TypeScript
pnpm test                # unit and integration suites (Vitest)
pnpm run test:e2e        # Playwright suite against a test build and local fixture pages
pnpm run test:live       # opt-in: production build against live Google (MYVIEW_HEADED=1 to watch)
pnpm run package         # production build + extension/altview-v<version>.zip for the store
```

Build modes:

- `pnpm run build` and `pnpm run package` produce the shipped build. The manifest declares HTTP and HTTPS host access at install or update. On ordinary sites outside Reddit, the authoring script loads when you start editing or revisit a URL with a saved layout.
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

## Release to the Chrome Web Store

### Prepare and verify the release

1. Set the same release version in [`extension/manifest.json`](extension/manifest.json) and
   [`extension/package.json`](extension/package.json). For an update, the manifest version must
   be higher than the version already published. Commit the release changes before building so
   you can identify the source of the ZIP.
2. Run these commands from the repository root. Install Playwright Chromium once per Playwright
   version. The packaging script requires `zip` on your `PATH`.

   ```bash
   pnpm install --frozen-lockfile
   pnpm run typecheck
   pnpm test
   pnpm --dir extension exec playwright install chromium
   pnpm run test:e2e
   unset ALTVIEW_TEST_BUILD MYSPACE_ACCEPTANCE ALTVIEW_SITE_CATALOG_URL
   pnpm run package
   ```

3. Verify the production archive and record its SHA-256 alongside the source commit.

   ```bash
   version=$(node -p 'require("./extension/manifest.json").version')
   archive="extension/altview-v${version}.zip"
   unzip -t "$archive"
   shasum -a 256 "$archive"
   git rev-parse HEAD
   ```

4. Extract that ZIP and load the extracted folder as an unpacked extension in a clean Chrome
   profile. Check that the displayed version matches, AI Overview moves beside the results and
   **Ask anything** still works, and extra sections stay in results when AI Overview is present.
   Also check the configured fallback on a Google results page without AI Overview and confirm
   that AltView leaves a non-Google page alone. If Google serves a CAPTCHA or omits a feature,
   try another query or session before marking that check as passed.

### Rebuild the ZIP at the current version

Paste this block from anywhere inside the repository to package the latest files in your
checkout, including local edits to the extension. It replaces the existing ZIP for the
version in `extension/manifest.json`. Keep that version for a draft rebuild and use a
higher version when updating a published item.

```bash
(
  set -e
  repo_root=$(git rev-parse --show-toplevel)
  cd "$repo_root"
  pnpm install --frozen-lockfile
  unset ALTVIEW_TEST_BUILD MYSPACE_ACCEPTANCE ALTVIEW_SITE_CATALOG_URL
  pnpm run package
  version=$(node -p 'require("./extension/manifest.json").version')
  archive="extension/altview-v${version}.zip"
  unzip -tq "$archive"
  shasum -a 256 "$archive"
)
```

### Submit the verified ZIP

1. Open the existing AltView item in the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole).
   In **Package**, choose **Upload New Package** and upload the exact ZIP you verified above.
2. Confirm the version, listing, privacy disclosures, reviewer instructions, and distribution
   settings. Use the [listing checklist](CHROMEWEBSTORE.md) for the required assets and copy.
3. Select **Submit for Review** and choose whether publishing happens automatically after
   approval or manually later. Tag the source commit for the submitted version and retain
   the ZIP and its SHA-256 with the release record. Once published, verify the version from
   a fresh Chrome installation of the store listing. See [Google's update instructions](https://developer.chrome.com/docs/webstore/update).

### Store references

- Listing copy, permission justifications, privacy answers and asset checklist:
  [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md)
- Privacy policy source: [PRIVACY.md](PRIVACY.md)
- Pages the website must host: [docs/website-requirements.md](docs/website-requirements.md)
- Release status and remaining steps:
  [docs/chrome-web-store-release-readiness.md](docs/chrome-web-store-release-readiness.md)

## Support

Open issues at https://jhsenjaliya.github.io/AltView
