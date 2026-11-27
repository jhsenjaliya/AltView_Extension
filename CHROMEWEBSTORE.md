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
1. Search on Google as usual. Pages with an AI Overview are rearranged automatically.
2. Click the AltView toolbar icon to open the settings side panel.
3. Choose the AI Overview side, where extra sections go, source cards, text size and content space. Changes apply immediately to open Google tabs.

Privacy
AltView runs entirely in your browser. It makes no network requests of its own, has no analytics or ads, and does not collect, store or share your searches or browsing. Settings are kept in Chrome storage. Privacy policy: https://altview.github.io/privacy
```

**Category:** Productivity → Tools (choose the closest current dashboard category)

**Language:** English

**Graphics:** see [Graphics and assets](#graphics-and-assets).

**Official URL / Homepage URL:** https://jhsenjaliya.github.io/altview.github.io/

**Support URL:** https://altview.github.io/support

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

Reasoning to keep on file: the content script reads Google results-page structure locally to rearrange it and never transmits it; the active tab's URL is read locally to preselect the site; settings are stored with Chrome's storage APIs. Per the Chrome Web Store User Data FAQ, data handled only locally and not transmitted is not "collected".

**Certifications** (tick all three):

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** https://altview.github.io/privacy (source: [PRIVACY.md](PRIVACY.md))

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
| Screenshot 1 (required) | 1280×800 | `screenshot-1-ai-overview-beside-results-1280x800.png` | **Placeholder — replace** |
| Screenshot 2 | 1280×800 | `screenshot-2-extra-sections-side-column-1280x800.png` | **Placeholder — replace** |
| Screenshot 3 | 1280×800 | `screenshot-3-settings-panel-1280x800.png` | Real capture of the settings panel |
| Screenshot 4 (optional) | 1280×800 | `screenshot-4-before-after-1280x800.png` | **Placeholder — replace or drop** |
| Small promo tile (optional) | 440×280 | `promo-small-440x280.png` | **Placeholder — replace or drop** |
| Marquee tile (optional) | 1400×560 | — | Not needed for launch |

### How to capture the real screenshots

Google shows a CAPTCHA to automated browsers, so these need a normal Chrome profile.

1. `pnpm run package`, then load `extension/dist` unpacked in your everyday Chrome (or install
   the ZIP's contents). Use a window whose page area is exactly 1280×800, at 100% zoom; Chrome
   DevTools device toolbar → Responsive → 1280×800 works, then "Capture screenshot".
2. Use English (`&hl=en`) and keep AltView's defaults unless noted. Avoid personal content
   (signed-in avatar, history suggestions); a guest profile is easiest.
3. Capture:
   - **Screenshot 1 — AI Overview beside the results.** Search
     `how do solar panels work`. AI Overview on the right, results on the left, both above the
     fold.
   - **Screenshot 2 — Extra sections in the side column.** A query with videos and People also
     ask, e.g. `best hikes in yosemite` or `how to make sourdough starter`. Show the side column
     with the extra sections below the AI Overview.
   - **Screenshot 4 (optional) — Before / after.** The same query with AltView off and on,
     placed side by side and scaled into one 1280×800 image.
   - **Promo tile (optional).** The AltView icon with a short line such as "AI Overview beside
     your results".
4. Save over the placeholder files with the same names, and update the Status column above.

Google's results vary by query, region and time, and not every query gets an AI Overview. Check
each screenshot shows AltView's layout before uploading.

## Notes for the reviewer

Paste into the dashboard's test instructions field:

```text
No account or login is needed.
1. Install AltView and open https://www.google.com/search?q=how+do+solar+panels+work&hl=en
   When Google shows an AI Overview, it appears in a column to the right of the results.
2. Search for something without an AI Overview (e.g. "asd"); the page stays as Google made it.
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
