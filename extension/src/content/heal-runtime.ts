import type { ElementFingerprint } from "../shared/fingerprint";
import {
  confirmRebinds, emptyShape, failAttempt, healKey, readHealState, recordHit, settle, withoutView,
  type HealState, type ShapeState,
} from "../shared/heal-store";
import { editAnchors, type LayoutAnchor, type LayoutEdit, type SavedLayout } from "../shared/layout-authoring";
import { readLayoutRecord, type AppliesTo, type LayoutEntry } from "../shared/layout-store";
import { checkView, viewBlocked, type ElementHealth } from "./drift";
import { captureLayoutFingerprints } from "./fingerprint-capture";

/** A view is judged no earlier than this long after the page loaded, so lazily loaded elements have arrived. */
export const IDLE_MIN_DELAY_MS = 2_000;
export const IDLE_TIMEOUT_MS = 5_000;

/** An element the view needs that the page no longer provides, with what it looked like when the view last matched. */
export interface BrokenElement {
  id: string;
  saved: ElementFingerprint;
}

/**
 * `apply`: the view may be shown. `skip`: an expected element is gone or changed; the site's own layout stays.
 * `aborted`: the runtime was aborted (or has no site loaded); nothing was judged, so nothing should change.
 */
export type IdleVerdict = "apply" | "skip" | "aborted";

const ANCHOR_FIELDS = ["target", "source", "peer", "container"] as const;

/** The edit with rebound anchors swapped in (by the signature they were saved with); the original is untouched. */
export function substituteAnchors(edit: LayoutEdit, anchors: ReadonlyMap<string, LayoutAnchor>): LayoutEdit {
  if (!anchors.size) return edit;
  const copy: Record<string, unknown> = { ...edit };
  let changed = false;
  for (const field of ANCHOR_FIELDS) {
    const value = copy[field] as LayoutAnchor | null | undefined;
    const replacement = value ? anchors.get(value.signature) : undefined;
    if (replacement) {
      copy[field] = replacement;
      changed = true;
    }
  }
  return changed ? copy as unknown as LayoutEdit : edit;
}

/**
 * Signatures of the anchors whose every edit applied: an anchor used by two edits counts only when both
 * applied, so a rebind is never confirmed by a half-working view.
 */
export function appliedAnchorIds(layout: SavedLayout, applied: ReadonlySet<LayoutEdit>): Set<string> {
  const ok = new Set<string>();
  const failed = new Set<string>();
  for (const edit of layout.edits) {
    for (const { signature } of editAnchors(edit)) (applied.has(edit) ? ok : failed).add(signature);
  }
  for (const signature of failed) ok.delete(signature);
  return ok;
}

