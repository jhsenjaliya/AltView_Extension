import type { ElementFingerprint } from "../shared/fingerprint";
import {
  confirmRebinds, emptyShape, failAttempt, healKey, readHealState, recordHit, settle, withoutView,
  type HealState, type ShapeState,
} from "../shared/heal-store";
import { editAnchors, type LayoutAnchor, type LayoutEdit, type SavedLayout } from "../shared/layout-authoring";
import type { AppliesTo, LayoutEntry } from "../shared/layout-store";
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
  /** Shape keys whose current `health` was judged by the idle pass, on the clean page. */
  private readonly judged = new Set<string>();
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
    /** Sends a message to the background script; layout records are only ever written there. */
    private readonly send: (message: unknown) => Promise<unknown> = (message) => chrome.runtime.sendMessage(message),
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

  /** Reads the stored state again, so a judgement uses what other tabs have learned. */
  async reload(): Promise<void> {
    if (this.domain) await this.load(this.domain);
  }

  /** The shape as of the last read, with an abandoned attempt settled. */
  shape(key: string): ShapeState {
    return settle(has(this.state.shapes, key) ? this.state.shapes[key] : emptyShape(), this.now(), this.version);
  }

  /**
   * Synchronous, called from applyView right after it has put the page back, so it only ever sees the clean
   * page. Judges the view but records nothing: an element that arrives a few seconds late must not count as
   * missing. `idle` marks this as the idle pass, whose judgement `idleCheck` then records. `anchors` maps an
   * original signature to the anchor that replaces it (confirmed or pending rebinds).
   */
  beforeApply(key: string, layout: SavedLayout, appliesTo: AppliesTo, idle = false):
      { apply: boolean; anchors: Map<string, LayoutAnchor> } {
    const shape = this.shape(key);
    const health = checkView(layout, shape, appliesTo);
    this.health.set(key, health);
    if (idle) this.judged.add(key);
    else this.judged.delete(key);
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
   * Records the idle pass's judgement of a view: which anchors resolved, and hard drift. It never looks at the
   * page itself (by now the view's own edits are on it): it uses the health `beforeApply(..., idle = true)` took
   * on the clean page. Returns whether the view may be shown.
   */
  async idleCheck(key: string, layout: SavedLayout, appliesTo: AppliesTo): Promise<IdleVerdict> {
    const health = this.health.get(key);
    if (!health || !this.judged.has(key)) return "aborted";
    let broken: BrokenElement[] = [];
    const written = await this.update(key, (shape) => {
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
    if (!written) return "aborted";
    if (!viewBlocked(health)) return "apply";
    this.onHardDrift?.(key, broken);
    return "skip";
  }

  /**
   * Gives an old view (no fingerprints) its fingerprints and baseline once every anchor resolves on the page. Call
   * it BEFORE the view's edits are applied: the capture is synchronous, at the start of this call, so the
   * page is still unedited. The background script does the write: it re-reads the record and adds only those two
   * fields if the view still has none and the same edits, so a save made meanwhile is never overwritten. Each view
   * is tried once per page load, whatever the outcome.
   */
  async backfill(entry: LayoutEntry): Promise<void> {
    if (entry.layout.fingerprints || this.backfilled.has(entry.id)) return;
    if (!entry.layout.edits.some((edit) => editAnchors(edit).length > 0)) return;
    this.backfilled.add(entry.id);
    const captured = captureLayoutFingerprints(entry.layout.edits);
    if (!captured || !Object.keys(captured.fingerprints).length) return;
    try {
      await this.send({
        type: "ALTVIEW_AUTHORING_BACKFILL", url: location.href, id: entry.id, edits: entry.layout.edits,
        fingerprints: captured.fingerprints, baseline: captured.baseline,
      });
    } catch {
      // The view works without a fingerprint; the next page load tries again.
    }
  }

  /** A saved or deleted view starts over: its shapes (rebinds, budget, history) are dropped. Not abortable. */
  async clearView(viewId: string, site: string | null = this.domain): Promise<void> {
    const domain = site;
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
    this.idleDone = false;
    this.backfilled.clear();
    this.health.clear();
    this.judged.clear();
  }

  /**
   * The view was toggled, the site turned off or the editor opened: stop a scheduled check and in-flight writes.
   * A check that already ran stays done: the idle check happens once per page load.
   */
  abort(): void {
    this.epoch++;
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleCancel?.();
    this.idleTimer = null;
    this.idleCancel = null;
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
