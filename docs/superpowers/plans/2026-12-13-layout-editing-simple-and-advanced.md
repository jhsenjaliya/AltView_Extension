# Layout editing: simple mode and advanced mode

Date: 2026-12-13. Branch: `feat/layout-editing`.

## Goal

Make creating and editing a layout easy for everyone, and keep power features in a separate,
opt-in Advanced mode. Simple mode never shows code, selectors or JSON.

## Principles

- One name: **AltView** is the view, a **layout** is what the user makes. No "Create AltView" vs
  "Create a layout" vs "Alternate site view" mix.
- Edit on the page. The page toolbar is where editing happens; the side panel only starts, lists
  and manages layouts, and hosts on-device AI (the Prompt API is available to extension pages).
- Every edit is anchored, reversible through the transaction ledger, replayed on reload, and
  validated by `readLayout` (unknown or malformed edits reject the layout, as today).
- Personal text (notes, replaced text, filter keywords) is never included in public contributions.
- Advanced mode is off by default and stored as a preference; turning it off hides advanced UI
  and stops applying advanced site code (custom CSS, user scripts).

## Phase 1: simple editor and panel cleanup (F1–F5 + simple edits)

Panel ("Create a layout" section):
- One labelled primary button: "Create layout" / "Edit this page's layout", one status line.
- Remove the in-panel manual enhance buttons and "Back to page"; keep "Ask AI" (prompt +
  Preview/Keep/Revert) in the panel, with its own clear label.

Page toolbar (simple):
- Selecting: click an element to select it. A compact action bar next to the selection offers:
  Move earlier / Move later, Hide, Collapse, Text size (A− / A+), Width (narrow / normal / wide),
  Spacing (compact / normal / roomy), Reset. Drag and resize handles stay.
- Page-level: Reader mode, Theme (default / dark / sepia / high contrast), Add (heading index,
  emphasize headings, note with its own text field), Ask AI (reopens the panel on the prompt).
- Undo, Show original, Save (one step: name field + Save), Exit.
- "Select parent" / "Select main section" move to Advanced mode.

New edit kinds (shared/layout-authoring.ts):
- `{ kind: "hide", target }`
- `{ kind: "collapse", target }` – a small "Show <tag>" toggle in an owned shadow host; collapsed by default.
- `{ kind: "style", target, preset: { textSize?: -2..4, width?: "narrow"|"wide"|"full", spacing?: "compact"|"roomy" } }`
- `{ kind: "page", reader?: boolean, theme?: "dark"|"sepia"|"contrast" }` (one per layout)

## Phase 2: where a layout applies and several layouts per site (F6, F7)

- Save asks "Applies to": This page / Pages like this (same site, same structure) / Whole site.
- Several named layouts per site; the page's AltView switch picks which one (or Original).
- Storage: layouts under stable ids with `{ layout, url, domain, scope, enabled }` and a per-domain
  index the background reads in one `get` to decide whether to inject `authoring.js` on any site
  (fixes reuse only working on Reddit). Existing `altview_url_layout:*` and
  `altview_reddit_layout:*` keys stay readable; a one-time, idempotent migration copies them.
- Layout cards show the scope.

## Phase 3: more edits and Ask AI over them

- Move into another column / pin to a sticky side rail.
- Turn a list or feed into a grid (2, 3 or auto columns).
- Filter: hide or dim items in a feed that match keywords.
- Replace text (plain text only, re-applied when the site re-renders).
- Ask AI returns any of the simple edit kinds (structured output), previewed before keeping.

## Phase 4: Advanced mode

- Settings switch "Advanced editing" (off by default).
- Edit list: every edit of the layout with its own remove button; Select parent / main section.
- Custom CSS per site: textarea, on/off, size cap, applied by the content script as an owned
  style element; removed instantly when turned off.
- User JavaScript per site through `chrome.userScripts` (the only MV3 route for user-authored
  code): optional permission, requires the user's "Allow User Scripts" toggle; scripts run in the
  USER_SCRIPT world, are local only and never part of contributions.
- Raw HTML editing is not offered: sites re-render and replace it, and structured edits cover the
  same needs safely.
