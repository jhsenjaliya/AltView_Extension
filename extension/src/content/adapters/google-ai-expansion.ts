/**
 * Automatic expansion of Google's AI Overview ("Show more").
 *
 * This is the one synthetic interaction the Google adapter performs. A click cannot be undone by
 * the transaction ledger, so it is bounded instead:
 *
 * - Only the overview's own expander is activated, and only while it declares itself collapsed
 *   (`aria-expanded="false"`). Because the declared state is checked immediately before every
 *   click, a click can never collapse an overview that Google has already expanded.
 * - Each control element is settled once it has expanded, so an overview the user collapses again
 *   is left collapsed.
 * - Clicks are capped per control and per search, and watching stops at a deadline.
 * - Nothing is clicked while the caller says the layout is not active, the answer has not rendered
 *   into its clamp yet, or the user is interacting inside the overview.
 */

/** Google's AI answer expander. Its presence also identifies the answer component structurally. */
export const GOOGLE_AI_ANSWER_EXPANDER =
  '[jsname="rPRdsc"], [aria-label*="AI Overview" i][role="button"], [jsaction*="OiPALb"]';

// Google's clamp around the collapsed answer; "Show more" lifts its max-height.
const GOOGLE_ANSWER_CLAMP = ".h7Tj7e";

export const EXPANSION_LIMITS = {
  /** How long to watch one overview for a collapsed expander: Google can stream for a while. */
  watchMs: 20_000,
  /** How long Google gets to react to a click before the control is looked at again. */
  verifyMs: 3_000,
  /** Clicks on one control element, in case Google swallowed the first. */
  clicksPerControl: 2,
  /** Clicks per search, across re-rendered overviews. */
  clicksPerSearch: 4,
  /** Polling fallback for changes a MutationObserver does not report (layout, clamp height). */
  pollMs: 250,
} as const;

export interface ExpansionHost {
  /** True while the layout is active and a click is permitted. */
  mayAct(): boolean;
  /** Called once Google reports the overview expanded, so the caller can revalidate the layout. */
  onExpanded?(): void;
}

