import { googleSearchTabLabel, type GoogleSearchTab } from "../shared/google-search-tab";
import type { ContextSummaryItem, SerpResult } from "../shared/local-ai-protocol";

export interface LocalAiViewCallbacks {
  onGenerate(): void;
  onRegenerate(): void;
  onRetryWithoutHistory(): void;
  onFollowUp(message: string): void;
  onStop(): void;
  onHide(): void;
  onOpenSettings(): void;
  onCitationClick(index: number): void;
}

const STYLE_ID = "altview-local-ai-overview-styles";

const COMPONENT_CSS = `
.altview-local-ai-card {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  margin: 0 0 20px 0;
  padding: 18px 20px 16px;
  border-radius: 16px;
  border: 1px solid color-mix(in srgb, currentColor 9%, transparent);
  background: linear-gradient(
    180deg,
    color-mix(in srgb, #4285f4 4.5%, transparent) 0%,
    color-mix(in srgb, #9b72cb 2%, transparent) 42%,
    transparent 100%
  );
  font-family: "Google Sans", Arial, sans-serif;
  font-size: 16px;
  font-weight: 400;
  line-height: 1.62;
  color: inherit;
}
.altview-local-ai-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
}
.altview-local-ai-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.altview-local-ai-sparkle {
  font-size: 18px;
  line-height: 1;
  background: linear-gradient(135deg, #4285f4 0%, #9b72cb 55%, #d96570 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
.altview-local-ai-title {
  font-size: 16px;
  font-weight: 500;
  margin: 0;
  letter-spacing: 0;
}
.altview-local-ai-badge {
  font-size: 11px;
  font-weight: 500;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
  background: color-mix(in srgb, currentColor 3.5%, transparent);
  opacity: 0.78;
  white-space: nowrap;
}
.altview-local-ai-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.altview-local-ai-icon-btn {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: inherit;
  opacity: 0.72;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 999px;
  font-size: 13px;
  line-height: 1.2;
}
.altview-local-ai-icon-btn:hover {
  opacity: 1;
  background: color-mix(in srgb, currentColor 7%, transparent);
}
.altview-local-ai-body {
  word-wrap: break-word;
  font-size: 16px;
  line-height: 1.62;
  min-height: 312px;
}
.altview-local-ai-body p {
  margin: 0 0 12px 0;
}
.altview-local-ai-body strong {
  font-weight: 500;
}
.altview-local-ai-body ul {
  margin: 0 0 12px 0;
  padding-left: 20px;
}
.altview-local-ai-body li {
  margin-bottom: 8px;
}
.altview-local-ai-cite {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  margin: 0 2px;
  padding: 0 5px;
  border: none;
  border-radius: 999px;
  background: color-mix(in srgb, #4285f4 18%, transparent);
  color: color-mix(in srgb, currentColor 35%, #4285f4);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  vertical-align: middle;
}
.altview-local-ai-cite:hover {
  background: color-mix(in srgb, #4285f4 28%, transparent);
}
.altview-local-ai-context {
  margin: 0 0 12px 0;
  font-size: 12px;
  opacity: 0.9;
}
.altview-local-ai-context-toggle {
  appearance: none;
  border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
  background: color-mix(in srgb, currentColor 4%, transparent);
  color: inherit;
  cursor: pointer;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.altview-local-ai-context-toggle:hover {
  background: color-mix(in srgb, currentColor 9%, transparent);
}
.altview-local-ai-context-details {
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, currentColor 10%, transparent);
  background: color-mix(in srgb, currentColor 4%, transparent);
}
.altview-local-ai-context-list {
  margin: 0 0 8px 0;
  padding-left: 16px;
}
.altview-local-ai-context-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.altview-local-ai-link-btn {
  appearance: none;
  border: 1px solid color-mix(in srgb, currentColor 20%, transparent);
  background: transparent;
  color: inherit;
  cursor: pointer;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11.5px;
}
.altview-local-ai-link-btn:hover {
  background: color-mix(in srgb, currentColor 8%, transparent);
}
.altview-local-ai-thread {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.altview-local-ai-turn-user {
  align-self: flex-end;
  max-width: 88%;
  padding: 7px 12px;
  border-radius: 14px;
  background: color-mix(in srgb, #4285f4 14%, transparent);
  font-size: 13px;
}
.altview-local-ai-turn-assistant {
  padding-top: 6px;
  border-top: 1px dashed color-mix(in srgb, currentColor 12%, transparent);
}
.altview-local-ai-chat-form {
  margin-top: 16px;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  padding: 6px 8px 6px 16px;
  box-sizing: border-box;
  border-radius: 28px;
  border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
  background: color-mix(in srgb, currentColor 4%, transparent);
  box-shadow: 0 1px 4px color-mix(in srgb, currentColor 8%, transparent);
  transition: border-color 0.15s ease, box-shadow 0.15s ease, background-color 0.15s ease;
}
.altview-local-ai-chat-form:focus-within {
  border-color: #4285f4;
  box-shadow: 0 2px 10px color-mix(in srgb, #4285f4 18%, transparent);
}
.altview-local-ai-chat-form[hidden] {
  display: none;
}
.altview-local-ai-chat-icon {
  font-size: 16px;
  line-height: 1;
  flex-shrink: 0;
  pointer-events: none;
  background: linear-gradient(135deg, #4285f4 0%, #9b72cb 55%, #d96570 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
.altview-local-ai-chat-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  padding: 6px 0;
  color: inherit;
  font-family: "Google Sans", Arial, sans-serif;
  font-size: 14px;
  line-height: 1.4;
  outline: none;
}
.altview-local-ai-send-btn,
.altview-local-ai-stop-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border: none;
  border-radius: 50%;
  cursor: pointer;
  padding: 0;
  transition: background-color 0.15s ease, color 0.15s ease, opacity 0.15s ease;
}
.altview-local-ai-send-btn[hidden],
.altview-local-ai-stop-btn[hidden] {
  display: none;
}
.altview-local-ai-send-btn {
  background: color-mix(in srgb, currentColor 10%, transparent);
  color: inherit;
  opacity: 0.72;
}
.altview-local-ai-send-btn--ready {
  background: #1a73e8;
  color: #ffffff;
  opacity: 1;
}
.altview-local-ai-send-btn--ready:hover {
  background: #1558b0;
}
.altview-local-ai-stop-btn {
  background: color-mix(in srgb, currentColor 12%, transparent);
  color: inherit;
}
.altview-local-ai-stop-btn:hover {
  background: color-mix(in srgb, currentColor 20%, transparent);
}
.altview-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
.altview-local-ai-primary-btn {
  appearance: none;
  border: none;
  border-radius: 999px;
  padding: 7px 14px;
  background: #1a73e8;
  color: #ffffff;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.altview-local-ai-primary-btn:hover {
  background: #1558b0;
}
.altview-local-ai-status {
  font-size: 13px;
  opacity: 0.78;
}
.altview-local-ai-prompt-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.altview-local-ai-highlight {
  outline: 2px solid #4285f4 !important;
  outline-offset: 4px;
  border-radius: 8px;
  transition: outline-color 0.4s ease;
}
`;

