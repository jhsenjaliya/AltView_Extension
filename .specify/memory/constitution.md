# MySpace Browser Assistant Constitution

## Core Principles

### I. Non-Intrusive Assistance
The product must assist without breaking host websites.
- Injected UI must not cause host layout reflow.
- Its not an overlay but an embedded placement of div on host website HTML code.
- If safe placement is not available, the system must degrade to compact mode and notify the user via allowed methods.

### II. Privacy-First Context Handling
Only the minimum context required for useful assistance may be processed or transmitted.
- Never collect raw form inputs, passwords, or full DOM payloads.
- Context sent to external services must be sanitized and schema-constrained.
- Users must have a clear, accessible way to disable external recommendations.

### III. Reliable Degradation
Failures in finding the whitespace to inject the div can not be catastrophic and run in a loop.
- Network/provider failures must trigger local fallback cards.
- Unsupported pages must fail silently with bounded logging.
- One tab's error state must not cascade to other tabs.

### IV. Accessibility As A Product Requirement
Injected panel behavior must remain operable for all users.
- Keyboard navigation and focus management are mandatory.
- Screen-reader labels and landmark semantics are required for panel elements.
- Motion and visual effects must be reducible where user preferences indicate.

### V. Measurable Quality Gates
Every release must satisfy objective performance and safety thresholds.
- Placement decisions and rerenders must remain within defined latency budgets.
- CLS impact and overlap incidents must remain under agreed thresholds.
- Contract compatibility with provider APIs must be continuously validated.

## Technical Constraints

- Runtime: Chrome Extension Manifest V3.
- Permissions: minimum required set, explicitly justified.
- Storage: browser-provided extension storage only, unless formally amended.
- External API contracts: versioned and validated against OpenAPI schemas.

## Development Workflow

- Feature work must begin with `spec.md`, then `plan.md`, and `tasks.md` before implementation.
- Changes that affect data contracts require contract test updates in the same change set.
- User-story independence must be preserved so MVP slices can be validated incrementally.
- Any deliberate deviation from principles must be documented in the feature plan complexity table.

## Governance

- This constitution supersedes ad-hoc implementation preferences.
- Amendments require: rationale, impacted principles, migration steps, and approval in repository history.
- Compliance must be checked during plan creation and before release.

**Version**: 1.0.0 | **Ratified**: 2026-02-25 | **Last Amended**: 2026-02-25
