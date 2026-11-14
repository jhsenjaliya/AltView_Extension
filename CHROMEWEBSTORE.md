# Chrome Web Store Listing — AltView

> Last Updated: 2026-09-28

> **Historical draft — not ready for submission.** Privacy declarations, feature claims,
> screenshots, defaults and publisher contact details need reconciliation with current
> behavior. Use the [November release-readiness audit](docs/chrome-web-store-release-readiness.md)
> for the current blockers and verification status; do not copy this draft into the dashboard unchanged.

## Store Listing

**Extension Name** [REQUIRED]
AltView

**Short Description** [REQUIRED]
Transforms unused webpage whitespace into a clean assistive workspace with productivity widgets and restructured AI search views.
<!-- 122 characters (Max 132). Specific, benefit-driven, no buzzwords. -->

**Detailed Description** [REQUIRED]
AltView reclaims the empty gutters and wasted margins of the modern web, turning dead screen space into a personalized, non-intrusive productivity hub.

Key Features:
- Intelligent Whitespace Utilization: Automatically discovers empty side gutters on widescreen displays and nests helpful widgets naturally beside your content with zero layout shifts.
- Restructured AI Search Layout: In search engines, moves bulky top AI summaries neatly into the side rail so your primary search results remain immediately accessible without excessive scrolling.
- Contextual Widget Hub: Access quick tools right in the margin—calendar schedules, reminders, weather updates, top headlines, market stats, or inspirational daily notes.
- Smart Adaptive Themes: Seamlessly matches the background palette and typography of whatever page you are reading, blending into the website as if it were built natively.
- Interactive Workspace Controls: Easily resize, move, or minimize panels with smooth handles, or save preferred custom dimensions for your favorite domains.
- 100% Privacy by Design: Runs entirely on your machine. No web browsing history is collected, tracked, or sold to third parties.

How to Use AltView:
1. Click the AltView extension icon in your browser toolbar to open the visual Configuration Center.
2. Select your favorite widgets (such as Calendar, Weather, Reminders, or News) and pick a visual theme.
3. Browse normally. Whenever a site has sufficient side space, AltView gently displays your widgets.
4. On Google Search, AltView automatically streamlines the view by placing AI overviews into the right rail.
5. Click the top-right close button or resize handle on any panel to customize placement on any website.

Privacy & Security:
AltView respects your screen and your privacy. All layout analysis and widget preferences run locally in your browser. You can disable external network requests at any time with a single toggle for an entirely offline experience.

Support & Inquiries:
For questions, feature suggestions, or feedback, visit our project page or open an issue on GitHub at https://github.com/jhsenjaliya/XSpace.

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Transforms unused webpage whitespace into an adaptive assistive workspace with helpful productivity widgets and optimized search layouts.

**Primary Language** [REQUIRED]
English

---

## Graphics & Assets

| Asset | Dimensions | Status | Filename / Location |
|-------|-----------|--------|---------------------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `extension/assets/icons/altview/128.png` |
| Small Icon | 16×16 PNG | ✅ Ready | `extension/assets/icons/altview/16.png` |
| Medium Icon | 32×32 PNG | ✅ Ready | `extension/assets/icons/altview/32.png` |
| Toolbar Icon | 48×48 PNG | ✅ Ready | `extension/assets/icons/altview/48.png` |
| Screenshot 1 [REQUIRED] | 1280×800 | ✅ Ready | `extension/assets/store-assets/screenshot-1-search-restructured-1280x800.png` |
| Screenshot 2 [RECOMMENDED] | 1280×800 | ✅ Ready | `extension/assets/store-assets/screenshot-3-popup-1280x800.png` |
| Screenshot 3 [RECOMMENDED] | 1280×800 | ✅ Ready | `extension/assets/store-assets/screenshot-2-custom-answers-1280x800.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 | ⬜ Not created | To design before featured promotion |
| Marquee Promo Tile | 1400×560 | ⬜ Not created | Optional for store hero placement |

### Screenshot Notes
- **Screenshot 1**: Demonstrates Google Search with AI Overview placed cleanly in the right rail, leaving standard search results prominent on the left.
- **Screenshot 2**: Shows the interactive Configuration Center popup where users select widgets, adjust whitespace occupancy, and customize themes.
- **Screenshot 3**: Shows custom productivity widgets displayed naturally in safe margin whitespace on article layouts.

---

## Permissions Justification

| Permission | Type | Plain-English Justification for CWS Review Team |
|------------|------|--------------------------------------------------|
| `storage` | permissions | Saves user preferences, active widget selections, visual themes, custom panel sizing overrides, and domain blocklist/allowlist rules locally on the device. |
| `tabs` | permissions | Monitors active tab activation and URL changes to determine whether AltView should be enabled on the current site based on user domain rules, and ensures panels only update when the tab is active. |
| `sidePanel` | permissions | Displays the AltView Configuration Center in Chrome's dedicated side panel when the toolbar action icon is clicked, allowing persistent configuration while browsing. |
| `http://*/*` & `https://*/*` | host_permissions | Necessary to analyze rendered webpage geometry and inject the non-intrusive assistive panel into available whitespace across user-permitted websites. AltView does not read personal webpage content. |

---

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | N/A | No |
| Health info | No | No | N/A | No |
| Financial info | No | No | N/A | No |
| Authentication info | No | No | N/A | No |
| Personal communications | No | No | N/A | No |
| Location | No | No | N/A | No |
| Web history | No | No | N/A | No |
| User activity | No | No | N/A | No |
| Website content | No | No | N/A | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

---

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
https://github.com/jhsenjaliya/XSpace/blob/main/PRIVACY.md

---

## Distribution

**Visibility**: Public  
**Regions**: All regions  

---

## Developer Info

**Publisher Name** [REQUIRED]
AltView Team

**Contact Email** [REQUIRED]
support@altview.local (or your registered developer contact)

**Support URL / Repository** [RECOMMENDED]
https://github.com/jhsenjaliya/XSpace

---

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 0.1.0 | 2026-09-28 | Historical initial-release proposal; feature claims and disclosures require reconciliation. | Draft — release gates outstanding |
