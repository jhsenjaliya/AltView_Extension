# Branch consolidation — November 13, 2026

## Audit

The initial checkout was `main` at `3729fdf`. It was the only registered worktree. No stashes existed. A remote fetch revealed divergence that the stale local remote ref had hidden.

| Work | Finding | Resolution |
| --- | --- | --- |
| `google-ai-answers-rail`, `bc6116f` | Already an ancestor of local main | Retained unchanged |
| Pending Google layout/settings work | 39 source, test, configuration, documentation and asset files existed only in the working directory | Preserved in commit `60918d8` before consolidation |
| `feat/ai-mode-continuation`, `bd72f33` | September prototype reconstructing cached result HTML during AI Mode; does not contain the reported recent spacing/popover changes | History-only merge; prototype remains available through this commit, current native AI Mode fallback stays active |
| `origin/main`, `b180aca` | Ten divergent March commits, including ads, manual panel controls and a separate Google reorganization engine | History-only merge; original implementations remain available through the merged commits; no activation of the older runtime/features |

The two older histories are deliberately **not active feature integrations**. Re-enabling either requires a separate implementation and validation decision. Their full source and tests remain recoverable with `git show <commit>:<path>` or `git diff 464a14b b180aca`. Merging their ancestry must not be reported as restoring their active behavior.

Unrelated BMAD/spec-tool deletions, agent/tool configuration, generated design images and browser reports remain untouched in the original checkout. They are not extension feature changes and were not included in the product checkpoint.

## Reported Google page

Reproducer: `https://www.google.com/search?q=how+solar+panels+work&ie=UTF-8`.

The running Chrome page exhibited the follow-up input above the relocated answer and source cards overlapping the results. Its HTML reported `data-myspace-adapter-state="transformed"`. Read-only inspection found `.lACQkd` outside the created `#rhs` AI pane and a `display:contents` wrapper between `#center_col` and `#rcnt`. The adapter's centering guard requires immediate DOM parentage, so that wrapper bypasses centering even though CSS treats the descendants as grid items.

These observations indicate runtime/container handling defects; the branch audit found no missing recent branch containing their fixes. The November pending work also changed People also ask from a bottom-right control to a Tools-row dropdown (see the implementation plan, section 11). This consolidation retains that existing behavior. It does not restore a bottom-right control or fix the reported live-page defects.

## Verification

The consolidated source passed with Node 22.22.2 and pnpm 12.5.1:

- 341 unit, 19 integration and 9 contract tests: **369 passed across 28 files**.
- TypeScript check passed.
- Build and package passed. The rebuilt ZIP entries were byte-for-byte identical to the preserved package; original ZIP timestamps were retained.
- `extension/src` and `extension/tests` are unchanged from the recovered pending-work checkpoint `60918d8`.

The first worktree attempts encountered an older Node/pnpm selection and missing native bindings. Dependencies were restored using the project's pinned pnpm 12.5.1 and existing local store; manifests and lockfile were not changed.

Unit tests do not establish live Google layout correctness. No remote push or Chrome extension reload is part of this consolidation. Main is tested again after the fast-forward.
