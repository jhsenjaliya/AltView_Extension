# Quickstart: Adaptive Whitespace Assistant Panel

## Prerequisites

- Node.js 20+
- npm 10+
- Google Chrome (stable latest)

## 1. Install Dependencies

```bash
cd extension
npm install
```

## 2. Build Extension

```bash
npm run build
```

Expected output: distributable files under `extension/dist/`.

## 3. Load In Chrome

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Select the `extension/dist` folder within the project root

## 4. Validate MVP Behavior (US1)

1. Open a desktop-width page likely to have side whitespace.
2. Confirm one non-overlapping panel appears in the biggest whitespace area.
3. Confirm panel size follows the configured occupancy percentage of the selected whitespace candidate with visible breathing room near content.
4. On a tall side-rail layout (for example, Reddit-style side whitespace), confirm the panel expands vertically like a native sidebar card instead of collapsing to compact mode.
5. Scroll the page and verify panel remains document-anchored (not viewport-floating) and repositions for newly rendered regions.
6. If `maxAssistBoxes` is set above `1` and whitespace is unusually abundant, verify additional panels appear only up to the configured limit.
7. Resize browser width and verify panel placements refresh/hide appropriately.
8. Open a dense application page with no safe spare area and verify the extension hides instead of placing a compact badge over content.

## 5. Validate Context Cards (US2)

1. Visit a product search results page.
2. Confirm provider/API/local card fetch occurs (or fallback if disabled/failure).
3. Confirm the panel does not visibly render until at least one assist card is ready.
4. Confirm the rendered card matches an enabled content type and changes by time of day where applicable.

## 6. Validate Preferences / Config Page (US3)

1. Click extension icon to open inline config popup.
2. Add current domain to blocked list.
3. Reload page and confirm panel no longer appears.
4. Re-enable, toggle content type tiles (calendar, reminder, image, Reddit, Google News, X news, weather, latest news, joke, quote, photo of the day, market, history, ads, remote), and verify selection state persists.
5. Set remote endpoint and verify remote mode falls back cleanly when endpoint fails.
6. Fill API-account placeholders (weather/news/joke/photo/market sources as needed) and verify those sources can render real cards.
7. Change panel theme (`matched`, `mist`, `warm`, `sage`, `cloud`, `integrated`) and verify visual update on next cycle.
8. Select `matched` theme on a multi-surface site and verify panel background blends with nearby page surface color.
9. Drag the blue occupancy handle in config preview; verify occupancy percentage updates live.
10. Drag the green whitespace-envelope handle and verify outside padding readouts update live as clearance from surrounding content, not as a second occupancy cap.
11. Verify there is no detached pixel-slider workflow for minimum whitespace sizing.
12. Set max boxes to `1`, then `3` or `5`, and verify rendered panel count follows setting where safe whitespace is available.
13. Change side preference (right/left) and verify chosen side is prioritized when both sides have usable whitespace.
14. Verify each visual-comfort theme tile shows its own full-tile background preview style.
15. Verify popup config has no horizontal overflow at the widened popup width (540px default; also test 480px and 560px) and all controls remain readable.
16. Verify long forms are vertically scrollable and footer Save/Close buttons stay reachable.
17. Use **Save current placement** on a stable layout page, reload that page, and verify the saved site preset is reused before a full whitespace scan.
18. Drag the top-right and bottom-right resize dots on the injected panel, reload the same page URL, and verify the panel size is restored from local page-specific override storage.

## 6B. Validate Action Icon Toggle Behavior

1. Click extension action icon and confirm config opens inline in action popup (anchored below icon), not as detached window.
2. Confirm clicking icon does not implicitly change enabled state.
3. Toggle enabled state from the top control inside config and confirm badge state updates (`ON` / `OFF`) accordingly.

## 6A. Validate Developer Whitespace Visualization

1. Open extension options.
2. Enable **Dev: show all whitespace regions**.
3. Reload the active tab.
4. Confirm multiple outlined candidate regions with dimension labels are shown.

## 7. Test Commands

```bash
cd extension
npm run test:unit
npm run test:integration
npm run test:e2e
npm run test:contract
```

## Debug Notes

- Use Chrome extension service worker logs from the extensions page.
- Inspect content script logs in tab DevTools console with feature log prefix.
- If panel does not appear, verify min whitespace settings and domain rules.
