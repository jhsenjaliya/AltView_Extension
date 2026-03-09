# Intelligent Panel Placement System

**Date**: 2026-03-08
**Status**: Approved
**Scope**: Improve whitespace detection, panel sizing, and placement to match page UI/UX

## Problem

The current placement algorithm treats all whitespace equally. A 300px gap at the bottom of a two-column layout scores the same as a 300px sidebar gap, even though the bottom gap is more natural. The panel size comes from fixed user preferences rather than adapting to the page's design language. There's no awareness of page structure (columns, sidebars, content flow) and no mechanism to mirror existing page elements.

## Solution Overview

Three phases, each independently shippable:

1. **Expanded Presets + Auto-Learning** — curated presets for top sites + automatic preset generation from successful placements
2. **Layout Skeleton Detection + Semantic Zones** — structural page analysis before whitespace scanning, zone-based scoring
3. **Content Mirror / Symmetry Matching** — detect sidebar/card patterns on one side, replicate on the other

## Phase 1: Expanded Presets + Auto-Learning

### 1a. Curated Domain Presets

Ship 20+ presets for the most-visited sites. Each preset defines position and size as viewport percentages, with optional path prefix matching.

**Target sites** (grouped by layout pattern):

| Pattern | Sites | Typical placement |
|---------|-------|-------------------|
| Search results + right sidebar | Google Search, Bing, DuckDuckGo | Right of results, below sidebar |
| Feed + right sidebar | Reddit, Twitter/X, LinkedIn feed | Right sidebar area, lower section |
| Video + sidebar | YouTube (watch), Twitch | Below player or right sidebar |
| Repo/doc + sidebar | GitHub (repo, PR, issues), GitLab | Right gutter or below content |
| Article (centered narrow) | Medium, Wikipedia, dev.to, HN | Right gutter, vertically centered |
| Product + sidebar | Amazon (product), eBay | Below product details |
| Email/app | Gmail, Outlook | Bottom-right corner |

**Data model**: Uses existing `DomainPlacementPreset` interface. Extend `SYSTEM_DOMAIN_PLACEMENT_PRESETS` array in constants.ts.

**Path-aware matching**: Already supported via `pathPrefix` field. YouTube `/watch` gets different placement than YouTube `/` homepage.

### 1b. Auto-Learning

When the algorithm places a panel and the user doesn't drag, close, or resize it within a quiet period, auto-save the placement as a learned domain preset.

**Mechanism**:
- After `runCycle()` renders a panel from fresh detection (not from a saved layout or preset), start a quiet timer
- If the panel survives 45 seconds without user interaction (no drag, resize, close, or float toggle), save the current placement as a domain layout via `saveDomainRememberedLayout()`
- The existing domain layout reuse system (Phase 5 of the 003 spec) already handles restoration on subsequent visits
- User can clear learned layouts from the config page (existing "Clear current site preset" button)

**What NOT to auto-learn**:
- Placements from presets (already saved)
- Placements from saved page layouts (already persisted)
- Compact mode placements (too small to be meaningful)
- Pages where the user closed or moved the panel (explicit rejection)

### 1b implementation detail

New field on `ContentRuntime`:
```typescript
private autoLearnTimer: ReturnType<typeof setTimeout> | null = null;
private autoLearnPlacement: PanelPlacement | null = null;
```

Start timer after successful fresh-detection render. Cancel on any user interaction callback (drag, resize, close, float). On timer fire, call `saveDomainRememberedLayout()` with the current placement geometry.

## Phase 2: Layout Skeleton Detection + Semantic Zones

### 2a. Layout Skeleton Detector

New module `src/content/layout-skeleton.ts` that runs before whitespace detection to understand page structure.

**Detection strategy** (DOM-based, not visual):

1. **Find main content column**: Walk `document.body` children. The main content block is the largest visible block-level element that contains text nodes. Heuristics:
   - Has `role="main"` or is `<main>`, or
   - Is the widest child of body that contains >50% of page text, or
   - Is the element with the most text content that is >40% of viewport width

2. **Detect sidebars**: Block-level siblings of the main content column that are:
   - Narrower than main content
   - Vertically overlapping with main content (>30% shared vertical range)
   - Have `role="complementary"`, `<aside>`, or class names containing "sidebar", "rail", "aside"

3. **Detect header/footer**: Full-width elements at the top/bottom:
   - `<header>`, `<footer>`, `<nav>`, `role="banner"`, `role="contentinfo"`
   - Or elements that span >80% of viewport width and are in the top/bottom 20% of document

4. **Classify layout**:
   - `single-column-centered`: main content <70% viewport width, centered
   - `single-column-wide`: main content >70% viewport width
   - `two-column-left`: sidebar on left, content on right
   - `two-column-right`: content on left, sidebar on right
   - `three-column`: sidebars on both sides
   - `unknown`: can't determine structure