function has<T>(record: Record<string, T>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/** What a broken element is compared against: the same reference `checkView` used. */
function referenceFor(layout: SavedLayout, shape: ShapeState, id: string): ElementFingerprint | undefined {
  if (has(shape.overrides, id)) return shape.overrides[id];
  const rebind = has(shape.rebinds, id) ? shape.rebinds[id] : undefined;
  if (rebind && "signature" in rebind.target) return rebind.fingerprint;
  return layout.fingerprints && has(layout.fingerprints, id) ? layout.fingerprints[id] : undefined;
}

/**
 * Connects saved views to drift detection on the page. It remembers nothing a storage re-read could not
 * replace: every write re-reads `altview_heal:<domain>` and merges only the shape being changed, so two
 * tabs of one site never overwrite each other. Writes are serialised within a tab.
 */
export class HealRuntime {
  /** Called at the idle check when a view is hard-blocked, after the failure is stored. Repair attaches here. */
  onHardDrift?: (key: string, broken: BrokenElement[]) => void;

  private domain: string | null = null;
  private state: HealState = { version: 1, shapes: {} };
  private readonly health = new Map<string, ElementHealth[]>();
  private readonly backfilled = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();
  private epoch = 0;
  private loadedAt: number;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private idleCancel: (() => void) | null = null;
  private idleDone = false;

  constructor(
    private readonly storage: chrome.storage.LocalStorageArea,
    private readonly now: () => number,
    private readonly version: string,
  ) {
    this.loadedAt = now();
  }

  async load(domain: string): Promise<void> {
    this.domain = domain;
    try {
      const key = healKey(domain);
      this.state = readHealState((await this.storage.get(key))[key]);
    } catch {
      this.state = { version: 1, shapes: {} };
    }
  }

  /** The shape as of the last read, with an abandoned attempt settled. */
  shape(key: string): ShapeState {
    return settle(has(this.state.shapes, key) ? this.state.shapes[key] : emptyShape(), this.now(), this.version);
  }

  /**
   * Synchronous, called from applyView. Judges the view against the page right now but records nothing: an
   * element that arrives a few seconds late must not count as missing. `anchors` maps an original signature
   * to the anchor that replaces it (confirmed or pending rebinds).
   */
  beforeApply(key: string, layout: SavedLayout, appliesTo: AppliesTo): { apply: boolean; anchors: Map<string, LayoutAnchor> } {
    const shape = this.shape(key);
    const health = checkView(layout, shape, appliesTo);
    this.health.set(key, health);
    const anchors = new Map<string, LayoutAnchor>();
    for (const [id, rebind] of Object.entries(shape.rebinds)) {
      if ("signature" in rebind.target) anchors.set(id, rebind.target);
    }
    return { apply: !viewBlocked(health), anchors };
  }

  /**
   * Call once, after the idle check and any re-apply it asked for. `appliedSignatures` is what `appliedAnchorIds`
   * returns for the edits that applied on the page now (empty when the view was left off). Pending rebinds whose anchors all applied are confirmed;
   * otherwise they are dropped and the attempt fails. Soft-drifted elements of a fully applied anchor are stored
   * as this shape's override.
   */
  async afterApply(key: string, appliedSignatures: Set<string>): Promise<void> {
    const health = this.health.get(key) ?? [];
    await this.update(key, (shape) => {
      let next = shape;
      const pending = Object.entries(next.rebinds).filter(([, rebind]) => rebind.state === "pending").map(([id]) => id);
      if (pending.length) {
        if (pending.every((id) => appliedSignatures.has(id))) next = confirmRebinds(next);
        else {
          const rebinds = { ...next.rebinds };
          for (const id of pending) delete rebinds[id];
          next = failAttempt({ ...next, rebinds }, this.now(), this.version);
        }
      }
      for (const item of health) {
        if (item.state !== "soft" || !appliedSignatures.has(item.id)) continue;
        next = { ...next, overrides: { ...next.overrides, [item.id]: item.current } };
      }
      return next;
    });
  }

  /**
   * At idle (at least IDLE_MIN_DELAY_MS after load): judges the view against fresh stored state, records which
   * anchors resolved, and records hard drift. Returns whether the view may be shown, so the caller can re-run
   * the apply when an element arrived late (or take the view down when one changed late).
   */
  async idleCheck(key: string, layout: SavedLayout, appliesTo: AppliesTo): Promise<IdleVerdict> {
    let health: ElementHealth[] | null = null;
    let broken: BrokenElement[] = [];
    const written = await this.update(key, (shape) => {
      health = checkView(layout, shape, appliesTo);
      let next = shape;
      // A page view expects every anchor, so its load history is never read; skip the write.
      if (appliesTo !== "page") {
        for (const item of health) {
          const resolved = item.state === "match" || item.state === "soft" || (item.state === "hard" && item.failure === "changed");
          next = recordHit(next, item.id, resolved);
        }
      }
      const hard = health.filter((item): item is Extract<ElementHealth, { state: "hard" }> => item.state === "hard");
      if (hard.length) {
        next = { ...next, lastFailure: { kind: hard[0].failure, at: this.now() } };
        broken = hard.flatMap(({ id }) => {
          const saved = referenceFor(layout, shape, id);
          return saved ? [{ id, saved }] : [];
        });
      }
      return next;
    });
    if (!written || !health) return "aborted";
    this.health.set(key, health);
    if (!viewBlocked(health)) return "apply";
    this.onHardDrift?.(key, broken);
    return "skip";
  }

  /**
   * Gives an old view (no fingerprints) its fingerprints and baseline once every anchor resolves on the page. Call
   * it BEFORE the view's edits are applied: the capture is synchronous, at the start of this call, so the
   * page is still unedited. The stored record gets only those two fields added; its edits are untouched.
   */
  async backfill(entry: LayoutEntry): Promise<void> {
    if (entry.layout.fingerprints || this.backfilled.has(entry.id)) return;
    if (!entry.layout.edits.some((edit) => editAnchors(edit).length > 0)) return;
    const captured = captureLayoutFingerprints(entry.layout.edits);
    if (!captured || !Object.keys(captured.fingerprints).length) return;
    this.backfilled.add(entry.id);
    const epoch = this.epoch;
    try {
      const stored = (await this.storage.get(entry.id))[entry.id] as Record<string, unknown> | undefined;
      if (epoch !== this.epoch) return;
      const record = readLayoutRecord(stored);
      // Another tab may have backfilled it already, or the user may have changed the view meanwhile.
      if (!stored || !record || record.layout.fingerprints ||
          JSON.stringify(record.layout.edits) !== JSON.stringify(entry.layout.edits)) return;
      const layout = stored.layout as Record<string, unknown>;
      await this.storage.set({
        [entry.id]: { ...stored, layout: { ...layout, fingerprints: captured.fingerprints, baseline: captured.baseline } },
      });
    } catch {
      // The view works without a fingerprint; a later load tries again.
      this.backfilled.delete(entry.id);
    }
  }

  /** A saved or deleted view starts over: its shapes (rebinds, budget, history) are dropped. Not abortable. */
  async clearView(viewId: string): Promise<void> {
    const domain = this.domain;
    if (!domain) return;
    await this.exclusive(async () => {
      const storageKey = healKey(domain);
      const stored = readHealState((await this.storage.get(storageKey))[storageKey]);
      const next = withoutView(stored, viewId);
      this.state = next;
      if (Object.keys(next.shapes).length !== Object.keys(stored.shapes).length) await this.storage.set({ [storageKey]: next });
    });
  }

  /**
   * Runs `task` once per page, no sooner than IDLE_MIN_DELAY_MS after load, when the browser is idle (waiting at
   * most IDLE_TIMEOUT_MS), or on a timer where requestIdleCallback is missing. A second call before it runs is
   * ignored. `abort` cancels it.
   */
  scheduleIdle(task: () => void): void {
    if (this.idleTimer !== null || this.idleCancel !== null || this.idleDone) return;
    const epoch = this.epoch;
    const run = () => {
      this.idleTimer = null;
      this.idleCancel = null;
      if (epoch !== this.epoch) return;
      this.idleDone = true;
      task();
    };
    const delay = Math.max(0, IDLE_MIN_DELAY_MS - (this.now() - this.loadedAt));
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (typeof requestIdleCallback === "function") {
        const handle = requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
        this.idleCancel = () => cancelIdleCallback(handle);
      } else {
        this.idleCancel = () => undefined;
        run();
      }
    }, delay);
  }

  /** The page changed (single-page navigation): forget this page's checks and start the idle clock again. */
  newPage(): void {
    this.abort();
    this.loadedAt = this.now();
    this.health.clear();
  }

  /** The view was toggled, the site turned off or the editor opened: stop scheduled checks and in-flight writes. */
  abort(): void {
    this.epoch++;
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleCancel?.();
    this.idleTimer = null;
    this.idleCancel = null;
    this.idleDone = false;
    this.backfilled.clear();
  }

  /**
   * Re-reads the stored state, settles this shape, applies `change` and writes it back unless nothing changed.
   * Resolves to the new shape, or null when aborted, unloaded or storage failed.
   */
  private update(key: string, change: (shape: ShapeState) => ShapeState): Promise<ShapeState | null> {
    const domain = this.domain;
    if (!domain) return Promise.resolve(null);
    const epoch = this.epoch;
    return this.exclusive(async () => {
      const storageKey = healKey(domain);
      const stored = readHealState((await this.storage.get(storageKey))[storageKey]);
      if (epoch !== this.epoch) return null;
      const before = has(stored.shapes, key) ? stored.shapes[key] : emptyShape();
      const after = change(settle(before, this.now(), this.version));
      stored.shapes[key] = after;
      this.state = stored;
      if (JSON.stringify(after) !== JSON.stringify(before)) await this.storage.set({ [storageKey]: stored });
      return after;
    });
  }

  private exclusive<T>(run: () => Promise<T>): Promise<T | null> {
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next.catch(() => null);
  }
}