function ensureStyles(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = COMPONENT_CSS;
  (doc.head ?? doc.documentElement).appendChild(style);
}

/**
 * Safely renders inline **bold** and [1] citation tokens using DOM nodes only (never innerHTML).
 */
function appendInlineTokens(
  doc: Document,
  parent: HTMLElement,
  text: string,
  serpResults: SerpResult[],
  onCitationClick: (index: number) => void,
): void {
  const tokenRe = /(\*\*[^*]+\*\*|\[\d+\])/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(doc.createTextNode(text.slice(lastIndex, match.index)));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      const strong = doc.createElement("strong");
      strong.textContent = token.slice(2, -2);
      parent.appendChild(strong);
    } else if (token.startsWith("[") && token.endsWith("]")) {
      const num = Number(token.slice(1, -1));
      const matchedResult = serpResults.find((r) => r.index === num);
      if (Number.isInteger(num) && num >= 1 && (serpResults.length === 0 || matchedResult)) {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "altview-local-ai-cite";
        btn.textContent = String(num);
        btn.setAttribute(
          "aria-label",
          matchedResult ? `Jump to source ${num}: ${matchedResult.title}` : `Jump to source ${num}`,
        );
        if (matchedResult) btn.title = `${matchedResult.title} (${matchedResult.domain})`;
        btn.addEventListener("click", () => onCitationClick(num));
        parent.appendChild(btn);
      } else {
        parent.appendChild(doc.createTextNode(token));
      }
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    parent.appendChild(doc.createTextNode(text.slice(lastIndex)));
  }
}

