import {
  classScore, DETECT_HARD, labelScore, REPAIR_ACCEPT, REPAIR_CLEAR, REPAIR_CLEAR_CLASSES, REPAIR_CLEAR_LABEL, REPAIR_CLEAR_LEAD,
  REPAIR_LEAD, similarity,
  type ElementFingerprint,
} from "../shared/fingerprint";
import { MAX_CALLS_PER_ATTEMPT } from "../shared/heal-store";
import { captureFingerprint } from "./fingerprint-capture";
import { isPageElement } from "./layout-dom";

/**
 * Picks among a few near-equal candidates: a 1-based number, "none", or "unavailable" when no chooser can run
 * (so nothing is spent). Never returns a selector or any markup: the extension builds the locator itself.
 */
export type Chooser = (saved: ElementFingerprint, candidates: ElementFingerprint[], signal: AbortSignal) =>
  Promise<number | "none" | "unavailable">;

export const MAX_CANDIDATES = 50;
export const MAX_TIE = 5;
// Elements looked at (visited, not just matched) under the landmark; keeps a huge page cheap.
const MAX_SCAN = 2_000;
// Candidates scored with shape and box (the layout reads); the rest are ranked by what needs no layout.
const MAX_SCORED = 10;

const FAMILIES: readonly (readonly string[])[] = [["div", "section", "article", "aside", "main"], ["ul", "ol"]];

function family(tag: string): readonly string[] {
  return FAMILIES.find((members) => members.includes(tag)) ?? [tag];
}

/** The landmark a fingerprint was inside, when exactly one such element is still on the page. */
function landmarkFor(saved: ElementFingerprint, doc: Document): Element | null {
  const landmark = saved.landmark;
  if (!landmark) return null;
  if (landmark.id) {
    const byId = doc.getElementById(landmark.id);
    return byId && byId.localName === landmark.tag ? byId : null;
  }
  const matches = Array.from(doc.getElementsByTagName(landmark.tag))
    .filter((node) => (node.getAttribute("role")?.trim() || null) === landmark.role);
  return matches.length === 1 ? matches[0] : null;
}

/**
 * Elements the saved one could have become: the same tag family, inside its landmark when that still exists
 * (the whole document otherwise), page elements only, at most MAX_CANDIDATES. `exclude` holds elements that
 * already belong to something else (the view's other anchors). Reads the page, never changes it; it looks at
 * the first MAX_SCAN elements only, and checks layout (`isPageElement`) only for the closest ones.
 */
export function candidatesFor(saved: ElementFingerprint, doc: Document, exclude?: ReadonlySet<Element>): HTMLElement[] {
  const scope = landmarkFor(saved, doc) ?? doc;
  const tags = new Set(family(saved.tag));
  const walker = doc.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT);
  const matches: HTMLElement[] = [];
  let visited = 0;
  for (let node = walker.nextNode(); node && visited < MAX_SCAN; node = walker.nextNode(), visited++) {
    if (tags.has((node as Element).localName) && node instanceof HTMLElement && !exclude?.has(node)) matches.push(node);
  }
  if (matches.length <= MAX_CANDIDATES) return matches.filter((node) => isPageElement(node));
  // Document order would cut off the real element on a big page, so keep the closest by what needs no layout.
  const ranked = matches.map((element, index) => ({ element, index, score: similarity(saved, captureFingerprint(element, false), "detect") }));
  ranked.sort((a, b) => b.score - a.score || a.index - b.index);
  const kept: { element: HTMLElement; index: number }[] = [];
  for (const entry of ranked) {
    if (kept.length >= MAX_CANDIDATES) break;
    if (isPageElement(entry.element)) kept.push(entry);
  }
  return kept.sort((a, b) => a.index - b.index).map(({ element }) => element);
}

interface Scored {
  element: HTMLElement;
  fingerprint: ElementFingerprint;
  score: number;
}

/**
 * The MAX_SCORED closest candidates by what needs no layout, then scored the full way (shape and box only when
 * the saved side has them), best first. Geometry is read for at most MAX_SCORED elements.
 */
