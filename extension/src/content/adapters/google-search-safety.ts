/**
 * Contract logic for the Google search transformation: component identity, interaction and
 * geometry checks, and the document lifecycle. Everything here is read-only against the page.
 */

/** Stable, content-free reasons recorded in diagnostics and shown to the user. */
export type SafetyReason =
  | "UNSUPPORTED_SURFACE"
  | "BASELINE_DRIFT"
  | "NO_SUPPORTED_COMPONENT"
  | "COMPONENT_LOADING"
  | "AMBIGUOUS_AI_COMPONENT"
  | "UNSAFE_MOVEMENT_BOUNDARY"
  | "INSUFFICIENT_LAYOUT_SPACE"
  | "ACTIVE_INTERACTION"
  | "WAIT_EXPIRED"
  | "EVALUATION_LIMIT"
  | "REPLAN_LIMIT"
  | "APPLY_EXCEPTION"
  | "POST_APPLY_STRUCTURE"
  | "POST_APPLY_OVERLAP"
  | "POST_APPLY_STACKED"
  | "POST_APPLY_OVERFLOW"
  | "POST_APPLY_CLIPPED"
  | "POST_APPLY_OBSTRUCTED"
  | "RESTORE_OWNERSHIP_CONFLICT"
  | "RESTORE_OPERATION_FAILURE"
  | "ORPHANED_STATE";

export const SAFETY_REASON_TEXT: Record<SafetyReason, string> = {
  UNSUPPORTED_SURFACE: "This Google page is not a supported search layout.",
  BASELINE_DRIFT: "Google changed this page's layout, so its own layout was kept.",
  NO_SUPPORTED_COMPONENT: "Nothing on this page can be rearranged.",
  COMPONENT_LOADING: "Google is still loading its answer.",
  AMBIGUOUS_AI_COMPONENT: "More than one AI answer was found, so the page was left as Google made it.",
  UNSAFE_MOVEMENT_BOUNDARY: "The AI answer could not be moved without splitting it from its controls.",
  INSUFFICIENT_LAYOUT_SPACE: "There is not enough room for the two-column layout.",
  ACTIVE_INTERACTION: "Waiting until you finish typing or selecting.",
  WAIT_EXPIRED: "Google did not finish loading a supported layout in time.",
  EVALUATION_LIMIT: "The page changed too often to arrange safely.",
  REPLAN_LIMIT: "The page changed its answer too often to arrange safely.",
  APPLY_EXCEPTION: "The layout could not be applied, so Google's own layout was restored.",
  POST_APPLY_STRUCTURE: "Google changed the page under the layout, so its own layout was restored.",
  POST_APPLY_OVERLAP: "The columns overlapped, so Google's own layout was restored.",
  POST_APPLY_STACKED: "The columns ended up one below the other, so Google's own layout was restored.",
  POST_APPLY_OVERFLOW: "The layout made the page scroll sideways, so Google's own layout was restored.",
  POST_APPLY_CLIPPED: "Text was cut off, so Google's own layout was restored.",
  POST_APPLY_OBSTRUCTED: "A control covered Google's navigation, so Google's own layout was restored.",
  RESTORE_OWNERSHIP_CONFLICT: "Google changed the page while it was rearranged; some content may be out of place.",
  RESTORE_OPERATION_FAILURE: "Google's layout could not be fully restored.",
  ORPHANED_STATE: "An earlier copy of the extension left this page rearranged.",
};

/* ------------------------------------------------------------------------------------------ */
/* Component identity (proposal section 4.1)                                                   */
/* ------------------------------------------------------------------------------------------ */

/** I1 recognized label, I2 semantic marker, I3 opaque marker. */
export type IdentitySignal = "label" | "semantic-marker" | "opaque-marker";

export type AnswerContent = "substantive" | "placeholder" | "empty";

export interface IdentityAssessment {
  signals: IdentitySignal[];
  content: AnswerContent;
  visible: boolean;
}

/** Recognized AI Overview titles. English only: other languages qualify through markers. */
export const AI_OVERVIEW_TITLE = /^[✨✦✧]?\s*ai\s+overview(?:\s*[·•-]\s*ai-generated)?(?:\s*[✨✦✧])?$/i;
const AI_OVERVIEW_ACCESSIBLE_NAME = /^ai\s+overview$/i;

