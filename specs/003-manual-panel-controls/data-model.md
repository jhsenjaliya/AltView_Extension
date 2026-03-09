# Data Model: Manual Panel Controls, Layout Reuse, and Deferred Placement

## Entity Changes Summary

| Entity | Action | Notes |
|--------|--------|-------|
| `PagePanelLayout` | NEW (replaces `PagePanelOverride`) | Full per-page layout geometry |
| `DomainRememberedLayout` | NEW | Per-hostname layout for cross-page reuse |
| `PageCloseSnooze` | NEW | Per-page close snooze record |
| `UserPreferences` | MODIFY | Add `closeSnoozeMinutes` field |
| `PagePanelOverride` | DEPRECATED | Migrated to `PagePanelLayout` on first load |
| `PlacementGateState` | NEW (runtime only) | Tracks deferred placement gate status |

## New Entities

### 1. PagePanelLayout

Replaces and extends `PagePanelOverride`. Persisted in `chrome.storage.local` under key `myspace_page_panel_layouts` as `Record<pageKey, PagePanelLayout>`.

| Field | Type | Constraints | Description |
|-------|------|-------------|-------------|
| `pageKey` | string | origin + pathname (no query/hash) | Normalized page identity |
| `width` | number | 200-1400 px | Panel width |
| `height` | number | 150-1400 px | Panel height |
| `panelXPercent` | number | 0-100 | Horizontal position as viewport percentage |
| `panelYPercent` | number | 0-100 | Vertical position as viewport percentage |
| `horizontalAnchor` | `"left"` \| `"right"` | required | Which horizontal edge the position is relative to |
| `verticalAnchor` | `"top"` \| `"bottom"` | required | Which vertical edge the position is relative to |
| `floatEnabled` | boolean | default `false` | Whether panel uses fixed viewport positioning |
| `updatedAt` | string (ISO datetime) | auto-set on write | Last modification timestamp |

**Capacity**: Maximum 120 entries, LRU eviction by `updatedAt`.

**Migration from `PagePanelOverride`**:
- `pageKey`: Strip query string from existing keys (keep origin + pathname only).
- `width`, `height`: Carry forward.
- `panelXPercent`, `panelYPercent`: Not available in old data — omit (treated as "no saved position").
- `horizontalAnchor`: Default `"right"`.
- `verticalAnchor`: Default `"top"`.
- `floatEnabled`: Default `false`.
- Collision on key normalization: Keep entry with latest `updatedAt`.

### 2. DomainRememberedLayout

Per-hostname layout profile for reuse across same-domain pages. Persisted in `chrome.storage.local` under key `myspace_domain_layouts` as `Record<hostname, DomainRememberedLayout>`.

| Field | Type | Constraints | Description |
|-------|------|-------------|-------------|
| `hostname` | string | full hostname | Domain identity key |
| `width` | number | 200-1400 px | Panel width |
| `height` | number | 150-1400 px | Panel height |
| `panelXPercent` | number | 0-100 | Horizontal position as viewport percentage |
| `panelYPercent` | number | 0-100 | Vertical position as viewport percentage |
| `horizontalAnchor` | `"left"` \| `"right"` | required | Which horizontal edge the position is relative to |
| `verticalAnchor` | `"top"` \| `"bottom"` | required | Which vertical edge the position is relative to |
| `floatEnabled` | boolean | default `false` | Whether panel uses fixed viewport positioning |
| `updatedAt` | string (ISO datetime) | auto-set on write | Last modification timestamp |

**Capacity**: Maximum 60 entries, LRU eviction by `updatedAt`.

**Distinction from `DomainPlacementPreset`**: `DomainPlacementPreset` is an explicit user-saved or system-provided preset with `hostnamePattern` + `pathPrefix` matching. `DomainRememberedLayout` is an implicit record automatically updated whenever the user manually adjusts the panel on any page of that hostname. They serve different roles in the layout reuse precedence chain.

### 3. PageCloseSnooze

Per-page close snooze record. Persisted in `chrome.storage.local` under key `myspace_close_snoozes` as `Record<pageKey, PageCloseSnooze>`.

| Field | Type | Constraints | Description |
|-------|------|-------------|-------------|
| `pageKey` | string | origin + pathname (no query/hash) | Normalized page identity |
| `hiddenUntil` | string (ISO datetime) | must be future at creation time | When the snooze expires |
| `updatedAt` | string (ISO datetime) | auto-set on write | Last modification timestamp |

