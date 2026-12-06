# Google desktop search whitespace and user experience

December 6, 2026

**Hypothesis.** On wide desktop screens, placing a relevant secondary module beside Google’s results can reduce scrolling and help users compare information. The effect should vary with the query, the module, and the width available. For a sponsored placement, the business question is how much revenue changes per eligible query while search quality holds up. A difference in whitespace percentages measures area.

## How much search happens on desktop?

| Evidence | What it measures |
| --- | --- |
| About **20–30% desktop and laptop**, by complement | The UK Competition and Markets Authority used data from the companies in its 2025 decision. It reports that mobile represented roughly 70–80% of Google queries in the UK at the end of 2024. People may search on both devices. [CMA, Appendix B, ¶¶ B.6–B.13](https://assets.publishing.service.gov.uk/media/68e8b2eb187483de54d76711/Appendix_B_-_market_outcomes.pdf#page=6) |
| **42.5% desktop** | Semrush’s October 2026 estimate of worldwide visits to google.com. One visit can contain several queries or none. This series covers the domain’s web visits. [Semrush’s October 2026 table](https://www.semrush.com/trending-websites/global/all) |
| **More than 5 trillion searches a year** | Google’s published global scale figure. The announcement gives no device split. [Google Ads & Commerce](https://blog.google/products/ads-commerce/new-ways-retailers-can-win-over-strategic-consumers/) |

The 30–40% premise is in the vicinity of the public figures, which cover different geographies and units. The UK query share is the stronger evidence for actual search volume by device in a defined market. A current worldwide desktop share of Google queries remains unverified.

## How much of a results page is empty?

Separate the space inside and between results from the large margin beside the results. Line breaks, spacing between snippets, and the gutter between panes help group information. A continuous side region can sometimes fit a distinct comparison, an overview, or a useful filter. Google already uses it for some Knowledge Panels, and the modules vary by query, country, language and device. [Google’s Knowledge Panels explanation](https://blog.google/products-and-platforms/products/search/about-knowledge-graph-and-knowledge-panels/), [Google Search visual elements](https://developers.google.com/search/docs/appearance/visual-elements-gallery)

A 15- or 16-inch screen diagonal does not determine browser geometry. Measure the browser viewport in CSS pixels, with a declared zoom, viewport height and width, and scroll position. For example, in a **1,440 × 900** viewport, assume a 160 px header and a **720 × 740** empty strip to the right of the results. That strip is **532,800 square CSS pixels**, or **50% of the results area below the header** and **41.1% of the full viewport**. This is illustrative. The automated live capture returned Google’s verification screen, and the public sources reviewed do not establish a current average empty share.

A baseline survey would sample familiar tasks such as opening a known site, a quick factual lookup, researching a topic, comparing products, and finding a local business. Use several viewport widths, note search modules present at the initial fold, and count the largest contiguous side region that can fit a defined module and its gutter. Report the median and distribution for each query type and width. A population average also needs query and viewport weights. A 2025 study’s archive of 2,776 Google shopping-search trials offers screenshots and element bounds for inspecting placement at 1,280 px. Its sample is suited to transactional examples. [Latifzadeh et al., SIGIR 2025, §§3–5](https://arxiv.org/html/2507.08003v1)

## Is there an optimal whitespace percentage?

The evidence reviewed supports specific spacing and density choices for specific tasks. It supplies no universal percentage for a screen or search results page.

- **There is a 50% heuristic, and its scope matters.** Harrington et al. used about 50% whitespace as one term in an automated document-aesthetics score. In 2012, Coursaris and Kripintris tested 25%, 50%, and 75% versions of a mock travel site, with 90 participants in the analysis. The 75% version rated worse than the 25% and 50% versions on perceived efficiency, effectiveness and satisfaction. The experiment detected no difference between 25% and 50% on those measures. The versions also changed the sizes of text, controls, and images and removed some content. [Harrington et al., §8](https://static.aminer.org/pdf/PDF/000/159/707/aesthetic_measures_for_automated_document_layout.pdf#page=3), [Coursaris and Kripintris, methods and results](https://www.coursaris.com/wp-content/uploads/IJEBR_WebAesthetics_2012_Coursaris_Kripintiris.pdf)
- **Readability has several dimensions.** Chaparro et al. found that margins helped comprehension and satisfaction in an online passage-reading experiment, while participants read more slowly. WCAG 2.2 addresses narrower issues directly. Its Level AAA visual presentation criterion calls for a way to limit lines in blocks of text to 80 characters or glyphs, or 40 for CJK. Its Level AA text spacing criterion protects content and functionality when users override spacing. [Chaparro et al.](https://portfolio.erau.edu/en/publications/reading-online-text-a-comparison-of-four-white-space-layouts/), [W3C visual presentation](https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation.html), [W3C text spacing](https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html)
- **Relevance determines whether a second region earns attention.** Nielsen Norman Group analyzed 471 queries from its usability studies. When features such as featured snippets appeared, they received looks in 74% of cases. One desktop example shows a shopper looking at prices in the right rail early. This was gaze, which does not establish that the placement helped the user finish. In a separate study, 41 people completed 12 search tasks across list and grid interfaces. Layout and task complexity both influenced behavior. [Nielsen Norman Group’s findings](https://www.nngroup.com/articles/pinball-pattern-search-behavior/), [Roy, Maxwell and Hauff, SIGIR 2022](https://arxiv.org/abs/2207.13117)

In an eye-tracking study of complex results pages, participants who examined the right rail also spent longer examining results and reported lower satisfaction. This comparison reflects which participants looked at the rail, and it does not establish that placing a relevant module there made them less satisfied. [Shao et al., right-rail study](https://doi.org/10.1007/s43674-021-00028-2)

The SaaS analogy is strongest for tasks that benefit from simultaneous access. In a dashboard, persistent navigation tells users where they are, and a second pane can keep controls or details visible during repeated work. On a search page, a person heading to a known site may need only the first useful link. Someone comparing chairs may benefit from seeing product criteria, sources, and regular results in the same view. The same viewport can serve both tasks with different amounts of content.

## Could the difference be worth billions?

Alphabet reported **$63.35 billion** in **Google Search & other** revenue for Q3 2026. The category also includes other Google properties such as Maps, Gmail, and Play. Alphabet tracks paid clicks and cost per click for this category and the filing supplies no revenue subtotal for desktop results or for an empty rail. The filing gives the business scale. To estimate the value of a change, use the total incremental revenue from all placements in the experiment. [Alphabet’s Q3 2026 filing](https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm)

There are two useful precedents. Google said it removed right-side search ads in 2016 to improve the experience and make layouts more consistent across devices. Separately, Google researchers reported that a historical mobile experiment with more ads lifted short-term revenue per thousand queries while its modeled long-term lift approached zero. Other mobile changes reduced ad load by about half and improved user experience metrics. These results speak to the placements tested and show why relevance, competition with existing ads, and repeat behavior belong in the economics. [Google’s 2016 announcement](https://adwords.googleblog.com/2016/07/?amp=1&m=0), [Google’s KDD study, §§3.2 and 5](https://research.google.com/pubs/archive/43887.pdf)

The UK regulator reports that the share of searches showing at least one ad generally declined over 2010–2024 while Google’s real revenue per search rose over the period. This is a historical observation across multiple changes. A new ad is also subject to Google’s auction and Ad Rank thresholds, including relevance, expected click-through and the context of the query. [CMA, ¶¶ B.36–B.41](https://assets.publishing.service.gov.uk/media/68e8b2eb187483de54d76711/Appendix_B_-_market_outcomes.pdf#page=23), [Google Ads Help on Ad Rank](https://support.google.com/google-ads/answer/1722087?hl=en)

For a fixed volume of eligible searches, the first-pass calculation is:

> **Annual incremental revenue = annual eligible desktop queries × measured change in revenue per 1,000 eligible queries ÷ 1,000.**

| Hypothetical eligible desktop queries per year | Measured revenue lift needed for $1 billion a year |
| ---: | ---: |
| 50 billion | $20 per 1,000 queries |
| 100 billion | $10 per 1,000 queries |
| 250 billion | $4 per 1,000 queries |

These scenarios illustrate the lift required for $1 billion of additional revenue at different hypothetical levels of eligible traffic. For example, if 100 billion searches were eligible, the design would need to generate an extra cent per eligible search across the page. Include displaced clicks and pricing changes in the experiment. If repeat use changes, account for the volume effect as well. Profit requires accounting for costs.

## What would test the idea?

For AltView, compare the existing results page with a side-by-side layout that preserves the ranking, text width, and ad load. Test the same search content in both layouts to isolate placement. One plausible hypothesis is that putting the overview and source links beside regular results helps users verify a claim or compare options faster on wide screens. Include simple searches to see whether the same pane adds distraction.

Measure task completion and time to a correct answer first. Also record scroll distance, source verification, perceived clutter, keyboard navigation, and preference. Clicks alone can miss successful searches when the user gets the answer directly on the page. [Chuklin and de Rijke on clicks, attention and satisfaction](https://research.google/pubs/incorporating-clicks-attention-and-satisfaction-into-a-search-engine-result-page-evaluation-model/)

For the monetization question, test a specific sponsored placement separately. Randomize persistently across users in eligible query and viewport groups. Measure total revenue per 1,000 eligible queries, advertiser conversions, search task success, organic clicks, and repeat use against the control. A revenue gain counts as sustainable evidence when it persists and the search experience and advertiser outcomes meet the experiment’s preset criteria. Google describes using controlled live traffic experiments for Search changes. [Google’s Search testing process](https://www.google.com/search/howsearchworks/how-search-works/rigorous-testing/)
