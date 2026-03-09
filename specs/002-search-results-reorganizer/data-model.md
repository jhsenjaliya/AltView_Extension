# Data Model: Google Search Results Reorganizer

**Feature Branch**: `002-search-results-reorganizer`
**Date**: 2026-03-04

## Entities

### DetectedSection

Represents a Google Search content section identified for relocation.

| Field | Type | Description |
|-------|------|-------------|
| element | HTMLElement | The detected DOM element |
| sectionType | `"ai-overview"` \| `"people-also-ask"` | Type of section detected |
| detectedBy | DetectionStrategyType[] | Which strategies identified this element |
| confidence | number (0-1) | Confidence score based on number of strategies that agreed |
| parentContainer | HTMLElement | The appropriate parent container (after DOM traversal) |

### RelocationRecord

Tracks the mapping between an original element and its clone in the side panel.

| Field | Type | Description |
|-------|------|-------------|
| id | string | Unique identifier for this relocation |
| original | HTMLElement | Reference to the original DOM element |
| clone | HTMLElement | Reference to the cloned element in the side panel |
| originalParent | HTMLElement | The original element's parent node |
| originalNextSibling | Node \| null | The original element's next sibling (for restoration) |
| sectionType | `"ai-overview"` \| `"people-also-ask"` | Type of relocated section |

### SidePanelState

Represents the current state of the reorganizer side panel.

| Field | Type | Description |
|-------|------|-------------|
| visible | boolean | Whether the panel is currently shown |
| width | number | Current panel width in pixels (300-500) |
| relocations | RelocationRecord[] | List of active relocation records |
| scrollTop | number | Current scroll position within the panel |

### ReorganizerState

The persisted state of the reorganizer feature (stored in chrome.storage.local).

| Field | Type | Description |
|-------|------|-------------|
| enabled | boolean | Whether the reorganizer is active |
| itemsMovedTotal | number | Cumulative count of items relocated |
| sessionCount | number | Number of sessions where reorganizer was active |
| lastActiveAt | string (ISO 8601) | Timestamp of last activity |

### DetectionResult

Output from running all detection strategies.

| Field | Type | Description |
|-------|------|-------------|
| sections | DetectedSection[] | Deduplicated list of detected sections |
| strategyResults | Map<DetectionStrategyType, HTMLElement[]> | Raw results per strategy |
| elapsedMs | number | Total detection time in milliseconds |

### DetectionStrategyType

Enum of detection strategy types.

| Value | Description |
|-------|-------------|
| `"attribute"` | Attribute-based detection (data-async-context, etc.) |
| `"text"` | Text content matching (section headers) |
| `"pattern"` | DOM pattern matching (classes, jsname, data-attrid) |
| `"structural"` | Structural analysis (DOM hierarchy, expandable sections) |

## Relationships

```
ReorganizerState (persisted)
  └── controls whether detection runs

DetectionResult
  └── contains DetectedSection[]
        └── each becomes a RelocationRecord

SidePanelState
  └── contains RelocationRecord[]
        └── links original ↔ clone elements
```

## State Transitions

### ReorganizerState

```
DISABLED ──(user enables)──→ ENABLED
ENABLED  ──(user disables)──→ DISABLED
ENABLED  ──(page load)──→ DETECTING
DETECTING ──(sections found)──→ RELOCATED
DETECTING ──(no sections)──→ IDLE
RELOCATED ──(toggle off)──→ RESTORED → DISABLED
RELOCATED ──(dynamic content)──→ DETECTING
```

### SidePanelState

```
HIDDEN ──(sections detected)──→ VISIBLE
VISIBLE ──(viewport < 1200px)──→ HIDDEN (responsive)
HIDDEN  ──(viewport ≥ 1200px)──→ VISIBLE (responsive)
VISIBLE ──(toggle off)──→ DESTROYED
```