function visibleText(element: HTMLElement): string {
  return (element.textContent ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

function isShown(element: HTMLElement): boolean {
  const view = element.ownerDocument.defaultView;
  if (!view || typeof view.getComputedStyle !== "function") return true;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = view.getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

/**
 * The overview's expander inside `root` (the pane) or `answer` (the identified overview), in
 * either state, or null. Menus, feedback and other
 * disclosure buttons inside the overview also carry aria-expanded and are never returned.
 */
export function findOverviewExpander(root: HTMLElement, answer: HTMLElement = root): HTMLElement | null {
  const candidates = new Set<HTMLElement>(root.querySelectorAll<HTMLElement>(GOOGLE_AI_ANSWER_EXPANDER));
  // A generic "Show more" button counts only inside the identified answer: the pane around it can
  // hold other modules with disclosure buttons of their own.
  for (const button of Array.from(answer.querySelectorAll<HTMLElement>('button[aria-expanded], [role="button"][aria-expanded]'))) {
    const text = visibleText(button);
    if (text === "show more" || text === "show less") candidates.add(button);
  }
  for (const candidate of candidates) {
    if (!candidate.hasAttribute("aria-expanded")) continue;
    const popup = candidate.getAttribute("aria-haspopup");
    if (popup && popup !== "false") continue;
    const label = `${candidate.getAttribute("aria-label") ?? ""} ${visibleText(candidate)}`.toLowerCase();
    if (!label.includes("show more") && !label.includes("show less") && !candidate.matches(GOOGLE_AI_ANSWER_EXPANDER)) {
      continue;
    }
    return candidate;
  }
  return null;
}

/**
 * Google arms the expander only once the answer has rendered into its clamp. A click that lands
 * earlier is swallowed and can leave the control dead for the rest of the page.
 */
function answerRendered(root: HTMLElement): boolean {
  const clamp = root.querySelector<HTMLElement>(GOOGLE_ANSWER_CLAMP);
  if (!clamp) return true;
  if (clamp.scrollHeight === 0) return false;
  return clamp.scrollHeight > clamp.clientHeight ||
    (clamp.scrollHeight > 100 && (clamp.textContent ?? "").trim().length > 50);
}

function userIsInside(root: HTMLElement): boolean {
  const doc = root.ownerDocument;
  const active = doc.activeElement;
  if (active && active !== doc.body && root.contains(active)) return true;
  const selection = doc.getSelection?.();
  return Boolean(selection && !selection.isCollapsed && selection.anchorNode && root.contains(selection.anchorNode));
}

export class AiOverviewExpander {
  private root: HTMLElement | null = null;
  private answer: HTMLElement | null = null;
  private host: ExpansionHost | null = null;
  private observer: MutationObserver | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  private deadlineTimer: ReturnType<typeof setTimeout> | null = null;
  private deadline = 0;
  private searchClicks = 0;
  private lastClickAt = 0;
  /** Controls that expanded, or that used up their clicks. They are never clicked again. */
  private settled = new WeakSet<HTMLElement>();
  private clicks = new WeakMap<HTMLElement, number>();
  private watchedRoots = new WeakSet<HTMLElement>();

  /** Watches `root` and expands its overview when that is safe. Restarting on the same root is cheap. */
  start(root: HTMLElement, answer: HTMLElement, host: ExpansionHost): void {
    this.stop();
    this.root = root;
    this.answer = answer;
    this.host = host;
    if (!this.watchedRoots.has(root)) {
      this.watchedRoots.add(root);
      this.deadline = Date.now() + EXPANSION_LIMITS.watchMs;
    }
    if (this.step()) return;
    const view = root.ownerDocument.defaultView;
    const Observer = view?.MutationObserver ?? (typeof MutationObserver !== "undefined" ? MutationObserver : null);
    if (Observer) {
      this.observer = new Observer(() => this.tick());
      this.observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-expanded"] });
    }
    this.armDeadline();
  }

  /** Stops watching. What was already clicked or settled is remembered until `reset`. */
  stop(): void {
    this.observer?.disconnect();
    this.observer = null;
    if (this.interval !== null) clearInterval(this.interval);
    this.interval = null;
    if (this.deadlineTimer !== null) clearTimeout(this.deadlineTimer);
    this.deadlineTimer = null;
    this.root = null;
    this.answer = null;
    this.host = null;
  }

  /** A new search: forget everything. */
  reset(): void {
    this.stop();
    this.searchClicks = 0;
    this.lastClickAt = 0;
    this.deadline = 0;
    this.settled = new WeakSet();
    this.clicks = new WeakMap();
    this.watchedRoots = new WeakSet();
  }

  private armDeadline(): void {
    if (this.deadlineTimer !== null) clearTimeout(this.deadlineTimer);
    const remaining = Math.max(0, this.deadline - Date.now());
    this.deadlineTimer = setTimeout(() => {
      this.deadlineTimer = null;
      this.tick();
    }, remaining);
  }

  private setPolling(active: boolean): void {
    if (active && this.interval === null) {
      this.interval = setInterval(() => this.tick(), EXPANSION_LIMITS.pollMs);
    } else if (!active && this.interval !== null) {
      clearInterval(this.interval);
      this.interval = null;
    }
  }

  private tick(): void {
    if (this.step()) this.stop();
  }

  /** One evaluation. Returns true when there is nothing further to watch for. */
  private step(): boolean {
    const root = this.root;
    const host = this.host;
    if (!root || !host || !root.isConnected) return true;
    const now = Date.now();
    const control = findOverviewExpander(root, this.answer?.isConnected ? this.answer : root);

    if (control?.getAttribute("aria-expanded") === "true") {
      if (!this.settled.has(control)) {
        this.settled.add(control);
        root.ownerDocument.documentElement.dataset.myspaceAiOverviewExpanded = "true";
        host.onExpanded?.();
      }
      return true;
    }
    if (now >= this.deadline) return true;
    // No expander yet (still streaming), or one the user collapsed again: rely on MutationObserver
    // without burning CPU on a 250ms polling interval.
    if (!control || this.settled.has(control)) {
      this.setPolling(false);
      return false;
    }
    // An unsettled expander exists: poll only while waiting for layout/clamp/focus/retry readiness.
    this.setPolling(true);
    if (!host.mayAct() || !isShown(control) || !answerRendered(root) || userIsInside(root)) return false;

    const used = this.clicks.get(control) ?? 0;
    if (used > 0 && now - this.lastClickAt < EXPANSION_LIMITS.verifyMs) return false;
    if (used >= EXPANSION_LIMITS.clicksPerControl || this.searchClicks >= EXPANSION_LIMITS.clicksPerSearch) {
      // Google ignored the clicks: leave the native control for the user.
      this.settled.add(control);
      return this.searchClicks >= EXPANSION_LIMITS.clicksPerSearch;
    }

    this.clicks.set(control, used + 1);
    this.searchClicks += 1;
    this.lastClickAt = now;
    this.deadline = Math.max(this.deadline, now + EXPANSION_LIMITS.verifyMs * 2);
    this.armDeadline();
    this.click(control);
    // Google usually flips aria-expanded inside the handler.
    return this.step();
  }

  private click(control: HTMLElement): void {
    const view = control.ownerDocument.defaultView;
    const rect = control.getBoundingClientRect();
    try {
      const Mouse = view?.MouseEvent ?? MouseEvent;
      control.dispatchEvent(new Mouse("click", {
        bubbles: true,
        cancelable: true,
        composed: true,
        detail: 1,
        button: 0,
        clientX: Math.round(rect.left + rect.width / 2),
        clientY: Math.round(rect.top + rect.height / 2),
      }));
    } catch {
      try {
        control.click();
      } catch {
        // The control stays native for the user.
      }
    }
  }
}
