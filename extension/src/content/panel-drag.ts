import { DRAG_THRESHOLD_PX, MIN_VISIBLE_EDGE_PX } from "../shared/constants";
import type { HorizontalAnchor, VerticalAnchor } from "../shared/types";

export interface DragResult {
  xPercent: number;
  yPercent: number;
  horizontalAnchor: HorizontalAnchor;
  verticalAnchor: VerticalAnchor;
  viewportX: number;
  viewportY: number;
}

export interface PanelDragHandlerOptions {
  onDragStart?: () => void;
  onDragMove?: (x: number, y: number) => void;
  onDragEnd?: (result: DragResult) => void;
  getHostElement?: () => HTMLElement | null;
  isFloating?: () => boolean;
}

export class PanelDragHandler {
  private element: HTMLElement | null = null;
  private dragging = false;
  private startX = 0;
  private startY = 0;
  private elementStartX = 0;
  private elementStartY = 0;
  private thresholdMet = false;
  private readonly options: PanelDragHandlerOptions;

  private readonly handlePointerDown: (e: PointerEvent) => void;
  private readonly handlePointerMove: (e: PointerEvent) => void;
  private readonly handlePointerUp: (e: PointerEvent) => void;

  constructor(options: PanelDragHandlerOptions) {
    this.options = options;

    this.handlePointerDown = this.onPointerDown.bind(this);
    this.handlePointerMove = this.onPointerMove.bind(this);
    this.handlePointerUp = this.onPointerUp.bind(this);
  }

  attach(element: HTMLElement): void {
    this.detach();
    this.element = element;
    element.addEventListener("pointerdown", this.handlePointerDown);
    element.addEventListener("pointermove", this.handlePointerMove);
    element.addEventListener("pointerup", this.handlePointerUp);
  }

  detach(): void {
    if (this.element) {
      this.element.removeEventListener("pointerdown", this.handlePointerDown);
      this.element.removeEventListener("pointermove", this.handlePointerMove);
      this.element.removeEventListener("pointerup", this.handlePointerUp);
      this.element = null;
    }
    this.resetState();
  }

  destroy(): void {
    this.detach();
  }

  private resetState(): void {
    this.dragging = false;
    this.thresholdMet = false;
    this.startX = 0;
    this.startY = 0;
    this.elementStartX = 0;
    this.elementStartY = 0;
  }

  private getHost(): HTMLElement | null {
    return this.options.getHostElement?.() ?? this.element;
  }

  private onPointerDown(e: PointerEvent): void {
    this.dragging = true;
    this.thresholdMet = false;
    this.startX = e.clientX;
    this.startY = e.clientY;

    const host = this.getHost();
    if (host) {
      const rect = host.getBoundingClientRect();
      this.elementStartX = rect.left;
      this.elementStartY = rect.top;
    }
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.dragging) return;

    const dx = e.clientX - this.startX;
    const dy = e.clientY - this.startY;
    const distance = Math.sqrt(dx * dx + dy * dy);

    if (!this.thresholdMet) {
      if (distance < DRAG_THRESHOLD_PX) return;

      this.thresholdMet = true;

      // Capture pointer on the element
      if (this.element) {
        this.element.setPointerCapture(e.pointerId);
      }

      // Prevent text selection during drag
      document.documentElement.style.userSelect = "none";

      this.options.onDragStart?.();
    }

    // Move the host element
    const host = this.getHost();
    if (host) {
      const newX = this.elementStartX + dx;
      const newY = this.elementStartY + dy;
      host.style.left = `${newX}px`;
      host.style.top = `${newY}px`;

      this.options.onDragMove?.(newX, newY);
    }
  }

  private onPointerUp(e: PointerEvent): void {
    if (!this.dragging) return;

    if (this.thresholdMet) {
      // Release pointer capture
      if (this.element) {
        this.element.releasePointerCapture(e.pointerId);
      }

      // Restore user-select
      document.documentElement.style.userSelect = "";

      const host = this.getHost();
      if (host) {
        const rect = host.getBoundingClientRect();

        // Clamp: ensure at least MIN_VISIBLE_EDGE_PX is visible in viewport
        const vw = window.innerWidth;
        const vh = window.innerHeight;

        let clampedX = rect.left;
        let clampedY = rect.top;

        // Clamp horizontal: at least MIN_VISIBLE_EDGE_PX of the panel must be visible
        const minLeft = MIN_VISIBLE_EDGE_PX - rect.width;
        const maxLeft = vw - MIN_VISIBLE_EDGE_PX;
        clampedX = Math.max(minLeft, Math.min(maxLeft, clampedX));

        // Clamp vertical
        const minTop = MIN_VISIBLE_EDGE_PX - rect.height;
        const maxTop = vh - MIN_VISIBLE_EDGE_PX;
        clampedY = Math.max(minTop, Math.min(maxTop, clampedY));

        // Apply clamped position
        host.style.left = `${clampedX}px`;
        host.style.top = `${clampedY}px`;

        // Determine anchors based on panel center
        const centerX = clampedX + rect.width / 2;
        const centerY = clampedY + rect.height / 2;
        const horizontalAnchor: HorizontalAnchor =
          centerX >= vw / 2 ? "right" : "left";
        const verticalAnchor: VerticalAnchor =
          centerY >= vh / 2 ? "bottom" : "top";

        // Compute percentage-based position using the anchor edge
        const xPercent = horizontalAnchor === "right"
          ? ((clampedX + rect.width) / vw) * 100
          : (clampedX / vw) * 100;
        const yPercent = verticalAnchor === "bottom"
          ? ((clampedY + rect.height) / vh) * 100
          : (clampedY / vh) * 100;

        const result: DragResult = {
          xPercent,
          yPercent,
          horizontalAnchor,
          verticalAnchor,
          viewportX: clampedX,
          viewportY: clampedY,
        };

        this.options.onDragEnd?.(result);
      }
    }

    this.resetState();
  }
}
