import { similarity, REPAIR_ACCEPT, REPAIR_LEAD, type ElementFingerprint } from "../shared/fingerprint";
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
// Elements looked at under the landmark before the field is narrowed to MAX_CANDIDATES; keeps a huge page cheap.
const MAX_SCAN = 2_000;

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
 * (the whole document otherwise), page elements only, at most MAX_CANDIDATES. Reads the page, never changes it.
 */
export function candidatesFor(saved: ElementFingerprint, doc: Document): HTMLElement[] {
  const scope = landmarkFor(saved, doc) ?? doc;
  const tags = new Set(family(saved.tag));
  const found: HTMLElement[] = [];
  let scanned = 0;
  for (const node of Array.from(scope.querySelectorAll("*"))) {
    if (!tags.has(node.localName)) continue;
    if (++scanned > MAX_SCAN) break;
    if (isPageElement(node)) found.push(node);
  }
  if (found.length <= MAX_CANDIDATES) return found;
  // Document order would cut off the real element on a big page, so keep the closest by what needs no layout.
  const ranked = found.map((element, index) => ({ element, index, score: similarity(saved, captureFingerprint(element, false), "detect") }));
  ranked.sort((a, b) => b.score - a.score || a.index - b.index);
  return ranked.slice(0, MAX_CANDIDATES).sort((a, b) => a.index - b.index).map(({ element }) => element);
}

/** Geometry is compared only when the saved side has it: a missing side would otherwise count as a miss. */
function currentFor(saved: ElementFingerprint, element: HTMLElement): ElementFingerprint {
  return captureFingerprint(element, saved.shape !== undefined || saved.box !== undefined);
}

/**
 * The one clear winner (at least REPAIR_ACCEPT, leading the runner-up by REPAIR_LEAD), else the best MAX_TIE
 * for a tie-break, or null when there is nothing to choose from.
 */
export function ruleChoice(saved: ElementFingerprint, candidates: HTMLElement[]):
    { element: HTMLElement } | { tie: HTMLElement[] } | null {
  if (!candidates.length) return null;
  const scored = candidates.map((element, index) => ({ element, index, score: similarity(saved, currentFor(saved, element), "repair") }));
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  const lead = scored[0].score - (scored[1]?.score ?? 0);
  if (scored[0].score >= REPAIR_ACCEPT && lead >= REPAIR_LEAD) return { element: scored[0].element };
  return { tie: scored.slice(0, MAX_TIE).map(({ element }) => element) };
}

export interface RepairOptions {
  doc?: Document;
  /** Model calls still allowed given how many this attempt has made; checked before every call. */
  remaining?: (used: number) => number;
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

/**
 * One repair pass over the broken elements: rules first, `choose` only for a tie. All or nothing: it resolves
 * to null when any element cannot be matched to one element that `locate` can point at uniquely, when two
 * broken elements would take the same one, or when `signal` aborts. It only reads the page.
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
  const taken = new Set<HTMLElement>();
  let modelCalls = 0;
  try {
    for (const { id, saved } of broken) {
      if (signal.aborted) return null;
      const choice = ruleChoice(saved, candidatesFor(saved, doc));
      if (!choice) return null;
      let chosen: HTMLElement | undefined;
      if ("element" in choice) chosen = choice.element;
      else {
        if (remaining(modelCalls) <= 0) return null;
        const fingerprints = choice.tie.map((element) => currentFor(saved, element));
        let answer: number | "none" | "unavailable" | "failed";
        try {
          answer = await untilAborted(Promise.resolve().then(() => choose(saved, fingerprints, signal)), signal);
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
      }
      if (taken.has(chosen)) return null;
      const target = locate(chosen);
      if (target === null || target === undefined) return null;
      taken.add(chosen);
      rebinds[id] = { target, fingerprint: captureFingerprint(chosen, true) };
    }
  } catch {
    return null;
  }
  return signal.aborted ? null : { rebinds, modelCalls };
}