function stripOverviewHeadingPrefix(text: string): string {
  return text.replace(/^\s*(?:#{1,3}\s*)?(?:\*{1,2})?(?:local\s+)?ai\s+overview\s*:?(?:\*{1,2})?\s*/i, "");
}

function renderMarkdownLite(
  doc: Document,
  container: HTMLElement,
  text: string,
  serpResults: SerpResult[],
  onCitationClick: (index: number) => void,
): void {
  container.textContent = "";
  const lines = text.split(/\r?\n/);
  let currentList: HTMLUListElement | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      currentList = null;
      continue;
    }
    const bulletMatch = /^[-*•]\s+(.*)$/.exec(line);
    if (bulletMatch) {
      if (!currentList) {
        currentList = doc.createElement("ul");
        container.appendChild(currentList);
      }
      const li = doc.createElement("li");
      appendInlineTokens(doc, li, bulletMatch[1] ?? "", serpResults, onCitationClick);
      currentList.appendChild(li);
    } else {
      currentList = null;
      const p = doc.createElement("p");
      appendInlineTokens(doc, p, line, serpResults, onCitationClick);
      container.appendChild(p);
    }
  }
}

export class LocalAiOverviewView {
  readonly root: HTMLElement;
  private readonly doc: Document;
  private readonly callbacks: LocalAiViewCallbacks;
  private readonly badgeEl: HTMLElement;
  private readonly bodyEl: HTMLElement;
  private readonly contextEl: HTMLElement;
  private readonly contextToggleBtn: HTMLButtonElement;
  private readonly threadEl: HTMLElement;
  private readonly chatForm: HTMLFormElement;
  private readonly chatInput: HTMLInputElement;
  private readonly submitBtn: HTMLButtonElement;
  private readonly stopBtn: HTMLButtonElement;
  private readonly regenBtn: HTMLButtonElement;
  private tab: GoogleSearchTab = "all";
  private activeFollowUpAnswerEl: HTMLElement | null = null;
  private streaming = false;
  private hasStreamedChunk = false;
  private lastRenderAt = 0;
  private pendingRender: { target: HTMLElement; text: string; serpResults: SerpResult[] } | null = null;
  private renderTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(doc: Document, callbacks: LocalAiViewCallbacks) {
    this.doc = doc;
    this.callbacks = callbacks;
    ensureStyles(doc);

    const card = doc.createElement("section");
    card.className = "altview-local-ai-card";
    card.setAttribute("data-myspace-managed", "true");
    card.setAttribute("data-altview-local-ai", "true");
    card.setAttribute("aria-label", "Local AI Overview");
    this.root = card;

    // Header
    const header = doc.createElement("div");
    header.className = "altview-local-ai-header";

    const titleGroup = doc.createElement("div");
    titleGroup.className = "altview-local-ai-title-group";

    const sparkle = doc.createElement("span");
    sparkle.className = "altview-local-ai-sparkle";
    sparkle.setAttribute("aria-hidden", "true");
    sparkle.textContent = "✦";

    const title = doc.createElement("h2");
    title.className = "altview-local-ai-title";
    title.textContent = "AI Overview";

    const badge = doc.createElement("span");
    badge.className = "altview-local-ai-badge";
    badge.textContent = "On-device";
    this.badgeEl = badge;

    titleGroup.append(sparkle, title, badge);

    const actions = doc.createElement("div");
    actions.className = "altview-local-ai-actions";

    const regenBtn = doc.createElement("button");
    regenBtn.type = "button";
    regenBtn.className = "altview-local-ai-icon-btn";
    regenBtn.textContent = "↻";
    regenBtn.title = "Regenerate Local AI Overview";
    regenBtn.setAttribute("aria-label", "Regenerate Local AI Overview");
    regenBtn.addEventListener("click", () => this.callbacks.onRegenerate());
    this.regenBtn = regenBtn;

    const contextToggleBtn = doc.createElement("button");
    contextToggleBtn.type = "button";
    contextToggleBtn.className = "altview-local-ai-context-toggle";
    contextToggleBtn.textContent = "Context ▸";
    contextToggleBtn.setAttribute("aria-expanded", "false");
    contextToggleBtn.hidden = true;
    contextToggleBtn.addEventListener("click", () => {
      const nextOpen = this.contextEl.hidden;
      this.contextEl.hidden = !nextOpen;
      contextToggleBtn.setAttribute("aria-expanded", String(nextOpen));
      contextToggleBtn.textContent = nextOpen ? "Context ▾" : "Context ▸";
    });
    this.contextToggleBtn = contextToggleBtn;

    actions.append(regenBtn, contextToggleBtn);
    header.append(titleGroup, actions);

    // Context disclosure drawer (expands directly below header)
    this.contextEl = doc.createElement("div");
    this.contextEl.className = "altview-local-ai-context";
    this.contextEl.hidden = true;

    // Body
    this.bodyEl = doc.createElement("div");
    this.bodyEl.className = "altview-local-ai-body";

    // Follow-up thread
    this.threadEl = doc.createElement("div");
    this.threadEl.className = "altview-local-ai-thread";
    this.threadEl.hidden = true;

    // Follow-up chat bar (Google AI Overview "Ask anything" pill)
    this.chatForm = doc.createElement("form");
    this.chatForm.className = "altview-local-ai-chat-form";
    this.chatForm.hidden = true;

    const chatIcon = doc.createElement("span");
    chatIcon.className = "altview-local-ai-chat-icon";
    chatIcon.setAttribute("aria-hidden", "true");
    chatIcon.textContent = "✦";

    this.chatInput = doc.createElement("input");
    this.chatInput.type = "text";
    this.chatInput.className = "altview-local-ai-chat-input";
    this.chatInput.placeholder = "Ask anything";
    this.chatInput.setAttribute("aria-label", "Ask anything");

    this.submitBtn = doc.createElement("button");
    this.submitBtn.type = "submit";
    this.submitBtn.className = "altview-local-ai-send-btn";
    this.submitBtn.setAttribute("aria-label", "Send");
    this.submitBtn.title = "Send";
    const sendSvg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    sendSvg.setAttribute("viewBox", "0 0 24 24");
    sendSvg.setAttribute("width", "18");
    sendSvg.setAttribute("height", "18");
    sendSvg.setAttribute("aria-hidden", "true");
    sendSvg.style.fill = "currentColor";
    const sendPath = doc.createElementNS("http://www.w3.org/2000/svg", "path");
    sendPath.setAttribute("d", "M12 4l-7 7 1.41 1.41L11 7.83V20h2V7.83l4.59 4.58L19 11l-7-7z");
    sendSvg.appendChild(sendPath);
    this.submitBtn.appendChild(sendSvg);

    const syncSendReady = () => {
      this.submitBtn.classList.toggle("altview-local-ai-send-btn--ready", Boolean(this.chatInput.value.trim()));
    };
    this.chatInput.addEventListener("input", syncSendReady);

    this.stopBtn = doc.createElement("button");
    this.stopBtn.type = "button";
    this.stopBtn.className = "altview-local-ai-stop-btn";
    this.stopBtn.setAttribute("aria-label", "Stop");
    this.stopBtn.title = "Stop";
    const stopSvg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    stopSvg.setAttribute("viewBox", "0 0 24 24");
    stopSvg.setAttribute("width", "14");
    stopSvg.setAttribute("height", "14");
    stopSvg.setAttribute("aria-hidden", "true");
    stopSvg.style.fill = "currentColor";
    const stopRect = doc.createElementNS("http://www.w3.org/2000/svg", "rect");
    stopRect.setAttribute("x", "5");
    stopRect.setAttribute("y", "5");
    stopRect.setAttribute("width", "14");
    stopRect.setAttribute("height", "14");
    stopRect.setAttribute("rx", "2");
    stopSvg.appendChild(stopRect);
    const stopLabel = doc.createElement("span");
    stopLabel.className = "altview-sr-only";
    stopLabel.textContent = "Stop";
    this.stopBtn.append(stopSvg, stopLabel);
    this.stopBtn.hidden = true;
    this.stopBtn.addEventListener("click", () => this.callbacks.onStop());

    this.chatForm.addEventListener("submit", (event) => {
      event.preventDefault();
      if (this.streaming) return;
      const text = this.chatInput.value.trim();
      if (!text) return;
      this.chatInput.value = "";
      syncSendReady();
      this.callbacks.onFollowUp(text);
    });

    this.chatForm.append(chatIcon, this.chatInput, this.submitBtn, this.stopBtn);
    card.append(header, this.contextEl, this.bodyEl, this.threadEl, this.chatForm);
  }

