# AltView Privacy Policy

Effective date: December 29, 2026

This policy covers the AltView Chrome extension, version 0.3.0 and later. It is published at
<https://jhsenjaliya.github.io/AltView/privacy/>.

## Summary

AltView rearranges Google Search results and lets you create a personal layout for a webpage. It works inside your browser. AltView has no advertising or tracking and does not collect or sell your search queries, URLs, or page content. By default, it sends anonymous diagnostic error codes and consolidated daily usage counts to PostHog so site layout breakages can be detected and fixed; you can turn this off at any time in the Configuration Center. You can also choose to contribute a layout publicly through GitHub.

## What AltView reads

- **Google Search result pages.** On Google Search domains only (for example `www.google.com`
  and Google's regional domains), AltView's content script reads the structure of the page —
  which elements are the AI Overview, the results and the extra sections, and their sizes — so it
  can move them into columns. When **Local AI Overview** is enabled and Chrome's on-device AI is
  available, AltView also reads the visible search query, top organic result titles/snippets, and
  People Also Ask questions on the page to synthesize an on-device overview and answer follow-up
  questions locally.
- **Local search log and optional Chrome browsing history.** While **Local AI Overview** is enabled
  (and outside Incognito windows), AltView keeps a bounded local search and click log (up to 500
  entries or 90 days) in `chrome.storage.local` so your on-device overview can reflect recent
  research threads. If you explicitly opt into **Use history to improve results** in the Configuration
  Center, AltView requests Chrome's optional `history` permission to search recent page titles
  locally for relevance. Neither the local search log nor your Chrome browsing history is ever
  synced or transmitted to any server. Both reading and writing history are disabled in Incognito
  windows.
- **Page authoring.** The manifest declares access to HTTP and HTTPS pages. AltView reads rendered elements and visible headings to edit the page or restore its saved layout. Outside Reddit, the authoring script loads only when you start editing or revisit a saved URL.
- **AI enhancement requests.** If you ask for an AI suggestion, the text you enter and the selected HTML tag are processed by Chrome’s on-device model. AltView does not send the request to a remote model or save the prompt. Any note you keep and save in a layout is included as local layout content.
- **The address of your active tab.** The Configuration Center checks the current address to identify the supported site and page type. New layouts are stored under a local digest of the exact URL. The library keeps the site and path for each layout so you can browse saved layouts by website. It excludes URL query strings and fragments.

## What AltView stores

AltView uses Chrome's extension storage:

| Storage | What is kept | Notes |
| --- | --- | --- |
| `chrome.storage.sync` | Your settings: on/off, per-site layout switch, AI Overview side, extra-section placement, source-card, text-size and content-space choices, plus default values for features that are switched off in this version. | If you have turned on Chrome Sync, Chrome synchronises these settings across your signed-in browsers through your Google account, under Google's privacy policy. AltView itself never receives them. |
| `chrome.storage.session` | For a tab where AltView stepped back after a layout problem: a status name and reason code used for the toolbar badge. When **Local AI Overview** caching is enabled (outside Incognito), it also caches up to 25 recent on-device overviews keyed by query and search tab (`All`, `News`, `Forums`, `Shopping`) for your configured TTL. | Nothing is sent off your device. Cleared when the browser restarts or when the TTL expires. |

`chrome.storage.local` keeps saved layouts, local element references, any notes you saved in the layout, the site and path associated with a saved layout, per-page view choices, and—while **Local AI Overview** is enabled—the bounded local search and click log (`altview_local_search_log`, capped at 500 entries or 90 days). All of this stays strictly in the current Chrome profile and never leaves your device. You can clear the local search log at any time in the Configuration Center. To keep your views working when a site changes, AltView stores short labels from the page parts a view uses (such as headings) in your browser's local extension storage; they never leave your device. AltView does not save follow-up chat transcripts or Reddit post bodies.

## Network requests

- **Diagnostic and usage reporting (PostHog).** Enabled by default and toggleable in the Configuration Center (**Diagnostic reporting**). When a layout incompatibility, safety fallback, or self-healing event occurs, AltView sends an anonymous event to PostHog (`https://us.i.posthog.com/capture/`) containing the error/reason code, site hostname (without path or query parameters), coarse viewport width bucket, extension version, non-personal layout preference summary, and consolidated usage counts (total/period applies and active days) tied to a random per-install ID. When there are no errors, AltView sends at most one consolidated daily usage summary every 24 hours. Search queries, full URLs, page text, and saved layouts are never transmitted.
- **Third-party sites and on-device AI.** Google and Reddit continue to load their pages as usual. If you enable the optional AI feature, Chrome may download its on-device model. Layout suggestions and self-healing use that model locally.

## Data sharing and sale

AltView does not automatically share your saved layouts. **Submit as PR** shows the public
JSON before you copy it. It excludes personal notes, query strings and fragments. The JSON
includes the page site and path, the public name you enter, and shareable layout edits with
local element references. You can then use GitHub to submit it in a public pull request.

AltView's use of information is limited to customizing the presentation of supported pages in your browser and complies with the
[Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq),
including the Limited Use requirements.

## Your controls

- Turn AltView off with the switch in the Configuration Center; Google's own layout comes back
  immediately.
- Turn the layout off for Google with **Search split view**.
- Choose **Original website** to pause the layout for the current page, or use Chrome’s extension settings to control site access.
- Rename or delete saved layouts in the Configuration Center.
- Turn off **Local AI Overview**, turn off **Use history to improve results**, or click **Clear search history** in the Configuration Center at any time.
- Turn off **Diagnostic reporting** in the Configuration Center to stop all PostHog diagnostic and usage requests. PostHog reports never include search queries, browsing history, or AI prompts.
- Uninstall AltView to remove it and its local settings from your browser. If you use Chrome
  Sync, you can manage synced data in your Google Account’s Chrome Sync settings.

## Children

AltView is a general-purpose browser tool and is not directed at children. It collects no
information from anyone.

## Changes

If a future version changes what AltView reads, stores or sends, we will update this policy and
its effective date before that version is published, and describe the change in the release
notes. Any future feature that would send personal data or page content off your device will be
off until you turn it on.

## Contact

Questions about this policy: <jaysen@apache.org>.
