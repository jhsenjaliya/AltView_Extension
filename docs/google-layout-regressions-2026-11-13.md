# Google layout regression investigation — November 13, 2026

Reproducer: `https://www.google.com/search?q=how+solar+panels+work&ie=UTF-8`.

The pending Google rework consolidated in `60918d8` contained the following assumptions. The branch audit did not find a missing implementation of these fixes.

| Report | Cause confirmed against Chrome and source | Correction |
| --- | --- | --- |
| “Ask anything” above the answer with a separator | Title-first container resolution could select the inner answer controller while leaving its `.lACQkd` follow-up in `#eKIzJc` | Prefer the complete native AI component and position its original pane without detaching it |
| Source cards cover web results | The native button has accessible name `Show all related results` and hidden `Show less` text. The text-only exact matcher missed it | Match the accessible label, retaining the existing bounded source-group checks and inline citations |
| Left shift and spacing disappear | Google puts the AI pane and results inside a shared `display:contents` wrapper. Immediate DOM-parent checks missed the actual grid items and skipped centering; row counting also treated the transparent wrapper as a row | Use layout parents and flattened grid children when identifying and centering the panes |
| Section dropdowns disappear | `#top_nav` and `#hdtb` are hidden in the observed page; the visible `#hdtb-tls` Tools control is outside them | Measure the visible Tools control itself, retaining the available-space guard |
| Saved side/settings can be ignored on reload | `configure()` was called on settings changes for an active adapter, but not before its first probe | Configure from saved preferences before starting the watcher and probing |

On the observed solar page, Google's only `People also ask` heading was inside hidden `.cUnQKe` / `.A6K0A` containers with an AI Mode promotion. It was not a visible native question section. The extension leaves it hidden. Visible native question sections continue to open from the Tools-row dropdown introduced by the existing rework; this fix does not change that destination back to bottom-right.

## Verification

- Before/after inspection in the user's installed Chrome profile. The unpacked extension loads from `extension/dist/`.
- Reloaded the candidate content script and the exact Google query. Confirmed the answer stays with its follow-up, source cards no longer overlap results, left centering/gap returns, and Videos / Related searches / Any time controls appear.
- Opened and closed the native Videos dropdown on the live query. Inline citations remained visible. The extension was re-enabled after the native-page comparison, and DevTools was closed.
- Added a minimal public-markup fixture reproducing the native AI controller, hidden source-button text, transparent wrapper and separate visible Tools control. No account/session HTML was saved.
- 374 unit/integration/contract tests passed. TypeScript passed.
- Both new rendered cases passed: saved left/right placement, follow-up below answer, bounded columns, source hiding, native question handlers, and restoration.
- Existing rendered Google cases: 17 passed initially; three fixture failures were corrected and all three passed on rerun. Screenshot caret suppression had added an empty input style attribute; nonexistent thumbnail URLs had produced broken-image icons. Production code was not changed to accommodate those fixture failures.
- Gortex task/impact calls timed out. Its main-checkout detection did not cover the fix worktree; the explicitly requested automatic worktree view was still building. Local source, tests and browser evidence were used instead.

The final main checkout is verified after the fast-forward. This is validation of the observed Google variant and fixtures, not a guarantee for every Google experiment, locale or account. No remote push is included.
