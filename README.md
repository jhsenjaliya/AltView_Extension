# AltView

> Intelligent whitespace utilization and search layout optimizer for Google Chrome.

AltView transforms unused webpage gutters and margins into an adaptive productivity workspace. It intelligently detects safe whitespace on widescreen displays and embeds helpful widgets without shifting or obstructing webpage content—plus automatically reorganizes Google Search to place AI summaries neatly into the side rail.

---

## Key Features

- **Adaptive Whitespace Detection**: Automatically identifies idle side margins on web pages and positions assistive panels without breaking responsive page layouts or causing layout shifts.
- **Search Layout Restructuring**: On Google Search, moves top-heavy AI Overviews into the right rail so organic search results rise directly into primary focus.
- **Contextual Productivity Hub**: Embeds modular cards in margins—calendar schedules, reminders, weather, news headlines, market updates, jokes, quotes, or custom remote feeds.
- **Daypart-Aware Content Rotation**: Rotates relevant content based on time of day (morning weather, midday headlines, evening leisure).
- **Native Color Blending**: Samples the host webpage's background and typography to blend seamlessly into the site with multiple visual themes (Matched, Mist, Integrated, Warm, Sage, Cloud).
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

Click the AltView icon in your browser toolbar to open the **Configuration Center**:
- **Placement Engine**: Visually test and adjust whitespace occupancy percentage and padding.
- **Content Sources**: Toggle active cards (Calendar, Reminders, News, Weather, etc.) and configure external feeds.
- **Visual Comfort**: Choose your preferred aesthetic theme.
- **Site Rules**: Set custom domain allowlists, blocklists, and per-site placement overrides.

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
