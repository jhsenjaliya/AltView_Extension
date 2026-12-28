import type { ElementFingerprint } from "../../shared/fingerprint";
import { readRoleLocator, shapeKey, type RoleLocator, type ShapeState } from "../../shared/heal-store";
import { sendTelemetryError } from "../../shared/telemetry";
import type { HealRuntime, RepairOutcome } from "../heal-runtime";
import type { Chooser } from "../repair";
import {
  assessBaseline, GOOGLE_ROLE_FINGERPRINTS, GOOGLE_ROLES, roleLocatorFor, type GoogleRole, type RoleFailure,
} from "./google-roles";

/** The view id of the built-in Google layout in the heal store; the Configuration Center reads it too. */
export const GOOGLE_VIEW_ID = "google";

export function googleShapeKey(domain: string): string {
  return shapeKey(domain, "search", "/search", GOOGLE_VIEW_ID);
}

/** What the heal needs to know about the adapter at the idle check. */
export interface GoogleHealHost {
  doc: Document;
  /** Whether the page is still the one this check was scheduled for. */
  current(): boolean;
  /** The alternate layout is applied and has passed its post-apply checks so far. */
  active(): boolean;
  /** The page shows Google's own layout, with none of the adapter's writes on it. */
  clean(): boolean;
  /** The adapter latched a safety failure on this page (a check after applying failed). */
  failed(): boolean;
  /** Asks the runtime to probe again. */
  invalidate(): void;
  /** The element the adapter's last probe found for a role (null when it found none). */
  element(role: GoogleRole): HTMLElement | null;
  /** Whether the probe that applied the layout ran with the learned locators already read. */
  appliedWithLearned(): boolean;
  /** Milliseconds the adapter still waits for the page to be ready; 0 when it is not waiting. */
  waitRemaining(): number;
}

function isGoogleRole(id: string): id is GoogleRole {
  return (GOOGLE_ROLES as readonly string[]).includes(id);
}

