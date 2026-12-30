# Chrome Web Store listing — AltView

Last updated: 2026-12-29 · Extension version: 0.4.0

Copy each field into the Chrome Web Store Developer Dashboard. Items marked **TODO** still need
the publisher. Current release status: [docs/chrome-web-store-release-readiness.md](docs/chrome-web-store-release-readiness.md).

## Store listing tab

**Name:** AltView

**Summary** (from `extension/manifest.json`, 49/132 characters):
Altview offers customized layout for power users.

**Description:**

```text
Customize webpage layouts in your own browser. AltView ships with a built-in side-by-side layout for Google Search and lets you create, save, and replay your own custom layouts on websites you visit.

Built-in Google Search layout & Local AI Overview
• Moves Google's AI Overview into its own column — on the right by default, or on the left if you prefer, with dual-edge drag handles to resize its width.
• Local AI Overview (on-device): when Google doesn't show a native AI Overview on All, News, Forums, or Shopping tabs, AltView automatically generates a concise, citation-linked summary right in the side column using Chrome's built-in LanguageModel API — grounded in the current tab's results, your local search/click context, and optional Chrome browsing history, cached per tab in session storage with an interactive follow-up chat box and expandable Context drawer. Everything runs strictly on-device (never sent to any remote server).
• Configurable Knowledge Panel placement: show Local AI Overview above Google's Knowledge Panel or keep the Knowledge Panel only.
• Gathers extra sections such as videos, products, People also ask and related searches into the side column, puts them in dropdowns on Google's Tools row, or leaves them in place.
• Hides Google's separate AI source cards by default (sources stay linked inside the AI Overview), with a toggle to show them again.
• Supports compact or native result text and an optional wider layout on large screens.

Custom layouts on any site
• Visually hide, collapse, move, resize, reposition, filter, or restyle blocks on a page and save your layout for that page, similar pages, or the whole site.
• Fast pre-paint CSS application for simple edits and automatic self-healing when a site updates its DOM structure.
• Optional on-device AI suggestions using Chrome's built-in LanguageModel API (never sent to a remote model).
• Optional advanced CSS/JS editing via Chrome's userScripts permission when explicitly granted.

Safe by design
• If a page doesn't look like a layout AltView recognises, or a change fails, AltView leaves the page as the site made it and shows a "!" badge on its toolbar icon.
• Switch back to "Original website" for a page or turn AltView off at any time without reloading.

Privacy
AltView runs in your browser and never collects or sells your search queries, full URLs, or page content. By default, it sends anonymous layout-incompatibility error codes and consolidated daily usage counts (hostname only, coarse viewport bucket, extension version, random per-install ID) to PostHog so site breakages can be fixed; you can turn this off at any time in the Configuration Center. Privacy policy: https://jhsenjaliya.github.io/AltView/privacy/
```

**Category:** Productivity → Tools (choose the closest current dashboard category)

**Language:** English

