# Brownfield Implementation: Adaptive Page Improvement and Whitespace Assistant

## Verified Implementation Anchors

| Contract area | Implementation | Executable evidence | Status |
|---|---|---|---|
| Runtime model and migration | `extension/src/shared/types.ts`, `storage.ts`, `constants.ts` | `extension/tests/unit/storage.test.ts`, typecheck | Verified |
| Bounded page context | `extension/src/content/context-extractor.ts` | `extension/tests/unit/context-extractor.test.ts` | Verified |
| Detection and timing | `extension/src/content/detector.ts`, `observers.ts` | detector integration, observer unit, placement E2E, SC-001/003/004/010 | Verified |
| Placement and lifecycle | `extension/src/content/placement-engine.ts`, `index.ts`, `injector.ts` | placement/injector tests, real extension E2E, SC-002/008/009/010/011 | Verified |
| Provider boundary and fallback | `extension/src/background/content-api-server.ts`, adopted OpenAPI contract | strict Ajv contract suite, source E2E, deterministic timeout SC-005 | Verified |
| Site/privacy controls | `extension/src/shared/domain-rules.ts`, `settings/options.ts`, `config.html`, `options.html` | domain/content tests and config E2E | Verified |
| Action ownership and badge | `extension/manifest.json`, `background/service-worker.ts` | action-popup E2E and service-worker unit tests | Verified |
| CI and release commands | `.github/workflows/extension-ci.yml`, `extension/package.json`, `quickstart.md` | `npm run typecheck`, `npm test`, `npm run test:e2e`, `npm run test:acceptance` | Verified |
| Generic runtime ordering | `extension/src/content/index.ts` `ContentRuntime.runCycle` | source inspection: preset/detector → clear placement → content request → `PanelInjector` | Verified current behavior |
| Google geometry preset | `extension/src/shared/constants.ts`, `domain-placement-presets.ts` | source inspection: `www.google.com` + `/search` rectangle before detector fallback | Geometry only |

## Current Runtime Boundaries

- `ContentRuntime.runCycle` currently owns generic placement/content ordering: it tries a still-safe domain preset, otherwise calls `detectWhitespaceCandidates` and `decidePlacement`, rechecks the chosen rectangle, requests content, and renders through `PanelInjector`.
- `detector.ts` and `placement-engine.ts` provide candidate enumeration, clear-rectangle proof, sizing, ranking, and hidden fallback for generic whitespace assistance.
- `DetectionObservers` schedules re-evaluation from host mutation, resize, significant scroll, and visibility changes while ignoring existing MySpace-injected nodes.
- `PanelInjector` owns isolated panel/debug hosts, mandatory external source labels, keyboard/pointer size constraints, reduced motion, matched appearance, and partial-host cleanup after hostile injection failures.
- `SYSTEM_DOMAIN_PLACEMENT_PRESETS` includes an enabled Google `www.google.com` `/search` rectangle. It is only reusable panel geometry; it does not identify, move, expand, validate, or restore an AI Overview.
- `ContentApiServer` remains the only external-card boundary and is unaffected: this feature adds no MySpace content request/response, model, chat, or provider contract.
- Acceptance instrumentation is compiled only for `npm run test:acceptance`; normal extension builds remove the detector counter branch.

## Explicit Gaps For This Increment

- No bundled site-adapter registry or adapter version/route/fixture identity exists.
- No native-node transaction ledger, restoration anchor, apply/validate/restore lifecycle, or clean-DOM handoff exists.
- No Google AI Overview target/result-stream/safe-rail proof or native **Show more** handling exists.
- `UserPreferences`, defaults, storage, and configuration expose no **Improve supported sites** preference and no per-adapter/per-host restructure disable.
- Existing tests and acceptance instrumentation contain no adapter reason codes or SC-012–016 orchestration, restoration, Google, and native-accessibility evidence.

These are specification gaps, not claims that restructuring has been implemented. The provider boundary is not a gap for this feature because no AI/content contract is added.

## Remediation Status

- Repository-controlled implementation and verification tasks in `../../../specs/001-whitespace-assist-pane/tasks.md` remain complete for the existing whitespace assistant.
- `T-BETA-001` / SC-006 remains pending because no repository-controlled beta channel can supply the required product responses.
- `T-BMAD-001` remains complete: stable BMAD/Codex installation, exact preservation parity, terminal PASS events, and the historical-source freeze boundary were verified.
- CAP-8–CAP-10 and SC-012–SC-016 describe future implementation and evidence; no implementation status is inferred from this spec update.

## Governance Notes

- The adopted provider OpenAPI file remains live, unchanged, and outside the frozen historical Spec Kit Markdown boundary.
- BMAD `.memlog.md` is the append-only authority; `SPEC.md`, `requirements.md`, `site-adapters.md`, and this file are derived outputs and must not be hand-edited.
- No PRD, architecture spine, implementation story, implementation code, assumptions, open questions, or `stories.yaml` were introduced by this update.
