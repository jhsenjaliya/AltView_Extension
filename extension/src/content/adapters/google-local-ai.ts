import { languageModel } from "../../shared/language-model";
import {
  LOCAL_AI_PORT_NAME,
  type LocalAiClientMessage,
  type LocalAiServerMessage,
  type ModelRunSession,
  type SerpResult,
} from "../../shared/local-ai-protocol";
import { createDirectLanguageModelRunner } from "../../background/research/model-runner";
import { recordResultClick, recordSearchQuery } from "../../shared/local-search-log";
import { extractSearchQuery } from "../local-ai-query";
import { attachResultClickTracker, extractSerpEvidence, findSerpElementByIndex } from "../local-ai-serp";
import { LocalAiOverviewView } from "../local-ai-view";

export interface MountLocalAiOptions {
  prepend?: boolean;
  recordCreated: (el: HTMLElement) => void;
  settleMs?: number;
  onUnavailable?: () => void;
}

const DEFAULT_SETTLE_MS = 350;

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

  // Direct active-tab LanguageModel runner (preferred over hidden offscreen/SW contexts)
  private readonly tabRunner = createDirectLanguageModelRunner();
  private useTabRunner = false;
  private tabSession: ModelRunSession | null = null;
  private tabAbort: AbortController | null = null;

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
          if (!this.useTabRunner && this.activeRequestId) {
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
    if (languageModel()) {
      this.useTabRunner = true;
      void this.tabRunner.availability().then((state) => {
        if (!this.mounted || this.hiddenByUser) return;
        this.handleAvailability(state);
      });
    }
  }

  private handleAvailability(state: "available" | "downloadable" | "downloading" | "unavailable", progress?: number): void {
    if (state === "unavailable") {
      this.view?.destroy();
      this.view = null;
      this.opts?.onUnavailable?.();
      return;
    }
    this.startSearchLogging();
    const view = this.ensureView();
    if (!view) return;
    if (state === "downloadable") {
      view.renderDownloadablePrompt();
      return;
    }
    if (state === "downloading") {
      view.renderDownloading(progress);
      return;
    }
    if (this.activeRequestId || this.lastOverviewText) return;
    this.startOverview(true);
  }

  private handleServerMessage(msg: LocalAiServerMessage): void {
    if (!this.mounted || this.hiddenByUser || !msg || typeof msg.type !== "string") return;

    if (msg.type === "AVAILABILITY") {
      // When running LanguageModel directly in the active tab, ignore the background worker's availability
      if (this.useTabRunner) return;
      this.handleAvailability(msg.state, msg.downloadProgress);
      return;
    }

    if (msg.requestId !== this.activeRequestId) return;

    if (msg.type === "PREPARED_PROMPT") {
      this.view?.setContextSummary(
        msg.serpCount,
        msg.historyItems,
        msg.historyConnected,
        msg.usedHistory,
      );
      void this.runTabOverview(msg.requestId, msg.systemPrompt, msg.userPrompt);
      return;
    }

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

  private async runTabOverview(requestId: string, systemPrompt: string, userPrompt: string): Promise<void> {
    this.tabAbort?.abort();
    this.tabSession?.destroy();
    this.tabSession = null;

    const abort = new AbortController();
    this.tabAbort = abort;

    try {
      const session = await this.tabRunner.createSession(systemPrompt, abort.signal);
      if (abort.signal.aborted || !this.mounted || this.activeRequestId !== requestId) {
        session.destroy();
        return;
      }
      this.tabSession = session;

      let emitted = false;
      for await (const { fullText } of session.promptStreaming(userPrompt, abort.signal)) {
        if (abort.signal.aborted || !this.mounted || this.activeRequestId !== requestId) return;
        if (fullText.trim()) emitted = true;
        this.lastOverviewText = fullText;
        this.view?.updateOverviewText(fullText, this.serpResults);
      }
      if (!abort.signal.aborted && this.mounted && this.activeRequestId === requestId) {
        if (!emitted) {
          this.view?.renderError("On-device AI returned an empty response. Try clicking ↻ to regenerate.");
        } else {
          this.view?.finishOverviewStream();
        }
        this.activeRequestId = null;
        this.activeKind = null;
      }
    } catch (error) {
      if (abort.signal.aborted || !this.mounted || this.activeRequestId !== requestId) return;
      console.warn("[AltView LocalAI] tab overview failed:", error);
      this.view?.renderError(
        error instanceof Error ? error.message : "Failed to generate Local AI Overview.",
      );
      this.activeRequestId = null;
      this.activeKind = null;
    } finally {
      if (this.tabAbort === abort) this.tabAbort = null;
    }
  }

  private async runTabFollowUp(requestId: string, message: string): Promise<void> {
    if (!this.tabSession) {
      this.view?.renderError("No active overview session. Click ↻ to regenerate.");
      this.activeRequestId = null;
      this.activeKind = null;
      return;
    }
    this.tabAbort?.abort();
    const abort = new AbortController();
    this.tabAbort = abort;

    try {
      const prompt = `${message}\nAnswer concisely and cite search results [1], [2] when applicable.`;
      let emitted = false;
      for await (const { fullText } of this.tabSession.promptStreaming(prompt, abort.signal)) {
        if (abort.signal.aborted || !this.mounted || this.activeRequestId !== requestId) return;
        if (fullText.trim()) emitted = true;
        this.view?.updateFollowUpAnswer(fullText, this.serpResults);
      }
      if (!abort.signal.aborted && this.mounted && this.activeRequestId === requestId) {
        if (!emitted) {
          this.view?.renderError("On-device AI returned an empty reply. Please try rephrasing.");
        } else {
          this.view?.finishFollowUpStream();
        }
        this.activeRequestId = null;
        this.activeKind = null;
      }
    } catch (error) {
      if (abort.signal.aborted || !this.mounted || this.activeRequestId !== requestId) return;
      console.warn("[AltView LocalAI] tab follow-up failed:", error);
      this.view?.renderError(
        error instanceof Error ? error.message : "Failed to answer follow-up.",
      );
      this.activeRequestId = null;
      this.activeKind = null;
    } finally {
      if (this.tabAbort === abort) this.tabAbort = null;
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
      type: this.useTabRunner ? "PREPARE_CONTEXT" : "START",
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

    const requestId = `req-${++this.requestCounter}`;
    this.activeRequestId = requestId;
    this.activeKind = "followup";
    this.view.appendFollowUpUser(trimmed);

    if (this.useTabRunner) {
      void this.runTabFollowUp(requestId, trimmed);
      return;
    }

    const wasDisconnected = this.port === null;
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
    this.tabAbort?.abort();
    this.tabAbort = null;
    if (this.activeRequestId) {
      const id = this.activeRequestId;
      this.activeRequestId = null;
      if (this.activeKind === "overview") this.view?.finishOverviewStream();
      else if (this.activeKind === "followup") this.view?.finishFollowUpStream();
      this.activeKind = null;
      if (!this.useTabRunner) {
        this.postMessage({ type: "ABORT", requestId: id });
      }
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
    this.tabAbort?.abort();
    this.tabAbort = null;
    this.tabSession?.destroy();
    this.tabSession = null;
    if (this.activeRequestId && this.port && !this.useTabRunner) {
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
