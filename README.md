# AltView

> Intelligent whitespace utilization and search layout optimizer for Google Chrome.

AltView transforms unused webpage gutters and margins into an adaptive productivity workspace. It intelligently detects safe whitespace on widescreen displays and embeds helpful widgets without shifting or obstructing webpage content—plus automatically reorganizes Google Search to place AI summaries neatly into the side rail.

---

## Key Features

- **Adaptive Whitespace Detection**: Automatically identifies idle side margins on web pages and positions assistive panels without breaking responsive page layouts or causing layout shifts.
- **Site Views**: Google AI Overview and native search results side by side, with AI on the left by default. In Configuration Center → Site preferences → Google Search AI Overview, toggle between Left and Right on the same line. People also ask opens from a bottom-right button on hover, click, or keyboard, retaining native question expansion. Per-domain exclusions keep selected sites native.
- **Contextual Productivity Hub**: Embeds modular cards in margins—calendar schedules, reminders, weather, news headlines, market updates, jokes, quotes, or custom remote feeds.
- **Daypart-Aware Content Rotation**: Rotates relevant content based on time of day (morning weather, midday headlines, evening leisure).
- **Native Color Blending**: Samples the host webpage's background and typography automatically to blend seamlessly into the site without manual theme configuration.
- **Privacy by Design**: 100% on-device layout analysis with zero personal browsing data collection or external tracking.

---

## Getting Started

### 1. Load Unpacked Extension in Chrome

1. Clone or download this repository.
2. Build the extension:
   ```bash
   pnpm install
   pnpm run build
   ```
3. Open Google Chrome and navigate to `chrome://extensions/`.
4. Enable **Developer mode** via the toggle switch in the top right.
5. Click **Load unpacked** and select the `extension/dist` directory (or `extension/`).
6. The AltView icon will appear in your Chrome toolbar.

### 2. Configuration

Click the AltView icon in your browser toolbar to open the **Configuration Center** (see [Product Scope & Principles](./docs/product-principles.md)):
- **Site preferences**: Automatically selects the current site when supported or already listed (or stays empty for unlisted sites until you pick or **+ Add** one). Configure **Alternate site view** and **Show my content** independently, plus inline site layout options such as the **Google Search AI Overview** Left/Right switch. All changes save immediately with no Save or Close buttons.
- **Placement Engine**: Shown when **Show my content** is enabled; visually adjust whitespace occupancy percentage, padding, maximum box count, and side preference. Manual drags and resizes on a page are remembered automatically.
- **My content sources**: Toggle active sources (Calendar, Reminders, News, Weather, etc.) and optional external endpoints. Live API-backed feeds are provided through a managed proxy without per-user API key fields.

My content stays off without an explicit permission. Once enabled for a site,
expand **Page rules** to restrict it to matching URLs. Rules use case-sensitive
JavaScript regex sources, one per line, tested against the full HTTP(S) URL within
that domain. Enter patterns without slash delimiters or flags. Invalid rules must
be corrected before applying or switching sites.

The website picker selects the current web domain when supported or listed, and
remains empty otherwise. Unsupported sites retain the two generic rows, with the
alternate-view switch unavailable; my content can still be allowed there after adding
the site. The packaged layout currently supports Google Search. YouTube tile changes
shown during design exploration are not implemented.

Old domain allows, blocks, URL regex grants and view exclusions remain as fallback
for untouched permissions. Per-domain edits override only the switch you change;
more-specific legacy Content Box blocks remain below broader allows. Content-source
settings and placement presets are preserved. See the
[per-domain design](specs/003-domain-site-preferences/design.md).

### Site configuration catalog

Descriptions and tags come from the bundled catalog. Settings can optionally load
an updated HTTPS catalog when built with `ALTVIEW_SITE_CATALOG_URL` set. No endpoint
is configured by default. Refresh happens when configuration is opened, at most
once per successful refresh hour; requests time out after five seconds and responses
are limited to 32 KiB. Failed or invalid refreshes retain the last valid local cache.
Catalog data never changes user permissions or downloads executable adapters.

Catalog payloads use this shape (one entry can describe several bundled changes):

```json
{
  "version": 1,
  "sites": [{
    "domain": "google.com",
    "alternateView": {
      "description": "Show AI Overview and search results side by side, with People also ask in a popover.",
      "tags": ["AI Overview"],
      "adapterIds": ["google-search-ai-overview"]
    },
    "contentBoxes": { "description": "Use whitespace to display content you choose." }
  }]
}
```

New layout behavior still requires a packaged adapter. Descriptions and tags are
displayed as plain text, and user choices are stored separately from catalog data.

---

## Development & Testing

```bash
# Build the extension into dist/
pnpm run build

# Run unit, integration, and contract test suites
pnpm test

# Type-check TypeScript sources
pnpm run typecheck

# Package production zip for Chrome Web Store launch
pnpm run package
```

The launch package is output to `extension/altview-v0.1.0.zip`.

---

## Chrome Web Store Submission

See [`CHROMEWEBSTORE.md`](./CHROMEWEBSTORE.md) for the complete listing copy, screenshots metadata, permissions justifications, and privacy disclosures formatted for the Chrome Developer Dashboard.

For privacy commitments, refer to [`PRIVACY.md`](./PRIVACY.md).
