import type { ElementFingerprint } from "../shared/fingerprint";
import {
  addModelCalls, ATTEMPT_TIMEOUT_MS, confirmRebinds, emptyShape, failAttempt, giveUp, HEAL_DAILY_KEY, healKey, MAX_BROKEN,
  mayAttempt, readDailyCalls, readHealState, recordHit, remainingModelCalls, settle, startAttempt, withoutView,
  type DailyCalls, type FailureKind, type HealState, type RoleLocator, type ShapeState,
} from "../shared/heal-store";
import { editAnchors, type LayoutAnchor, type LayoutEdit, type SavedLayout } from "../shared/layout-authoring";
import type { AppliesTo, LayoutEntry } from "../shared/layout-store";
import { checkView, viewBlocked, type ElementHealth } from "./drift";
import { captureLayoutFingerprints } from "./fingerprint-capture";
import { captureEarlySelectors } from "./layout-dom";
import { runRepairAttempt, type Chooser } from "./repair";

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

/**
 * How a repair attempt ended. `blocked`: the budget, the attempt gap or another tab's open attempt says not now.
 * `not-clean`: the page was not showing the site's own layout, so nothing was started. `too-many`: more broken
 * elements than a repair covers, so the shape was given up. `aborted`: stopped from outside; nothing was written.
 */
export type RepairOutcome = "repaired" | "failed" | "blocked" | "too-many" | "not-clean" | "nothing" | "aborted";

export interface RepairOptions<T extends LayoutAnchor | RoleLocator> {
  choose: Chooser;
  /** Builds the new locator for a chosen element; null when it does not resolve uniquely back to that element. */
  locate: (element: HTMLElement) => T | null;
  /** Whether the page is showing the site's own layout, with none of the view's edits on it. */
  isClean: () => boolean;
  /** Elements the view's other anchors still resolve to: never candidates. */
  taken?: ReadonlySet<Element>;
  timeoutMs?: number;
}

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

/** A repair made on this page load is verified on the next one: until then the page behaves as if it had not happened. */
function confirmedOnly(shape: ShapeState): ShapeState {
  const rebinds: ShapeState["rebinds"] = {};
  for (const [id, rebind] of Object.entries(shape.rebinds)) if (rebind.state === "confirmed") rebinds[id] = rebind;
  return { ...shape, rebinds };
}

/**
 * Connects saved views to drift detection on the page. It remembers nothing a storage re-read could not
 * replace: every write re-reads `altview_heal:<domain>` and merges only the shape being changed. Each
 * read-modify-write holds a Web Lock named after the key it writes (`altview_heal:<domain>`, `altview_heal_daily`),
 * which every script of the site's origin shares, in every tab, so no two of them interleave and none overwrites
 * another. Where Web Locks are missing, writes are only serialised within this runtime.
 */
export class HealRuntime {
  /** Called at the idle check when a view is hard-blocked, after the failure is stored. Repair attaches here. */
  onHardDrift?: (key: string, broken: BrokenElement[], taken: ReadonlySet<HTMLElement>) => void;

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
  /** Shape keys repaired during this page load: their pending rebinds wait for the next load, so this one stays unchanged. */
  private readonly repairedHere = new Set<string>();
  /** Aborted by `abort`, and by `abortRepair` when the page stops being the clean one a repair reads. */
  private repairAbort = new AbortController();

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

  /** The rebinds in force on this page load: a repair made during this load waits, as pending, for the next one. */
  rebinds(key: string): ShapeState["rebinds"] {
    const shape = this.shape(key);
    return (this.repairedHere.has(key) ? confirmedOnly(shape) : shape).rebinds;
  }

  /**
   * Records hard drift found by a caller that judges the page itself (the built-in Google layout): the failure
   * kind and time, nothing else. Resolves to false when aborted or storage failed.
   */
  async recordFailure(key: string, kind: FailureKind): Promise<boolean> {
    return (await this.update(key, (shape) => ({ ...shape, lastFailure: { kind, at: this.now() } }))) !== null;
  }

