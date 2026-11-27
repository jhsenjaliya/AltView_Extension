# altview.github.io — pages required for release

The extension's manifest (`homepage_url`) and the Chrome Web Store listing point at
`https://altview.github.io`. These pages must be live and public, without a login, before the
store submission. Paths below are the exact URLs used in `CHROMEWEBSTORE.md`, `README.md` and
`PRIVACY.md`; if you choose different paths, update those files too.

## Required

### 1. Home — `https://altview.github.io/`

Used as the manifest `homepage_url` and the listing's official URL.

- Product name **AltView** and a one-line description matching the store summary:
  "Shows Google Search AI Overviews beside the results, so the answer, links and extra sections
  fit on one screen."
- At least one real screenshot (the same as store screenshot 1 is fine).
- A link to the Chrome Web Store listing once it exists (until then, omit it or say "coming
  soon").
- Footer links to **Privacy policy** and **Support**.
- No claims beyond what version 0.1.0 does: AI Overview side placement, extra-section
  placement, source cards, text size, content space, Google Search only, local only. Don't
  mention widgets, weather, news, calendar or ads; those are parked.

### 2. Privacy policy — `https://altview.github.io/privacy`

Entered in the dashboard's Privacy tab. Google checks that it is reachable and matches the
extension's behaviour.

- Publish the content of [`PRIVACY.md`](../PRIVACY.md) unchanged (it is written to be the page
  text), including the effective date and the contact email `jaysen@apache.org`.
- Must be plain HTML that loads without JavaScript errors or a login, and must not be behind a
  cookie wall.
- Keep previous versions reachable or keep a change log at the bottom when it changes.

### 3. Support — `https://altview.github.io/support`

Entered as the listing's support URL.

- Contact email: `jaysen@apache.org`.
- Short FAQ:
  - *Nothing changes on Google.* AltView only changes pages that have an AI Overview, on the
    **All** tab. Check the toolbar badge says ON and that "Alternate site view" is on for
    google.com.
  - *There's a "!" on the AltView icon.* AltView found a layout it didn't recognise or a change
    failed, so it left Google's page as it was. Reload the page to try again; if it keeps
    happening, email us the query and your Google domain.
  - *How do I put the AI Overview on the left?* Toolbar icon → Google Search AI Overview → Left.
  - *How do I turn it off?* Toolbar icon → Enabled switch, or turn off "Alternate site view".
  - *Does AltView see my searches?* It reads the page in your browser to rearrange it and never
    sends or stores anything. See the privacy policy.
- How to report a bug: what to include (Chrome version, Google domain, query, screenshot).

## Recommended

- **`/changelog`** — version history, starting with 0.1.0 (copy from the table at the end of
  `CHROMEWEBSTORE.md`).
- **Open Graph tags** on the home page (`og:title`, `og:description`, `og:image` using a real
  screenshot) so shared links preview well.
- **A 404 page** that links back home.

## Not required

- Terms of service: the Chrome Web Store doesn't require one for a free extension that collects
  no data.
- Cookie banner: only if the site itself adds analytics or third-party embeds. Keeping the site
  static with no analytics avoids it and keeps it consistent with the privacy policy.

## Checks before submission

- [ ] All three required URLs return HTTP 200 when logged out (`curl -sI <url>`).
- [ ] The privacy page text matches `PRIVACY.md` at the release commit.
- [ ] `jaysen@apache.org` is the contact on the privacy and support pages and is verified in the
      developer dashboard.
- [ ] Screenshots on the site are real captures, not the placeholders in
      `extension/assets/store-assets/`.
