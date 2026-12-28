import type { ClickedResult, SerpResult } from "../shared/local-ai-protocol";

const MAX_SNIPPET_CHARS = 280;
const MAX_TITLE_CHARS = 140;
const MAX_PAA_QUESTIONS = 4;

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

function extractSnippetForBlock(block: HTMLElement, titleEl: Element): string {
  // Prefer Google's common organic snippet containers
  const preferred = block.querySelector<HTMLElement>(
    '.VwiC3b, [data-sncf], .lEBKkf, .IsZvec, [style*="-webkit-line-clamp"]',
  );
  if (preferred && !preferred.contains(titleEl)) {
    const text = cleanText(preferred.textContent, MAX_SNIPPET_CHARS);
    if (text.length >= 20) return text;
  }

  // Fallback: collect text excluding the title heading and cite/URL line
  const parts: string[] = [];
  for (const child of Array.from(block.querySelectorAll("span, div"))) {
    if (child.children.length > 0) continue;
    if (titleEl.contains(child) || child.closest("h3, cite, script, style")) continue;
    const text = (child.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text.length >= 25) parts.push(text);
  }
  return cleanText(parts.join(" "), MAX_SNIPPET_CHARS);
}

export function extractSerpEvidence(
  doc: Document,
  maxResults = 8,
): { serpResults: SerpResult[]; paaQuestions: string[] } {
  const root = doc.getElementById("rso") ?? doc.getElementById("search") ?? doc.body;
  const serpResults: SerpResult[] = [];
  const seenUrls = new Set<string>();

  if (root) {
    const headings = Array.from(root.querySelectorAll<HTMLElement>("h3"));
    for (const h3 of headings) {
      if (serpResults.length >= maxResults) break;
      if (isSponsoredContainer(h3)) continue;
      if (h3.closest("[data-altview-local-ai], #myspace-google-side")) continue;

      const anchor = h3.closest<HTMLAnchorElement>("a[href]") ?? h3.querySelector<HTMLAnchorElement>("a[href]");
      if (!anchor) continue;
      const parsed = parseHttpUrl(anchor.href);
      if (!parsed) continue;
      if (/^(www\.)?google\./i.test(parsed.hostname) && parsed.pathname.startsWith("/search")) continue;

      const canonicalUrl = parsed.href;
      if (seenUrls.has(canonicalUrl)) continue;
      seenUrls.add(canonicalUrl);

      const title = cleanText(h3.textContent, MAX_TITLE_CHARS);
      if (!title) continue;

      const block =
        h3.closest<HTMLElement>(".MjjYud, .g, [data-hveid]") ?? h3.parentElement ?? root;
      const snippet = extractSnippetForBlock(block, h3);

      serpResults.push({
        index: serpResults.length + 1,
        title,
        url: canonicalUrl,
        domain: parsed.hostname.replace(/^www\./i, ""),
        snippet,
      });
    }
  }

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

export function findSerpElementByIndex(doc: Document, index: number): HTMLElement | null {
  const { serpResults } = extractSerpEvidence(doc, Math.max(8, index));
  const target = serpResults.find((r) => r.index === index);
  if (!target) return null;
  const root = doc.getElementById("rso") ?? doc.getElementById("search") ?? doc.body;
  if (!root) return null;
  for (const h3 of Array.from(root.querySelectorAll<HTMLElement>("h3"))) {
    if (isSponsoredContainer(h3)) continue;
    if (h3.closest("[data-altview-local-ai], #myspace-google-side")) continue;
    const anchor = h3.closest<HTMLAnchorElement>("a[href]") ?? h3.querySelector<HTMLAnchorElement>("a[href]");
    if (!anchor) continue;
    const parsed = parseHttpUrl(anchor.href);
    if (parsed?.href === target.url) {
      return h3.closest<HTMLElement>(".MjjYud, .g") ?? h3;
    }
  }
  return null;
}

export function attachResultClickTracker(
  doc: Document,
  _query: string,
  onClick: (click: ClickedResult) => void,
): () => void {
  const handler = (event: Event) => {
    const target = event.target as Element | null;
    if (!target) return;
    const anchor = target.closest<HTMLAnchorElement>("#search a[href], #rso a[href]");
    if (!anchor || isSponsoredContainer(anchor)) return;
    if (anchor.closest("[data-altview-local-ai]")) return;
    const parsed = parseHttpUrl(anchor.href);
    if (!parsed) return;
    if (/^(www\.)?google\./i.test(parsed.hostname) && parsed.pathname.startsWith("/search")) return;

    const heading = anchor.querySelector("h3") ?? anchor.closest(".MjjYud, .g")?.querySelector("h3");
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
