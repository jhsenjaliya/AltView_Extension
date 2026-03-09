# MySpace Whitespace Assistant

Chrome extension (Manifest V3) that detects unused whitespace on web pages and injects an assistive panel with content cards.

## Prerequisites

- Node.js (v18+)
- npm

## Setup

```bash
cd extension
npm install
```

## Commands

| Command | Description |
|---------|-------------|
| `npm run build` | Bundle TypeScript to `dist/` via esbuild |
| `npm test` | Run all tests (unit + integration) |
| `npm run test:unit` | Run unit tests only |
| `npm run test:integration` | Run integration tests only |
| `npm run typecheck` | Type-check without emitting (`tsc --noEmit`) |
| `npm run lint` | Lint source and test files |
| `npm run lint:fix` | Lint and auto-fix |
| `npm run format` | Format with Prettier |
| `npm run format:check` | Check formatting |
| `npm run clean` | Delete `dist/` |

## Build

```bash
npm run build
```

Produces bundled files in `dist/`:
- `content.js` — content script injected into web pages
- `background.js` — service worker
- `options.js` — options page logic
- `popup-reorganizer.js` — popup UI logic

## Load in Chrome

1. Run `npm run build`
2. Open `chrome://extensions`
3. Enable **Developer mode** (top-right toggle)
4. Click **Load unpacked**
5. Select the `extension/` directory (not `dist/` — the manifest references `dist/` files from the extension root)
6. The extension icon appears in the toolbar

## Configuration

Right-click the extension icon and select **Options** (or go to `chrome://extensions` → Details → Extension options) to access the full configuration page:

- **Placement Engine** — whitespace usage, panel sizing, side preference
- **Content Sources** — calendar, weather, news, quotes, images, ads, and more
- **Ad Settings** — endpoint, carousel interval, mock ads toggle
- **API Accounts** — weather, news, NASA, market data API keys
- **Visual Comfort** — theme picker, source badge toggle
- **Site Rules** — domain presets, blocked domains, debug overlay
- **Panel Behavior** — close snooze duration

## Testing

```bash
# All tests
npm test

# Unit tests only
npm run test:unit

# Integration tests only
npm run test:integration

# Type-check
npm run typecheck

# Full validation
npm run build && npm test && npm run typecheck
```

Tests use [Vitest](https://vitest.dev/) with jsdom environment.

## Project Structure

```
extension/
├── src/
│   ├── content/        # Content script (detector, injector, drag, resize, placement)
│   ├── background/     # Service worker
│   ├── settings/       # Options page logic
│   └── shared/         # Types, constants, storage utilities
├── tests/
│   ├── unit/           # Unit tests
│   └── integration/    # Integration tests
├── styles/             # Additional stylesheets
├── config.html         # Full options page UI
├── options.html        # Options page (alternate entry)
├── manifest.json       # Chrome MV3 manifest
├── scripts/build.mjs   # esbuild build script
└── dist/               # Build output (git-ignored)
```
