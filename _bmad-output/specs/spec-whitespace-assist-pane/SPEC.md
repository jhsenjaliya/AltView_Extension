---
id: SPEC-whitespace-assist-pane
companions:
  - requirements.md
  - site-adapters.md
  - brownfield.md
  - ../../../specs/001-whitespace-assist-pane/contracts/provider-api.openapi.yaml
sources:
  - ../../../.specify/memory/constitution.md
  - ../../../specs/001-whitespace-assist-pane/spec.md
  - ../../../specs/001-whitespace-assist-pane/research.md
  - ../../../specs/001-whitespace-assist-pane/data-model.md
  - ../../../specs/001-whitespace-assist-pane/plan.md
  - ../../../specs/001-whitespace-assist-pane/tasks.md
  - ../../../specs/001-whitespace-assist-pane/quickstart.md
---

> **Canonical contract.** This SPEC and the files in `companions:` are the complete, preservation-validated contract for what to build, test, and validate. Source documents listed in frontmatter are retained for traceability.

# Adaptive Page Improvement and Whitespace Assistant

## Why

Chrome desktop users lose attention and useful layout both to misplaced native page content and to genuinely empty pixels. MySpace first reclaims misallocated attention and layout through explicitly supported, reversible page improvements, then uses only verified whitespace for optional contextual help, while making safety, privacy, accessibility, degradation, provider compatibility, permissions, and measurable quality release conditions rather than implementation preferences.

## Capabilities

- **CAP-1**
  - **intent:** Detect, rank, visualize, and continuously revalidate every usable rendered whitespace candidate without entering failure loops.
  - **success:** Eligible fixture candidates are enumerated and selected safely; mutation, scroll, resize, activation, unsupported-surface, and first-failure-only paths meet SC-001/003/004/010.
- **CAP-2**
  - **intent:** Render and clean up adaptive document-anchored panels only in independently verified clear geometry.
  - **success:** Panel and compact modes never reflow or overlap host content, rail geometry stays useful, dense surfaces hide, and matched rendering meets SC-002/008/009/010.
- **CAP-3**
  - **intent:** Resolve enabled contextual content after safe placement while retaining useful local-only cards and one bounded fallback.
  - **success:** Valid local, API, or remote content renders without an empty shell; every failed external attempt resolves exactly one local card within SC-005.
- **CAP-4**
  - **intent:** Give users explicit extension, site, sourcing, privacy, and site-improvement control, including global and adapter/host-specific restructuring control.
  - **success:** Site improvement defaults enabled, either restructuring disable restores an active page atomically, and blocklist precedence, allowlist suppression, zero-network external disablement, bounded provider context, and source disclosure remain executable evidence.
- **CAP-5**
  - **intent:** Configure placement, content, appearance, and site controls through the browser-owned action popup.
  - **success:** Action invocation opens only `config.html` as the manifest popup, never a detached tab, and the 480/540/560px layouts satisfy SC-007.
- **CAP-6**
  - **intent:** Reuse still-safe domain placements and exact-page manual sizes before running full detection.
  - **success:** Safe presets and overrides restore with zero detector invocations in at least 90% of acceptance samples, satisfying SC-011.
- **CAP-7**
  - **intent:** Preserve accessible native behavior through transform and restore, keep panel/config interaction accessible, and make every repository-controlled quality outcome executable.
  - **success:** Browser evidence preserves the live node, accessible names, roles, keyboard behavior, focus order, and reading order; repository gates pass, while SC-006 stays pending until its beta threshold is met.
- **CAP-8**
  - **intent:** Run only certified site adapters before generic whitespace assistance, with `transform → inject → no-op` as the sole runtime order.
  - **success:** An active transform prevents generic injection; disabled, no-match, and restored outcomes hand original host DOM to the existing detector; no qualifying path mutates nothing under SC-012–014.
