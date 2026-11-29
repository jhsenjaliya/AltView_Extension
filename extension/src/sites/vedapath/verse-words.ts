// VedaPath uses Devanagari and IAST interchangeably in the glossary and notes.
const CONSONANTS = new Map([..."कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसहळ"].map((letter, i) =>
  [letter, "k kh g gh ṅ c ch j jh ñ ṭ ṭh ḍ ḍh ṇ t th d dh n p ph b bh m y r l v ś ṣ s h ḷ".split(" ")[i]]));
const VOWELS = new Map([..."अआइईउऊऋॠऌॡएऐओऔ"].map((letter, i) =>
  [letter, "a ā i ī u ū ṛ ṝ ḷ ḹ e ai o au".split(" ")[i]]));
const VOWEL_SIGNS = new Map([..."ािीुूृॄॢॣेैोौ्"].map((letter, i) =>
  [letter, "ā i ī u ū ṛ ṝ ḷ ḹ e ai o au ".split(" ")[i]]));
const SIGNS = new Map([["ं", "ṃ"], ["ँ", "ṃ"], ["ꣳ", "ṃ"], ["ः", "ḥ"], ["ॐ", "oṃ"]]);
const DANDAS = /॥\s*[०-९0-9]+\s*॥|[।॥]/gu;
const IAST_CONSONANTS = new Map([...CONSONANTS].map(([deva, iast]) => [iast, deva]));
const IAST_VOWELS = new Map([...VOWELS].map(([deva, iast]) => [iast, deva]));
const IAST_VOWEL_SIGNS = new Map([...VOWEL_SIGNS].map(([deva, iast]) => [iast, deva]));
const IAST_SIGNS = new Map([["ṃ", "ं"], ["ṁ", "ं"], ["ḥ", "ः"]]);
const VIRAMA = "्";

function devanagariWord(word: string): string {
  const tokens = word.toLowerCase().match(/kh|gh|ch|jh|ṭh|ḍh|th|dh|ph|bh|ai|au|./gu) ?? [];
  let result = "";
  let consonantPending = false;
  for (const token of tokens) {
    const consonant = IAST_CONSONANTS.get(token);
    const vowel = IAST_VOWELS.get(token);
    const sign = IAST_SIGNS.get(token);
    if (vowel) {
      result += consonantPending ? IAST_VOWEL_SIGNS.get(token) ?? "" : vowel;
    } else if (consonant || sign) {
      result += (consonantPending ? VIRAMA : "") + (consonant ?? sign);
    } else {
      return word;
    }
    consonantPending = Boolean(consonant);
  }
  return result + (consonantPending ? VIRAMA : "");
}

