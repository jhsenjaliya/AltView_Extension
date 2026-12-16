import type { ElementFingerprint } from "../../shared/fingerprint";
import { readRoleLocator, shapeKey, type RoleLocator, type ShapeState } from "../../shared/heal-store";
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

  constructor(
    private readonly runtime: HealRuntime,
    private readonly domain: string,
    private readonly choose: Chooser,
  ) {
    this.key = googleShapeKey(domain);
  }

  load(): Promise<void> {
    return this.runtime.load(this.domain);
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
    this.runtime.newPage();
    this.settledDrift = null;
    this.scheduled = false;
  }

  /** The layout was turned off, or the page changed under a repair: stop it, writing nothing. */
  abort(): void {
    this.runtime.abort();
    this.scheduled = false;
  }

  private reference(shape: ShapeState, role: GoogleRole): ElementFingerprint {
    if (has(shape.overrides, role)) return shape.overrides[role];
    const rebind = has(shape.rebinds, role) ? shape.rebinds[role] : undefined;
    return rebind && rebind.state === "confirmed" ? rebind.fingerprint : GOOGLE_ROLE_FINGERPRINTS[role];
  }

  /** The idle check: verify a pending repair, or record settled drift and try to repair it. */
  async idle(host: GoogleHealHost): Promise<RepairOutcome | "verified" | "dropped" | "ok" | "aborted"> {
    await this.runtime.reload();
    if (!host.current()) return "aborted";
    const pending = this.pendingRoles();
    if (host.active()) {
      // The layout applied with the pending locators and passed its post-apply checks.
      if (!pending.length) return "ok";
      await this.runtime.afterApply(this.key, new Set(pending));
      return "verified";
    }
    if (!host.clean()) return "aborted";
    const learned = this.learned();
    const { failures, elements } = assessBaseline(host.doc, learned);
    if (!failures.length) {
      // The page holds; the layout is off for another reason. A safety failure drops a pending repair.
      if (pending.length && host.failed()) {
        await this.runtime.afterApply(this.key, new Set());
        return "dropped";
      }
      host.invalidate();
      return "ok";
    }
    // A pending locator that does not hold on the settled page fails its attempt.
    if (pending.some((role) => failures.some((failure) => failure.role === role)) || (pending.length && host.failed())) {
      await this.runtime.afterApply(this.key, new Set());
    }
    if (!(await this.runtime.recordFailure(this.key, failures[0]!.failure)) || !host.current()) return "aborted";
    this.settledDrift = failures[0]!;
    host.invalidate();
    const shape = this.runtime.shape(this.key);
    const broken = failures.map(({ role }) => ({ id: role, saved: this.reference(shape, role) }));
    const taken = new Set<HTMLElement>(Object.values(elements).filter((element): element is HTMLElement => Boolean(element)));
    return this.runtime.repair(this.key, broken, {
      choose: this.choose, locate: roleLocatorFor, isClean: () => host.current() && host.clean(), taken,
    });
  }
}
