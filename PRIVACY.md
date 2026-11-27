# AltView Privacy Policy

Effective date: November 27, 2026

This policy covers the AltView Chrome extension, version 0.1.0 and later. It is published at
<https://altview.github.io/privacy>.

## Summary

AltView rearranges Google Search result pages inside your browser. It does not collect, send,
sell or share your data. It has no servers, analytics, advertising or tracking, and it makes no
network requests of its own.

## What AltView reads

- **Google Search result pages.** On Google Search domains only (for example `www.google.com`
  and Google's regional domains), AltView's content script reads the structure of the page —
  which elements are the AI Overview, the results and the extra sections, and their sizes — so it
  can move them into columns. This happens entirely in your browser. AltView does not record,
  store or transmit your search terms, the results or the page content.
- **The address of your active tab.** When you open the Configuration Center, AltView checks
  whether the active tab is a Google Search page so it can preselect `google.com`. The address is
  used for that check only and is not stored.

AltView does not run on any other website.

## What AltView stores

AltView uses Chrome's extension storage:

| Storage | What is kept | Notes |
| --- | --- | --- |
| `chrome.storage.sync` | Your settings: on/off, per-site layout switch, AI Overview side, extra-section placement, source-card, text-size and content-space choices, plus default values for features that are switched off in this version. | If you have turned on Chrome Sync, Chrome synchronises these settings across your signed-in browsers through your Google account, under Google's privacy policy. AltView itself never receives them. |
| `chrome.storage.session` | For a tab where AltView stepped back after a layout problem: a status name and reason code, used for the toolbar badge. | Nothing about the page is stored. Cleared when the tab loads a new page, closes, or the browser restarts. |

AltView writes nothing to `chrome.storage.local` in this version. Settings contain no personal
information, page content or browsing history.

## Network requests

AltView sends no requests to any server, including ours (we have none). Google Search pages load
as they normally would; AltView only rearranges what Google has already sent to your browser.

## Data sharing and sale

We do not collect your data, so we have nothing to sell, rent or share. AltView's use of
information is limited to providing its single purpose — rearranging Google Search result
pages — and complies with the
[Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq),
including the Limited Use requirements.

## Your controls

- Turn AltView off with the switch in the Configuration Center; Google's own layout comes back
  immediately.
- Turn the layout off for Google only with **Alternate site view**.
- Remove all stored settings by uninstalling AltView. If Chrome Sync is on, Chrome removes the
  synchronised copy as well; you can also clear synced data from your Google Account's Chrome
  Sync settings.

## Children

AltView is a general-purpose browser tool and is not directed at children. It collects no
information from anyone.

## Changes

If a future version changes what AltView reads, stores or sends, we will update this policy and
its effective date before that version is published, and describe the change in the release
notes. Any feature that would send data off your device will be off until you turn it on.

## Contact

Questions about this policy: <jaysen@apache.org>.