function has<T>(record: Record<string, T>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/**
 * Self-healing for the built-in Google layout, on the same heal store, budget and attempt rules as saved views
 * (`HealRuntime`). Its roles are the elements: the adapter judges them in `probe` (google-roles.ts) and steps
 * aside on drift; this records that drift once the page has settled, repairs at idle, and verifies a repair on
 * the next load. Learned locators are built by the extension; the model, when asked, only picks a number.
 */
export class GoogleHeal {
  readonly key: string;
  /** Drift judged on the settled page of this load; the adapter then declines without waiting. */
  private settledDrift: RoleFailure | null = null;
  private scheduled = false;
  private loadedState = false;
  /** A judgement put off until the adapter's readiness wait is over. */
  private later: (() => void) | null = null;

  constructor(
    private readonly runtime: HealRuntime,
    private readonly domain: string,
    private readonly choose: Chooser,
  ) {
    this.key = googleShapeKey(domain);
  }

  private loading: Promise<void> | null = null;

  /** Reads the learned locators; later calls share the first read. */
  load(): Promise<void> {
    this.loading ??= this.runtime.load(this.domain).then(() => { this.loadedState = true; });
    return this.loading;
  }

  /** Whether the learned locators have been read; until then `learned()` is empty. */
  get loaded(): boolean {
    return this.loadedState;
  }

  get drifted(): RoleFailure | null {
    return this.settledDrift;
  }

  /** The learned locator of each role in force on this load (confirmed, or pending from an earlier load). */
  learned(): Partial<Record<GoogleRole, RoleLocator>> {
    const out: Partial<Record<GoogleRole, RoleLocator>> = {};
    for (const [id, rebind] of Object.entries(this.runtime.rebinds(this.key))) {
      if (!isGoogleRole(id)) continue;
      const locator = readRoleLocator(rebind.target);
      if (locator) out[id] = locator;
    }
    return out;
  }

  private pendingRoles(): GoogleRole[] {
    return Object.entries(this.runtime.rebinds(this.key))
      .filter(([id, rebind]) => isGoogleRole(id) && rebind.state === "pending").map(([id]) => id as GoogleRole);
  }

  /**
   * Called by every probe that has something to settle: a baseline that does not hold, or a pending repair to
   * verify. Nothing is judged now: an element missing while the page loads must not spend the budget. The
   * check runs once per page, at idle and no sooner than IDLE_MIN_DELAY_MS after load, as for saved views.
   */
  watch(host: GoogleHealHost, baselineOk: boolean): void {
    if (this.scheduled || (baselineOk && this.pendingRoles().length === 0)) return;
    this.scheduled = true;
    this.runtime.scheduleIdle(() => void this.idle(host).catch(() => undefined));
  }

  /** A new search (same-document navigation): forget this page's judgement. */
  newPage(): void {
    this.cancelLater();
    this.runtime.newPage();
    this.settledDrift = null;
    this.scheduled = false;
  }

  /** The layout was turned off, or the page changed under a repair: stop it, writing nothing. */
  abort(): void {
    this.cancelLater();
    this.runtime.abort();
    this.scheduled = false;
  }

  private cancelLater(): void {
    this.later?.();
    this.later = null;
  }

  /** Runs the judgement again once the adapter's readiness wait is over, at the next idle moment. */
  private judgeLater(host: GoogleHealHost, delay: number): void {
    this.cancelLater();
    let idleHandle: number | null = null;
    const timer = setTimeout(() => {
      const run = () => { this.later = null; void this.idle(host).catch(() => undefined); };
      if (typeof requestIdleCallback === "function") idleHandle = requestIdleCallback(run, { timeout: 5_000 });
      else run();
    }, delay);
    this.later = () => {
      clearTimeout(timer);
      if (idleHandle !== null) cancelIdleCallback(idleHandle);
    };
  }

  private reference(shape: ShapeState, role: GoogleRole): ElementFingerprint {
    if (has(shape.overrides, role)) return shape.overrides[role];
    const rebind = has(shape.rebinds, role) ? shape.rebinds[role] : undefined;
    return rebind && rebind.state === "confirmed" ? rebind.fingerprint : GOOGLE_ROLE_FINGERPRINTS[role];
  }

  /**
   * The idle check. A pending locator is confirmed only when the layout applied with the learned locators read
   * and the page resolved that role through the pending locator to the very element the adapter used; when the
   * page resolves the role some other way (Google went back to its old markup) it is dropped as a failed attempt.
   * Drift is recorded only once the adapter's readiness wait is over: an element still arriving is not drift.
   */
  async idle(host: GoogleHealHost): Promise<RepairOutcome | "verified" | "dropped" | "ok" | "waiting" | "aborted"> {
    await this.runtime.reload();
    if (!host.current()) return "aborted";
    const pending = this.pendingRoles();
    const learned = this.learned();
    const { failures, elements, learnedRoles } = assessBaseline(host.doc, learned);
    if (host.active()) {
      if (!pending.length) return "ok";
      // A layout applied before the learned locators were read says nothing about them; a later load judges them.
      if (!host.appliedWithLearned()) return "ok";
      const held = pending.every((role) => learnedRoles.includes(role) && elements[role] !== undefined &&
        elements[role] === host.element(role));
      await this.runtime.afterApply(this.key, held ? new Set(pending) : new Set());
      const outcome = held ? "verified" : "dropped";
      sendTelemetryError({
        category: "heal",
        component: "google_heal",
        adapterId: "google-search-ai-overview",
        state: outcome,
        reason: null,
        hostname: host.doc.location?.hostname,
        detail: pending.join(","),
      });
      return outcome;
    }
    if (!host.clean()) return "aborted";
    if (!failures.length) {
      // The page holds; the layout is off for another reason. A safety failure, or a pending locator the page no
      // longer needs (the primary holds again), drops the pending repair.
      if (pending.length && (host.failed() || pending.some((role) => !learnedRoles.includes(role)))) {
        await this.runtime.afterApply(this.key, new Set());
        sendTelemetryError({
          category: "heal",
          component: "google_heal",
          adapterId: "google-search-ai-overview",
          state: "dropped",
          reason: host.failed() ? "safety-failure" : "primary-restored",
          hostname: host.doc.location?.hostname,
          detail: pending.join(","),
        });
        return "dropped";
      }
      host.invalidate();
      return "ok";
    }
    const wait = host.waitRemaining();
    if (wait > 0) {
      this.judgeLater(host, wait);
      return "waiting";
    }
    // A pending locator that does not hold on the settled page fails its attempt.
    if (pending.length) await this.runtime.afterApply(this.key, new Set());
    if (!(await this.runtime.recordFailure(this.key, failures[0]!.failure)) || !host.current()) return "aborted";
    this.settledDrift = failures[0]!;
    host.invalidate();
    const shape = this.runtime.shape(this.key);
    const broken = failures.map(({ role }) => ({ id: role, saved: this.reference(shape, role) }));
    const taken = new Set<HTMLElement>(Object.values(elements).filter((element): element is HTMLElement => Boolean(element)));
    const outcome = await this.runtime.repair(this.key, broken, {
      choose: this.choose, locate: roleLocatorFor, isClean: () => host.current() && host.clean(), taken,
    });
    if (outcome === "repaired" || outcome === "failed" || outcome === "too-many") {
      sendTelemetryError({
        category: "heal",
        component: "google_heal",
        adapterId: "google-search-ai-overview",
        state: outcome,
        reason: this.settledDrift.failure,
        hostname: host.doc.location?.hostname,
        detail: failures.map(({ role }) => role).join(","),
      });
    }
    return outcome;
  }
}