**Graphics:** see [Graphics and assets](#graphics-and-assets).

**Homepage URL:** https://jhsenjaliya.github.io/AltView/

**Official URL:** Optional. Select the site after verifying it in Google Search Console.

**Support URL:** https://jhsenjaliya.github.io/AltView/support/

## Privacy tab

**Single purpose:**
AltView customizes webpage layouts in the user's browser — providing a built-in side-by-side layout for Google Search and a visual editor for creating, saving, and replaying personal page layouts on websites.

**Permission justifications:**

| Permission | Justification |
| --- | --- |
| `storage` | Saves user preferences in `chrome.storage.sync`, per-tab safety badge state in `chrome.storage.session`, and user-created layouts, local element fingerprints, and self-healing state in `chrome.storage.local`. |
| `sidePanel` | Opens the AltView Configuration Center in Chrome's side panel when the toolbar icon is clicked, so users can configure layouts and start visual editing alongside the active page. |
| `activeTab` | Reads the active tab's URL when the user clicks the AltView toolbar icon so the Configuration Center can show controls for that site and request per-site host permission if the user chooses to create a layout there. |
| `scripting` | Injects the bundled `authoring.js` script on demand when the user clicks "Create layout" or revisits a URL with a saved custom layout, inserts/removes optional per-site user CSS when Advanced Editing is enabled, and cleans up legacy script registrations on update. All extension scripts are packaged locally; no remote code is downloaded or executed. |
| `userScripts` (optional) | Only requested at runtime if the user explicitly turns on Advanced Editing for per-site JavaScript, allowing their own locally saved scripts to run safely in Chrome's isolated `USER_SCRIPT` world. |
| `history` (optional) | Only requested at runtime if the user explicitly enables "Use history to improve results" in Settings to improve local relevance for on-device Local AI Overviews. Queried and used strictly on-device; never synced or transmitted to any server. |
| `host_permissions`: Google Search domains, `vedapath.app`, `reddit.com` | The sites with built-in layouts, the same ones the static `content_scripts` match. Lets the Configuration Center read the tab's address there after a tab switch. |\n| `optional_host_permissions`: `https://*/*`, `http://*/*` | Requested per site only when the user explicitly clicks "Create layout" or saves enabled custom CSS/JS for that site, so saved layouts and styles can replay automatically on future visits without requiring broad host permissions at install time. Built-in layouts on Google Search, Vedapath, and Reddit use static `content_scripts` matches. |

**Remote code:** No, I am not using remote code. All JavaScript is packaged in the extension. (A build-time option can fetch a JSON catalog of display text; it is not configured in store builds and never contains code.)

**Data usage — what user data do you collect?**
Review and select only the categories matching the anonymous PostHog diagnostic & usage reporting disclosed in [PRIVACY.md](PRIVACY.md) (e.g., anonymous diagnostic/crash/usage telemetry tied to a random per-install ID; no search queries, full URLs, page content, personal info, or browsing history). Local AI Overview's bounded search log (`chrome.storage.local`) and optional `chrome.history` lookups stay strictly on-device and are never transmitted or collected by AltView. Confirm the exact Chrome Web Store dashboard checkboxes before certifying.

**Certifications** (tick all three):

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** https://jhsenjaliya.github.io/AltView/privacy/ (source: [PRIVACY.md](PRIVACY.md))

## Distribution tab

- **Visibility:** Private (trusted testers) or Public.
- **Regions:** All regions.
- **Payments:** Free.

## Account

- **Publisher name:** AltView
- **Contact email:** jaysen@apache.org (must be verified in the dashboard)
- **TODO:** confirm 2-Step Verification, trader / non-trader declaration, and publish the updated `PRIVACY.md` (effective December 29, 2026) to `https://jhsenjaliya.github.io/AltView/privacy/`.

## Graphics and assets

Files live in `extension/assets/store-assets/` (screenshots and promo) and
`extension/assets/icons/altview/` (icons). Store screenshots must be 1280×800 (or 640×400) PNG
or JPEG, without rounded corners or padding.

| Asset | Size | File | Status |
| --- | --- | --- | --- |
| Store icon | 128×128 | `extension/assets/icons/altview/128.png` | Ready |
| Small promo tile | 440×280 | `extension/assets/store-assets/altview-promo-tile.png` | Ready |
| Marquee promo | 1400×560 | `extension/assets/store-assets/altview-marquee-promo.jpg` | Ready |
| Screenshot 1 | 1280×800 | `screenshot-1-ai-overview-beside-results-1280x800.png` | Live Google results for “how solar panels work” with the overview on the right |
| Screenshot 2 | 1280×800 | `screenshot-2-tools-dropdown-1280x800.png` | Live Google results for “why do cats purr” with People also ask open from the Tools row |
| Screenshot 3 | 1280×800 | `screenshot-3-settings-panel-1280x800.png` | Real Configuration Center capture with explanatory text |

## Notes for the reviewer

Paste into the dashboard's test instructions field:

```text
No account or login is needed.
1. In a wide Chrome window, open https://www.google.com/search?q=how+solar+panels+work&hl=en
   When Google provides an AI Overview on a supported All results page, it appears to the right of the regular results by default. If needed, try https://www.google.com/search?q=why+do+cats+purr&hl=en .
2. On a Google Search query where Google does not display an AI Overview (and Chrome's on-device AI is available), AltView automatically generates a Local AI Overview card in the side column with clickable result citations, an expandable "Context" drawer, and a follow-up chat input at the bottom — all running strictly on-device.
3. Click the AltView toolbar icon to open the side panel. With google.com selected, switch the AI Overview to Left, expand Advanced to adjust "Extract non-link results" or "Knowledge Panel" placement, toggle "Local AI Overview", or opt into "Use history to improve results"; open Google tabs update immediately.
4. On any webpage (for example https://example.com or a Reddit post), click "Create layout" in the side panel, select a block to hide or reposition, and save the layout. Reload the page to confirm the custom layout replays automatically, then choose "Original website" to restore the native layout.
5. In the side panel, "Diagnostic reporting" (under General) can be turned off to stop all anonymous PostHog diagnostic/usage requests.
6. Turn the top "On/Off" switch off; the page's normal layout returns without a reload.
```

## Version history

| Version | Date | Changes | Status |
| --- | --- | --- | --- |
| 0.4.0 | 2026-12-29 | On-device Local AI Overview on Google Search News, Forums, and Shopping tabs with per-tab session caching, dual-edge resizable AI Overview width, keep-warm model session pooling and getting-ready status indicator, and refined Maximize content space centering. | Release candidate |
| 0.3.0 | 2026-12-28 | On-device Local AI Overview with follow-up chat, clickable SERP citations, local search/click context and optional Chrome browsing history, configurable Knowledge Panel placement, per-site optional host permissions, and resource/telemetry hardening. | Superseded |
| 0.2.0 | 2026-12-27 | Custom visual layout editor for any website, pre-paint CSS fast path, Reddit SPA & sidebar anchoring/persistence fixes, self-healing drifted layouts, streamlined side panel UI, and opt-out anonymous PostHog diagnostic & daily usage reporting. | Superseded |
| 0.1.0 | 2026-11-27 | First release: Google Search AI Overview side-by-side layout with configurable side, extra sections, source cards, text size and content space. | Superseded |