const SEMANTIC_MARKERS = '[data-attrid="AIOverview"], [data-component="uni-ai-generated-summary"]';
// Opaque ids and classes Google uses today, plus the canonical fixture container.
const OPAQUE_MARKERS = "#eKIzJc, #ai-overview-block, .ai-overview-container, .hdzaWe";
// Google's top-of-results slot. It holds the AI Overview on some pages and other modules, such as
// the Businesses map, on others (live 2026-11-14), so it is evidence only with AI content inside.
const SHARED_SLOT = "#Odp5De";
const AI_CONTENT_MARKERS = "#eKIzJc, .hdzaWe";
const AI_OVERVIEW_LEAD = /^\s*[✨✦✧]?\s*ai\s+overview/i;

const PLACEHOLDER_TEXT =
  /^(?:(?:(?:an? )?ai overview )?(?:is not|isn't|is currently not) available(?: for this search)?|(?:generating|loading|thinking)(?: an? ai overview)?|something went wrong|ai responses may include mistakes(?:\. Learn more)?)[.!…\s]*$/i;

const NON_ANSWER_TEXT_HOSTS =
  'h1, h2, h3, h4, [role="heading"], button, [role="button"], textarea, script, style, [hidden], [aria-hidden="true"], .ai-sources, [aria-label="Sources"], #topstuff, #taw, .spell, .spell_orig';

function matchesOrContains(element: HTMLElement, selector: string): boolean {
  if (element.matches(selector) && isRendered(element)) return true;
  return Array.from(element.querySelectorAll<HTMLElement>(selector)).some((node) => isRendered(node));
}

function cleanHeadingText(heading: HTMLElement): string {
  if (!heading.querySelector("style, script, template")) {
    return (heading.textContent || "").trim();
  }
  const clone = heading.cloneNode(true) as HTMLElement;
  for (const ignored of clone.querySelectorAll("style, script, template")) ignored.remove();
  return (clone.textContent || "").trim();
}

export function identitySignals(element: HTMLElement): IdentitySignal[] {
  const signals: IdentitySignal[] = [];
  const hasLabel =
    Array.from(element.querySelectorAll<HTMLElement>('h1, h2, h3, [role="heading"]')).some((heading) =>
      isRendered(heading) && AI_OVERVIEW_TITLE.test(cleanHeadingText(heading)),
    ) || AI_OVERVIEW_ACCESSIBLE_NAME.test(element.getAttribute("aria-label") || "");
  if (hasLabel) signals.push("label");
  if (matchesOrContains(element, SEMANTIC_MARKERS)) signals.push("semantic-marker");
  const sharedSlotWithAi = element.matches(SHARED_SLOT) &&
    (matchesOrContains(element, AI_CONTENT_MARKERS) || AI_OVERVIEW_LEAD.test(element.textContent || ""));
  if ((element.matches(OPAQUE_MARKERS) && isRendered(element)) || sharedSlotWithAi || matchesOrContains(element, ".hdzaWe")) {
    signals.push("opaque-marker");
  }
  return signals;
}

/** M1: rendered answer text that is not a loading, unavailable, or error placeholder. */
export function answerContent(element: HTMLElement): AnswerContent {
  const win = element.ownerDocument.defaultView;
  if (!isRendered(element) || element.matches(NON_ANSWER_TEXT_HOSTS)) return "empty";
  // One pass that prunes hidden and non-answer subtrees, so each element's style is read once.
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      const child = node as HTMLElement;
      if (child.matches(NON_ANSWER_TEXT_HOSTS) || (win && hiddenByOwnStyle(win.getComputedStyle(child)))) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_SKIP;
    },
  });
  const parts: string[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) parts.push(node.textContent || "");
  const text = parts.join(" ").replace(/\s+/g, " ").replace(/^[✨✦✧]\s*/, "").replace(/^ai\s+overview\s*/i, "").trim();
  if (!/[\p{L}\p{N}]/u.test(text)) return "empty";
  return PLACEHOLDER_TEXT.test(text) ? "placeholder" : "substantive";
}

/** M2: the element and every ancestor are rendered. */
export function isRendered(element: HTMLElement): boolean {
  const win = element.ownerDocument.defaultView;
  if (!win) return true;
  // A visible child style does not override display:none on a native loading wrapper.
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (hiddenByOwnStyle(win.getComputedStyle(node))) return false;
  }
  return true;
}

