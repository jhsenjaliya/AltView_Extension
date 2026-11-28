# Chrome Web Store listing — AltView

Last updated: 2026-11-27 · Extension version: 0.1.0

Copy each field into the Chrome Web Store Developer Dashboard. Items marked **TODO** still need
the publisher. Current release status: [docs/chrome-web-store-release-readiness.md](docs/chrome-web-store-release-readiness.md).

## Store listing tab

**Name:** AltView

**Summary** (from `extension/manifest.json`, 107/132 characters):
Customize Google Search in Chrome. Put AI Overview beside results and choose where related sections appear.

**Description:**

```text
Customize the Google Search layout in your own browser. On supported results pages, AltView uses space beside the regular links for Google's AI Overview, so you can scan both together. Choose which side the overview goes on, where related sections appear, and how much space the layout uses.

What it does
• Moves the AI Overview into its own column — on the right by default, or on the left if you prefer.
• Gathers extra sections such as videos, products, People also ask and related searches into the side column. You can put them in dropdowns on Google's Tools row instead, or leave them where Google puts them.
• Hides Google's separate AI source cards by default; the sources stay linked inside the AI Overview. You can show them again.
• Uses slightly more compact result text so more fits on screen, or Google's native size if you prefer.
• Optional "Maximize content space" widens the side column on large screens.

Safe by design
• Works only on Google Search's All results tab, on Google Search domains.
• If a page doesn't look like a layout AltView recognises, or a change fails, AltView leaves the page exactly as Google made it and shows a "!" badge on its toolbar icon.
• Turning AltView off brings Google's own layout back immediately.

How to use it
1. Search on Google as usual. When Google offers an AI Overview on an eligible All results page, AltView can show it beside the regular results.
2. Click the AltView toolbar icon to open the settings side panel.
3. Choose the AI Overview side, where extra sections go, source cards, text size and content space. Changes apply immediately to open Google tabs.

Privacy
AltView runs entirely in your browser. It makes no network requests of its own, has no analytics or ads, and does not collect, store or share your searches or browsing. Settings are kept in Chrome storage. Privacy policy: https://jhsenjaliya.github.io/altview.github.io/privacy/
```

**Category:** Productivity → Tools (choose the closest current dashboard category)

**Language:** English

**Graphics:** see [Graphics and assets](#graphics-and-assets).

**Homepage URL:** https://jhsenjaliya.github.io/altview.github.io/

**Official URL:** Optional. Select the site after verifying it in Google Search Console.

**Support URL:** https://jhsenjaliya.github.io/altview.github.io/support/

## Privacy tab

**Single purpose:**
AltView rearranges Google Search result pages so the AI Overview appears beside the search results, with configurable placement of the AI Overview and Google's extra result sections.

**Permission justifications:**

| Permission | Justification |
| --- | --- |
| `storage` | Saves the user's AltView settings (on/off, layout switch for Google, AI Overview side, extra-section placement, source-card, text-size and content-space choices) in `chrome.storage.sync`, and a per-tab safety status in `chrome.storage.session` for the toolbar badge. |
| `sidePanel` | Opens the AltView settings in Chrome's side panel when the toolbar icon is clicked, so users can change the layout while looking at the Google page it affects. |
| Host permissions: `https://www.google.<domain>/*` for Google's Search domains | The content script must run on Google Search result pages to move the AI Overview and extra sections into columns. The list is limited to Google Search domains (from Google's published supported-domains list); AltView does not run on any other site. The settings panel also uses this access to recognise when the active tab is a Google page. |

**Remote code:** No, I am not using remote code. All JavaScript is packaged in the extension. (A build-time option can fetch a JSON catalog of display text; it is not configured in store builds and never contains code.)

**Data usage — what user data do you collect?** None of the categories. Tick nothing.

Reasoning to keep on file: AltView does not receive searches, page contents, or browsing history. The privacy policy discloses browser-local processing of page structure and the active tab URL, as required by the Chrome Web Store User Data FAQ. It also discloses Chrome Sync for settings. Confirm the current dashboard wording before certifying.

**Certifications** (tick all three):

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** https://jhsenjaliya.github.io/altview.github.io/privacy/ (source: [PRIVACY.md](PRIVACY.md))

## Distribution tab

- **Visibility:** Private (trusted testers) for the first review, then Public.
- **Regions:** All regions.
- **Payments:** Free.

## Account

- **Publisher name:** AltView
- **Contact email:** jaysen@apache.org (must be verified in the dashboard)
- **TODO:** developer registration and fee, 2-Step Verification, trader / non-trader declaration.

## Graphics and assets

Files live in `extension/assets/store-assets/` (screenshots and promo) and
`extension/assets/icons/altview/` (icons). Store screenshots must be 1280×800 (or 640×400) PNG
or JPEG, without rounded corners or padding.

| Asset | Size | File | Status |
| --- | --- | --- | --- |
| Store icon | 128×128 | `extension/assets/icons/altview/128.png` | Ready |
| Screenshot 1 | 1280×800 | `screenshot-1-ai-overview-beside-results-1280x800.png` | Live Google results for “how solar panels work” with the overview on the right |
| Screenshot 2 | 1280×800 | `screenshot-2-tools-dropdown-1280x800.png` | Live Google results for “why do cats purr” with People also ask open from the Tools row |
| Screenshot 3 | 1280×800 | `screenshot-3-settings-panel-1280x800.png` | Real Configuration Center capture with explanatory text |

The first two images are signed-out Chrome captures, reframed to the store’s required aspect ratio. Google can vary the results and AI Overview by query, region, account and time.

## Notes for the reviewer

Paste into the dashboard's test instructions field:

```text
No account or login is needed.
1. In a wide Chrome window, open https://www.google.com/search?q=how+solar+panels+work&hl=en
   When Google provides an AI Overview on a supported All results page, it appears to the right of the regular results by default. If needed, try https://www.google.com/search?q=why+do+cats+purr&hl=en .
2. Open https://www.google.com/search?q=github+login&hl=en for a simple navigational query. If Google shows no AI Overview, AltView does not create one. Supported extra sections may still move when present.
3. Click the AltView toolbar icon to open the side panel. With google.com selected, switch the
   AI Overview to Left, change "Extra sections", and turn "Alternate site view" off and on; open
   Google tabs update immediately.
4. Turn the "Enabled" switch off; Google's normal layout returns without a reload.
AltView only runs on Google Search domains and makes no network requests of its own.
```

## Version history

| Version | Date | Changes | Status |
| --- | --- | --- | --- |
| 0.1.0 | 2026-11-27 | First release: Google Search AI Overview side-by-side layout with configurable side, extra sections, source cards, text size and content space. | Preparing for Private review |