export function toDevanagari(term: string): string {
  return term.normalize("NFC")
    .replace(/\p{Script=Latin}[\p{Script=Latin}\p{Mark}]*/gu, devanagariWord)
    .replace(/[’'](?=\p{Script=Devanagari})/gu, "ऽ");
}

function matchText(text: string): string {
  const letters = [...text.toLowerCase().normalize("NFC").replace(/[\u0300\u0301\u0951-\u0954\u1cd0-\u1cff\u200b-\u200d]/gu, "")];
  let result = "";
  for (let i = 0; i < letters.length; i++) {
    const letter = letters[i];
    const consonant = CONSONANTS.get(letter);
    if (consonant) {
      const vowel = VOWEL_SIGNS.get(letters[i + 1]);
      result += consonant + (vowel ?? "a");
      if (vowel !== undefined) i++;
    } else {
      result += VOWELS.get(letter) ?? SIGNS.get(letter) ?? letter;
    }
  }
  return result.replace(/ṁ/gu, "ṃ").replace(/[^\p{Script=Latin}]/gu, "");
}

export function splitVerse(text: string): string[] {
  const lines: string[] = [];
  let start = 0;
  for (const match of text.matchAll(DANDAS)) {
    const end = match.index + match[0].length;
    if (text.slice(start, match.index).trim() || !lines.length) lines.push(text.slice(start, end).trim());
    else lines[lines.length - 1] += text.slice(start, end);
    start = end;
  }
  const rest = text.slice(start).trim();
  if (rest) lines.push(rest);
  return lines;
}

export function splitPadapatha(text: string): string[] {
  return text.replace(DANDAS, " ").trim().split(/\s+/u).filter(Boolean);
}

function sandhiForms(notes: string[], words: string[]): Map<string, string> {
  const forms = new Map<string, string>();
  for (const note of notes) {
    const [joined, split] = note.split(/[=→]/u);
    if (!split) continue;
    const surface = matchText(joined);
    const terms = split.split(/[(:;—]/u)[0].trim().split(/\s*\+\s*|\s+/u).map(matchText).filter(Boolean);
    if (surface.length < 3 || terms.length < 2 ||
        !words.some((_, start) => terms.every((term, index) => words[start + index] === term))) continue;
    forms.set(surface, terms.join(""));
  }
  return forms;
}

// One edit-distance row scores every candidate word boundary for a single line.
function prefixDistances(line: string, words: string): number[] {
  let previous = Array.from({ length: words.length + 1 }, (_, i) => i);
  for (let i = 0; i < line.length; i++) {
    const current = [i + 1];
    for (let j = 0; j < words.length; j++) {
      current.push(Math.min(current[j] + 1, previous[j + 1] + 1, previous[j] + Number(line[i] !== words[j])));
    }
    previous = current;
  }
  return previous;
}

interface Boundary {
  cost: number;
  previous: number;
  ambiguous: boolean;
}

/** End indexes of the ordered word groups, with one nonempty group per line. */
export function alignVerseWords(lines: string[], terms: string[], notes: string[]): number[] | null {
  if (!lines.length || terms.length < lines.length || terms.length > 500) return null;
  const words = terms.map(matchText);
  const source = lines.map(matchText);
  if (words.some((word) => !word) || source.some((line) => !line)) return null;
  const joinedWords = words.join("");
  if (joinedWords.length > 4000 || source.join("").length > 4000) return null;

  const offsets = [0];
  for (const word of words) offsets.push(offsets[offsets.length - 1] + word.length);
  const forms = sandhiForms(notes, words);
  const formNames = [...forms.keys()].sort((a, b) => b.length - a.length);
  const sandhi = formNames.length ? new RegExp(formNames.join("|"), "gu") : null;
  const layers = [new Map<number, Boundary>([[0, { cost: 0, previous: 0, ambiguous: false }]])];
  for (const [index, line] of source.entries()) {
    const expanded = sandhi ? line.replace(sandhi, (form) => forms.get(form) ?? form) : line;
    const tolerance = Math.floor(line.length * 0.28);
    const endLimit = words.length - (source.length - index - 1);
    const next = new Map<number, Boundary>();
    for (const [start, prior] of layers[index]) {
      const candidate = joinedWords.slice(offsets[start], offsets[start] + Math.max(line.length, expanded.length) + tolerance);
      const plain = prefixDistances(line, candidate);
      const withSandhi = expanded === line ? plain : prefixDistances(expanded, candidate);
      for (let end = start + 1; end <= endLimit; end++) {
        const length = offsets[end] - offsets[start];
        if (length > candidate.length) break;
        if (index === source.length - 1 && end !== terms.length) continue;
        const cost = Math.min(plain[length], withSandhi[length]);
        if (cost > tolerance) continue;
        const total = prior.cost + cost;
        const best = next.get(end);
        if (!best || total < best.cost) next.set(end, { cost: total, previous: start, ambiguous: prior.ambiguous });
        else if (total === best.cost) best.ambiguous = true;
      }
    }
    if (!next.size) return null;
    layers.push(next);
  }

  let end = words.length;
  const last = layers.at(-1)?.get(end);
  if (!last || last.ambiguous) return null;
  const boundaries: number[] = [];
  for (let i = lines.length; i > 0; i--) {
    boundaries.unshift(end);
    end = layers[i].get(end)!.previous;
  }
  return boundaries;
}
