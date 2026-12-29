import type { AdapterProbeResult, SiteAdapter } from "../../shared/types";
import { TAITTIRIYA_BOOK_PATH, TAITTIRIYA_VERSE_PATH, VEDAPATH_ADAPTER_ID, VEDAPATH_ORIGIN } from "./site";
import { alignVerseWords, splitPadapatha, splitVerse, toDevanagari } from "./verse-words";

const STYLE = `
[data-altview-vedapath-source] { display: none !important; }
[data-altview-vedapath] .word-grid { display: flex; flex-wrap: wrap; justify-content: flex-start; gap: .6rem; }
[data-altview-vedapath] .word-card { flex: 0 1 10rem; min-width: 0; max-width: 100%; min-height: 0; padding: .75rem .8rem; cursor: pointer; }
[data-altview-vedapath] .word-english { color: inherit; }
[data-altview-vedapath] .word-card:focus-visible { outline: 2px solid currentColor; outline-offset: 3px; }
[data-altview-vedapath] .altview-verse-line { flex: 0 0 100%; min-width: 0; padding-top: 1.15rem; }
[data-altview-vedapath] .altview-verse-line:not(:first-child) { margin-top: .7rem; border-top: 1px solid color-mix(in srgb, currentColor 18%, transparent); }
[data-altview-vedapath] .altview-verse-line:first-child { padding-top: .25rem; }
[data-altview-vedapath] .altview-verse-line p { margin: 0; text-align: start; overflow-wrap: anywhere; }
[data-altview-vedapath] .altview-verse-line .devanagari-text { font-size: clamp(1.4rem, 4vw, 1.95rem); line-height: 1.65; }
[data-altview-vedapath] .altview-verse-split { font-size: .95rem; line-height: 1.65; }
`;

interface VerseLine {
  text: string;
  words: string[];
  cards: HTMLElement[];
}

interface VerseLayout {
  sanskrit: HTMLElement;
  sanskritText: HTMLElement;
  sourceVerse: string;
  padapatha: HTMLElement | null;
  glossary: HTMLElement | null;
  grid: HTMLElement;
  translation: HTMLElement | null;
  sandhi: HTMLElement | null;
  host: HTMLElement;
  lines: VerseLine[];
}

function readLayout(doc: Document): VerseLayout | null {
  if (doc.location?.origin === VEDAPATH_ORIGIN && !TAITTIRIYA_VERSE_PATH.test(doc.location.pathname)) return null;
  const sections = doc.querySelectorAll<HTMLElement>('[data-verse-section="sanskrit"]');
  const sanskrit = sections.length === 1 ? sections[0] : null;
  const parent = sanskrit?.parentElement;
  const sanskritText = sanskrit?.querySelector<HTMLElement>(".devanagari-text");
  if (!sanskrit || !parent || !sanskritText) return null;
  const section = (name: string) => parent.querySelector<HTMLElement>(`:scope > [data-verse-section="${name}"]`);
  const padapatha = section("padapatha");
  const glossary = section("word_by_word");
  const translation = section("translation");
  const sandhi = section("sandhi_notes");
  const cardGrid = glossary?.querySelector<HTMLElement>(".word-grid");
  const sourceVerse = sanskritText.textContent ?? "";
  const originalLines = splitVerse(sourceVerse);
  const notes = sandhi ? [...sandhi.querySelectorAll("li")].map((note) => note.textContent ?? "") : [];
  const padWords = splitPadapatha(padapatha?.querySelector(".upanishad-padapatha")?.textContent ?? "");
  const cards = cardGrid ? [...cardGrid.querySelectorAll<HTMLElement>(":scope > .word-card")] : [];
  const terms = cards.map((card) => card.querySelector(".word-sanskrit")?.textContent?.trim() ?? "");
  const wordBoundaries = alignVerseWords(originalLines, padWords, notes);
  const cardBoundaries = alignVerseWords(originalLines, terms, notes);
  const boundaries = wordBoundaries ?? cardBoundaries;
  if (!boundaries) return null;

  const words = wordBoundaries ? padWords : terms;
  const lines = originalLines.map((text, index) => ({
    text,
    words: words.slice(boundaries[index - 1] ?? 0, boundaries[index]),
    cards: cardBoundaries ? cards.slice(cardBoundaries[index - 1] ?? 0, cardBoundaries[index]) : [],
  }));
  const host = cardBoundaries && glossary ? glossary : sanskrit;
  const grid = (cardBoundaries && cardGrid) || doc.createElement("div");
  return { sanskrit, sanskritText, sourceVerse, padapatha: wordBoundaries ? padapatha : null,
    glossary: cardBoundaries ? glossary : null, grid, translation, sandhi, host, lines };
}