  setTab(tab: GoogleSearchTab): void {
    this.tab = tab;
    const label = googleSearchTabLabel(tab);
    this.badgeEl.textContent = label ? `On-device · ${label}` : "On-device";
  }

  private setStreaming(active: boolean): void {
    this.streaming = active;
    this.stopBtn.hidden = !active;
    this.submitBtn.hidden = active;
    this.chatInput.disabled = active;
  }

  private resetPromptState(): void {
    if (this.renderTimer !== null) {
      clearTimeout(this.renderTimer);
      this.renderTimer = null;
    }
    this.pendingRender = null;
    this.setStreaming(false);
    this.activeFollowUpAnswerEl = null;
    this.bodyEl.textContent = "";
    this.contextEl.hidden = true;
    this.contextToggleBtn.hidden = true;
    this.threadEl.hidden = true;
    this.chatForm.hidden = true;
    this.regenBtn.hidden = true;
  }

  renderManualPrompt(): void {
    this.resetPromptState();

    const row = this.doc.createElement("div");
    row.className = "altview-local-ai-prompt-row";

    const label = this.doc.createElement("span");
    label.className = "altview-local-ai-status";
    label.textContent = "Ask on-device AI to summarize these results with your local context.";

    const btn = this.doc.createElement("button");
    btn.type = "button";
    btn.className = "altview-local-ai-primary-btn";
    btn.textContent = "Generate";
    btn.addEventListener("click", () => this.callbacks.onGenerate());

    row.append(label, btn);
    this.bodyEl.appendChild(row);
  }