function hiddenByOwnStyle(style: CSSStyleDeclaration): boolean {
  return style.display === "none" || style.visibility === "hidden" ||
    style.visibility === "collapse" || style.opacity === "0" || style.contentVisibility === "hidden";
}

export function assessIdentity(element: HTMLElement): IdentityAssessment {
  return { signals: identitySignals(element), content: answerContent(element), visible: isRendered(element) };
}

/** One identity signal plus substantive, visible content. No signal count offsets a failed check. */
export function qualifiesAsAiOverview(assessment: IdentityAssessment): boolean {
  return assessment.signals.length > 0 && assessment.content === "substantive" && assessment.visible;
}

/** A marked component whose answer has not rendered yet: evidence may still arrive. */
export function isLoadingAiOverview(assessment: IdentityAssessment): boolean {
  return assessment.signals.length > 0 && assessment.visible && assessment.content !== "substantive";
}

/* ------------------------------------------------------------------------------------------ */
/* Interaction (proposal sections 4.2 and 7.3)                                                 */
/* ------------------------------------------------------------------------------------------ */

function within(node: Node | null | undefined, roots: readonly Node[]): boolean {
  return Boolean(node) && roots.some((root) => root === node || root.contains(node!));
}

/**
 * Whether moving any of `roots` now would interrupt the user: focus in an editable control,
 * a non-collapsed selection, or playing media inside them.
 */
