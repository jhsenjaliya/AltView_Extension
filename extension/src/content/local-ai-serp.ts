import { detectGoogleSearchTab, type GoogleSearchTab } from "../shared/google-search-tab";
import type { ClickedResult, SerpResult } from "../shared/local-ai-protocol";

const MAX_SNIPPET_CHARS = 280;
const MAX_TITLE_CHARS = 140;
const MAX_PAA_QUESTIONS = 4;

const RESULT_CARD_SELECTOR =
  ".MjjYud, .g, .SoaBEf, .sh-dgr__content, .sh-dlr__list-result, .i0X6df, .KZmu8e, .xcR77, [data-docid], [data-offer-id], [data-hveid]";

const HEADING_SELECTOR_BY_TAB: Record<GoogleSearchTab, string> = {
  all: "h3",
  news: 'h3, [role="heading"]',
  forums: 'h3, [role="heading"]',
  shopping: 'h3, h4, [role="heading"]',
};

function cleanText(text: string | null | undefined, maxLen: number): string {
  const normalized = (text ?? "").replace(/\s+/g, " ").trim();
  return normalized.length > maxLen ? `${normalized.slice(0, maxLen - 1).trimEnd()}…` : normalized;
}

function parseHttpUrl(rawHref: string): URL | null {
  try {
    const parsed = new URL(rawHref);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    // Unwrap Google redirect URLs (/url?q=...)
    if (/\.google\./i.test(parsed.hostname) && parsed.pathname === "/url") {
      const target = parsed.searchParams.get("q") ?? parsed.searchParams.get("url");
      if (target) return parseHttpUrl(target);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function isSponsoredContainer(el: Element): boolean {
  if (el.closest("#tads, #tadsb, #bottomads, [data-text-ad]")) return true;
  return false;
}

function extractLeafFragments(
  block: HTMLElement,
  titleEl: Element,
  minLen: number,
  skipSelector = "h3, h4, cite, script, style, button",
): string[] {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const child of Array.from(block.querySelectorAll("span, div, p"))) {
    if (child.children.length > 0) continue;
    if (titleEl.contains(child) || child.closest(skipSelector)) continue;
    const text = (child.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text.length < minLen || seen.has(text)) continue;
    seen.add(text);
    parts.push(text);
  }
  return parts;
}

function extractSnippetForBlock(block: HTMLElement, titleEl: Element, tab: GoogleSearchTab): string {
  if (tab === "shopping") {
    const preferred = block.querySelector<HTMLElement>(
      '.VwiC3b, [data-sncf], .lEBKkf, .IsZvec, [style*="-webkit-line-clamp"]',
    );
    const fragments = extractLeafFragments(block, titleEl, 2);
    if (preferred && !preferred.contains(titleEl)) {
      const prefText = cleanText(preferred.textContent, MAX_SNIPPET_CHARS);
      if (prefText.length >= 20 && !fragments.includes(prefText)) {
        fragments.push(prefText);
      }
    }
    return cleanText(fragments.join(" · "), MAX_SNIPPET_CHARS);
  }

  // Prefer Google's common organic & news snippet containers
  const preferred = block.querySelector<HTMLElement>(
    '.VwiC3b, [data-sncf], .lEBKkf, .IsZvec, .GI74Re, [style*="-webkit-line-clamp"]',
  );
  if (preferred && !preferred.contains(titleEl)) {
    const text = cleanText(preferred.textContent, MAX_SNIPPET_CHARS);
    if (text.length >= 20) {
      if (tab === "news") {
        const meta = extractNewsMeta(block, titleEl, text);
        return meta ? cleanText(`${meta} — ${text}`, MAX_SNIPPET_CHARS) : text;
      }
      return text;
    }
  }

  // Fallback: collect text excluding the title heading and cite/URL line
  const parts = extractLeafFragments(block, titleEl, tab === "all" ? 25 : 8);
  const joined = cleanText(parts.join(" "), MAX_SNIPPET_CHARS);
  if (tab === "news") {
    const meta = extractNewsMeta(block, titleEl, joined);
    if (meta && joined) return cleanText(`${meta} — ${joined}`, MAX_SNIPPET_CHARS);
    if (meta) return cleanText(meta, MAX_SNIPPET_CHARS);
  }
  return joined;
}

function extractNewsMeta(block: HTMLElement, titleEl: Element, bodyText: string): string {
  const parts: string[] = [];
  for (const el of Array.from(block.querySelectorAll<HTMLElement>(".NUnG9d, .MgUUmf, .CEMjEf, .OSrXXb"))) {
    if (titleEl.contains(el) || el.closest("h3, script, style")) continue;
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!text || text.length > 60 || bodyText.includes(text) || parts.includes(text)) continue;
    parts.push(text);
  }
  return parts.join(" · ");
}

function resolveAnchorForHeading(
  heading: HTMLElement,
  block: HTMLElement,
  tab: GoogleSearchTab,
): { anchor: HTMLAnchorElement; parsed: URL } | null {
  const directAnchor =
    heading.closest<HTMLAnchorElement>("a[href]") ?? heading.querySelector<HTMLAnchorElement>("a[href]");
  if (directAnchor) {
    const parsed = parseHttpUrl(directAnchor.href);
    if (parsed && !(/^(www\.)?google\./i.test(parsed.hostname) && parsed.pathname.startsWith("/search"))) {
      return { anchor: directAnchor, parsed };
    }
    return null;
  }

  if (tab === "shopping" && block !== heading) {
    for (const candidate of Array.from(block.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
      const parsed = parseHttpUrl(candidate.href);
      if (!parsed) continue;
      if (/^(www\.)?google\./i.test(parsed.hostname) && parsed.pathname.startsWith("/search")) continue;
      return { anchor: candidate, parsed };
    }
  }
  return null;
}

interface CollectedSerpEntry {
  result: SerpResult;
  element: HTMLElement;
}

function collectSerpEntries(
  doc: Document,
  maxResults = 8,
  tab?: GoogleSearchTab,
): CollectedSerpEntry[] {
  const activeTab = tab ?? detectGoogleSearchTab(doc) ?? "all";
  const root =
    doc.getElementById("rso") ??
    doc.getElementById("search") ??
    doc.getElementById("center_col") ??
    doc.body;
  const entries: CollectedSerpEntry[] = [];
  const seenUrls = new Set<string>();

  if (root) {
    const headings = Array.from(root.querySelectorAll<HTMLElement>(HEADING_SELECTOR_BY_TAB[activeTab]));
    for (const heading of headings) {
      if (entries.length >= maxResults) break;
      if (isSponsoredContainer(heading)) continue;
      if (heading.closest("[data-altview-local-ai], #myspace-google-side")) continue;
      if ((heading.tagName === "H1" || heading.tagName === "H2") && !heading.closest("a[href]")) continue;

      const block = heading.closest<HTMLElement>(RESULT_CARD_SELECTOR) ?? heading.parentElement ?? root;
      const resolved = resolveAnchorForHeading(heading, block, activeTab);
      if (!resolved) continue;

      const canonicalUrl = resolved.parsed.href;
      if (seenUrls.has(canonicalUrl)) continue;
      seenUrls.add(canonicalUrl);

      const title = cleanText(heading.textContent, MAX_TITLE_CHARS);
      if (!title) continue;

      const snippet = extractSnippetForBlock(block, heading, activeTab);
      entries.push({
        result: {
          index: entries.length + 1,
          title,
          url: canonicalUrl,
          domain: resolved.parsed.hostname.replace(/^www\./i, ""),
          snippet,
        },
        element: block !== root ? block : heading,
      });
    }
  }

  return entries;
}

export function extractSerpEvidence(
  doc: Document,
  maxResults = 8,
  tab?: GoogleSearchTab,
): { serpResults: SerpResult[]; paaQuestions: string[] } {
  const serpResults = collectSerpEntries(doc, maxResults, tab).map((entry) => entry.result);

  // Extract People Also Ask questions
  const paaQuestions: string[] = [];
  const seenQuestions = new Set<string>();
  const paaNodes = Array.from(
    doc.querySelectorAll<HTMLElement>(
      '[data-q], [jsname="yEVEwb"] [role="button"], .related-question-pair [role="button"]',
    ),
  );
  for (const node of paaNodes) {
    if (paaQuestions.length >= MAX_PAA_QUESTIONS) break;
    const raw = node.getAttribute("data-q") ?? node.textContent ?? "";
    const question = cleanText(raw, 140);
    if (!question || question.length < 8) continue;
    const key = question.toLowerCase();
    if (seenQuestions.has(key)) continue;
    seenQuestions.add(key);
    paaQuestions.push(question);
  }

  return { serpResults, paaQuestions };
}

export function findSerpElementByIndex(
  doc: Document,
  index: number,
  tab?: GoogleSearchTab,
): HTMLElement | null {
  const entries = collectSerpEntries(doc, Math.max(8, index), tab);
  return entries.find((entry) => entry.result.index === index)?.element ?? null;
}

export function attachResultClickTracker(
  doc: Document,
  _query: string,
  onClick: (click: ClickedResult) => void,
): () => void {
  const handler = (event: Event) => {
    const target = event.target as Element | null;
    if (!target) return;
    const anchor = target.closest<HTMLAnchorElement>("#search a[href], #rso a[href], #center_col a[href]");
    if (!anchor || isSponsoredContainer(anchor)) return;
    if (anchor.closest("[data-altview-local-ai], #myspace-google-side")) return;
    const parsed = parseHttpUrl(anchor.href);
    if (!parsed) return;
    if (/^(www\.)?google\./i.test(parsed.hostname) && parsed.pathname.startsWith("/search")) return;

    const heading =
      anchor.querySelector('h3, h4, [role="heading"]') ??
      anchor.closest(RESULT_CARD_SELECTOR)?.querySelector('h3, h4, [role="heading"]');
    const title = cleanText(heading?.textContent ?? anchor.textContent, MAX_TITLE_CHARS);
    if (!title) return;

    onClick({
      title,
      domain: parsed.hostname.replace(/^www\./i, ""),
      url: parsed.href,
    });
  };

  doc.addEventListener("click", handler, { capture: true });
  return () => doc.removeEventListener("click", handler, { capture: true });
}