  renderDownloadablePrompt(): void {
    this.resetPromptState();

    const row = this.doc.createElement("div");
    row.className = "altview-local-ai-prompt-row";

    const label = this.doc.createElement("span");
    label.className = "altview-local-ai-status";
    label.textContent = "Enable Local AI Overview — uses Chrome's built-in on-device AI (one-time download).";

    const btn = this.doc.createElement("button");
    btn.type = "button";
    btn.className = "altview-local-ai-primary-btn";
    btn.textContent = "Enable in Settings";
    btn.addEventListener("click", () => this.callbacks.onOpenSettings());

    row.append(label, btn);
    this.bodyEl.appendChild(row);
  }

  renderDownloading(progress?: number): void {
    this.resetPromptState();

    const p = this.doc.createElement("p");
    p.className = "altview-local-ai-status";
    p.textContent =
      typeof progress === "number"
        ? `Downloading Chrome's on-device AI (${Math.round(progress * 100)}%)…`
        : "Downloading Chrome's on-device AI…";
    this.bodyEl.appendChild(p);
  }

  private flushPendingRender(): void {
    if (this.renderTimer !== null) {
      clearTimeout(this.renderTimer);
      this.renderTimer = null;
    }
    if (!this.pendingRender) return;
    const { target, text, serpResults } = this.pendingRender;
    this.pendingRender = null;
    this.lastRenderAt = Date.now();
    renderMarkdownLite(this.doc, target, text, serpResults, this.callbacks.onCitationClick);
  }