**Capacity**: Maximum 60 entries. On write, all expired entries (hiddenUntil < now) are pruned first. If still over limit, evict oldest by `updatedAt`.

**Lifecycle**:
- Created when user closes the panel.
- Checked at the start of each detection cycle: if `hiddenUntil > now` and `pageKey` matches current page, render hidden.
- Cleared (logically) when pathname changes — the snooze record stays in storage but won't match the new page key.
- Expired records are pruned lazily on the next write operation.

### 4. PlacementGateState (Runtime Only)

In-memory state tracking deferred placement gate. Not persisted.

| Field | Type | Description |
|-------|------|-------------|
| `isOpen` | boolean | Whether the placement gate has opened (allowed to render) |
| `loadFired` | boolean | Whether `window.load` has fired |
| `quietTimerHandle` | number \| null | Handle to the mutation-silence timer |
| `mutationObserver` | MutationObserver \| null | Observer watching for layout mutations |
| `lastMutationAt` | number | Timestamp of last layout-affecting mutation |
| `hardCapTimerHandle` | number \| null | Handle for SPA 2s hard cap timer |
| `isSpaNavigation` | boolean | Whether current gate cycle is for SPA navigation |

## Modified Entities

### 5. UserPreferences (Addition)

Add one new field to the existing `UserPreferences` interface:

| Field | Type | Constraints | Default | Description |
|-------|------|-------------|---------|-------------|
| `closeSnoozeMinutes` | number | 1-240 | 10 | How long the panel stays hidden after user closes it |

Storage location: `chrome.storage.sync` (existing key `myspace_user_preferences`).

## Relationships

```text
UserPreferences.closeSnoozeMinutes
    └── determines duration of → PageCloseSnooze.hiddenUntil

PagePanelLayout (per-page)
    └── updated by manual resize/move/float toggle
    └── checked after DomainRememberedLayout in precedence

DomainRememberedLayout (per-hostname)
    └── updated whenever any PagePanelLayout is written for that hostname
    └── checked first in layout reuse precedence (Domain First)

PageCloseSnooze (per-page)
    └── wins over all layout sources in precedence (checked first)

PlacementGateState (runtime)
    └── gates all layout/detection cycles until page settles

DomainPlacementPreset (existing, unchanged)
    └── checked after PagePanelLayout in precedence
    └── remains explicit user/system presets, distinct from remembered layouts
```

## Layout Reuse Precedence (detailed)

```text
1. PageCloseSnooze active?         → render hidden, stop
2. DomainRememberedLayout exists?  → check compatibility → use if compatible
3. PagePanelLayout exists?         → check compatibility → use if compatible
4. DomainPlacementPreset matches?  → existing logic (clear-rect check)
5. Fresh whitespace detection      → existing detection + placement engine
```

## Validation Rules

- `PagePanelLayout.width` must be ≥ 200 and ≤ 1400.
- `PagePanelLayout.height` must be ≥ 150 and ≤ 1400.
- `panelXPercent` and `panelYPercent` must be 0-100 on save. On restore, the computed rectangle must leave at least 50px visible in the viewport.
- `closeSnoozeMinutes` must be clamped to 1-240 on save.
- `PageCloseSnooze.hiddenUntil` must be a valid ISO datetime string.
- Layout compatibility requires: viewport containment (50px minimum visible), clear-rect safety check passes, dimension shrinkage ≤20% per axis.
- `DomainRememberedLayout` must not be updated by automated layout sources — only by explicit user manual adjustments (drag, resize, float toggle).
- On migration from `PagePanelOverride`, entries with width < 200 or height < 150 are discarded (below new minimums).

## Storage Key Summary

| Key | Storage Area | Entity | Capacity |
|-----|-------------|--------|----------|
| `myspace_page_panel_layouts` | `chrome.storage.local` | `PagePanelLayout` | 120 |
| `myspace_domain_layouts` | `chrome.storage.local` | `DomainRememberedLayout` | 60 |
| `myspace_close_snoozes` | `chrome.storage.local` | `PageCloseSnooze` | 60 |
| `myspace_user_preferences` | `chrome.storage.sync` | `UserPreferences` (modified) | 1 |
| `myspace_page_panel_overrides` | `chrome.storage.local` | `PagePanelOverride` (DEPRECATED) | migrated then deleted |
