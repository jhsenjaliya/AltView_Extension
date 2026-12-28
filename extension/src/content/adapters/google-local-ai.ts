import {
  LOCAL_AI_PORT_NAME,
  type LocalAiClientMessage,
  type LocalAiServerMessage,
  type SerpResult,
} from "../../shared/local-ai-protocol";
import { getSearchLog, recordResultClick, recordSearchQuery } from "../../shared/local-search-log";
import { classifyQueryTrigger, extractSearchQuery } from "../local-ai-query";
import { attachResultClickTracker, extractSerpEvidence, findSerpElementByIndex } from "../local-ai-serp";
import { LocalAiOverviewView } from "../local-ai-view";

export interface MountLocalAiOptions {
  prepend?: boolean;
  recordCreated: (el: HTMLElement) => void;
  settleMs?: number;
  onUnavailable?: () => void;
}

const DEFAULT_SETTLE_MS = 900;

function isIncognitoContext(): boolean {
  try {
    return Boolean(chrome?.extension?.inIncognitoContext);
  } catch {
    return false;
  }
}

export class GoogleLocalAiController {
  private doc: Document | null = null;
  private container: HTMLElement | null = null;
  private opts: MountLocalAiOptions | null = null;
  private view: LocalAiOverviewView | null = null;
  private port: chrome.runtime.Port | null = null;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;
  private detachClickTracker: (() => void) | null = null;
  private query = "";
  private serpResults: SerpResult[] = [];
  private lastOverviewText = "";
  private activeRequestId: string | null = null;
  private activeKind: "overview" | "followup" | null = null;
  private requestCounter = 0;
  private mounted = false;
  private hiddenByUser = false;

  mount(doc: Document, container: HTMLElement, opts: MountLocalAiOptions): void {
    this.unmount();
    const query = extractSearchQuery(doc);
    if (!query) return;

    this.doc = doc;
    this.container = container;
    this.opts = opts;
    this.query = query;
    this.mounted = true;
    this.hiddenByUser = false;

    const settleMs = opts.settleMs ?? DEFAULT_SETTLE_MS;
    if (settleMs <= 0) {
      this.connectAndCheckAvailability();
    } else {
      this.settleTimer = setTimeout(() => {
        this.settleTimer = null;
        if (this.mounted) this.connectAndCheckAvailability();
      }, settleMs);
    }
  }

  private startSearchLogging(): void {
    if (!this.doc || this.detachClickTracker || isIncognitoContext()) return;
    void recordSearchQuery(this.query);
    this.detachClickTracker = attachResultClickTracker(this.doc, this.query, (click) => {
      void recordResultClick(this.query, click);
    });
  }

  private ensureView(): LocalAiOverviewView | null {
    if (this.view) return this.view;
    if (!this.doc || !this.container || !this.opts || !this.mounted) return null;

    const view = new LocalAiOverviewView(this.doc, {
      onGenerate: () => this.startOverview(true),
      onRegenerate: () => this.startOverview(true),
      onRetryWithoutHistory: () => this.startOverview(false),
      onFollowUp: (msg) => this.sendFollowUp(msg),
      onStop: () => this.abortActive(),
      onHide: () => {
        this.hiddenByUser = true;
        this.abortActive();
        this.view?.destroy();
        this.view = null;
      },
      onOpenSettings: () => this.postMessage({ type: "OPEN_SETTINGS", section: "local-ai-overview" }),
      onCitationClick: (index) => this.highlightCitation(index),
    });

    this.opts.recordCreated(view.root);
    if (this.opts.prepend && this.container.firstChild) {
      this.container.insertBefore(view.root, this.container.firstChild);
    } else {
      this.container.appendChild(view.root);
    }
    this.view = view;
    return view;
  }

  private connectPort(): chrome.runtime.Port | null {
    if (this.port) return this.port;
    if (typeof chrome === "undefined" || typeof chrome.runtime?.connect !== "function") return null;
    try {
      const port = chrome.runtime.connect({ name: LOCAL_AI_PORT_NAME });
      port.onMessage.addListener((raw: unknown) => {
        this.handleServerMessage(raw as LocalAiServerMessage);
      });
      port.onDisconnect.addListener(() => {
        if (this.port === port) {
          this.port = null;
          if (this.activeRequestId) {
            this.activeRequestId = null;
            this.activeKind = null;
            this.view?.renderError("Connection interrupted. Please try again.");
          }
        }
      });
      this.port = port;
      return port;
    } catch {
      return null;
    }
  }

  private postMessage(msg: LocalAiClientMessage): boolean {
    const port = this.connectPort();
    if (!port) return false;
    try {
      port.postMessage(msg);
      return true;
    } catch {
      this.port = null;
      return false;
    }
  }

  private connectAndCheckAvailability(): void {
    this.connectPort();
  }