  private scheduleStreamRender(target: HTMLElement, text: string, serpResults: SerpResult[]): void {
    this.pendingRender = { target, text, serpResults };
    const elapsed = Date.now() - this.lastRenderAt;
    if (elapsed >= 32) {
      this.flushPendingRender();
      return;
    }
    if (this.renderTimer === null) {
      this.renderTimer = setTimeout(() => {
        this.renderTimer = null;
        this.flushPendingRender();
      }, 32 - elapsed);
    }
  }

  beginOverviewStream(initialStatus = "Checking on-device AI readiness…"): void {
    this.flushPendingRender();
    this.lastRenderAt = 0;
    this.hasStreamedChunk = false;
    this.contextEl.hidden = true;
    this.contextToggleBtn.hidden = true;
    this.regenBtn.hidden = false;
    this.threadEl.textContent = "";
    this.threadEl.hidden = true;
    this.activeFollowUpAnswerEl = null;
    this.chatForm.hidden = false;
    this.setStreaming(true);

    this.bodyEl.textContent = "";
    const status = this.doc.createElement("p");
    status.className = "altview-local-ai-status";
    status.textContent = initialStatus;
    this.bodyEl.appendChild(status);
  }

  updateStatus(message: string): void {
    if (this.hasStreamedChunk) return;
    const statusEl = this.bodyEl.querySelector<HTMLElement>(".altview-local-ai-status");
    if (statusEl) {
      statusEl.textContent = message;
    }
  }

  updateOverviewText(fullText: string, serpResults: SerpResult[]): void {
    const cleaned = stripOverviewHeadingPrefix(fullText);
    if (!cleaned.trim()) return;
    this.hasStreamedChunk = true;
    this.scheduleStreamRender(this.bodyEl, cleaned, serpResults);
  }

  finishOverviewStream(): void {
    this.flushPendingRender();
    // Stopped before any text arrived: don't leave a progress message that will never change.
    if (!this.hasStreamedChunk) this.updateStatus("Stopped. Click ↻ to generate the overview.");
    this.setStreaming(false);
  }

  restoreCachedOverview(
    text: string,
    serpResults: SerpResult[],
    turns: Array<{ user: string; assistant: string }> = [],
  ): void {
    this.beginOverviewStream();
    this.updateOverviewText(text, serpResults);
    this.finishOverviewStream();
    for (const turn of turns) {
      this.appendFollowUpUser(turn.user);
      this.updateFollowUpAnswer(turn.assistant, serpResults);
      this.finishFollowUpStream();
    }
  }

