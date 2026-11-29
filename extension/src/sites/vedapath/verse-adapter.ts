import type { AdapterProbeResult, SiteAdapter } from "../../shared/types";
import { VEDAPATH_ADAPTER_ID, VEDAPATH_ORIGIN, VEDAPATH_VERSE_PATH } from "./site";

// Padapatha uses a danda after every word and the four Sandhi Notes cover only
// selected joins. These boundaries were checked against this specific verse.
const LINE_BOUNDARIES = [
  ["यश्छन्दसा", "यः", "विश्वरूपः", 4],
  ["छन्दोभ्यो", "छन्दोभ्यः", "सम्बभूव", 4],
  ["स मेन्द्रो", "सः", "स्पृणोतु", 5],
  ["अमृतस्य", "अमृतस्य", "भूयासम्", 4],
  ["शरीरं", "शरीरम्", "विचर्षणम्", 3],
  ["जिह्वा", "जिह्वा", "मधुमत्तमा", 3],
  ["कर्णाभ्यां", "कर्णाभ्याम्", "भूरि-विश्रुवम्", 2],
  ["ब्रह्मणः", "ब्रह्मणः", "पिहितः", 5],
  ["श्रुतं", "श्रुतम्", "गोपाय", 3],
] as const;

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
  padapatha: HTMLElement;
  glossary: HTMLElement;
  grid: HTMLElement;
  translation: HTMLElement;
  sandhi: HTMLElement;
  lines: VerseLine[];
}

function normalize(word: string): string {
  return word.normalize("NFC").replace(/[\s\u200b-\u200d\u0951-\u0954\u1cd0-\u1cff-]/gu, "");
}

function readLayout(doc: Document): VerseLayout | null {
  const section = (name: string) => {
    const elements = doc.querySelectorAll<HTMLElement>(`[data-verse-section="${name}"]`);
    return elements.length === 1 ? elements[0] : null;
  };
  const sanskrit = section("sanskrit");
  const padapatha = section("padapatha");
  const glossary = section("word_by_word");
  const translation = section("translation");
  const sandhi = section("sandhi_notes");
  const grid = glossary?.querySelector<HTMLElement>(".word-grid");
  if (!sanskrit?.parentElement || !padapatha || !glossary || !grid || !translation || !sandhi ||
      [padapatha, glossary, translation, sandhi].some((element) => element.parentElement !== sanskrit.parentElement)) return null;

  const verse = sanskrit.querySelector(".devanagari-text")?.textContent?.trim() ?? "";
  const linePattern = /[^।॥]+(?:।|॥\s*[०-९]+\s*॥)/gu;
  const originalLines = [...verse.matchAll(linePattern)].map(([line]) => line.trim());
  const words = padapatha.querySelector(".upanishad-padapatha")?.textContent?.split("।").map((word) => word.trim()).filter(Boolean) ?? [];
  const cards = [...grid.querySelectorAll<HTMLElement>(":scope > .word-card")];
  if (originalLines.length !== LINE_BOUNDARIES.length || normalize(originalLines.join("")) !== normalize(verse) ||
      !originalLines.at(-1)?.endsWith("॥१॥") || words.length !== cards.length || cards.some((card, index) => {
        const term = card.querySelector(".word-sanskrit")?.textContent ?? "";
        return normalize(term) !== normalize(words[index]) || !card.querySelector(".word-tooltip");
      })) return null;

  const lines: VerseLine[] = [];
  let offset = 0;
  for (const [index, [start, firstWord, lastWord, count]] of LINE_BOUNDARIES.entries()) {
    const text = originalLines[index];
    const lineWords = words.slice(offset, offset + count);
    if (!text.startsWith(start) || normalize(lineWords[0] ?? "") !== normalize(firstWord) ||
        normalize(lineWords.at(-1) ?? "") !== normalize(lastWord)) return null;
    lines.push({ text, words: lineWords, cards: cards.slice(offset, offset + count) });
    offset += count;
  }
  if (offset !== words.length) return null;

  const notes = [...sandhi.querySelectorAll("li")];
  if (notes.length === 0 || notes.some((note) => {
    const [joined, split] = (note.textContent ?? "").split("=");
    if (!split) return true;
    const terms = split.split("(")[0].split("+").map(normalize);
    const stem = normalize(joined).replace(/्$/u, "");
    return !stem || !lines.some(({ text, words: lineWords }) => normalize(text).includes(stem) &&
      lineWords.some((_, start) => terms.every((term, index) => term === normalize(lineWords[start + index] ?? ""))));
  })) return null;

  return { sanskrit, padapatha, glossary, grid, translation, sandhi, lines };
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
    const afterLoad = () => {
      idle = win.requestIdleCallback(() => {
        this.readyDocument = doc;
        this.cancelReadinessWait = null;
        this.invalidate?.();
      }, { timeout: 1000 });
    };
    this.cancelReadinessWait = () => {
      win.removeEventListener("load", afterLoad);
      if (idle !== undefined) win.cancelIdleCallback(idle);
    };
    if (doc.readyState === "complete") afterLoad();
    else win.addEventListener("load", afterLoad, { once: true });
    return false;
  }

  matches(url: URL): boolean {
    return url.origin === VEDAPATH_ORIGIN && url.pathname.replace(/\/$/u, "") === VEDAPATH_VERSE_PATH;
  }

  probe(doc: Document): AdapterProbeResult {
    if (this.applied) {
      const { glossary, grid, lines } = this.applied;
      const cards = [...grid.querySelectorAll(":scope > .word-card")];
      const originalCards = lines.flatMap((line) => line.cards);
      if (!glossary.isConnected || !glossary.contains(grid) || cards.length !== originalCards.length ||
          originalCards.some((card, index) => card !== cards[index])) {
        return { status: "ineligible", reason: "target-invalidated" };
      }
      return { status: "eligible", reason: "transformed", target: glossary };
    }
    const layout = this.canReadPage(doc) ? readLayout(doc) : null;
    return layout ? { status: "eligible", reason: "transformed", target: layout.glossary } :
      { status: "ineligible", reason: "target-missing" };
  }

  apply(doc: Document, probe: AdapterProbeResult): boolean {
    if (this.applied || probe.status !== "eligible") return false;
    const layout = readLayout(doc);
    if (!layout || layout.glossary !== probe.target) return false;
    const { sanskrit, padapatha, glossary, grid, translation, sandhi, lines } = layout;
    try {
      const style = doc.createElement("style");
      style.textContent = STYLE;
      doc.head.append(style);
      this.undo.push(() => style.remove());

      const label = glossary.querySelector(".section-label");
      if (!label) throw new Error("VedaPath section label unavailable");
      const originalLabel = label.textContent;
      label.textContent = "Sanskrit (Devanagari)";
      this.undo.push(() => { label.textContent = originalLabel; });

      for (const block of [sanskrit, padapatha, glossary]) {
        const attribute = block === glossary ? "data-altview-vedapath" : "data-altview-vedapath-source";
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
        split.textContent = `${line.words.join(" । ")} ।`;
        heading.append(original, split);
        grid.insertBefore(heading, line.cards[0]);
        this.undo.push(() => heading.remove());

        for (const card of line.cards) {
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
      for (const block of [glossary, translation, sandhi]) {
        const marker = doc.createComment("AltView VedaPath section");
        block.before(marker);
        this.undo.push(() => {
          if (marker.parentNode && marker.parentNode === block.parentNode) marker.before(block);
          marker.remove();
        });
      }
      sanskrit.after(glossary, translation, sandhi);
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