  /**
   * Synchronous, called from applyView right after it has put the page back, so it only ever sees the clean
   * page. Judges the view but records nothing: an element that arrives a few seconds late must not count as
   * missing. `idle` marks this as the idle pass, whose judgement `idleCheck` then records. `anchors` maps an
   * original signature to the anchor that replaces it (confirmed or pending rebinds).
   */
  beforeApply(key: string, layout: SavedLayout, appliesTo: AppliesTo, idle = false):
      { apply: boolean; anchors: Map<string, LayoutAnchor> } {
    const shape = this.repairedHere.has(key) ? confirmedOnly(this.shape(key)) : this.shape(key);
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
    const taken = new Set<HTMLElement>();
    for (const item of health) if (item.state === "match" || item.state === "soft") taken.add(item.element);
    this.onHardDrift?.(key, broken, taken);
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
    const earlySelectors = entry.layout.earlySelectors ? null : captureEarlySelectors(entry.layout.edits);
    try {
      await this.send({
        type: "ALTVIEW_AUTHORING_BACKFILL", url: location.href, id: entry.id, edits: entry.layout.edits,
        fingerprints: captured.fingerprints, baseline: captured.baseline,
        ...(earlySelectors ? { earlySelectors } : {}),
      });
    } catch {
      // The view works without a fingerprint; the next page load tries again.
    }
  }

