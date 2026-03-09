# Quickstart: Google Search Results Reorganizer

**Feature Branch**: `002-search-results-reorganizer`

## Developer Setup

1. Ensure you're on branch `002-search-results-reorganizer`
2. Navigate to the extension directory: `cd extension`
3. Install dependencies: `npm install`
4. Build the extension: `npm run build`
5. Load the extension in Chrome:
   - Navigate to `chrome://extensions`
   - Enable "Developer mode"
   - Click "Load unpacked" and select the `extension/dist` directory

## Validation Steps

### US1: Core Content Relocation

1. Open Google Search and search for "compare bose and jbl bluetooth speakers"
2. Verify that the AI Overview section (if present) has been moved to a right-side panel
3. Verify that the People Also Ask section (if present) has been moved to the same panel
4. Verify that organic search results now appear at the top of the main content area
5. Click an expandable question in the relocated People Also Ask section — verify it expands correctly
6. Search for "weather today" — verify no side panel appears if neither target section exists

### US2: Toggle Control & State Persistence

1. Click the extension icon in the toolbar
2. Toggle the reorganizer off
3. Verify the original Google Search layout is fully restored (AI Overview and People Also Ask in original positions)
4. Toggle back on — verify sections are relocated again
5. Close the browser, reopen, and search again — verify the toggle state persisted

### US3: Dynamic Content Adaptation

1. Search for any query that shows AI Overview
2. Resize the browser window below 1200px width
3. Verify the side panel disappears and original content is shown
4. Resize above 1200px — verify the panel reappears
5. Navigate between search results — verify detection re-runs on each navigation

### US4: Extension Popup Interface

1. On a Google Search page, click the extension icon
2. Verify the popup shows: toggle switch, green status dot, count of moved items, refresh button
3. Click refresh — verify detection re-runs
4. Navigate to a non-Google page — verify the popup shows inactive state

## Test Commands

```bash
cd extension
npm run test:unit      # Unit tests
npm run test:integration  # Integration tests
npm run lint           # Linting
npm run typecheck      # Type checking
```
