const STYLE_ID = "altview-ai-resize-styles";

const RESIZE_CSS = `
.altview-ai-resize-handle {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 14px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: col-resize;
  touch-action: none;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  outline: none;
}
.altview-ai-resize-handle[data-edge="left"] {
  left: calc(var(--altview-resize-left, 0px) - 7px);
}
.altview-ai-resize-handle[data-edge="right"] {
  right: calc(var(--altview-resize-right, 0px) - 7px);
}
.altview-ai-resize-grip {
  width: 3px;
  height: 44px;
  border-radius: 999px;
  background: color-mix(in srgb, currentColor 32%, transparent);
  opacity: 0.45;
  transition: opacity 0.15s ease, background-color 0.15s ease, width 0.15s ease;
  pointer-events: none;
}
[data-altview-ai-resize-host="true"]:hover .altview-ai-resize-grip,
.altview-ai-resize-handle:hover .altview-ai-resize-grip {
  opacity: 0.9;
}
.altview-ai-resize-handle:focus-visible .altview-ai-resize-grip,
.altview-ai-resize-handle--dragging .altview-ai-resize-grip {
  width: 4px;
  background: #4285f4;
  opacity: 1;
}
.altview-ai-resize-badge {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  padding: 2px 7px;
  border-radius: 999px;
  background: #1a73e8;
  color: #ffffff;
  font-family: "Google Sans", Arial, sans-serif;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
  pointer-events: none;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.2);
}
.altview-ai-resize-badge[hidden] {
  display: none;
}
`;

export interface GoogleAiResizeOptions {
  minWidthPx: number;
  /** False when the host's own border is the visible box, so the handles sit on its edges. */
  insetByPadding?: boolean;
  maxWidthPx: (edge?: ResizeEdge) => number;
  getCurrentWidthPx: () => number;
  /** `edge` is the one being moved; the other one should stay where it is. */
  onPreview: (widthPx: number, edge: ResizeEdge) => void;
  /** A null width resets to automatic. */
  onCommit: (widthPx: number | null, edge: ResizeEdge) => void;
}

export type ResizeEdge = "left" | "right";

function ensureResizeStyles(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = RESIZE_CSS;
  (doc.head ?? doc.documentElement).appendChild(style);
}

/**
 * Dual-edge vertical resize handles attached to the left and right boundaries of an
 * AI Overview pane (both Google's native AI Overview and the on-device Local AI Overview).
 */
export class GoogleAiResizeHandles {
  private readonly leftHandle: HTMLDivElement;
  private readonly rightHandle: HTMLDivElement;
  private readonly cleanups: Array<() => void> = [];
  private destroyed = false;

  constructor(
    private readonly doc: Document,
    private readonly host: HTMLElement,
    private readonly options: GoogleAiResizeOptions,
  ) {
    ensureResizeStyles(doc);
    host.setAttribute("data-altview-ai-resize-host", "true");
    this.leftHandle = this.createHandle("left");
    this.rightHandle = this.createHandle("right");
    host.append(this.leftHandle, this.rightHandle);
    this.sync();
  }

  private clampWidth(widthPx: number, edge?: ResizeEdge): number {
    const max = Math.max(this.options.minWidthPx, Math.round(this.options.maxWidthPx(edge)));
    return Math.max(this.options.minWidthPx, Math.min(max, Math.round(widthPx)));
  }