  /** A saved or deleted view starts over: its shapes (rebinds, budget, history) are dropped. Not abortable. */
  async clearView(viewId: string, site: string | null = this.domain): Promise<void> {
    const domain = site;
    if (!domain) return;
    await this.exclusive([healKey(domain)], async () => {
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
    this.repairedHere.clear();
  }

  /**
   * The view was toggled, the site turned off or the editor opened: stop a scheduled check and in-flight writes.
   * A check that already ran stays done: the idle check happens once per page load.
   */
  abort(): void {
    this.abortRepair();
    this.epoch++;
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleCancel?.();
    this.idleTimer = null;
    this.idleCancel = null;
  }

  /** Stops a repair attempt that is running, and only that: scheduled checks and other writes carry on. */
  abortRepair(): void {
    this.repairAbort.abort();
    this.repairAbort = new AbortController();
  }

  /**
   * Repairs the broken elements of a hard-drifted view by re-pointing them at what they became, and stores the
   * result as pending rebinds that the next load verifies (`afterApply`). Only call it while the page shows the
   * site's own layout (the view was skipped): `isClean` is checked before and after the attempt is recorded.
   *
   * The attempt is recorded (and the budget checked) on freshly read state BEFORE any work, so a second tab
   * that also saw the drift is held off by the attempt gap. Aborting (view switched, site turned off, editor
   * opened) stops the work and writes nothing; the open attempt is then counted as failed by `settle`. Running
   * out of its own time counts as a failure straight away.
   */
  async repair<T extends LayoutAnchor | RoleLocator>(key: string, broken: BrokenElement[], options: RepairOptions<T>):
      Promise<RepairOutcome> {
    if (!broken.length) return "nothing";
    if (!options.isClean()) return "not-clean";
    const own = this.repairAbort.signal;
    const today = this.day();
    let decision = "blocked" as "ok" | "too-many" | "blocked";
    let daily: DailyCalls = { day: today, modelCalls: 0 };
    const started = await this.commit(key, () => this.readDaily(today), (shape, current) => {
      daily = current;
      const now = this.now();
      if (mayAttempt(shape, now, this.version, current, today) !== "ok") return { shape };
      if (broken.length > MAX_BROKEN) {
        decision = "too-many";
        return { shape: giveUp(shape, now, this.version) };
      }
      decision = "ok";
      return { shape: startAttempt(shape, now) };
    }, () => !own.aborted);
    if (!started || own.aborted) return "aborted";
    if (decision !== "ok") return decision;
    // From here a rebind can reach storage (and this.state) at any moment, so this load must already ignore it.
    this.repairedHere.add(key);
    if (!options.isClean()) return this.closeAttempt(key, own, 0, today);

    const signal = AbortSignal.any([own, AbortSignal.timeout(options.timeoutMs ?? ATTEMPT_TIMEOUT_MS)]);
    let calls = 0;
    const result = await runRepairAttempt(broken, options.choose, options.locate, signal, {
      taken: options.taken,
      // remainingModelCalls only subtracts this attempt's calls from the attempt cap, so the calls made so far are
      // added to the episode and day counts here.
      remaining: (used) => remainingModelCalls({ ...started, modelCalls: started.modelCalls + used },
        { day: today, modelCalls: (daily.day === today ? daily.modelCalls : 0) + used }, today, used),
      onModelCall: () => { calls++; },
    });
    if (own.aborted) return this.abandoned(calls, today);
    let stored = false;
    const done = await this.commit(key, () => this.readDaily(today), (shape, current) => {
      const spent = addModelCalls(shape, current, today, calls);
      let next = spent.shape;
      // `settle` already ended an attempt that outlived its time limit as failed, so it is not ended twice.
      if (next.open) {
        if (result) {
          const rebinds = { ...next.rebinds };
          for (const [id, { target, fingerprint }] of Object.entries(result.rebinds)) rebinds[id] = { target, fingerprint, state: "pending" };
          next = { ...next, rebinds };
          stored = true;
        } else next = failAttempt(next, this.now(), this.version);
      }
      return { shape: next, write: calls > 0 ? { [HEAL_DAILY_KEY]: spent.daily } : undefined };
    }, () => !own.aborted && options.isClean());
    if (!done) return own.aborted || options.isClean() ? this.abandoned(calls, today) : this.closeAttempt(key, own, calls, today);
    if (own.aborted) return "aborted";
    return stored ? "repaired" : "failed";
  }

  /**
   * The page stopped being the site's own layout after the attempt was recorded. That is no fault of the repair, so
   * the attempt is closed without counting a failure (its attempt still counts toward the cap, and the gap still
   * applies); model calls already made are charged.
   */
  private async closeAttempt(key: string, own: AbortSignal, calls: number, today: string): Promise<RepairOutcome> {
    const closed = await this.commit(key, () => this.readDaily(today), (shape, current) => {
      const spent = addModelCalls(shape, current, today, calls);
      return { shape: { ...spent.shape, open: false }, write: calls > 0 ? { [HEAL_DAILY_KEY]: spent.daily } : undefined };
    }, () => !own.aborted);
    return closed ? "not-clean" : "aborted";
  }

  /**
   * An aborted attempt writes nothing about the shape (`settle` counts it as abandoned later). The model calls it
   * already made are charged to the day only, which the next attempt reads; a navigation may lose that one write.
   */
  private async abandoned(calls: number, today: string): Promise<RepairOutcome> {
    if (calls > 0) {
      await this.exclusive([HEAL_DAILY_KEY], async () => {
        const { daily } = addModelCalls(emptyShape(), await this.readDaily(today), today, calls);
        await this.storage.set({ [HEAL_DAILY_KEY]: daily });
      });
    }
    return "aborted";
  }

  private day(): string {
    return new Date(this.now()).toISOString().slice(0, 10);
  }

  /** The model calls spent today; when storage cannot be read, the day counts as spent. */
  private async readDaily(today: string): Promise<DailyCalls> {
    try {
      return readDailyCalls((await this.storage.get(HEAL_DAILY_KEY))[HEAL_DAILY_KEY]);
    } catch {
      return { day: today, modelCalls: Number.MAX_SAFE_INTEGER };
    }
  }

  /**
   * Re-reads the stored state, settles this shape, applies `change` and writes it back unless nothing changed.
   * Resolves to the new shape, or null when aborted, unloaded or storage failed.
   */
  private update(key: string, change: (shape: ShapeState) => ShapeState): Promise<ShapeState | null> {
    return this.commit(key, null, (shape) => ({ shape: change(shape) }));
  }

  /**
   * `update` for a change that also reads or writes another key: `extra` is read inside the same exclusive
   * section, and `write` goes out with the shape. `guard` is checked after the reads, next to the epoch.
   */
  private commit<E>(
    key: string,
    extra: (() => Promise<E>) | null,
    change: (shape: ShapeState, extra: E) => { shape: ShapeState; write?: Record<string, unknown> },
    guard: () => boolean = () => true,
  ): Promise<ShapeState | null> {
    const domain = this.domain;
    if (!domain) return Promise.resolve(null);
    const epoch = this.epoch;
    return this.exclusive(extra ? [healKey(domain), HEAL_DAILY_KEY] : [healKey(domain)], async () => {
      const storageKey = healKey(domain);
      const stored = readHealState((await this.storage.get(storageKey))[storageKey]);
      const more = (extra ? await extra() : undefined) as E;
      if (epoch !== this.epoch || !guard()) return null;
      const before = has(stored.shapes, key) ? stored.shapes[key] : emptyShape();
      const { shape: after, write } = change(settle(before, this.now(), this.version), more);
      stored.shapes[key] = after;
      this.state = stored;
      if (write || JSON.stringify(after) !== JSON.stringify(before)) await this.storage.set({ [storageKey]: stored, ...write });
      return after;
    });
  }

  /**
   * Runs `run` after this runtime's earlier writes, holding the Web Lock of every storage key it writes. Locks
   * are taken in one fixed (sorted) order, so two writers that need both keys cannot deadlock.
   */
  private exclusive<T>(keys: string[], run: () => Promise<T>): Promise<T | null> {
    const locks = (globalThis.navigator as { locks?: LockManager } | undefined)?.locks;
    const held = typeof locks?.request === "function"
      ? [...keys].sort().reduceRight<() => Promise<T>>((inner, name) => () => locks.request(name, inner) as Promise<T>, run)
      : run;
    const next = this.queue.then(held, held);
    this.queue = next.catch(() => undefined);
    return next.catch(() => null);
  }
}
