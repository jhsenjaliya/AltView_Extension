# Certified Site Adapter Contract

This companion defines the observable behavior of bundled page-improvement adapters. It does not prescribe a TypeScript shape and does not authorize arbitrary-site restructuring.

## Registry

| Field | Contract |
|---|---|
| Identity | Every adapter has one stable unique ID used by registration, preferences, fixtures, and decision evidence. |
| Version | Every behavioral selector/proof revision increments a bundled contract version and remains tied to deterministic fixtures. |
| Route scope | The registry declares exact supported host and path scope; an adapter cannot widen scope at runtime. |
| Distribution | Registry entries and adapter logic ship in the extension bundle. Runtime-downloaded or remotely delivered adapters are forbidden. |
| Operations | Each entry provides mutation-free eligibility proof plus idempotent apply, validate, and restore behavior. |

The sole entry in this increment is `google-search-ai-overview` version `1`, scoped to hostname `www.google.com` and path `/search`.

## Probe And Decision Contract

Probe runs before any host mutation. It reports `eligible`, `ineligible`, or `ambiguous`; final adapter evidence also carries exactly one bounded FR-028 reason.

| Condition | Probe status | Final reason and behavior |
|---|---|---|
| Global or adapter/host preference disabled | `ineligible` | `disabled`; do not mutate. |
| Host or path differs from the registry scope | `ineligible` | `route-mismatch`; do not mutate. |
| No live target widget exists | `ineligible` | `target-missing`; do not mutate. |
| More than one target or contradictory target identity exists | `ambiguous` | `target-ambiguous`; do not mutate. |
| Expected result stream or stable safe destination is not proven | `ineligible` | `destination-unsafe`; do not mutate. |
| All required landmarks are proven and apply/validation succeeds | `eligible` | `transformed`; keep one active transaction and suppress generic injection. |
| Target or restoration anchor loses identity after apply | `eligible` | `target-invalidated`; restore completely before re-probe. |
| A transaction closes because safety is lost, navigation occurs, a preference is disabled, or teardown runs | prior eligible state | `restored`; expose only after complete restoration. |
| Apply, native expansion, or validation fails | `eligible` | `apply-failed`; restore completely before any fallback. |

No decision instrumentation may include page content. Status and reason are behavior evidence, not a second source of page data.

## Transaction Lifecycle

The lifecycle is `idle → probing → transformed → restoring → idle`; a mutation-free non-match returns directly from `probing` to `idle`.

- **Apply is idempotent.** One adapter may own at most one transaction for its exact live target. Repeated apply calls cannot create a second destination host, placeholder, or widget instance.
- **The ledger is exact.** Before mutation, it retains the live target identity, original parent and sibling position, restoration anchor, and the existence and original value of every attribute or inline style the adapter changes.
- **Validate is fail-closed.** It proves the same live target exists exactly once at the certified destination, required host landmarks remain valid, and native controls remain connected. Failed proof enters restoration rather than repair-in-place.
- **Restore is idempotent and complete.** It returns the same live node to its exact original parent/sibling position, reinstates changed attributes/styles including originally absent values, removes every adapter-owned host/anchor, and leaves no duplicate content. Repeated restore calls remain a no-op after completion.
- **Re-probe starts clean.** Mutation, resize, SPA route/query navigation, target/anchor replacement, preference disable, teardown, or any apply/validation error must finish restoration before another probe or generic whitespace detection.

Moving the live node preserves Google-owned event listeners and interaction state. Cloning, serializing, normalizing, or rebuilding native interactive content is forbidden.

## Orchestration And Controls

1. If **Improve supported sites** and the adapter/host pair are enabled, probe the certified adapter.
2. An eligible, validated transform is terminal for the cycle and suppresses whitespace detection, provider requests, and generic injection.
3. `disabled`, mutation-free non-match, or fully `restored` outcomes may hand the original DOM to existing generic whitespace detection.
4. If generic detection also finds no safe placement, the terminal outcome is no-op with zero page mutation.

**Improve supported sites** defaults enabled. A local disable is keyed by adapter ID plus exact host. Changing either preference during an active transaction restores immediately; it does not change generic whitespace enablement or existing allowlist, blocklist, privacy, or network gates.

## Google Search AI Overview Matrix

All proof rows are conjunctive. Any failed row makes the adapter ineligible or ambiguous before mutation.

| Proof or event | Required behavior |
|---|---|
| Route | Match only `www.google.com/search`; other Google hosts and products return `route-mismatch`. |
| Target | Prove exactly one stable live AI Overview above the ordinary result stream; zero returns `target-missing`, more than one or contradictory identity returns `target-ambiguous`. |
| Destination | Prove a right rail that remains clear for the complete widget; narrow, dense, missing, or unsafe rails return `destination-unsafe`. |
| Safe apply | Move the exact complete AI Overview once into the right rail, remove it from normal left flow, and let ordinary results occupy the vacated position. Never clone or normalize Google content. |
| Source area | Keep every native source card and link in the moved widget and preserve their event behavior, names, roles, focusability, keyboard order, and reading semantics. |
| Native expansion | After safe relocation, invoke Google's existing **Show more** control when present so the full overview uses the rail. Failure to expand or validate restores the original layout. |
| Native follow-up | If expansion exposes a Google-owned follow-up input, keep it usable near the lower portion of the widget. If absent, add no MySpace input, model call, chat, or replacement behavior. |
| Invalidation | Mutation, resize, target/anchor replacement, route/query navigation, disable, teardown, or apply/validation failure restores the exact original Google DOM before re-probe or generic fallback. |
| Non-qualifying variant | Missing, duplicate, ambiguous, narrow, dense, unsafe, or no-overview variants remain in or return to Google's original layout. |

Fixture and browser evidence must prove exact node identity, one-widget cardinality, result-stream position, full-widget/source-card retention, native control operation, exact restoration, and accessibility-tree/focus-order fidelity.
