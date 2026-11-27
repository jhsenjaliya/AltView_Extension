# AltView Product Scope & Principles

This document defines the product scope and UX principles governing AltView and its Configuration Center.

## The user can choose a different view

A website team sets a default layout for many kinds of visits. A first-time visitor needs to understand what the site offers. An occasional visitor needs to find a familiar action again. Someone who relies on the site for daily work may need the same information and controls within reach on every visit. A layout that serves the broad audience can still add friction to a repeat workflow.

Even when a layout change makes sense for a particular workflow, there may be little reason for a website team to make it the default for everyone. AltView gives users a say in how a supported page is laid out in their own browser, with controls to adjust the view or return to the site's layout.

Start with a specific recurring task. Use the space the screen actually offers, keep related information within view, and preserve the site's content and familiar controls. Apply changes only to layouts AltView can recognize and restore. These principles guide which sites and layout options AltView should support.

### First application — Google Search

On a wide laptop or desktop display, a long AI Overview can push regular links below the fold while space beside the result column goes unused. Google also offers [AI Mode](https://support.google.com/websearch/answer/16011537) as a separate search experience. The alternate view keeps the AI Overview and regular links side by side on supported pages in the **All** results tab, so users can scan both during the same search. Placement and density controls let users choose how to use that space.

## Core Product Scope

AltView delivers two distinct, independently controlled capabilities:

1. **Site Views (Certified Layout Improvements)**
   - Reversible, fail-closed layout optimizations for explicitly supported sites (beginning with Google Search AI Overview side-by-side layout and toolbar/side-column organization).
   - Controlled per site via **Alternate site view**.
   - Site-specific options appear inline when the site is supported and enabled (for example, the single-line Left / Right toggle for **Google Search AI Overview**).

2. **My Content (Adaptive Whitespace Assistance) — parked, not in 0.1.0**
   - User-selected content cards placed only in verified, non-overlapping page whitespace on explicitly permitted domains or URL rules.
   - Off by default behind the `myContentEnabled` master switch, with no setting exposed in 0.1.0; the shipped manifest only runs on Google Search domains.
   - Network-backed sources (remote endpoint, third-party APIs, ad feeds) were removed from the extension and parked; see [parked-features.md](parked-features.md). Any future live source must be opt-in, disclosed in the privacy policy, and must not require users to paste third-party API keys.

---

## Product & UX Principles

1. **Context-First, Progressive Disclosure**
   - **Site preferences** automatically selects the active tab's domain if it is supported (e.g., `google.com` or Google regional search domains) or already present in the user's configured site list.
   - If the active tab is an unlisted or unsupported site, the **Website** selector remains empty (`""`) until the user picks a listed site. (**+ Add** is hidden while my content is parked.)
   - **Placement Engine** is only displayed when **Show my content** is enabled for the selected site.

2. **User-Centric Language ("My content")**
   - User-facing UI and copy consistently refer to whitespace widgets as **my content** (**Show my content**, **My content sources**, **Show my content on**), avoiding internal terminology like "Content Boxes".

3. **Zero-Friction Instant Persistence**
   - Every configuration change saves immediately and updates open tabs live—there are no **Save** or **Close** buttons.
   - Manual in-page adjustments (dragging/moving or resizing a box) are automatically remembered for that domain/page by default without requiring manual "Save current placement" or "Clear override" buttons.

4. **Compact, Direct Controls**
   - Paired directional choices (such as **Google Search AI Overview** Left vs. Right) use an inline single-line toggle/switch rather than a dropdown.
   - Numeric bounds (such as **Maximum boxes**, `1`–`5`) use a compact number input rather than button arrays.

5. **No Credentials in Settings**
   - Users never paste third-party API keys into AltView. If live content returns, it must come through an opt-in, disclosed service rather than per-user **API Accounts** fields.

6. **Automatic Site-Adaptive Visual Blending**
   - Box backgrounds, surface contrast, and typography adapt automatically to the host site (with sensible defaults) instead of exposing a manual **Visual Comfort** theme picker.

7. **Internal Heuristics Stay Internal**
   - Placement heuristics (such as focal media companion placement, preset reuse flags, and developer whitespace debug overlays) are internal engine mechanics and are omitted from user configuration (**Content Box Placement And Dev** removed).
