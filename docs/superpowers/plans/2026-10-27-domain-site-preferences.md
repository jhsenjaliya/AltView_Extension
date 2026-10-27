# Domain Site Preferences Implementation Plan

> Steps use checkbox (`- [ ]`) syntax so an executor can track progress task by task.

**Goal:** Replace global rule textareas with the approved inline, per-domain two-switch configuration.

**Architecture:** Keep a configuration catalog separate from per-domain permission overrides. Reuse
legacy preferences as fallback, apply specific overrides in existing runtime gates, and use one
small settings controller for both configuration surfaces. Packaged adapters execute layout code.

**Tech Stack:** TypeScript, Chrome storage, existing esbuild, Vitest and Playwright; no new dependency.

**Spec:** `specs/003-domain-site-preferences/design.md`

## Global Constraints

- Exactly two per-domain switches: Alternate site view and Allow Content Boxes.
- Descriptions and tags come from the selected domain's configuration.
- Partial records preserve independence: editing one switch never records a new permission for its neighbor.
- Opening settings or saving unrelated fields must not broaden old URL permissions.
- Preserve existing content sources, API accounts, master Enabled switch, presets, resizing and placement controls.
- No endpoint was supplied; leave platform configuration blank unless the user provides one during implementation.
- No new dependency. Do not touch unrelated Google adapter source or tests on main.

---

### Task 1: Domain overrides and runtime gates

**Files:** `extension/src/shared/domain-settings.ts` (new), shared types/constants/storage,
shared domain-rules, content adapters/registry, content runtime preference restoration.
**Tests:** `extension/tests/unit/domain-settings.test.ts`, domain-rules, storage, site-view-rules.

**Interfaces:** Produce `normalizeSiteDomain(value: string): string | null`,
`resolveDomainSetting(hostname, prefs, field)` and `isAlternateSiteViewEnabled(hostname, prefs, adapterIds)`.
Consumers keep using `isContentBoxAllowed(url, prefs)` and `registry.isAdapterEnabled`.

- [x] Add meaningful regression tests before implementation:
  ```ts
  const prefs = { ...DEFAULT_PREFERENCES, allowedDomains: ["example.com"],
    domainSettings: { "example.com": { alternateViewEnabled: false } } };
  expect(isContentBoxAllowed("https://example.com/", prefs)).toBe(true);
  expect(isAlternateSiteViewEnabled("example.com", prefs)).toBe(false);
  ```
- [x] Run `pnpm --filter altview exec vitest run tests/unit/domain-settings.test.ts`;
  confirm missing exports fail, then implement the interfaces and strict storage sanitization:
  ```ts
  interface DomainSettings {
    alternateViewEnabled?: boolean;
    contentBoxesEnabled?: boolean;
    contentBoxUrlPatterns?: string[];
  }
  ```
- [x] Test exact/subdomain precedence, legacy blocks, malformed imported patterns and independent toggles.
- [x] Run focused tests and typecheck; commit this independently testable permission behavior.

### Task 2: Catalog and compact settings

**Files:** new `shared/site-view-catalog.ts`, `settings/site-preferences.ts`; update options.ts,
config.html and options.html. Keep data/cache code separate from DOM manipulation.
**Tests:** new catalog unit tests and updates to `tests/e2e/site-rules.spec.ts`.

**Interfaces:** Catalog entry is `{domain, alternateView: {description, tags, adapterIds},
contentBoxes: {description}}`. `SitePreferencesController` exposes `load(prefs, hostname)`,
`selectActiveDomain(hostname)`, `validate()` and `getDomainSettings()`; options.ts supplies
loaded preferences, active domain and save/status behavior.

- [x] Add catalog tests for bundled Google copy, malformed remote entries, unsupported adapters,
  cached fallback and no requests without an endpoint. Add browser assertions:
  ```ts
  await expect(page.getByLabel("Alternate site view", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Allow Content Boxes", { exact: true })).toBeVisible();
  await expect(page.locator("#siteViewDescription")).toContainText("right rail");
  ```
- [x] Implement bundled configuration, validated bounded HTTPS refresh and last-valid local cache.
  Descriptions use textContent; catalog refresh never mutates preferences.
- [x] Replace the two rule blocks with the approved website selector, add-site form, two inline
  descriptions/switches, tags, and collapsed per-domain URL rules. Reuse product CSS/toggle patterns.
- [x] Wire one controller into options.ts; preserve unsaved edits when changing domains and retain
  all old lists on Save. Validate regexes before switch/save and report storage failures visibly.
- [x] Run focused tests, build and Chromium settings tests; commit the complete settings interface.

### Task 3: Full verification and delivery

**Files:** approved design, README and previous PRD; relevant browser fixtures/tests only.
**Interfaces:** No new runtime interface; verify integrated behavior from Tasks 1 and 2.

- [x] Test live exclusion/re-enable, independent domain toggles, current-site selection, unsupported
  domains, both surfaces, 320px layout, URL validation, old regex scopes and content-source round trips.
- [x] Run `pnpm run typecheck`, `pnpm test`, `pnpm run test:e2e` and `pnpm run test:acceptance`.
- [x] Rebuild without acceptance instrumentation. Update docs with actual validation and endpoint limitation.
- [ ] Commit all scoped changes, rebase main, fast-forward main while preserving its existing dirty diff,
  then run the checks on main. Remove only this clean merged worktree and branch.