- **CAP-9**
  - **intent:** Apply native-page improvements as reversible transactions that fail closed under site drift without changing native interaction or accessibility semantics.
  - **success:** Every invalidation and teardown trigger restores the exact live node, original parent/sibling position, changed attributes/styles, and interaction state before re-probe, with no duplicate or lost content under SC-013/014/016.
- **CAP-10**
  - **intent:** Relocate the entire live Google Search AI Overview from above results into a verified right rail on supported `www.google.com/search` layouts.
  - **success:** The same complete widget appears once on the right, ordinary results rise on the left, native source cards and controls remain usable, and unsafe or ambiguous variants remain or return to the original layout under SC-015/016.

## Constraints

- Runtime is Chrome desktop Manifest V3; FR-001 is a platform constraint, not a capability.
- Full panel and compact mode each require their own verified clear rectangle; otherwise render hidden with no page notification and no host reflow.
- External providers receive only generated request ID, URL class, hostname, bounded title/query tokens, language, placement, and content preferences—never full URL/title/raw query, DOM or form content, endpoint configuration, or credentials.
- Remote endpoints and card action URLs must be HTTPS; provider requests use the adopted snake_case OpenAPI contract, abort at 450ms, and fall back locally once on every invalid, empty, failed, aborted, or timed-out result.
- A blocklist match always hides; otherwise a non-empty allowlist hides nonmatching hostnames. No vendor-specific exclusion list is maintained.
- `providerRecommendationsEnabled=false` forbids remote, API-backed, and configured-ad network fetches. Remote and API cards always disclose their source.
- `config.html` is owned by `action.default_popup`; action activation never toggles enablement and never opens a detached configuration surface.
- Keyboard operation, logical focus order, accessible names, viewport-bounded resizing, and reduced-motion behavior are mandatory.
- Repository acceptance uses six versioned layout classes with ten seeds each and records browser, CPU, and OS; results do not claim cross-hardware equivalence.
- Permissions remain limited to and justified by `storage`, `tabs`, and HTTP/HTTPS content-script host access; additions require a constitution re-check.
- Restructuring is limited to bundled, explicitly registered, uniquely identified, versioned, fixture-certified adapters; runtime-downloaded or remotely delivered adapters are forbidden.
- Every adapter fails closed and may mutate only after proving its route, exactly one target, expected result stream, safe destination, and stable target identity conjunctively.
- Transformations move the exact live native node through one idempotent, fully reversible transaction; cloning interactive host content, normalizing it, or incrementally repairing invalid transformed DOM is forbidden.
- **Improve supported sites** defaults enabled and can be disabled globally or for the current adapter/host; either disable immediately restores an active transaction without disabling generic whitespace assistance.
- Active transformation suppresses generic injection. Disabled, no-match, failed, or restored adapters may reach generic detection only after original clean host DOM is established; if neither safe path qualifies, the runtime mutates nothing.
- Adapter instrumentation exposes only the bounded FR-028 reason codes through existing debug/acceptance channels and collects no page content.
- This increment's sole adapter is `google-search-ai-overview` version 1, scoped exactly to `www.google.com/search`; it requires one live AI Overview, the ordinary result stream, and a verified safe right rail, and reuses only Google-owned controls.

## Non-goals

- No guaranteed panel on every page.
- No collection or transmission of raw page or form content.
- No supported runtime outside Chrome desktop MV3.
- No heuristic restructuring of arbitrary sites.
- No remotely delivered adapters.
- No additional site adapter in this increment.
- No MySpace AI generation, chat backend, replacement input, or reimplementation of host content.

## Success signal

An eligible certified adapter transforms before any generic detection, provider request, or injection; non-qualifying or restored adapters leave exact original DOM for the existing whitespace path, and terminal no-op changes nothing. A release is ready when the existing typecheck, test, Chromium E2E, and SC-001–005/007–011 corpus plus SC-012–016 evidence pass without weakening existing boundaries; product verification remains incomplete until SC-006 has at least 30 beta responses and 85% are neutral-or-better.
