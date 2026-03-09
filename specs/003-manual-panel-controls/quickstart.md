# Quickstart: Manual Panel Controls, Layout Reuse, and Deferred Placement

## What This Feature Does

Transforms the whitespace assistant panel from a passively-placed element into a user-controlled panel with four manual behaviors:

1. **Resize** (existing, on corner handles) — persists full layout instead of just size
2. **Move** (new) — drag the whole panel body to reposition it
3. **Float/Pin** (new) — toggle between scrolling with page and staying fixed on screen
4. **Close** (new) — hide the panel with a timed snooze (default 10 minutes)

Layout choices are persisted per-page and per-domain. Domain layouts are reused on new pages when compatible. The panel never appears during initial page load — it waits for the page to fully settle.

## Key Concepts

### Page Identity
Pages are identified by `origin + pathname` — query strings and hash fragments are ignored. This means `example.com/search?q=a` and `example.com/search?q=b` share the same layout.

### Layout Precedence (Domain First)
When deciding how to position the panel, the system checks in order:
1. Is there an active close snooze? → Hide panel
2. Is there a domain-level remembered layout? → Use if compatible
3. Is there a page-level layout? → Use if compatible
4. Does a domain placement preset match? → Use existing logic
5. None of the above → Run fresh whitespace detection

### Layout Compatibility
A saved layout is "compatible" with the current page when:
- The saved side/anchor fits within the viewport (at least 50px visible)
- The proposed rectangle passes the clear-rect safety check (no overlap with content)
- Any required shrinkage to fit is ≤20% per axis

### Deferred Placement
The panel never renders before the page is fully loaded:
- Wait for `window.load` + 300ms of DOM quiet (no layout mutations)
- For SPA navigations: 500ms of mutation silence, capped at 2 seconds

## Architecture

### New Modules
- `src/content/panel-drag.ts` — Drag-to-move handler with pointer events and 5px threshold
- `src/content/manual-layout.ts` — Layout compatibility checking and reuse logic (exists)

### Modified Modules
- `src/content/index.ts` — Deferred placement gate replaces immediate start + warmup reruns
- `src/content/injector.ts` — Float/pin icon, close control, drag integration, float positioning
- `src/content/placement-engine.ts` — Layout reuse precedence before whitespace detection
- `src/content/observers.ts` — SPA navigation detection for deferred gate
- `src/shared/types.ts` — New entity interfaces
- `src/shared/storage.ts` — New storage functions, page key normalization change, migration
- `src/shared/constants.ts` — New defaults

### New Storage Entities
- `PagePanelLayout` — Full per-page layout (replaces `PagePanelOverride`)
- `DomainRememberedLayout` — Per-hostname layout for cross-page reuse
- `PageCloseSnooze` — Per-page close snooze record

## Development Workflow

```bash
# Build
npm run build

# Run all tests
npm test

# Run unit tests only
npm run test:unit

# Run integration tests only
npm run test:integration

# Lint
npm run lint
```

## Testing Strategy

- **Unit tests**: Page key normalization, layout compatibility, drag threshold, snooze expiry
- **Integration tests**: Full layout persistence round-trip, reuse precedence, deferred placement timing, drag/float/close in injector
- **Manual verification**: Load extension in Chrome, verify panel doesn't appear during load, test drag/resize/float/close, verify layout restores on revisit