function scoreCandidates(saved: ElementFingerprint, candidates: HTMLElement[]): Scored[] {
  const withGeometry = saved.shape !== undefined || saved.box !== undefined;
  const cheap = candidates.map((element, index) => {
    const fingerprint = captureFingerprint(element, false);
    return { element, index, fingerprint, detect: similarity(saved, fingerprint, "detect") };
  });
  cheap.sort((a, b) => b.detect - a.detect || a.index - b.index);
  const scored = cheap.slice(0, MAX_SCORED).map(({ element, index, fingerprint: plain }) => {
    const fingerprint = withGeometry ? captureFingerprint(element, true) : plain;
    return { element, index, fingerprint, score: similarity(saved, fingerprint, "repair") };
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored;
}

type Decision = { element: HTMLElement; fingerprint: ElementFingerprint } |
  { tie: HTMLElement[]; fingerprints: ElementFingerprint[] } | null;

function decide(saved: ElementFingerprint, candidates: HTMLElement[]): Decision {
  if (!candidates.length) return null;
  const scored = scoreCandidates(saved, candidates);
  const best = scored[0].score;
  const lead = best - (scored[1]?.score ?? 0);
  // The clear path needs the saved element's own words to match, or, when it had none, its classes.
  const resembles = saved.label !== ""
    ? labelScore(saved.label, scored[0].fingerprint.label) >= REPAIR_CLEAR_LABEL
    : classScore(saved.classes, scored[0].fingerprint.classes) >= REPAIR_CLEAR_CLASSES;
  const clear = best >= REPAIR_CLEAR && lead >= REPAIR_CLEAR_LEAD && resembles;
  if ((best >= REPAIR_ACCEPT && lead >= REPAIR_LEAD) || clear) {
    return { element: scored[0].element, fingerprint: scored[0].fingerprint };
  }
  // Anything under DETECT_HARD does not resemble the saved element enough even to be put to the model.
  if (best < DETECT_HARD) return null;
  const top = scored.filter(({ score }) => score >= DETECT_HARD).slice(0, MAX_TIE);
  return { tie: top.map(({ element }) => element), fingerprints: top.map(({ fingerprint }) => fingerprint) };
}

/**
 * The clear winner, else the candidates close enough to the saved element for the model to judge, else null:
 * - a winner: at least REPAIR_ACCEPT leading the runner-up by REPAIR_LEAD, or at least REPAIR_CLEAR leading it by
 *   REPAIR_CLEAR_LEAD (a lone candidate leads by its whole score) when its label matches the saved, non-empty
 *   one by at least REPAIR_CLEAR_LABEL, or, when the saved label is empty, its classes match the saved, non-empty
 *   ones by at least REPAIR_CLEAR_CLASSES;
 * - otherwise, when the best is at least DETECT_HARD, a tie of up to MAX_TIE candidates that all reach DETECT_HARD
 *   (it may be just one: the model can still answer "none");
 * - otherwise null.
 * Only the MAX_SCORED closest candidates by what needs no layout are scored, so a big candidate list costs little.
 */
export function ruleChoice(saved: ElementFingerprint, candidates: HTMLElement[]):
    { element: HTMLElement } | { tie: HTMLElement[] } | null {
  const choice = decide(saved, candidates);
  if (!choice) return null;
  return "element" in choice ? { element: choice.element } : { tie: choice.tie };
}

export interface RepairOptions {
  doc?: Document;
  /** Model calls still allowed given how many this attempt has made; checked before every call. */
  remaining?: (used: number) => number;
  /** Elements the view's other anchors still resolve to: never candidates. */
  taken?: ReadonlySet<Element>;
  /** Called for every model call made, so a failed attempt still reports what it spent. */
  onModelCall?: () => void;
}

/** Rejects as soon as `signal` aborts, so a chooser that never answers cannot hold the attempt open. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/** Gives the page's own work a turn between broken elements. */
function yieldToMain(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  return typeof scheduler?.yield === "function" ? scheduler.yield() : new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * One repair pass over the broken elements: rules first, `choose` only for a tie. All or nothing: it resolves
 * to null when any element cannot be matched to one element that `locate` can point at uniquely, when two
 * broken elements would take the same one, or when `signal` aborts. It only reads the page, and yields to it
 * between elements.
 */
export async function runRepairAttempt<T>(
  broken: { id: string; saved: ElementFingerprint }[],
  choose: Chooser,
  locate: (element: HTMLElement) => T | null,
  signal: AbortSignal,
  options: RepairOptions = {},
): Promise<{ rebinds: Record<string, { target: T; fingerprint: ElementFingerprint }>; modelCalls: number } | null> {
  const doc = options.doc ?? document;
  const remaining = options.remaining ?? ((used: number) => MAX_CALLS_PER_ATTEMPT - used);
  const rebinds: Record<string, { target: T; fingerprint: ElementFingerprint }> = {};
  const taken = new Set<Element>(options.taken);
  let modelCalls = 0;
  try {
    for (const [position, { id, saved }] of broken.entries()) {
      if (position > 0) await yieldToMain();
      if (signal.aborted) return null;
      const choice = decide(saved, candidatesFor(saved, doc, taken));
      if (!choice) return null;
      let chosen: HTMLElement;
      let fingerprint: ElementFingerprint;
      if ("element" in choice) ({ element: chosen, fingerprint } = choice);
      else {
        if (remaining(modelCalls) <= 0) return null;
        let answer: number | "none" | "unavailable" | "failed";
        try {
          answer = await untilAborted(Promise.resolve().then(() => choose(saved, choice.fingerprints, signal)), signal);
        } catch {
          answer = "failed";
        }
        // "unavailable" means no model ran, so it costs nothing; anything else may have.
        if (answer !== "unavailable") {
          modelCalls++;
          options.onModelCall?.();
        }
        if (signal.aborted) return null;
        if (typeof answer !== "number" || !Number.isInteger(answer) || answer < 1 || answer > choice.tie.length) return null;
        chosen = choice.tie[answer - 1];
        fingerprint = choice.fingerprints[answer - 1];
      }
      if (taken.has(chosen)) return null;
      const target = locate(chosen);
      if (target === null || target === undefined) return null;
      taken.add(chosen);
      // The stored fingerprint keeps geometry so a later repair of this element can use it.
      rebinds[id] = { target, fingerprint: fingerprint.shape ? fingerprint : captureFingerprint(chosen, true) };
    }
  } catch {
    return null;
  }
  return signal.aborted ? null : { rebinds, modelCalls };
}
