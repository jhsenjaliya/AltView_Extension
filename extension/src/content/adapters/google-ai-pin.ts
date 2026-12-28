import type { TransactionLedger } from "./transaction-ledger";

/**
 * Shows Google's AI Overview in the side rail without moving it.
 *
 * Google's "Ask anything" follow-up hands off to AI Mode in place: its script walks the live
 * ancestors of the AI root, marks each with `.Dylz0d`, and hides every sibling that lacks the
 * mark. When the AI root had been moved into a rail, that walk went up the rail instead of the
 * results column, the results column was hidden, and the page went blank. Restoring the DOM
 * before Google's handler is a race against Google's event wiring and cannot be made reliable.
 *
 * Instead the AI root stays in its native parent, so the handoff always walks the native chain.
 * An empty slot reserves its space in the rail, and the root is absolutely positioned over that
 * slot. The positioning rule is a stylesheet rule that stops matching as soon as Google marks the
 * page for AI Mode, so the page is native in the same style recalculation as Google's own change,
 * whether or not any extension script runs afterwards.
 */

export const PINNED_ATTRIBUTE = "data-myspace-ai-pinned";
export const PIN_SLOT_CLASS = "myspace-ai-slot";
const STYLE_ID = "myspace-google-ai-pin-styles";

export const PIN_STYLESHEET = `
[${PINNED_ATTRIBUTE}]:not(.Dylz0d):not(.OEFRze):not([data-lf-root]) {
  position: absolute !important;
  top: var(--myspace-pin-top, 0px) !important;
  left: var(--myspace-pin-left, 0px) !important;
  width: var(--myspace-pin-width, auto) !important;
  max-width: none !important;
  margin: 0 !important;
  box-sizing: border-box !important;
  z-index: 1;
}
.Dylz0d .${PIN_SLOT_CLASS} { display: none !important; }
`;

export class AiOverviewPin {
  private observer: ResizeObserver | null = null;
  private detachResize: (() => void) | null = null;
  private frame: number | null = null;

  constructor(
    private readonly ledger: TransactionLedger,
    readonly target: HTMLElement,
    readonly slot: HTMLElement,
  ) {}

  /** Creates the slot at the top of `rail`, pins the target over it, and keeps the two in sync. */
  static create(ledger: TransactionLedger, doc: Document, target: HTMLElement, rail: HTMLElement): AiOverviewPin {
    if (!doc.getElementById(STYLE_ID)) {
      const style = doc.createElement("style");
      style.id = STYLE_ID;
      style.textContent = PIN_STYLESHEET;
      ledger.recordCreatedElement(style);
      (doc.head ?? doc.documentElement).appendChild(style);
    }
    const slot = doc.createElement("div");
    slot.className = PIN_SLOT_CLASS;
    slot.setAttribute("aria-hidden", "true");
    ledger.recordCreatedElement(slot);
    rail.insertBefore(slot, rail.firstChild);

    ledger.protect(target);
    ledger.setAttribute(target, PINNED_ATTRIBUTE, "true");
    const pin = new AiOverviewPin(ledger, target, slot);
    pin.sync();
    pin.watch();
    return pin;
  }

  /** Moves the pinned target over the slot and sizes the slot to the target. */
  sync(): void {
    const { target, slot } = this;
    if (!target.isConnected || !slot.isConnected) return;
    const view = target.ownerDocument.defaultView;
    // In AI Mode the stylesheet already let go of the target; leave Google's layout alone.
    if (!view || view.getComputedStyle(target).position !== "absolute") return;

    // Batch all layout reads before any style writes to avoid forced synchronous layouts.
    const container = target.offsetParent as HTMLElement | null;
    const slotBox = slot.getBoundingClientRect();
    const width = Math.round(slot.clientWidth);
    const containerBox = container?.getBoundingClientRect() ?? null;
    const left = container && containerBox
      ? Math.round(slotBox.left - containerBox.left - container.clientLeft + container.scrollLeft)
      : null;
    const top = container && containerBox
      ? Math.round(slotBox.top - containerBox.top - container.clientTop + container.scrollTop)
      : null;
    const currentHeight = Math.ceil(target.getBoundingClientRect().height);

    // Only write CSS variables when their values actually changed, preventing redundant style
    // mutations and MutationObserver / ResizeObserver feedback loops.
    let widthChanged = false;
    if (width > 0) {
      const nextWidth = `${width}px`;
      if (target.style.getPropertyValue("--myspace-pin-width") !== nextWidth) {
        this.ledger.setStyle(target, "--myspace-pin-width", nextWidth);
        widthChanged = true;
      }
    }
    if (left !== null && top !== null) {
      const nextLeft = `${left}px`;
      const nextTop = `${top}px`;
      if (target.style.getPropertyValue("--myspace-pin-left") !== nextLeft) {
        this.ledger.setStyle(target, "--myspace-pin-left", nextLeft);
      }
      if (target.style.getPropertyValue("--myspace-pin-top") !== nextTop) {
        this.ledger.setStyle(target, "--myspace-pin-top", nextTop);
      }
    }
    // If width changed, the target's wrapped height may have changed too; re-measure only then.
    const height = widthChanged ? Math.ceil(target.getBoundingClientRect().height) : currentHeight;
    if (height > 0 && slot.style.height !== `${height}px`) slot.style.height = `${height}px`;
  }

  private watch(): void {
    const view = this.target.ownerDocument.defaultView;
    if (!view) return;
    // Sync now (ResizeObserver callbacks run after layout and before paint, so the pin never
    // shows a stale frame) and once more on the next frame for changes that settle late.
    const schedule = () => {
      this.sync();
      if (this.frame !== null) return;
      this.frame = view.requestAnimationFrame(() => {
        this.frame = null;
        this.sync();
      });
    };
    if (typeof view.ResizeObserver === "function") {
      this.observer = new view.ResizeObserver(schedule);
      const doc = this.target.ownerDocument;
      for (const node of [this.target, this.slot, this.slot.parentElement, doc.getElementById("rcnt"), doc.getElementById("center_col")]) {
        if (node) this.observer.observe(node);
      }
    }
    view.addEventListener("resize", schedule, { passive: true });
    this.detachResize = () => view.removeEventListener("resize", schedule);
  }

  stop(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.detachResize?.();
    this.detachResize = null;
    if (this.frame !== null) this.target.ownerDocument.defaultView?.cancelAnimationFrame(this.frame);
    this.frame = null;
  }
}
