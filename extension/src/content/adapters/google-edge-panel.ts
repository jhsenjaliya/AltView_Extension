import {
  attachGoogleToolbarControl,
  clearOpenGoogleToolbarPopup,
  googleToolbarTabStyle,
  registerOpenGoogleToolbarPopup,
  type GoogleToolbarTabStyle,
} from "./google-search-toolbar";

/** Shared hover timing for the Google toolbar menus: open on enter, close this long after leave. */
export const HOVER_CLOSE_DELAY_MS = 500;

const activePanels = new WeakMap<Document, GoogleEdgePanel>();

export class GoogleEdgePanel {
  readonly host: HTMLDivElement;
  readonly panel: HTMLDivElement;
  readonly button: HTMLButtonElement;
  private readonly label: HTMLSpanElement;
  private readonly tabStyle: GoogleToolbarTabStyle;
  private readonly closeFromToolbar = () => this.close();
  private closeTimer: ReturnType<typeof setTimeout> | null = null;
  private opened = false;
  private pinned = false;
  private destroyed = false;
  private suppressFocus = false;
  private readonly detach: () => void;

  constructor(private readonly doc: Document, id: string, title: string, label: string, order: number) {
    this.tabStyle = googleToolbarTabStyle(doc);
    this.host = doc.createElement("div");
    this.host.id = id;
    this.host.setAttribute("data-myspace-managed", "true");
    this.panel = doc.createElement("div");
    this.panel.id = `${id}-panel`;
    this.panel.setAttribute("popover", "manual");
    this.panel.setAttribute("role", "region");
    this.panel.setAttribute("aria-label", title);
    this.panel.style.cssText = `position:fixed;inset:auto;margin:0;width:min(${title === "Videos" ? 680 : 440}px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow:auto;box-sizing:border-box;padding:16px;border:1px solid ${this.tabStyle.panelBorder};border-radius:12px;background:${this.tabStyle.panelBg};color:${this.tabStyle.panelText};box-shadow:0 4px 20px #0002;display:none;visibility:visible;z-index:100001;`;
    this.button = doc.createElement("button");
    this.button.type = "button";
    this.button.setAttribute("aria-label", title);
    this.button.setAttribute("aria-controls", this.panel.id);
    this.button.setAttribute("aria-expanded", "false");
    this.button.setAttribute("aria-pressed", "false");
    this.button.setAttribute("popovertarget", this.panel.id);
    this.button.style.cssText = `font-family:${this.tabStyle.fontFamily};font-size:${this.tabStyle.fontSize};font-weight:${this.tabStyle.fontWeight};line-height:20px;padding:6px 10px;cursor:pointer;border:0;border-radius:4px;background-color:transparent;color:${this.tabStyle.color};display:inline-flex;align-items:center;gap:4px;white-space:nowrap;transition:color 0.15s ease,background-color 0.15s ease;`;
    this.label = doc.createElement("span");
    this.label.textContent = label;
    this.button.append(this.label);
    this.button.insertAdjacentHTML("beforeend", '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 10l5 5 5-5z"/></svg>');
    const close = doc.createElement("button");
    close.type = "button";
    close.setAttribute("aria-label", `Close ${title}`);
    close.style.cssText = "float:right;font:inherit;background:transparent;border:0;padding:4px;cursor:pointer;color:inherit;";
    close.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>';
    close.addEventListener("click", (event) => { event.stopPropagation(); this.close(true); });
    this.panel.append(close);
    this.host.append(this.button, this.panel);
    this.button.addEventListener("mouseenter", () => {
      if (this.destroyed) return;
      this.setButtonHighlight(true);
      this.open();
    });
    this.button.addEventListener("focus", () => { if (!this.suppressFocus) this.open(); });
    this.button.addEventListener("click", (event) => {
      event.preventDefault();
      if (this.opened && this.pinned) this.close();
      else this.open(true);
    });
    this.button.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowDown") return;
      event.preventDefault();
      this.open(true);
      this.panel.querySelector<HTMLElement>('a[href], button, input, [tabindex="0"], summary')?.focus();
    });
    const leave = (event: MouseEvent | FocusEvent) => {
      if (this.destroyed) return;
      if (!this.opened) this.setButtonHighlight(false);
      const next = event.relatedTarget;
      if (next && "nodeType" in next && this.host.contains(next as Node)) return;
      this.cancelTimers();
      this.closeTimer = setTimeout(() => {
        this.closeTimer = null;
        const playing = Array.from(this.panel.querySelectorAll("video, audio")).some((media) => !(media as HTMLMediaElement).paused);
        if (!this.pinned && !playing && !this.host.contains(doc.activeElement)) this.close();
      }, HOVER_CLOSE_DELAY_MS);
    };
    this.button.addEventListener("mouseleave", leave);
    this.host.addEventListener("focusout", leave);
    this.panel.addEventListener("mouseenter", () => this.cancelTimers());
    this.panel.addEventListener("mouseleave", leave);
    this.panel.addEventListener("click", () => this.open(true));
    this.panel.addEventListener("play", () => this.open(true), true);
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && this.opened) this.close(true);
    };
    const detachControl = attachGoogleToolbarControl(doc, this.host, order, () => { if (this.opened) this.position(); });
    doc.addEventListener("keydown", keydown);
    this.detach = () => {
      detachControl();
      doc.removeEventListener("keydown", keydown);
    };
  }

  setLabel(text: string): void {
    if (this.label.textContent !== text) this.label.textContent = text;
  }

  private position(): void {
    const win = this.doc.defaultView;
    const width = win?.innerWidth || 1024;
    const height = win?.innerHeight || 768;
    const trigger = this.button.getBoundingClientRect();
    const panelWidth = Math.min(this.panel.getAttribute("aria-label") === "Videos" ? 680 : 440, width - 24);
    this.panel.style.left = `${Math.max(12, Math.min(trigger.right - panelWidth, width - panelWidth - 12))}px`;
    const top = Math.max(12, Math.min(trigger.bottom + 8, height - 12));
    this.panel.style.top = `${top}px`;
    this.panel.style.maxHeight = `${Math.max(1, height - top - 12)}px`;
  }

  open(pin = false): void {
    if (this.destroyed) return;
    this.cancelTimers();
    const previous = activePanels.get(this.doc);
    if (previous && previous !== this) {
      if (!pin && (previous.pinned || previous.panel.contains(this.doc.activeElement))) return;
      previous.close();
    }
    this.pinned = this.pinned || pin;
    this.opened = true;
    activePanels.set(this.doc, this);
    registerOpenGoogleToolbarPopup(this.doc, this.closeFromToolbar);
    this.position();
    this.panel.style.removeProperty("display");
    try {
      if (typeof this.panel.showPopover === "function") this.panel.showPopover();
      else this.panel.style.display = "block";
    } catch {
      this.panel.style.display = "block";
    }
    this.button.setAttribute("aria-expanded", "true");
    this.button.setAttribute("aria-pressed", String(this.pinned));
    this.setButtonHighlight(true);
  }

  close(restoreFocus = false): void {
    this.cancelTimers();
    clearOpenGoogleToolbarPopup(this.doc, this.closeFromToolbar);
    const returnFocus = restoreFocus && this.panel.contains(this.doc.activeElement);
    try { this.panel.hidePopover?.(); } catch { /* Detached native popovers may already be closed. */ }
    this.panel.style.display = "none";
    this.opened = false;
    this.pinned = false;
    this.button.setAttribute("aria-expanded", "false");
    this.button.setAttribute("aria-pressed", "false");
    this.setButtonHighlight(false);
    if (activePanels.get(this.doc) === this) activePanels.delete(this.doc);
    if (returnFocus) {
      this.suppressFocus = true;
      this.button.focus({ preventScroll: true });
      this.suppressFocus = false;
    }
  }

  private setButtonHighlight(active: boolean): void {
    this.button.style.color = active ? this.tabStyle.hoverColor : this.tabStyle.color;
    this.button.style.backgroundColor = "transparent";
  }

  private cancelTimers(): void {
    if (this.closeTimer !== null) clearTimeout(this.closeTimer);
    this.closeTimer = null;
  }

  destroy(): void {
    this.close();
    this.destroyed = true;
    this.detach();
    this.host.remove();
  }
}