**Output interface**:
```typescript
interface PageSkeleton {
  layout: "single-column-centered" | "single-column-wide" | "two-column-left" | "two-column-right" | "three-column" | "unknown";
  mainContent: { x: number; y: number; width: number; height: number } | null;
  sidebars: Array<{ x: number; y: number; width: number; height: number; side: "left" | "right" }>;
  headerHeight: number;
  footerY: number;  // Y position where footer starts
  contentEndY: number;  // Y position where main content ends (before footer)
}
```

### 2b. Semantic Zone Scoring

Modify the candidate scoring in `placement-engine.ts` to incorporate skeleton data:

| Zone | Score multiplier | Rationale |
|------|-----------------|-----------|
| Below main content end, within content column width | 1.5x | Natural reading flow endpoint |
| Opposite side of existing sidebar (symmetric gutter) | 1.4x | Balanced, looks intentional |
| Same column width as sidebar, opposite side | 1.3x | Mirror placement |
| Between content sections (vertical gaps) | 1.1x | Natural break point |
| Above the fold, beside narrow content | 1.0x | Default, visible |
| Below the fold | 0.8x | Less visible |
| Over decorative/hero backgrounds | 0.7x | May feel intrusive |
| Near primary navigation | 0.5x | Functional area, avoid |
| Inside the main content column | 0.3x | Strongly avoid |

**Integration point**: Add a `semanticBonus` field to `WhitespaceCandidate`. The skeleton detector produces zone classifications, and the candidate scoring multiplies the raw score by the zone multiplier.

### 2c. Content-Aware Sizing

When placing beside a sidebar or below content, derive panel dimensions from the page element:

- **Beside sidebar**: `panelWidth = sidebar.width`, height from available whitespace
- **Below content**: `panelWidth = mainContent.width`, height proportional (golden ratio of width, capped at available space)
- **In gutter of centered column**: `panelWidth = (viewport.width - mainContent.width) / 2 - margins`

This replaces the fixed `panelWidthPx`/`panelHeightPx` from user preferences when a structural match is found. User preferences become the fallback.

## Phase 3: Content Mirror / Symmetry Matching

### 3a. Element Pattern Detection

When the skeleton detector finds a sidebar, extract its visual properties:
- Bounding box (x, y, width, height)
- Computed border-radius of its container
- Computed box-shadow
- Background color
- Padding values

### 3b. Mirror Placement

Create a panel placement that mirrors the detected element:
- Same width as the sidebar
- Same vertical start position
- Height: min(sidebar height, available whitespace height)
- Position: symmetric on opposite side of main content

### 3c. Design Token Extraction

Read the page's CSS conventions and apply to panel chrome:
- Border-radius: sample the 5 most common border-radius values on card/container elements, use the mode
- Box-shadow: sample shadow values, use the most common pattern
- Spacing: detect common padding/margin values
- Font: inherit from body or main content

This makes the panel visually blend with the page rather than looking foreign.

## Implementation Priority

```
Phase 1a (Curated presets)     ━━━━━━━━ Ship immediately
Phase 1b (Auto-learning)       ━━━━━━━━ Ship with 1a
Phase 2a (Layout skeleton)     ━━━━━━━━━━━━ Next iteration
Phase 2b (Semantic scoring)    ━━━━━━━━━━━━ With 2a
Phase 2c (Content-aware sizing)━━━━━━━━━━━━ With 2a
Phase 3  (Mirror/symmetry)     ━━━━━━━━━━━━━━━━ Future
```

## Files Modified/Created

### Phase 1
- `src/shared/constants.ts` — expand `SYSTEM_DOMAIN_PLACEMENT_PRESETS` (20+ entries)
- `src/content/index.ts` — add auto-learn timer logic

### Phase 2
- `src/content/layout-skeleton.ts` — NEW: page structure detector
- `src/content/placement-engine.ts` — add semantic zone scoring, accept skeleton input
- `src/content/detector.ts` — pass skeleton to candidate scoring
- `src/content/index.ts` — call skeleton detector before whitespace scan
- `src/shared/types.ts` — add `PageSkeleton`, `SemanticZone` types

### Phase 3
- `src/content/design-tokens.ts` — NEW: CSS token extraction
- `src/content/layout-skeleton.ts` — add element property extraction
- `src/content/injector.ts` — apply extracted tokens to panel chrome

## Risks and Mitigations

| Risk | Mitigation |
|------|-----------|
| Skeleton detection is slow on complex DOMs | Limit traversal depth to 4 levels from body; cache result per page |
| Auto-learning saves bad placements | Require 45s quiet period; don't learn from compact mode; user can clear |
| Curated presets break when sites redesign | Presets are fallbacks; fresh detection still runs if preset placement is blocked |
| Design token extraction picks wrong values | Use mode (most common) not mean; fall back to defaults |
| Semantic scoring overrides good placements | Multipliers are gentle (0.5x-1.5x); raw area score still dominates |
