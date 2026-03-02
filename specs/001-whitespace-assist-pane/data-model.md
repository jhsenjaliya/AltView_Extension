# Data Model: Adaptive Whitespace Assistant Panel

## Entities

### 1. ViewportSnapshot

- `tabId` (number)
- `timestamp` (ISO datetime)
- `viewportWidth` (number)
- `viewportHeight` (number)
- `scrollX` (number)
- `scrollY` (number)
- `zoomFactor` (number, approximate)
- `whitespaceRatio` (0-1)
- `visibleElementBounds` (array of rectangles)
- `candidateRects` (array of `WhitespaceCandidate` references)

### 2. WhitespaceCandidate

- `id` (string)
- `x` (number)
- `y` (number)
- `width` (number)
- `height` (number)
- `area` (number)
- `edgeAffinity` (enum: `right`, `left`, `center`)
- `overlapRiskScore` (0-1)
- `stabilityScore` (0-1)
- `finalScore` (number)

### 3. PlacementDecision

- `tabId` (number)
- `mode` (enum: `panel`, `compact`, `hidden`)
- `selectedCandidateId` (nullable string)
- `panelX` (nullable number)
- `panelY` (nullable number)
- `panelWidth` (nullable number)
- `panelHeight` (nullable number)
- `reasonCode` (enum: `NO_SPACE`, `LOW_CONFIDENCE`, `BLOCKED_SITE`, `SUCCESS`, `PERMISSION_DISABLED`)
- `computedAt` (ISO datetime)

### 3A. PanelPlacement

- `id` (string)
- `mode` (enum: `panel`, `compact`)
- `panelX` (number, document coordinate)
- `panelY` (number, document coordinate)
- `panelWidth` (number)
- `panelHeight` (number)
- `tabId` (number)

### 4. PageContext

- `tabId` (number)
- `urlClass` (enum: `search`, `shopping`, `docs`, `news`, `social`, `other`)
- `domain` (string)
- `titleTokens` (array of strings)
- `queryTokens` (array of strings)
- `language` (string)
- `userIntentHints` (array of enum values)

### 5. AssistContentCard

- `id` (string)
- `type` (enum: `calendar`, `reminder`, `image`, `reddit`, `google_news`, `x_news`, `weather`, `latest_news`, `joke`, `quote`, `photo_day`, `market`, `history`, `ads`, `remote`)
- `source` (enum: `local`, `remote`, `api`)
- `title` (string)
- `body` (string)
- `sourceLabel` (nullable string)
- `actionLabel` (nullable string, optional future use)
- `actionUrl` (nullable string, optional future use)
- `priority` (number, optional ranking metadata)
- `confidence` (0-1, optional ranking metadata)
- `generatedAt` (ISO datetime)
- `expiresAt` (nullable ISO datetime)

### 5A. ApiAccountSettings

- `weatherLocation` (string)
- `openWeatherApiKey` (string)
- `newsApiKey` (string)
- `newsCountryCode` (string)
- `apiNinjasApiKey` (string)
- `nasaApiKey` (string)
- `marketAssetId` (string)
- `marketCurrency` (string)

### 6. UserPreference