  private handleServerMessage(msg: LocalAiServerMessage): void {
    if (!this.mounted || this.hiddenByUser || !msg || typeof msg.type !== "string") return;

    if (msg.type === "AVAILABILITY") {
      if (msg.state === "unavailable") {
        // Hide silently on unsupported browsers and notify adapter to clean up empty side host
        this.view?.destroy();
        this.view = null;
        this.opts?.onUnavailable?.();
        return;
      }
      this.startSearchLogging();
      const view = this.ensureView();
      if (!view) return;
      if (msg.state === "downloadable") {
        view.renderDownloadablePrompt();
        return;
      }
      if (msg.state === "downloading") {
        view.renderDownloading(msg.downloadProgress);
        return;
      }
      // Available: decide auto vs manual trigger
      if (this.activeRequestId || this.lastOverviewText) return;
      void this.decideAndTrigger(view);
      return;
    }

    if (msg.requestId !== this.activeRequestId) return;

    if (msg.type === "CONTEXT_SUMMARY") {
      this.view?.setContextSummary(
        msg.serpCount,
        msg.historyItems,
        msg.historyConnected,
        msg.usedHistory,
      );
      return;
    }

    if (msg.type === "CHUNK") {
      if (this.activeKind === "overview") {
        this.lastOverviewText = msg.fullText;
        this.view?.updateOverviewText(msg.fullText, this.serpResults);
      } else if (this.activeKind === "followup") {
        this.view?.updateFollowUpAnswer(msg.fullText, this.serpResults);
      }
      return;
    }

    if (msg.type === "DONE") {
      if (this.activeKind === "overview") {
        this.view?.finishOverviewStream();
      } else if (this.activeKind === "followup") {
        this.view?.finishFollowUpStream();
      }
      this.activeRequestId = null;
      this.activeKind = null;
      return;
    }

    if (msg.type === "ERROR") {
      this.view?.renderError(msg.message);
      this.activeRequestId = null;
      this.activeKind = null;
    }
  }

  private async decideAndTrigger(view: LocalAiOverviewView): Promise<void> {
    const recent = await getSearchLog();
    if (!this.mounted || this.hiddenByUser) return;
    const mode = classifyQueryTrigger(this.query, recent);
    if (mode === "auto") {
      this.startOverview(true);
    } else {
      view.renderManualPrompt();
    }
  }

  private startOverview(useHistory: boolean): void {
    if (!this.doc || !this.mounted) return;
    const view = this.ensureView();
    if (!view) return;

    this.abortActive();
    const { serpResults, paaQuestions } = extractSerpEvidence(this.doc);
    this.serpResults = serpResults;
    this.lastOverviewText = "";

    const requestId = `req-${++this.requestCounter}`;
    this.activeRequestId = requestId;
    this.activeKind = "overview";
    view.beginOverviewStream();

    const posted = this.postMessage({
      type: "START",
      requestId,
      query: this.query,
      serpResults,
      paaQuestions,
      useHistory,
      incognito: isIncognitoContext(),
    });
    if (!posted) {
      this.activeRequestId = null;
      this.activeKind = null;
      view.renderError("Could not connect to on-device AI. Please reload the page.");
    }
  }

  private sendFollowUp(message: string): void {
    if (!this.mounted || !this.view) return;
    const trimmed = message.trim();
    if (!trimmed) return;

    const wasDisconnected = this.port === null;
    const requestId = `req-${++this.requestCounter}`;
    this.activeRequestId = requestId;
    this.activeKind = "followup";
    this.view.appendFollowUpUser(trimmed);

    const posted = this.postMessage({
      type: "FOLLOW_UP",
      requestId,
      message: trimmed,
      priorContext: wasDisconnected && this.lastOverviewText
        ? {
            query: this.query,
            overviewText: this.lastOverviewText,
            serpResults: this.serpResults,
          }
        : undefined,
    });
    if (!posted) {
      this.activeRequestId = null;
      this.activeKind = null;
      this.view.renderError("Could not connect to on-device AI. Please try again.");
    }
  }

  private abortActive(): void {
    if (this.activeRequestId) {
      const id = this.activeRequestId;
      this.activeRequestId = null;
      if (this.activeKind === "overview") this.view?.finishOverviewStream();
      else if (this.activeKind === "followup") this.view?.finishFollowUpStream();
      this.activeKind = null;
      this.postMessage({ type: "ABORT", requestId: id });
    }
  }

  private highlightCitation(index: number): void {
    if (!this.doc) return;
    const el = findSerpElementByIndex(this.doc, index);
    if (!el) return;
    el.scrollIntoView?.({ behavior: "smooth", block: "center" });
    el.classList.add("altview-local-ai-highlight");
    setTimeout(() => {
      el.classList.remove("altview-local-ai-highlight");
    }, 2000);
  }

  unmount(): void {
    this.mounted = false;
    if (this.settleTimer !== null) {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
    this.detachClickTracker?.();
    this.detachClickTracker = null;
    if (this.activeRequestId && this.port) {
      try {
        this.port.postMessage({ type: "ABORT", requestId: this.activeRequestId });
      } catch {
        // Ignore already-closed port
      }
    }
    this.activeRequestId = null;
    this.activeKind = null;
    if (this.port) {
      try {
        this.port.disconnect();
      } catch {
        // Ignore
      }
      this.port = null;
    }
    this.view?.destroy();
    this.view = null;
    this.doc = null;
    this.container = null;
    this.opts = null;
  }
}