export function interactionBlocksMove(doc: Document, roots: readonly HTMLElement[]): boolean {
  if (!roots.length) return false;
  const active = doc.activeElement as HTMLElement | null;
  if (active && active !== doc.body && within(active, roots) &&
    (active.matches('input, textarea, select, [role="textbox"], [role="combobox"], [role="searchbox"]') ||
      active.isContentEditable ||
      Boolean(active.closest('.lACQkd, .eYq7id, .lk8i6, .follow-up-bar, [data-component="follow-up"], form')))) {
    return true;
  }
  const selection = doc.getSelection?.();
  if (selection && !selection.isCollapsed && selection.rangeCount > 0 &&
    (within(selection.anchorNode, roots) || within(selection.focusNode, roots))) {
    return true;
  }
  return roots.some((root) =>
    Array.from(root.querySelectorAll<HTMLMediaElement>("video, audio")).some((media) => media.paused === false),
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Geometry (proposal section 6.2)                                                             */
/* ------------------------------------------------------------------------------------------ */

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ClipObservation {
  /** Content width against box width for an element that hides its horizontal overflow. */
  scrollWidth: number;
  clientWidth: number;
}

export interface GeometryObservation {
  viewportWidth: number;
  /** Document scroll width minus client width: positive when the page scrolls sideways. */
  horizontalOverflow: number;
  /** The two main panes, when both exist and are rendered. */
  results: Box | null;
  overview: Box | null;
  /** Elements the transaction resized that hide horizontal overflow. */
  clips: ClipObservation[];
  /** Extension controls and the native navigation targets they must not cover. */
  controls: Box[];
  navigation: Box[];
}

export interface GeometryThresholds {
  /** Fractional-pixel tolerance for every comparison. */
  tolerancePx: number;
  /** Narrowest usable pane. */
  minPaneWidthPx: number;
}

// Calibrated against the rendered fixtures at 1100–1920px and 100–150% zoom (tests/e2e).
export const GEOMETRY_THRESHOLDS: GeometryThresholds = { tolerancePx: 2, minPaneWidthPx: 240 };

export function toBox(rect: { left: number; top: number; right: number; bottom: number }): Box {
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
}

export function isMeasurable(box: Box | null): box is Box {
  return Boolean(box) && [box!.left, box!.top, box!.right, box!.bottom].every(Number.isFinite) &&
    box!.right - box!.left > 0 && box!.bottom - box!.top > 0;
}

/** Peers overlap only when they intersect on both axes by more than the tolerance. */
export function boxesOverlap(a: Box, b: Box, tolerancePx: number): boolean {
  const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return x > tolerancePx && y > tolerancePx;
}

/**
 * Compares the target state with the base state and returns the first definite violation the
 * extension introduced. A condition that already held natively is not a violation.
 */
export function checkGeometry(
  before: GeometryObservation | null,
  after: GeometryObservation,
  thresholds: GeometryThresholds = GEOMETRY_THRESHOLDS,
): SafetyReason | null {
  const { tolerancePx, minPaneWidthPx } = thresholds;
  const baseOverflow = Math.max(0, before?.horizontalOverflow ?? 0);
  if (after.horizontalOverflow > baseOverflow + tolerancePx) return "POST_APPLY_OVERFLOW";

  const panes = [after.results, after.overview].filter(isMeasurable);
  if (panes.length === 2) {
    if (boxesOverlap(panes[0]!, panes[1]!, tolerancePx)) return "POST_APPLY_OVERLAP";
    // Both panes must sit side by side rather than stacking vertically one below the other.
    const sharedVertical = Math.min(panes[0]!.bottom, panes[1]!.bottom) - Math.max(panes[0]!.top, panes[1]!.top);
    if (sharedVertical <= tolerancePx) return "POST_APPLY_STACKED";
  }
  for (const pane of panes) {
    if (pane.right - pane.left < minPaneWidthPx) return "POST_APPLY_CLIPPED";
    if (pane.left < -tolerancePx || pane.right > after.viewportWidth + tolerancePx) return "POST_APPLY_CLIPPED";
  }
  for (const [index, clip] of after.clips.entries()) {
    const base = before?.clips[index];
    const baseClipped = base ? base.scrollWidth - base.clientWidth : 0;
    if (clip.clientWidth > 0 && clip.scrollWidth - clip.clientWidth > Math.max(0, baseClipped) + tolerancePx) {
      return "POST_APPLY_CLIPPED";
    }
  }
  const navigation = after.navigation.filter(isMeasurable);
  for (const control of after.controls.filter(isMeasurable)) {
    if (navigation.some((target) => boxesOverlap(control, target, tolerancePx))) return "POST_APPLY_OBSTRUCTED";
  }
  return null;
}

/* ------------------------------------------------------------------------------------------ */
/* Lifecycle (proposal section 8)                                                              */
/* ------------------------------------------------------------------------------------------ */

export type LifecycleState =
  | "idle"
  | "waiting"
  | "applying"
  | "active"
  | "declined"
  | "disabled"
  | "restoration-incomplete";

export type TerminalState = "disabled" | "restoration-incomplete";

export interface LifecycleLimits {
  /** Longest a document may stay in `waiting` before it declines. */
  waitMs: number;
  /** Evaluations allowed per document. */
  evaluations: number;
  /** Planned re-plans allowed per document when the answer appears late. */
  replans: number;
}

// AI Overviews can take several seconds to start streaming; the previous watcher allowed 20s.
// Google can replace the answer node several times while it streams, and each replacement is a re-plan.
export const LIFECYCLE_LIMITS: LifecycleLimits = { waitMs: 20_000, evaluations: 240, replans: 8 };

const TRANSITIONS: Record<LifecycleState, readonly LifecycleState[]> = {
  idle: ["waiting", "applying", "declined", "disabled", "restoration-incomplete"],
  waiting: ["applying", "declined", "idle", "disabled", "restoration-incomplete"],
  applying: ["active", "idle", "disabled", "restoration-incomplete"],
  active: ["idle", "disabled", "restoration-incomplete"],
  declined: ["idle", "disabled", "restoration-incomplete"],
  disabled: [],
  "restoration-incomplete": [],
};

export function isTerminal(state: LifecycleState): state is TerminalState {
  return state === "disabled" || state === "restoration-incomplete";
}

/**
 * The adapter's state for one document. The latch (`disabled`, `restoration-incomplete`) is
 * never cleared: only a new document starts again.
 */
export class SafetyLifecycle {
  private current: LifecycleState = "idle";
  private currentReason: SafetyReason | null = null;
  private currentGeneration = 0;
  private waitingSince: number | null = null;
  private evaluationCount = 0;
  private replanCount = 0;
  private declineKey: string | null = null;

  constructor(
    private readonly limits: LifecycleLimits = LIFECYCLE_LIMITS,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get state(): LifecycleState { return this.current; }
  get reason(): SafetyReason | null { return this.currentReason; }
  /** Identifies one transaction; callbacks from an older generation must not write. */
  get generation(): number { return this.currentGeneration; }
  get terminal(): boolean { return isTerminal(this.current); }
  get evaluations(): number { return this.evaluationCount; }

  private move(next: LifecycleState, reason: SafetyReason | null): void {
    if (next === this.current) {
      this.currentReason = reason;
      return;
    }
    if (!TRANSITIONS[this.current].includes(next)) {
      throw new Error(`Invalid adapter lifecycle transition ${this.current} -> ${next}`);
    }
    this.current = next;
    this.currentReason = reason;
  }

  /**
   * Whether a fresh evaluation may run. A declined document is re-evaluated only when its
   * `key` (viewport, preferences, route, search roots) differs from the one it declined with.
   */
  mayEvaluate(key: string): boolean {
    if (this.terminal || this.current === "active" || this.current === "applying") return false;
    if (this.current === "declined") {
      if (key === this.declineKey) return false;
      this.move("idle", null);
      this.declineKey = null;
    }
    return true;
  }

  /** Counts one evaluation; returns false once the document's budget is spent. */
  beginEvaluation(): boolean {
    this.evaluationCount += 1;
    return this.evaluationCount <= this.limits.evaluations;
  }

  /** Milliseconds left of the readiness wait; 0 when not waiting or when the wait has run out. */
  get waitRemaining(): number {
    if (this.current !== "waiting" || this.waitingSince === null) return 0;
    return Math.max(0, this.limits.waitMs - (this.now() - this.waitingSince));
  }

  /** Evidence is incomplete but may arrive. Returns false once the waiting limit expired. */
  wait(reason: SafetyReason): boolean {
    if (this.waitingSince === null) this.waitingSince = this.now();
    if (this.now() - this.waitingSince > this.limits.waitMs) return false;
    this.move("waiting", reason);
    return true;
  }

  decline(reason: SafetyReason, key: string): void {
    this.move("declined", reason);
    this.declineKey = key;
    this.waitingSince = null;
  }

  beginApplying(): number {
    this.move("applying", null);
    this.waitingSince = null;
    this.currentGeneration += 1;
    return this.currentGeneration;
  }

  activate(): void { this.move("active", null); }

  /** A restore with no safety failure: the document may be evaluated again. */
  plannedRestore(): void {
    if (this.terminal) return;
    this.currentGeneration += 1;
    this.waitingSince = null;
    this.declineKey = null;
    this.move("idle", null);
  }

  /** Counts a re-plan after the applied plan stopped holding; false once the limit is passed. */
  countReplan(): boolean {
    this.replanCount += 1;
    return this.replanCount <= this.limits.replans;
  }

  /** Whether this search has used up its re-plans. */
  get replansExhausted(): boolean {
    return this.replanCount > this.limits.replans;
  }

  /** A same-document navigation starts a new search: waiting restarts, the latch does not. */
  navigated(): void {
    if (this.terminal) return;
    this.waitingSince = null;
    this.declineKey = null;
    this.replanCount = 0;
    if (this.current === "declined" || this.current === "waiting") this.move("idle", null);
  }

  /** A safety failure. `complete` says whether the page was fully restored. */
  fail(reason: SafetyReason, complete: boolean): TerminalState {
    if (this.terminal) return this.current as TerminalState;
    this.currentGeneration += 1;
    const next: TerminalState = complete ? "disabled" : "restoration-incomplete";
    this.move(next, reason);
    return next;
  }
}

/* ------------------------------------------------------------------------------------------ */
/* Document marker (proposal section 8.4)                                                      */
/* ------------------------------------------------------------------------------------------ */

/** `data-myspace-adapter-state` on the document element. It carries a state name only. */
export type DocumentMarker = "transformed" | "restored" | TerminalState;

export function readDocumentMarker(doc: Document): string | undefined {
  return doc.documentElement.dataset.myspaceAdapterState;
}

export function writeDocumentMarker(doc: Document, marker: DocumentMarker): void {
  doc.documentElement.dataset.myspaceAdapterState = marker;
}

/**
 * A runtime starting in a document that an earlier copy of the extension left terminal, or
 * left rearranged without a ledger to undo it, must not write.
 */
export function inheritedTerminalState(doc: Document): TerminalState | null {
  const marker = readDocumentMarker(doc);
  if (marker === "disabled" || marker === "restoration-incomplete") return marker;
  return doc.querySelector("[data-myspace-managed]") ? "restoration-incomplete" : null;
}