- `enabled` (boolean)
- `blockedDomains` (array of strings)
- `allowedDomains` (array of strings, optional mode)
- `preferDomainPlacementPresets` (boolean)
- `domainPlacementPresets` (array of `DomainPlacementPreset`)
- `panelWidthPx` (number)
- `panelHeightPx` (number)
- `minWhitespaceWidthPx` (number)
- `minWhitespaceHeightPx` (number)
- `panelUsageWidthPercent` (number, legacy storage field; mirrored from conceptual occupancy setting)
- `panelUsageHeightPercent` (number, legacy storage field; mirrored from conceptual occupancy setting)
- `panelOccupancyPercent` (number, 40-88, conceptual setting derived from the mirrored usage fields and used as one occupancy control in UX)
- `whitespacePaddingPercent` (number, 0-20)
- `maxAssistBoxes` (enum: `1`..`5`, default `1`)
- `panelSidePreference` (enum: `right`, `left`, default `right`)
- `enabledContentTypes` (array enum: `calendar`, `reminder`, `image`, `reddit`, `google_news`, `x_news`, `weather`, `latest_news`, `joke`, `quote`, `photo_day`, `market`, `history`, `ads`, `remote`)
- `fallbackMode` (enum: `calendar`, `reminder`, `image`, `reddit`, `google_news`, `x_news`, `weather`, `latest_news`, `joke`, `quote`, `photo_day`, `market`, `history`, `ads`, `none`)
- `contentSource` (enum: `local`, `remote`, `hybrid`)
- `remoteEndpoint` (string, optional URL)
- `apiAccounts` (`ApiAccountSettings`)
- `panelTheme` (enum: `matched`, `integrated`, `mist`, `warm`, `sage`, `cloud`)
- `providerRecommendationsEnabled` (boolean)
- `showSourceBadge` (boolean)
- `debugShowAllWhitespace` (boolean)

### 7. ContentRequestPayload

- `url` (string)
- `title` (string)
- `hostname` (string)
- `query` (string)
- `preferences` (object: `fallbackMode`, `selectedContentType`, `contentSource`, `remoteEndpoint`, `apiAccounts`)

### 8. ContentResponsePayload

- `card` (`AssistContentCard`)
- `sourceUsed` (enum: `local`, `remote`, `api`)
- `queueDepth` (number)

### 9. ProviderRequestLog

- `requestId` (string)
- `tabId` (number)
- `startedAt` (ISO datetime)
- `latencyMs` (number)
- `status` (enum: `success`, `timeout`, `error`, `fallback`)
- `cardCount` (number)
- `errorCode` (nullable string)

### 10. ActionState

- `enabled` (boolean)
- `badgeText` (enum: `ON`, `OFF`)
- `badgeColor` (string hex)
- `updatedAt` (ISO datetime)

### 11. ConfigSurfaceState

- `widthClass` (enum: `narrow`, `standard`, `wide`)
- `hasHorizontalOverflow` (boolean)
- `scrollContainerHeightPx` (number)
- `previewPanelOccupancyPercent` (number)
- `previewPanelWidthPx` (number)
- `previewPanelHeightPx` (number)
- `previewWhitespaceWidthPx` (number)
- `previewWhitespaceHeightPx` (number)
- `outsidePaddingXPerSidePx` (number)
- `outsidePaddingYPerSidePx` (number)
- `outsidePaddingXPerSidePercent` (number)
- `outsidePaddingYPerSidePercent` (number)
- `saveStatus` (enum: `idle`, `saving`, `saved`, `error`)
- `lastValidatedAt` (ISO datetime)

### 12. BackgroundSample

- `placementId` (string)
- `samplePoints` (array of points in viewport coordinates)
- `sampledColors` (array of CSS color strings)
- `resolvedBackgroundColor` (string)
- `computedAt` (ISO datetime)

### 13. DomainPlacementPreset

- `hostnamePattern` (string)
- `pathPrefix` (optional string)
- `panelXPercent` (number, 0-100)
- `panelYPercent` (number, 0-100)
- `panelWidthPercent` (number, 8-100)
- `panelHeightPercent` (number, 8-100)
- `enabled` (boolean)

### 14. PagePanelOverride

- `pageKey` (string, normalized as full page URL without hash)
- `width` (number)
- `height` (number)
- `updatedAt` (ISO datetime)

### 15. DaypartContentRotation

- `daypart` (enum: `morning`, `midday`, `evening`, `night`)
- `orderedContentTypes` (array of content-type enums)
- `selectedContentType` (content-type enum)
- `resolvedAt` (ISO datetime)

## Relationships

