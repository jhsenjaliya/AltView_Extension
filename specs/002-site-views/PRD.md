# Site Views and explicit Content Box permissions

The configuration interface in this document is superseded by the approved
[per-domain inline design](../003-domain-site-preferences/design.md). Legacy rule
fields remain supported as migration fallback; they are no longer separate UI blocks.

## Product behavior

Site Views provide browser-side layout and lightweight functionality changes on
supported sites. The first implementation reuses the Google Search adapter to
reposition AI Overview in the right rail. The native layout returns when Site
Views are disabled, the domain is excluded, or the route is no longer supported.
Unsupported or unsafe layouts retain the adapter's existing fail-closed behavior.

Content Boxes display configured content in safe whitespace. They require an
explicit domain allow or a matching URL regex. Empty allow lists deny every page,
including existing installs that previously had no domain restrictions. Saved
placement presets and page size overrides never grant permission themselves.

## Rules and settings

- The master Enabled switch controls both features.
- The Site Views section has an enable switch and per-domain exclusions. Domains
  include subdomains and match without case or a leading `www.`. These exclusions
  do not change Content Box permissions.
- The Content Boxes section contains allowed domains, URL regex allows, and blocked
  domains. A block takes precedence over either kind of allow. These rules do not
  disable Site Views. Existing adapter-owned Google routes continue to suppress
  generic Content Boxes, including when the adapter is disabled or has no target.
- URL rules are raw, case-sensitive JavaScript regex sources, one per nonblank
  line, without slash delimiters or flags. They test the complete serialized HTTP
  or HTTPS URL, including path, query and fragment. Anchors can restrict a match.
- Settings reject invalid regex syntax before saving any form values, identify
  the failing rule, and keep the form editable. Invalid imported or stored regexes
  are ignored and never grant permission; other valid rules still apply.
- Settings changes and same-page URL navigation re-evaluate permissions. Removing
  permission hides existing boxes before whitespace detection or content requests.
  Denied pages retain navigation observers so a later matching route can activate.
- Local, remote and hybrid content selection, rotation, API accounts, endpoint
  validation, external recommendation controls and source disclosures keep their
  existing behavior on eligible pages. Content sources remain a separate section.

## Storage compatibility

Keep `enabled`, `siteRestructuringEnabled`, `disabledSiteAdapters`,
`allowedDomains`, `blockedDomains` and all source and placement preferences.
`siteRestructuringEnabled` remains the stored switch behind the Site Views label.
Add `siteViewsExcludedDomains` and `allowedUrlPatterns`, both defaulting to `[]`.
Do not migrate an old empty allowlist into a wildcard grant.

## Acceptance and validation

1. A fresh install shows no Content Boxes while Google AI Overview can reposition.
2. Exact domains and subdomains allow boxes; lookalike hostnames do not match.
3. A matching URL regex allows a page with no matching domain allow. Blocks win.
4. Site View exclusions restore native Google layout live, and removing an
   exclusion reapplies the view. Content Box rules cannot stop this transformation.
5. Disabling Site Views does not disable permitted Content Boxes on generic pages.
6. Both config surfaces save and restore independent rules, reject invalid regexes,
   and preserve content-source settings.
7. Unit tests cover matching, malformed rules, defaults and storage compatibility.
   Chromium fixtures cover layout restoration, live changes, same-page navigation,
   settings validation and existing placement/content behavior. Type checking,
   build, integration and provider-contract tests must pass.

This PRD supersedes the earlier spec's optional-allowlist behavior. Tests use
repository fixtures; live Google DOM compatibility requires separate validation.
Regex validation checks syntax; users should avoid patterns with excessive
backtracking on long URLs.