function useDevanagariTerm(element: HTMLElement): (() => void) | null {
  const edits = [...element.childNodes].flatMap((node) => {
    if (node.nodeType !== Node.TEXT_NODE) return [];
    const text = node as Text;
    const original = text.data;
    const replacement = toDevanagari(original);
    return original === replacement ? [] : [{ text, original, replacement }];
  });
  if (!edits.length) return null;
  const lang = element.getAttribute("lang");
  for (const { text, replacement } of edits) text.data = replacement;
  element.lang = "sa";
  return () => {
    for (const { text, original, replacement } of edits) {
      if (text.data === replacement) text.data = original;
    }
    if (lang === null) element.removeAttribute("lang");
    else element.setAttribute("lang", lang);
  };
}

export class VedapathVerseAdapter implements SiteAdapter {
  readonly id = VEDAPATH_ADAPTER_ID;
  readonly version = 1;
  private applied: VerseLayout | null = null;
  private undo: Array<() => void> = [];
  private invalidate: (() => void) | null = null;
  private cancelReadinessWait: (() => void) | null = null;
  private readyDocument: Document | null = null;

  setInvalidationHandler(handler: (() => void) | null): void {
    this.invalidate = handler;
  }

  private canReadPage(doc: Document): boolean {
    const win = doc.defaultView;
    if (!this.invalidate || !win || this.readyDocument === doc) return true;
    if (this.cancelReadinessWait) return false;

    // VedaPath renders these sections on the server. Give its client scripts a
    // chance to hydrate the original nodes before inserting or reordering them.
    let idle: number | undefined;
    let fallbackTimer: number | undefined;
    const finishReady = () => {
      this.readyDocument = doc;
      this.cancelReadinessWait = null;
      this.invalidate?.();
    };
    const afterLoad = () => {
      if (typeof win.requestIdleCallback === "function") {
        idle = win.requestIdleCallback(finishReady, { timeout: 1000 });
      } else {
        fallbackTimer = win.setTimeout(finishReady, 0);
      }
    };
    this.cancelReadinessWait = () => {
      win.removeEventListener("load", afterLoad);
      if (idle !== undefined && typeof win.cancelIdleCallback === "function") win.cancelIdleCallback(idle);
      if (fallbackTimer !== undefined) win.clearTimeout(fallbackTimer);
    };
    if (doc.readyState === "complete") afterLoad();
    else win.addEventListener("load", afterLoad, { once: true });
    return false;
  }

  matches(url: URL): boolean {
    return url.origin === VEDAPATH_ORIGIN && TAITTIRIYA_BOOK_PATH.test(url.pathname);
  }

  probe(doc: Document): AdapterProbeResult {
    if (this.applied) {
      const { host, grid, lines, sanskritText, sourceVerse } = this.applied;
      const cards = [...grid.querySelectorAll(":scope > .word-card")];
      const originalCards = lines.flatMap((line) => line.cards);
      if (!host.isConnected || !host.contains(grid) || !sanskritText.isConnected || sanskritText.textContent !== sourceVerse ||
          cards.length !== originalCards.length ||
          originalCards.some((card, index) => card !== cards[index])) {
        return { status: "ineligible", reason: "target-invalidated" };
      }
      return { status: "eligible", reason: "transformed", target: host };
    }
    const layout = this.canReadPage(doc) ? readLayout(doc) : null;
    return layout ? { status: "eligible", reason: "transformed", target: layout.host } :
      { status: "ineligible", reason: "target-missing" };
  }