  private createHandle(edge: ResizeEdge): HTMLDivElement {
    const handle = this.doc.createElement("div");
    handle.className = "altview-ai-resize-handle";
    handle.setAttribute("data-altview-ai-resize", "true");
    handle.setAttribute("data-edge", edge);
    handle.setAttribute("role", "separator");
    handle.setAttribute("aria-orientation", "vertical");
    handle.setAttribute("tabindex", "0");
    handle.setAttribute(
      "aria-label",
      edge === "left"
        ? "Resize AI Overview width from left edge"
        : "Resize AI Overview width from right edge",
    );
    handle.title = "Drag to resize width · Double-click to reset";

    const grip = this.doc.createElement("span");
    grip.className = "altview-ai-resize-grip";
    grip.setAttribute("aria-hidden", "true");

    const badge = this.doc.createElement("span");
    badge.className = "altview-ai-resize-badge";
    badge.hidden = true;

    handle.append(grip, badge);

    const win = this.doc.defaultView;
    const onPointerDown = (event: PointerEvent) => {
      if (this.destroyed || (event.button !== undefined && event.button !== 0)) return;
      event.preventDefault();
      event.stopPropagation();

      const startX = event.clientX;
      const startWidth = this.options.getCurrentWidthPx();
      let latestWidth = this.clampWidth(startWidth, edge);
      let moved = false;

      handle.classList.add("altview-ai-resize-handle--dragging");
      badge.textContent = `${latestWidth}px`;
      badge.hidden = false;
      try {
        handle.setPointerCapture?.(event.pointerId);
      } catch {
        // Synthetic events in unit tests may not have a capturable pointer.
      }

      const onPointerMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.clientX - startX;
        if (Math.abs(dx) >= 1) moved = true;
        const raw = edge === "right" ? startWidth + dx : startWidth - dx;
        latestWidth = this.clampWidth(raw, edge);
        badge.textContent = `${latestWidth}px`;
        handle.setAttribute("aria-valuenow", String(latestWidth));
        this.options.onPreview(latestWidth, edge);
      };

      const removeDragListeners = () => {
        win?.removeEventListener("pointermove", onPointerMove);
        win?.removeEventListener("pointerup", finishDrag);
        win?.removeEventListener("pointercancel", finishDrag);
        handle.removeEventListener("lostpointercapture", finishDrag);
      };

      const finishDrag = () => {
        removeDragListeners();
        const idx = this.cleanups.indexOf(removeDragListeners);
        if (idx >= 0) this.cleanups.splice(idx, 1);
        handle.classList.remove("altview-ai-resize-handle--dragging");
        badge.hidden = true;
        try {
          if (handle.hasPointerCapture?.(event.pointerId)) {
            handle.releasePointerCapture(event.pointerId);
          }
        } catch {
          // Ignore if already released.
        }
        if (moved && !this.destroyed) {
          this.options.onCommit(latestWidth, edge);
          this.sync();
        }
      };

      win?.addEventListener("pointermove", onPointerMove);
      win?.addEventListener("pointerup", finishDrag);
      win?.addEventListener("pointercancel", finishDrag);
      handle.addEventListener("lostpointercapture", finishDrag);
      this.cleanups.push(removeDragListeners);
    };

    const onDblClick = (event: MouseEvent) => {
      if (this.destroyed) return;
      event.preventDefault();
      event.stopPropagation();
      this.options.onCommit(null, edge);
      this.sync();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (this.destroyed) return;
      const step = event.shiftKey ? 48 : 16;
      let next: number | null = null;
      if (event.key === "ArrowLeft") {
        const current = this.options.getCurrentWidthPx();
        next = this.clampWidth(edge === "right" ? current - step : current + step, edge);
      } else if (event.key === "ArrowRight") {
        const current = this.options.getCurrentWidthPx();
        next = this.clampWidth(edge === "right" ? current + step : current - step, edge);
      } else if (event.key === "Home") {
        next = this.options.minWidthPx;
      } else if (event.key === "End") {
        next = this.clampWidth(this.options.maxWidthPx(edge), edge);
      } else if (event.key === "Backspace" || event.key === "Delete" || event.key === "0") {
        event.preventDefault();
        this.options.onCommit(null, edge);
        this.sync();
        return;
      } else {
        return;
      }
      event.preventDefault();
      this.options.onPreview(next, edge);
      this.options.onCommit(next, edge);
      this.sync();
    };

    handle.addEventListener("pointerdown", onPointerDown);
    handle.addEventListener("dblclick", onDblClick);
    handle.addEventListener("keydown", onKeyDown);
    this.cleanups.push(() => {
      handle.removeEventListener("pointerdown", onPointerDown);
      handle.removeEventListener("dblclick", onDblClick);
      handle.removeEventListener("keydown", onKeyDown);
    });

    return handle;
  }

  sync(): void {
    if (this.destroyed) return;
    const win = this.doc.defaultView;
    if (win && this.options.insetByPadding !== false) {
      const style = win.getComputedStyle(this.host);
      const padLeft = Number.parseFloat(style.paddingLeft);
      const padRight = Number.parseFloat(style.paddingRight);
      const leftInset = Number.isFinite(padLeft) && padLeft > 0 ? Math.max(7, Math.round(padLeft)) : 7;
      const rightInset = Number.isFinite(padRight) && padRight > 0 ? Math.max(7, Math.round(padRight)) : 7;
      this.host.style.setProperty("--altview-resize-left", `${leftInset}px`);
      this.host.style.setProperty("--altview-resize-right", `${rightInset}px`);
    }
    const min = String(this.options.minWidthPx);
    const max = String(Math.max(this.options.minWidthPx, Math.round(this.options.maxWidthPx())));
    const now = String(this.clampWidth(this.options.getCurrentWidthPx()));
    for (const handle of [this.leftHandle, this.rightHandle]) {
      handle.setAttribute("aria-valuemin", min);
      handle.setAttribute("aria-valuemax", max);
      handle.setAttribute("aria-valuenow", now);
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    while (this.cleanups.length > 0) {
      this.cleanups.pop()!();
    }
    this.leftHandle.remove();
    this.rightHandle.remove();
    this.host.removeAttribute("data-altview-ai-resize-host");
    this.host.style.removeProperty("--altview-resize-left");
    this.host.style.removeProperty("--altview-resize-right");
    if (!this.doc.querySelector("[data-altview-ai-resize]")) {
      this.doc.getElementById(STYLE_ID)?.remove();
    }
  }
}