- One `ViewportSnapshot` has many `WhitespaceCandidate` items.
- One `PlacementDecision` references at most one `WhitespaceCandidate` for primary selection.
- One render cycle maintains one primary `PanelPlacement` and optional additional `PanelPlacement` entries up to `maxAssistBoxes`.
- `maxAssistBoxes` preference gates whether and how many additional placements are permitted.
- One debug-render cycle may visualize all `WhitespaceCandidate` items when `debugShowAllWhitespace=true`.
- One `PageContext` can produce many ranked `AssistContentCard` items.
- One `UserPreference` profile affects all `PlacementDecision` and card ranking behavior for that user.
- One `UserPreference` determines selected `panelTheme` and action icon enabled state.
- One `UserPreference` can contain many `DomainPlacementPreset` overrides.
- One `UserPreference` contains one `ApiAccountSettings` set used by API-backed content sources.
- One page may have at most one `PagePanelOverride` persisted in local extension storage.
- One `ConfigSurfaceState` reflects runtime rendering constraints for one config session and should align with current `UserPreference`.
- One `ConfigSurfaceState` reads from current panel/whitespace dimensions to compute outside-padding guidance in both axes.
- One `BackgroundSample` can be produced per `PanelPlacement` when `panelTheme=matched`.
- One `ContentRequestPayload` is queued and resolved into one `ContentResponsePayload` in the background API service.
- One `ProviderRequestLog` corresponds to one provider request attempt for a tab context.
- One `DaypartContentRotation` decision may influence which enabled content type is requested for the next panel card.

## Validation Rules

- Candidate rectangles are valid only if `width >= minWhitespaceWidthPx` and `height >= minWhitespaceHeightPx` for full panel mode.
- `overlapRiskScore` must remain below configured threshold for `mode=panel`.
- The dominant panel should follow `panelOccupancyPercent` as a percentage of the selected whitespace candidate area and convert it into adaptive width/height based on candidate shape while preserving content-side spacing.
- `panelUsageWidthPercent` and `panelUsageHeightPercent` are compatibility storage fields and should remain synchronized to the same conceptual occupancy target.
- Active panel count in one render cycle must not exceed 5.
- Default active panel count should be 1 unless user increases `maxAssistBoxes`.
- `minWhitespaceWidthPx` must be at least `panelWidthPx + 2 * requiredPaddingPx` where `requiredPaddingPx` is currently 12.
- `minWhitespaceHeightPx` must be at least `panelHeightPx + 2 * requiredPaddingPx` where `requiredPaddingPx` is currently 12.
- `panelOccupancyPercent` must be clamped to avoid crowding, but it remains conceptually independent of `whitespacePaddingPercent`.
- `whitespacePaddingPercent` reserves clearance from nearby content and candidate boundaries and only reduces the final panel area when the candidate cannot physically fit the requested occupancy plus required clearance.
- Final panel aspect should be inferred from whitespace geometry so tall side rails prefer vertical expansion and wide bands prefer horizontal expansion.
- `panelSidePreference` controls ranking bias when left and right candidates are both available.
- `panelTheme` must be one of the declared light-theme presets.
- `matched` theme must ignore extension-injected nodes while sampling page surface color.
- `hasHorizontalOverflow` must remain `false` for supported popup width classes.
- `actionUrl` on cards must be HTTPS when present.
- Provider timeouts over threshold must force fallback card generation.
- The panel shell must remain hidden until a `ContentResponsePayload.card` is available.
- Blocked domain match must force `mode=hidden` regardless of candidate score.
- A saved or built-in `DomainPlacementPreset` may bypass whitespace detection only if its resolved rectangle still passes the final no-overlap check for the current DOM state.
- A `PagePanelOverride` may resize the primary panel only if the resized rectangle still passes the final no-overlap check for the current DOM state and the page key matches the exact page URL without hash.
- If neither full panel nor compact rectangle passes the final no-overlap check, the system must return `mode=hidden`.