  apply(doc: Document, probe: AdapterProbeResult): boolean {
    if (this.applied || probe.status !== "eligible") return false;
    const layout = readLayout(doc);
    if (!layout || layout.host !== probe.target) return false;
    const { sanskrit, sanskritText, padapatha, glossary, grid, translation, sandhi, host, lines } = layout;
    try {
      const style = doc.createElement("style");
      style.textContent = STYLE;
      doc.head.append(style);
      this.undo.push(() => style.remove());

      const label = glossary?.querySelector(".section-label");
      if (label) {
        const originalLabel = label.textContent;
        label.textContent = sanskrit.querySelector(".section-label")?.textContent ?? "Sanskrit (Devanagari)";
        this.undo.push(() => { label.textContent = originalLabel; });
      }
      if (!glossary) {
        grid.className = "word-grid";
        sanskrit.append(grid);
        this.undo.push(() => grid.remove());
      }

      for (const block of [glossary ? sanskrit : sanskritText, padapatha, host]) {
        if (!block) continue;
        const attribute = block === host ? "data-altview-vedapath" : "data-altview-vedapath-source";
        block.setAttribute(attribute, "");
        this.undo.push(() => block.removeAttribute(attribute));
      }

      for (const line of lines) {
        const heading = doc.createElement("div");
        heading.className = "altview-verse-line";
        const original = doc.createElement("p");
        original.className = "devanagari-text";
        original.lang = "sa";
        original.translate = false;
        original.textContent = line.text;
        const split = doc.createElement("p");
        split.className = "altview-verse-split";
        split.lang = "sa";
        split.translate = false;
        split.textContent = `${line.words.map(toDevanagari).join(" । ")} ।`;
        heading.append(original, split);
        grid.insertBefore(heading, line.cards[0] ?? null);
        this.undo.push(() => heading.remove());

        for (const card of line.cards) {
          for (const term of card.querySelectorAll<HTMLElement>(".word-sanskrit, .tooltip-sanskrit")) {
            const restore = useDevanagariTerm(term);
            if (restore) this.undo.push(restore);
          }
          const originalRole = card.getAttribute("role");
          const originalTabindex = card.getAttribute("tabindex");
          const onKeydown = (event: KeyboardEvent) => {
            if (event.target !== card || (event.key !== "Enter" && event.key !== " ")) return;
            event.preventDefault();
            card.click();
          };
          card.setAttribute("role", "button");
          card.tabIndex = 0;
          card.addEventListener("keydown", onKeydown);
          this.undo.push(() => {
            card.removeEventListener("keydown", onKeydown);
            for (const [name, value] of [["role", originalRole], ["tabindex", originalTabindex]] as const) {
              if (value === null) card.removeAttribute(name);
              else card.setAttribute(name, value);
            }
          });
        }
      }

      // Reorder sections within their existing DOM parent. Glossary cards and
      // the translation picker retain their original nodes and event handlers.
      const reordered = [glossary, translation, sandhi].filter((block): block is HTMLElement => block !== null);
      for (const block of reordered) {
        const marker = doc.createComment("AltView VedaPath section");
        block.before(marker);
        this.undo.push(() => {
          if (marker.parentNode && marker.parentNode === block.parentNode) marker.before(block);
          marker.remove();
        });
      }
      sanskrit.after(...reordered);
      this.applied = layout;
      return true;
    } catch {
      this.restore();
      return false;
    }
  }

  restore(): void {
    this.cancelReadinessWait?.();
    this.cancelReadinessWait = null;
    for (const undo of this.undo.reverse()) undo();
    this.undo = [];
    this.applied = null;
  }

  isTransformed(): boolean {
    return this.applied !== null;
  }
}
