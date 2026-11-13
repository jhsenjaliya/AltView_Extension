# Google Search extension test queries

Status as of 2026-11-03: **all 38 searches are candidates; none was freshly verified against live Google in this session.** Chromium startup was blocked by the macOS sandbox, and direct Google result retrieval also failed. A candidate is useful for finding a section, but it is not evidence that the section exists.

Google varies sections by country, language, account, query, experiment and date. Use an isolated browser profile and record the actual page. Never mark a case passed because its expected module is absent. No individual query guarantees AI presence or absence.

## Candidate catalogue

| ID | Search | Section to look for | Automated mode |
| --- | --- | --- | --- |
| solar | [how solar panels work](https://www.google.com/search?q=how%20solar%20panels%20work&hl=en) | AI Overview, Questions, supplementary Videos, AI sources | edge-videos |
| cats | [why do cats purr](https://www.google.com/search?q=why%20do%20cats%20purr&hl=en) | People also ask | edge-questions |
| tie | [how to tie a tie](https://www.google.com/search?q=how%20to%20tie%20a%20tie&hl=en) | Videos | edge-videos |
| bike | [how to replace a bicycle inner tube](https://www.google.com/search?q=how%20to%20replace%20a%20bicycle%20inner%20tube&hl=en) | Videos | edge-videos |
| primary-video | [video tutorial how to tie a tie](https://www.google.com/search?q=video%20tutorial%20how%20to%20tie%20a%20tie&hl=en) | Videos | native-videos |
| related | [ergonomic office chair](https://www.google.com/search?q=ergonomic%20office%20chair&hl=en) | People also search for / Related searches | edge-related |
| related-keyboard | [mechanical keyboard](https://www.google.com/search?q=mechanical%20keyboard&hl=en) | People also search for / Related searches | edge-related |
| forums | [best standing desk](https://www.google.com/search?q=best%20standing%20desk&hl=en) | Discussions and forums | manual |
| forums-coffee | [best espresso machine for beginners](https://www.google.com/search?q=best%20espresso%20machine%20for%20beginners&hl=en) | Discussions and forums | manual |
| images | [mid century modern living room](https://www.google.com/search?q=mid%20century%20modern%20living%20room&hl=en) | Images block | manual |
| image-diagram | [solar panel diagram](https://www.google.com/search?q=solar%20panel%20diagram&hl=en) | Images block | manual |
| knowledge | [Marie Curie](https://www.google.com/search?q=Marie%20Curie&hl=en) | Knowledge panel | manual |
| knowledge-planet | [Saturn planet](https://www.google.com/search?q=Saturn%20planet&hl=en) | Knowledge panel | manual |
| snippet | [how long is an Olympic swimming pool](https://www.google.com/search?q=how%20long%20is%20an%20Olympic%20swimming%20pool&hl=en) | Featured snippet | manual |
| news | [NASA Artemis latest news](https://www.google.com/search?q=NASA%20Artemis%20latest%20news&hl=en) | Top stories | manual |
| maps | [coffee near Union Square San Francisco](https://www.google.com/search?q=coffee%20near%20Union%20Square%20San%20Francisco&hl=en) | Local pack / map | manual |
| shopping | [buy Sony WH-1000XM5 headphones](https://www.google.com/search?q=buy%20Sony%20WH-1000XM5%20headphones&hl=en) | Shopping / sponsored products | manual |
| weather | [weather San Francisco](https://www.google.com/search?q=weather%20San%20Francisco&hl=en) | Weather tool | manual |
| calculator | [17 * 23](https://www.google.com/search?q=17%20*%2023&hl=en) | Calculator | manual |
| currency | [100 USD to EUR](https://www.google.com/search?q=100%20USD%20to%20EUR&hl=en) | Currency converter | manual |
| dictionary | [define serendipity](https://www.google.com/search?q=define%20serendipity&hl=en) | Dictionary | manual |
| translate | [translate hello to Spanish](https://www.google.com/search?q=translate%20hello%20to%20Spanish&hl=en) | Translation | manual |
| recipes | [banana bread recipe](https://www.google.com/search?q=banana%20bread%20recipe&hl=en) | Recipe cards | manual |
| jobs | [software engineer jobs San Francisco](https://www.google.com/search?q=software%20engineer%20jobs%20San%20Francisco&hl=en) | Jobs | manual |
| events | [concerts San Francisco this weekend](https://www.google.com/search?q=concerts%20San%20Francisco%20this%20weekend&hl=en) | Events | manual |
| flights | [flights SFO to JFK](https://www.google.com/search?q=flights%20SFO%20to%20JFK&hl=en) | Flight interface | manual |
| hotels | [hotels in San Francisco](https://www.google.com/search?q=hotels%20in%20San%20Francisco&hl=en) | Hotel interface | manual |
| sports | [Golden State Warriors score](https://www.google.com/search?q=Golden%20State%20Warriors%20score&hl=en) | Sports scores | manual |
| market | [GOOG stock](https://www.google.com/search?q=GOOG%20stock&hl=en) | Market card | manual |
| unknown | [metronome](https://www.google.com/search?q=metronome&hl=en) | Unrecognized interactive tool | manual |
| no-ai | [github login](https://www.google.com/search?q=github%20login&hl=en) | Navigational results, possible no-AI state | manual |
| no-ai-xkcd | [xkcd](https://www.google.com/search?q=xkcd&hl=en) | Navigational results, possible no-AI state | manual |
| rtl-ar | [الطقس في دبي](https://www.google.com/search?q=%D8%A7%D9%84%D8%B7%D9%82%D8%B3%20%D9%81%D9%8A%20%D8%AF%D8%A8%D9%8A&hl=ar) | Arabic RTL page | rtl |
| rtl-he | [מזג האוויר בתל אביב](https://www.google.com/search?q=%D7%9E%D7%96%D7%92%20%D7%94%D7%90%D7%95%D7%95%D7%99%D7%A8%20%D7%91%D7%AA%D7%9C%20%D7%90%D7%91%D7%99%D7%91&hl=he) | Hebrew RTL page | rtl |
| images-tab | [solar panel diagram](https://www.google.com/search?q=solar%20panel%20diagram&hl=en&udm=2) | Images specialist route | specialist |
| videos-tab | [how to tie a tie](https://www.google.com/search?q=how%20to%20tie%20a%20tie&hl=en&udm=7) | Videos specialist route | specialist |
| web-tab | [how solar panels work](https://www.google.com/search?q=how%20solar%20panels%20work&hl=en&udm=14) | Web specialist route | specialist |
| tie-layout-reported | [how to tie a tie — reported layout](https://www.google.com/search?q=how+to+tie+a+tie&newwindow=1&biw=1657&bih=996) | AI boundary, Images, and native no-AI fallback at 1657 × 996 | manual |

The machine-readable source is `extension/tests/live/google-search-queries.json`. “manual” rows are explicit inspection cases and are skipped by the automated live suite until their placement phases have been implemented. The solar example appeared in the user's earlier screenshot; that historical observation does not verify today's Google markup.

## Run the extension against Google

From `extension/`, with a supported Node version and the installed Playwright browser:

```sh
node scripts/build.mjs
MYVIEW_LIVE_GOOGLE=1 ./node_modules/.bin/playwright test --config=playwright.live.config.ts
MYVIEW_LIVE_GOOGLE=1 MYVIEW_GOOGLE_QUERY_IDS=solar,cats,tie ./node_modules/.bin/playwright test --config=playwright.live.config.ts
```

Normal CI leaves the live suite disabled. It uses an isolated Chromium profile with the built extension. It disables MyView first, locates a native section, records module identity and link URLs, then enables MyView, tests the supported behavior, disables it and checks restoration. Browser launch failures remain runner errors; consent, challenges, unavailable pages and missing modules receive explicit annotations. Inspect the JSON attachment and screenshots for each executed case.

For manual rows, load the URL with MyView off, record observed headings and usable AI presence, then enable it and compare. Check both AI-side settings, native-module controls, source visibility and density. Keep native metadata and sponsored labels. Do not click ads, submit forms, book or buy anything.

## Observation record

| Field | Required value |
| --- | --- |
| Query ID and URL | Exact search including hl/udm/tbm parameters |
| Date, country, UI language | Record actual test context; do not infer from query language |
| Browser and extension | Versions, build/revision and isolated/signed-in state |
| Viewport | Width, height and zoom |
| Native page | Actual sections; usable AI present/absent/loading/error |
| Outcome | Observed / Extension verified / Not observed / Blocked / Manual inspection required |
| Evidence | Before/after/restored screenshot and Playwright report |
| Failure | Expected versus actual location, control behavior and any console errors |

“Not observed” means a loaded page lacked a recognized expected module. It does not prove Google never shows it or recognition is correct. Inspect the screenshot before changing a selector. A blocked case does not provide product coverage.

## Required scenario coverage beyond query selection

- Run at 1440 and 1920 px; repeat around both the 1,000 px native-layout boundary and 1,100 px two-column boundary. Include browser zoom, long titles and keyboard navigation.
- Test a genuinely observed All-results page **without usable AI and with rich modules**. `udm=14` suppresses those modules and cannot substitute for that case.
- A Reddit result is not the Discussions and forums module. A YouTube result is not the Videos module.
- Use fixtures for delayed AI, errors, disappearing/replaced modules, ambiguous headings, repeated preference changes and clean disable/restore. These states cannot be reliably forced with search terms.
- Expanded native video controls and iframe playback require manual browser checks as well as the native-media regression tests.
- Phase 1 keeps dedicated routes and RTL native. Localized module extraction remains deferred; English heading recognition is not international coverage.
- Generic rich-answer wrappers no longer authorize extraction. Check that native weather, maps, shopping, forums and unknown task controls stay in place. Related searches default to a separate edge widget; explicitly test the optional no-AI right-column setting with and without existing context cards.

## November 3 implementation update

Related searches now have an automated edge-widget mode for the two related-search candidate queries. The live configuration needs no local fixture server, so it avoids collisions on port 4173. A fresh opt-in solar test reached Chromium startup and failed there with SIGABRT before visiting Google; no candidate status was promoted to observed or verified. The native Google URLs for cats, ties and standing desks were also inaccessible through the web tool.

## Tools-row presentation update

Questions, Videos and Related searches now appear as plain options at the right end of the native Tools row, beside Any time. Their native modules open in dropdown panels below the controls. Existing `edge-*` mode identifiers are retained internally; they now test this top-row presentation. Confirm all controls align with Tools, dropdowns open below their own button, and no controls remain in the left whitespace. On crowded rows the added options scroll horizontally within the spare space; if there is not enough room for a readable control, native presentation is retained.

## Tie-query boundary regression

The reported query is now covered by deterministic mixed-wrapper, caption false-positive, unavailable/empty AI, occupied-toolbar and native-fallback tests. A rendered fixture tests AI present, absent and unavailable at 1657 × 996. These are constructed regression fixtures rather than captured live Google markup. The original Google result URL could not be retrieved by the web tool. No live candidate was promoted to verified.