  setContextSummary(
    _serpCount: number,
    historyItems: Array<Pick<ContextSummaryItem, "label" | "source">>,
    historyConnected: boolean,
    usedHistory: boolean,
  ): void {
    this.contextEl.textContent = "";
    this.contextEl.hidden = true;
    this.contextToggleBtn.hidden = false;
    this.contextToggleBtn.setAttribute("aria-expanded", "false");
    this.contextToggleBtn.textContent = "Context ▸";

    const details = this.doc.createElement("div");
    details.className = "altview-local-ai-context-details";

    if (usedHistory && historyItems.length > 0) {
      const list = this.doc.createElement("ul");
      list.className = "altview-local-ai-context-list";
      for (const item of historyItems) {
        const li = this.doc.createElement("li");
        const prefix = item.source === "chrome-history" ? "Visited: " : "Searched: ";
        li.textContent = `${prefix}${item.label}`;
        list.appendChild(li);
      }
      details.appendChild(list);
    } else {
      const note = this.doc.createElement("p");
      note.className = "altview-local-ai-status";
      note.style.margin = "0 0 8px 0";
      const tabLabel = googleSearchTabLabel(this.tab);
      note.textContent = tabLabel
        ? `Grounded in the visible Google ${tabLabel} results on this page.`
        : "Grounded in the visible Google Search results on this page.";
      details.appendChild(note);
    }

    const actionRow = this.doc.createElement("div");
    actionRow.className = "altview-local-ai-context-actions";

    if (usedHistory && historyItems.length > 0) {
      const retryBtn = this.doc.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "altview-local-ai-link-btn";
      retryBtn.textContent = "Retry without history";
      retryBtn.addEventListener("click", () => this.callbacks.onRetryWithoutHistory());
      actionRow.appendChild(retryBtn);
    }

    if (!historyConnected) {
      const histBtn = this.doc.createElement("button");
      histBtn.type = "button";
      histBtn.className = "altview-local-ai-link-btn";
      histBtn.textContent = "Include Chrome history → Settings";
      histBtn.addEventListener("click", () => this.callbacks.onOpenSettings());
      actionRow.appendChild(histBtn);
    }

    if (actionRow.childElementCount > 0) {
      details.appendChild(actionRow);
    }

    this.contextEl.appendChild(details);
  }

  appendFollowUpUser(message: string): void {
    this.flushPendingRender();
    this.lastRenderAt = 0;
    this.threadEl.hidden = false;
    const userBubble = this.doc.createElement("div");
    userBubble.className = "altview-local-ai-turn-user";
    userBubble.textContent = message;

    const answerWrap = this.doc.createElement("div");
    answerWrap.className = "altview-local-ai-turn-assistant altview-local-ai-body";
    const thinking = this.doc.createElement("p");
    thinking.className = "altview-local-ai-status";
    thinking.textContent = "Thinking…";
    answerWrap.appendChild(thinking);

    this.threadEl.append(userBubble, answerWrap);
    this.activeFollowUpAnswerEl = answerWrap;
    this.setStreaming(true);
  }

  updateFollowUpAnswer(fullText: string, serpResults: SerpResult[]): void {
    if (!this.activeFollowUpAnswerEl) return;
    this.scheduleStreamRender(this.activeFollowUpAnswerEl, fullText, serpResults);
  }

  finishFollowUpStream(): void {
    this.flushPendingRender();
    this.setStreaming(false);
    this.activeFollowUpAnswerEl = null;
  }

  renderError(message: string, opts?: { showSettings?: boolean }): void {
    this.pendingRender = null;
    if (this.renderTimer !== null) {
      clearTimeout(this.renderTimer);
      this.renderTimer = null;
    }
    this.setStreaming(false);
    const isInitialFailure = !this.activeFollowUpAnswerEl;
    if (isInitialFailure) {
      this.chatForm.hidden = true;
    }
    const target = this.activeFollowUpAnswerEl ?? this.bodyEl;
    target.textContent = "";
    const p = this.doc.createElement("p");
    p.className = "altview-local-ai-status";
    p.textContent = message;
    target.appendChild(p);
    if (opts?.showSettings && isInitialFailure) {
      const actions = this.doc.createElement("div");
      actions.className = "altview-local-ai-context-actions";
      const settingsBtn = this.doc.createElement("button");
      settingsBtn.type = "button";
      settingsBtn.className = "altview-local-ai-link-btn";
      settingsBtn.textContent = "Open Settings";
      settingsBtn.addEventListener("click", () => this.callbacks.onOpenSettings());
      actions.appendChild(settingsBtn);
      target.appendChild(actions);
    }
    this.activeFollowUpAnswerEl = null;
  }

  destroy(): void {
    this.pendingRender = null;
    if (this.renderTimer !== null) {
      clearTimeout(this.renderTimer);
      this.renderTimer = null;
    }
    this.root.remove();
    if (!this.doc.querySelector("[data-altview-local-ai]")) {
      this.doc.getElementById(STYLE_ID)?.remove();
    }
  }
}
