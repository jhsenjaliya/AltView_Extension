import { DETECT_HARD, DETECT_MATCH, similarity, type ElementFingerprint } from "../shared/fingerprint";
import { isExpected, type FailureKind, type ShapeState } from "../shared/heal-store";
import { editAnchors, type LayoutAnchor, type SavedLayout } from "../shared/layout-authoring";
import type { AppliesTo } from "../shared/layout-store";
import { captureFingerprint } from "./fingerprint-capture";
import { resolveAnchorDetailed } from "./layout-dom";

/**
 * What one anchored element looks like against the page right now. `match` and `soft` apply the view;
 * `hard` means the page changed too much for the view to be trusted; `absent` is a missing element the
 * shape does not normally have, which behaves as it always did (the edit is skipped).
 */
export type ElementHealth =
  | { id: string; state: "match" | "soft"; element: HTMLElement; current: ElementFingerprint }
  | { id: string; state: "hard"; failure: FailureKind }
  | { id: string; state: "absent" };

/**
 * `count` is the number of matches the anchor resolved to (0, 1, or 2 for two or more). An override, when
 * there is one, is compared instead of the as-saved fingerprint. A view with no fingerprint at all is never
 * judged: it applies when its element resolves, as before. Reads no layout.
 */
export function checkElement(
  id: string,
  element: HTMLElement | null,
  count: number,
  saved: ElementFingerprint | undefined,
  override: ElementFingerprint | undefined,
  expected: boolean,
): ElementHealth {
  if (!element) {
    if (!saved || !expected) return { id, state: "absent" };
    return { id, state: "hard", failure: count > 1 ? "ambiguous" : "missing" };
  }
  const current = captureFingerprint(element, false);
  const reference = override ?? saved;
  // Only an expected element is judged: one this shape does not normally have applies as it always did.
  if (!reference || !expected) return { id, state: "match", element, current };
  const score = similarity(reference, current, "detect");
  if (score >= DETECT_MATCH) return { id, state: "match", element, current };
  if (score >= DETECT_HARD) return { id, state: "soft", element, current };
  return { id, state: "hard", failure: "changed" };
}

function has<T>(record: Record<string, T>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/**
 * One entry per distinct anchor of the layout, in order of first appearance. `id` is the anchor signature
 * as saved, which keys the fingerprints, overrides, hits and rebinds. A rebind that points at another
 * anchor stands in for the original, and its fingerprint is what the page is then compared against.
 */
export function checkView(layout: SavedLayout, shape: ShapeState, appliesTo: AppliesTo): ElementHealth[] {
  const seen = new Set<string>();
  const out: ElementHealth[] = [];
  for (const edit of layout.edits) {
    for (const original of editAnchors(edit)) {
      const id = original.signature;
      if (seen.has(id)) continue;
      seen.add(id);
      const rebind = has(shape.rebinds, id) ? shape.rebinds[id] : undefined;
      const rebound = rebind && "signature" in rebind.target ? rebind : undefined;
      const target: LayoutAnchor = rebound ? rebound.target as LayoutAnchor : original;
      const saved = rebound ? rebound.fingerprint : layout.fingerprints && has(layout.fingerprints, id) ? layout.fingerprints[id] : undefined;
      const override = has(shape.overrides, id) ? shape.overrides[id] : undefined;
      const { element, count } = resolveAnchorDetailed(target);
      out.push(checkElement(id, element, count, saved, override, isExpected(shape, id, appliesTo)));
    }
  }
  return out;
}

export function viewBlocked(health: ElementHealth[]): boolean {
  return health.some((item) => item.state === "hard");
}
