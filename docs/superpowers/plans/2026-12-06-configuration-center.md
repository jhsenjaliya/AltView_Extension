# Configuration Center Implementation Plan

**Goal** Give users domain browsing, clear ownership labels, a reversible Original website control and a GitHub contribution review.

**Design** The approved Configuration Center mockup, including the lighter palette and independent Built-in and Yours tags.

- [x] Index saved layouts in local storage by normalized domain with a display path and storage key. Read the legacy Reddit keys and continue applying existing exact-page saves.
- [x] Share selection logic between the settings page, bundled adapter runtime and authoring runtime. Keep Original persistent per page and remember the chosen AltView when paused.
- [x] Reuse the site picker, bundled site settings and on-page editor. Add a saved-layout list with page scope, rename, delete, activation and contribution actions.
- [x] Show the exact public JSON before handoff. Drop URL query strings, fragments and personal-note edits. Let contributors choose what they paste into GitHub's new-file editor and open the PR with their GitHub session.
- [x] Verify built-in/custom/original transitions, domain browsing and ownership, storage migration, concurrent saved-layout changes, public payload and GitHub handoff. Run the worktree and main checks.

The broad browser run reproduced three Google zoom-width failures on the pre-change baseline. The contribution test verifies the browser handoff against a GitHub fixture.
