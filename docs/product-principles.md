# AltView Product Scope & Principles

This document defines the product scope and UX principles governing AltView and its Configuration Center.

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
