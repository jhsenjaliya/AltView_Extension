import type { AdapterProbeResult, SiteAdapter } from "../../shared/types";
import { UPANISHAD_BOOK_PATH, VEDAPATH_ADAPTER_ID, VEDAPATH_ORIGIN } from "./site";
import { toDevanagari } from "./verse-words";

const GRID = "#shlokas .upanishad-shlokas-grid";
const CARD = "a.upanishad-shloka-card[href]";
const STYLE = `
.altview-verse-glossary { display: block; margin-block: .85rem; }
.altview-verse-glossary-label { display: block; font-weight: 600; margin-block-end: .45rem; }
.altview-verse-glossary-list { display: flex; flex-wrap: wrap; gap: .4rem; }
.altview-verse-glossary-word { display: flex; flex-direction: column; gap: .12rem; max-width: 100%; padding: .4rem .65rem; border: 1px solid color-mix(in srgb, currentColor 25%, transparent); border-radius: .55rem; overflow-wrap: anywhere; }
.altview-verse-glossary-meaning { font-size: .85em; }
`;

interface Gloss {
  term: string;
  meaning: string;
  lang: string;
}

interface LinkedVerse {
  card: HTMLAnchorElement;
  sanskrit: HTMLElement;
  url: URL;
}

function getLinkedVerse(card: HTMLAnchorElement, page: Location): LinkedVerse | null {
  const sanskrit = card.querySelector<HTMLElement>(":scope > .shloka-card-sanskrit");
  const text = sanskrit?.textContent?.trim();
  if (!sanskrit || !text || /(?:…|\.{3})$/u.test(text)) return null;
  if (!card.querySelector(":scope > .shloka-card-translation")) return null;
  let url: URL;
  try { url = new URL(card.href); } catch { return null; }
  const bookPath = page.pathname.replace(/\/$/u, "") + "/";
  if (url.origin !== VEDAPATH_ORIGIN || !url.pathname.startsWith(bookPath) ||
      !/^\d+(?:\.\d+)*(?:\/\d+(?:\.\d+)*)*\/?$/u.test(url.pathname.slice(bookPath.length))) return null;
  url.search = "";
  url.hash = "";
  return { card, sanskrit, url };
}

async function fetchGlosses(doc: Document, url: URL, signal: AbortSignal): Promise<Gloss[]> {
  const response = await fetch(url.href, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    credentials: "same-origin",
    headers: { Accept: "text/html" },
    redirect: "error",
  });
  if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) return [];
  const html = await response.text();
  if (html.length > 2_000_000) return [];
  const template = doc.createElement("template");
  template.innerHTML = html;
  const cards = template.content.querySelectorAll('[data-verse-section="word_by_word"] .word-grid > .word-card');
  return [...cards].flatMap((card) => {
    const word = card.querySelector(".word-sanskrit");
    const term = word?.textContent?.trim();
    const meaning = card.querySelector(".word-english")?.textContent?.trim();
    return term && meaning ? [{ term, meaning, lang: word?.getAttribute("lang") === "sa-Latn" ? "sa-Latn" : "sa" }] : [];
  });
}

function renderGlosses(doc: Document, glosses: Gloss[]): HTMLElement {
  const panel = doc.createElement("div");
  panel.className = "altview-verse-glossary";
  const label = doc.createElement("span");
  label.className = "altview-verse-glossary-label";
  label.textContent = "Word by Word";
  const list = doc.createElement("div");
  list.className = "altview-verse-glossary-list";
  list.setAttribute("role", "list");
  for (const gloss of glosses) {
    const item = doc.createElement("span");
    item.className = "altview-verse-glossary-word";
    item.setAttribute("role", "listitem");
    const term = doc.createElement("strong");
    const devanagari = toDevanagari(gloss.term);
    term.lang = devanagari === gloss.term ? gloss.lang : "sa";
    term.translate = false;
    term.textContent = devanagari;
    const meaning = doc.createElement("span");
    meaning.className = "altview-verse-glossary-meaning";
    meaning.textContent = gloss.meaning;
    item.append(term, meaning);
    list.append(item);
  }
  panel.append(label, list);
  return panel;
}

export class VedapathBookAdapter implements SiteAdapter {
  readonly id = VEDAPATH_ADAPTER_ID;
  readonly version = 1;
  private grid: HTMLElement | null = null;
  private controller: AbortController | null = null;
  private observer: IntersectionObserver | null = null;
  private style: HTMLStyleElement | null = null;
  private seen = new WeakSet<HTMLAnchorElement>();
  private panels = new Set<HTMLElement>();
  private queue: LinkedVerse[] = [];
  private currentRequests = 0;

  matches(url: URL): boolean {
    return url.origin === VEDAPATH_ORIGIN && UPANISHAD_BOOK_PATH.test(url.pathname);
  }

  probe(doc: Document): AdapterProbeResult {
    const grid = doc.querySelector<HTMLElement>(GRID);
    if (this.grid && this.grid !== grid) return { status: "ineligible", reason: "target-invalidated" };
    return grid?.querySelector(CARD) ? { status: "eligible", reason: "transformed", target: grid } :
      { status: "ineligible", reason: "target-missing" };
  }

  apply(doc: Document, probe: AdapterProbeResult): boolean {
    if (this.grid || probe.status !== "eligible" || !probe.target || !doc.defaultView) return false;
    this.grid = probe.target;
    this.controller = new AbortController();
    this.style = doc.createElement("style");
    this.style.textContent = STYLE;
    doc.head.append(this.style);
    this.observer = new IntersectionObserver((entries, observer) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        const verse = getLinkedVerse(entry.target as HTMLAnchorElement, doc.location);
        if (verse) this.queue.push(verse);
      }
      this.drain(doc);
    });
    this.amend(doc);
    return true;
  }

  amend(doc: Document): void {
    for (const card of this.grid?.querySelectorAll<HTMLAnchorElement>(CARD) ?? []) {
      if (this.seen.has(card)) continue;
      this.seen.add(card);
      if (getLinkedVerse(card, doc.location)) this.observer?.observe(card);
    }
  }

  private drain(doc: Document): void {
    const signal = this.controller?.signal;
    if (!signal || signal.aborted) return;
    while (this.currentRequests < 2 && this.queue.length) {
      const verse = this.queue.shift()!;
      if (!this.grid?.contains(verse.card)) continue;
      this.currentRequests++;
      void fetchGlosses(doc, verse.url, signal).then((glosses) => {
        if (signal.aborted || !glosses.length || !this.grid?.contains(verse.card) ||
            !verse.card.contains(verse.sanskrit) || getLinkedVerse(verse.card, doc.location)?.url.href !== verse.url.href) return;
        const panel = renderGlosses(doc, glosses);
        verse.sanskrit.after(panel);
        this.panels.add(panel);
      }).catch(() => {
        // Leave the card intact when the linked page or its glossary is unavailable.
      }).finally(() => {
        if (signal.aborted) return;
        this.currentRequests--;
        this.drain(doc);
      });
    }
  }

  restore(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.controller?.abort();
    this.controller = null;
    for (const panel of this.panels) panel.remove();
    this.panels.clear();
    this.style?.remove();
    this.style = null;
    this.seen = new WeakSet();
    this.queue = [];
    this.currentRequests = 0;
    this.grid = null;
  }

  isTransformed(): boolean {
    return this.grid !== null;
  }
}
