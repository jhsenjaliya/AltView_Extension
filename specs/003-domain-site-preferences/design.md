# Per-domain site preferences

> **Product updates:** See [Product Scope & Principles](../../docs/product-principles.md) for current UI terminology (`Show my content`, `My content sources`), empty site-selector state on unlisted domains, conditional `Placement Engine` visibility, instant auto-save without Save/Close buttons, and automatic manual-placement memory.

Approved design: the Inline descriptions variant in the conversation. This replaces
the separate Site Views exclusion and Content Boxes allow/block configuration blocks.

## Interface

- One compact Site preferences section, with a website selector and Add site control.
- Exactly two per-domain switches: Alternate site view and Allow Content Boxes.
- The alternate switch controls the domain's whole supported layout bundle. Individual
  layout changes are descriptions and tags, never independent feature switches.
- Each domain's descriptions and tags come from a bundled configuration catalog,
  optionally refreshed from a platform-configured HTTPS endpoint. Google explains
  moving AI summaries to the right rail and carries an AI Overview tag. Do not claim
  a YouTube tile transformation exists before its adapter is implemented.
- Unknown domains keep both rows. The alternate control is unavailable with an honest
  availability description; Content Boxes can be explicitly allowed on any web domain.
- Content Box URL limits live inside this site's collapsed page rules. Invalid regexes
  prevent saving or switching away until corrected. No independent global box block.
- Preserve existing content sources, API accounts, master Enabled switch, presets,
  resizing and placement controls. Default boxes remain off without an explicit grant.

## Preferences and migration

Store optional per-domain overrides in domainSettings. Each override contains optional
alternateViewEnabled, contentBoxesEnabled and contentBoxUrlPatterns fields. Partial
records preserve independence: editing one switch never records a new permission for
its neighbor. Domain matching includes subdomains; the most specific override wins.
A more-specific legacy Content Box block remains effective beneath a broader new
allow. Explicitly changing the blocked domain itself can replace that legacy decision.

Retain legacy lists and global regex rules as fallback for domains with no new override.
Keep previous global alternate disable and adapter exclusions until explicitly changed
for a selected domain. Opening settings or saving unrelated fields must not broaden
old URL permissions, reset old disabled views, or create grants from placement presets.

## Catalog

Catalog entries contain domain, alternate-view description, tags, packaged adapter IDs,
and a Content Box description. Remote metadata cannot execute scripts or implement an
unknown adapter. Render descriptions as text. Validate catalog structure, domains,
strings, duplicates, limits and schema version before replacing a valid cache.

Use bundled defaults immediately, cache the last valid refreshed catalog in local
storage, and retain it on network/validation failure. Preserve user permissions outside
catalog data. New remote domains get no Content Box grant. Refresh is bounded by a
short timeout, maximum response size and a refresh interval. No endpoint was supplied;
leave platform configuration blank unless the user provides one during implementation.

## Verification

Unit tests: normalization, independent overrides, legacy behavior, specificity, strict
booleans, URL restriction handling, catalog validation/cache/failure and no network when
no endpoint is configured. Chromium tests: both settings surfaces, fixed generic labels,
per-domain persistence, inline descriptions/tags, add-domain validation, URL validation,
source preservation, live Google restore/reapply and no box requests on denied pages.
Run typecheck, unit/integration/contract, build, browser and acceptance suites. Preserve
unrelated main-checkout edits, commit in the worktree, rebase, fast-forward and test main.

## Validation — 2026-10-27

Main passed type checking, normal build, 207 unit/integration/contract tests,
35 Chromium E2E tests, and the repository acceptance test. The latter uses only
repository-controlled fixtures. Focused catalog tests also reject bundles that
include unpackaged adapters. Both configuration surfaces retain generic labels,
show domain-specific copy, preserve legacy rules and source settings, and render
remote descriptions as text. The actual inline section was visually inspected.

The build uses bundled defaults; the user chose not to configure a live endpoint.
Live Google DOM compatibility and a deployed catalog server were not validated.
Pre-existing main-checkout changes were preserved separately from these commits.
