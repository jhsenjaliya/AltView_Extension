# AltView product vision and principles

## Product description

AltView is a Chrome extension that lets people rearrange information on supported websites in their own browser. It starts with Google Search, where users can choose where AI Overview and related sections appear and return to Google’s layout whenever they want.

## Vision

People should have a say in how they see the web. A website team chooses a default for a broad audience. That choice can make the site easier to learn while leaving gaps for groups whose needs or preferences are less visible to the team. A useful layout for one group may never make sense as the default for everybody. The people using the page should have the option to arrange it for themselves.

A first-time visitor may want context and a clear place to start. An occasional visitor may prefer a familiar layout that makes it easy to pick up where they left off. A frequent visitor may want more information in view, fewer interruptions, or a different balance between summaries and details. Two people who visit equally often can still prefer different layouts. AltView offers choices so each person can decide what helps them read, scan, and compare information.

## Product principles

- **Treat the site’s default as a starting point.** Offer a practical alternate view on supported pages. Let the person choose it, adjust it, or return to the original layout.
- **Make meaningful presentation choices visible.** Give people direct controls for placement, density, and how related information is revealed. Start with a recurring problem and give users a clear reason to change the view.
- **Keep the source within reach.** Arrange the information the site provides while preserving access to original links, citations, and familiar controls. Use available screen space to keep related information in view when the page can support it.
- **Keep changes personal and reversible.** Apply changes to the rendered page in the user’s browser. Change only layouts AltView can recognize and restore safely. Preserve the original view when a page is unsupported or a change cannot be applied safely.

## Google Search is the first example

On wide displays, Google Search can place AI Overview and regular links far apart vertically while space beside the result column goes unused. When Google provides an AI Overview on a supported **All** results page, AltView can put it beside the links. Users can read Google’s summary, follow its sources, and scan the original results in the same view. They can choose the overview’s side, decide where related sections appear, and adjust the layout’s density.

[Google’s AI Mode](https://support.google.com/websearch/answer/16011537) is a separate experience. AltView works with the AI Overview Google already provides on eligible results pages.

## Core Product Scope

Site Views is the current feature. My Content is an earlier experiment parked for this release.

1. **Site Views**
   - Reversible, fail-closed layout optimizations for explicitly supported sites (beginning with Google Search AI Overview side-by-side layout and toolbar/side-column organization).
   - Controlled per site via **Alternate site view**.
   - Site-specific options appear inline when the site is supported and enabled (for example, the single-line Left / Right toggle for **Google Search AI Overview**).
   - **Local AI Overview (on-device):** When Google Search does not display a native AI Overview, AltView can synthesize an on-device overview with follow-up chat using Chrome's built-in model, grounded in the current results page plus local search/click history and optional Chrome browsing history. All Phase 1 inference and history stay strictly on-device.

2. **My Content (Adaptive Whitespace Assistance) — parked, not in 0.1.0**
   - User-selected content cards placed only in verified, non-overlapping page whitespace on explicitly permitted domains or URL rules.
   - Off by default behind the `myContentEnabled` master switch, with no setting exposed in 0.1.0; the shipped manifest only runs on Google Search domains.
   - Network-backed sources (remote endpoint, third-party APIs, ad feeds) were removed from the extension and parked; see [parked-features.md](parked-features.md). Any future live source must be opt-in, disclosed in the privacy policy, and must not require users to paste third-party API keys.

---

## Proposed authoring experience

**Create AltView** would let people design a personal view directly on a supported webpage. Reddit community feeds are the first pilot for authoring. Google Search continues to offer its existing alternate view.

- **Rearrange** starts with the actual page. Pick an HTML element, step up to its containing component or section, and drag it to a compatible spot. The surrounding content reflows as you drag. Keyboard placement offers the same destinations.
- **Enhance** starts with a selected element and a description of what you want. Chrome’s on-device model can suggest a presentation change or an addition that appears alongside the existing content. AltView validates the suggestion and previews it on the page for approval.
- **Finish** reviews both kinds of edits in one draft. Save and use it locally, switch back to the original whenever needed, or review a separate public preset before contributing it on GitHub.

The Configuration Center launches the editor and manages saved views. The in-page tools handle selection, movement and preview. [Create AltView proposal](superpowers/plans/2026-12-05-create-altview.md)

## Configuration Center conventions

The layout controls apply to Site Views. Conventions for My Content are retained here for the parked feature.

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

## Draft website copy

**Homepage headline**

> Choose how you see the web.

**Supporting copy**

> AltView gives you more control over how information is laid out on supported pages in your browser. Start with Google Search and choose a view that keeps the information you want together.

**Principle section**

> **A website’s default is a starting point.**
>
> A layout that helps you find your bearings on a first visit may feel crowded or slow once you know the site. Two people who use it every day can still want different things in view. AltView lets you choose how a supported page is arranged in your own browser, with the original layout always available.

**Google Search example**

> **Keep the overview and the links in view.**
>
> When Google shows an AI Overview, put it beside the regular results. Choose the left or right side, move related sections where they’re easier to reach, or switch back to Google’s layout.
