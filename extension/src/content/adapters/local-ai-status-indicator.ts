import {
  attachGoogleToolbarControl,
  canPlaceGoogleToolbar,
  googleToolbarTabStyle,
} from "./google-search-toolbar";

export type LocalAiIndicatorPhase = "downloadable" | "downloading" | "warming";

export interface LocalAiIndicatorState {
  phase: LocalAiIndicatorPhase;
  progress?: number;
}

const INDICATOR_ORDER = 25; // Right before "Related searches" (30) and "Any time" (40)

/**
 * Compact Tools-row pill indicating that the on-device Local AI engine is getting ready.
 * Hovering or focusing opens a small popover with live preparation/download progress.
 */
export class LocalAiStatusIndicator {
  readonly host: HTMLDivElement;
  readonly button: HTMLButtonElement;
  private readonly tooltip: HTMLDivElement;
  private readonly tooltipText: HTMLSpanElement;
  private readonly detach: () => void;
  private onActivate: (() => void) | null = null;
  private destroyed = false;
  private open = false;

  constructor(private readonly doc: Document, initialState: LocalAiIndicatorState = { phase: "warming" }) {
    const tabStyle = googleToolbarTabStyle(doc);

    this.host = doc.createElement("div");
    this.host.id = "altview-local-ai-status";
    this.host.setAttribute("data-altview-local-ai", "status");

    this.button = doc.createElement("button");
    this.button.type = "button";
    this.button.id = "altview-local-ai-status-button";
    this.button.style.cssText = `font-family:${tabStyle.fontFamily};font-size:${tabStyle.fontSize};font-weight:${tabStyle.fontWeight};line-height:20px;padding:6px 10px;border:0;border-radius:4px;background-color:transparent;color:${tabStyle.color};display:inline-flex;align-items:center;gap:5px;white-space:nowrap;cursor:default;opacity:0.88;transition:color 0.15s ease,background-color 0.15s ease,opacity 0.15s ease;`;

    const sparkle = doc.createElement("span");
    sparkle.setAttribute("aria-hidden", "true");
    sparkle.textContent = "✦";
    sparkle.style.cssText = "font-size:13px;line-height:1;color:#4285f4;";

    const label = doc.createElement("span");
    label.textContent = "Local AI getting ready";

    this.button.append(sparkle, label);

    this.tooltip = doc.createElement("div");
    this.tooltip.id = "altview-local-ai-status-tooltip";
    this.tooltip.setAttribute("popover", "manual");
    this.tooltip.setAttribute("role", "tooltip");
    this.tooltip.style.cssText = `position:fixed;inset:auto;margin:0;max-width:min(280px,calc(100vw - 24px));padding:8px 12px;border:1px solid ${tabStyle.panelBorder};border-radius:10px;background:${tabStyle.panelBg};color:${tabStyle.panelText};box-shadow:0 4px 16px #0002;font-family:${tabStyle.fontFamily};font-size:12.5px;line-height:1.4;white-space:normal;display:none;z-index:100001;pointer-events:none;`;

    this.tooltipText = doc.createElement("span");
    this.tooltip.appendChild(this.tooltipText);

    this.host.append(this.button, this.tooltip);

    const showTooltip = () => {
      if (this.destroyed) return;
      this.button.style.backgroundColor = tabStyle.hoverBg;
      this.button.style.color = tabStyle.hoverColor;
      this.button.style.opacity = "1";
      this.open = true;
      this.tooltip.style.display = "block";
      try {
        (this.tooltip as unknown as { showPopover?: () => void }).showPopover?.();
      } catch {
        // Ignore if popover is unavailable (e.g. jsdom)
      }
      this.positionTooltip();
    };

    const hideTooltip = () => {
      if (this.destroyed) return;
      this.button.style.backgroundColor = "transparent";
      this.button.style.color = tabStyle.color;
      this.button.style.opacity = "0.88";
      this.open = false;
      try {
        (this.tooltip as unknown as { hidePopover?: () => void }).hidePopover?.();
      } catch {
        // Ignore
      }
      this.tooltip.style.display = "none";
    };

    this.button.addEventListener("mouseenter", showTooltip);
    this.button.addEventListener("focus", showTooltip);
    this.button.addEventListener("mouseleave", hideTooltip);
    this.button.addEventListener("blur", hideTooltip);
    this.button.addEventListener("click", (event) => {
      if (!this.onActivate) return;
      event.preventDefault();
      this.onActivate();
    });

    this.update(initialState);

    if (canPlaceGoogleToolbar(doc)) {
      this.detach = attachGoogleToolbarControl(doc, this.host, INDICATOR_ORDER, () => {
        if (this.open) this.positionTooltip();
      });
    } else {
      this.detach = () => {};
    }
  }

  setOnClick(handler: (() => void) | null): void {
    this.onActivate = handler;
    this.button.style.cursor = handler ? "pointer" : "default";
  }

  update(state: LocalAiIndicatorState): void {
    if (this.destroyed) return;
    let detail: string;
    if (state.phase === "downloadable") {
      detail = "Local AI engine needs a one-time offline setup. Click here or interact with the page to prepare.";
    } else if (state.phase === "downloading") {
      detail =
        typeof state.progress === "number" && Number.isFinite(state.progress)
          ? `Preparing Chrome's on-device AI (${Math.max(0, Math.min(100, Math.round(state.progress * 100)))}%)…`
          : "Preparing Chrome's on-device AI offline…";
    } else {
      detail = "Warming up Chrome's on-device AI for this search…";
    }
    this.tooltipText.textContent = detail;
    this.button.title = detail;
    this.button.setAttribute("aria-label", `Local AI getting ready: ${detail}`);
  }

  private positionTooltip(): void {
    const win = this.doc.defaultView;
    const width = win?.innerWidth || 1024;
    const rect = this.button.getBoundingClientRect();
    const tooltipWidth = Math.min(280, width - 24);
    const left = Math.max(12, Math.min(rect.right - tooltipWidth, width - tooltipWidth - 12));
    this.tooltip.style.left = `${left}px`;
    this.tooltip.style.top = `${Math.max(12, rect.bottom + 6)}px`;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    try {
      (this.tooltip as unknown as { hidePopover?: () => void }).hidePopover?.();
    } catch {
      // Ignore
    }
    this.detach();
    this.host.remove();
  }
}
