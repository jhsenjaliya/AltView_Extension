import {
  detectGoogleSearchTab,
  normalizeGoogleSearchTab,
  type GoogleSearchTab,
} from "../../shared/google-search-tab";
import { languageModel } from "../../shared/language-model";
import {
  LOCAL_AI_PORT_NAME,
  type ContextSummaryItem,
  type LocalAiClientMessage,
  type LocalAiServerMessage,
  type ModelRunSession,
  type SerpResult,
} from "../../shared/local-ai-protocol";
import { buildResearchPrompts, SYSTEM_PROMPT } from "../../background/research/context-ranker";
import { createDirectLanguageModelRunner } from "../../background/research/model-runner";
import { recordResultClick, recordSearchQuery } from "../../shared/local-search-log";
import {
  deleteCachedOverview,
  hasSessionQueryCache,
  readCachedOverview,
  writeCachedOverview,
} from "../../shared/local-ai-cache";
import { extractSearchQuery } from "../local-ai-query";
import { attachResultClickTracker, extractSerpEvidence, findSerpElementByIndex } from "../local-ai-serp";
import { LocalAiOverviewView } from "../local-ai-view";

export type LocalAiUnavailableReason = "not-ready" | "unavailable" | "failed";

export interface CachedLocalAiOverview {
  text: string;
  serpResults: SerpResult[];
  contextSummary: {
    serpCount: number;
    historyItems: ContextSummaryItem[];
    historyConnected: boolean;
    usedHistory: boolean;
  } | null;
  turns: Array<{ user: string; assistant: string }>;
}

export interface MountLocalAiOptions {
  prepend?: boolean;
  tab?: GoogleSearchTab;
  recordCreated: (el: HTMLElement) => void;
  /** Called each time the overview card is inserted into the page. */
  onViewMounted?: (card: HTMLElement) => void;
  settleMs?: number;
  onUnavailable?: (reason: LocalAiUnavailableReason) => void;
  cached?: CachedLocalAiOverview | null;
  onCacheUpdate?: (entry: CachedLocalAiOverview | null) => void;
  cacheTtlMinutes?: number;
}

const DEFAULT_SETTLE_MS = 350;
const PREPARE_CONTEXT_TIMEOUT_MS = 3_000;
// The cache is keyed by (query, useHistory). The card keeps one overview per query, so a reload shows
// the one last generated, including one regenerated without history.
const CACHE_SLOT = true;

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
  private prepareTimer: ReturnType<typeof setTimeout> | null = null;
  private highlightTimer: ReturnType<typeof setTimeout> | null = null;
  private detachClickTracker: (() => void) | null = null;
  private query = "";
  private tab: GoogleSearchTab = "all";
  private serpResults: SerpResult[] = [];
  private paaQuestions: string[] = [];
  private lastOverviewText = "";
  private activeRequestId: string | null = null;
  private activeKind: "overview" | "followup" | null = null;
  private waitingForPrepareRequestId: string | null = null;
  private pendingContextSummary: CachedLocalAiOverview["contextSummary"] = null;
  private lastContextSummary: CachedLocalAiOverview["contextSummary"] = null;
  private completedTurns: Array<{ user: string; assistant: string }> = [];
  private activeFollowUpUser: string | null = null;
  private lastFollowUpText = "";
  private requestCounter = 0;
  private mounted = false;
  private hiddenByUser = false;
  private hasEmittedChunk = false;

  // Direct active-tab LanguageModel runner (preferred over hidden offscreen/SW contexts)
  private readonly tabRunner = createDirectLanguageModelRunner({
    onStatus: (message) => {
      if (this.mounted && !this.hasEmittedChunk) {
        this.view?.updateStatus(message);
      }
    },
  });
  private useTabRunner = false;
  private tabSession: ModelRunSession | null = null;
  private tabSessionPromise: Promise<ModelRunSession> | null = null;
  private tabAbort: AbortController | null = null;

  mount(doc: Document, container: HTMLElement, opts: MountLocalAiOptions): void {
    this.unmount();
    const query = extractSearchQuery(doc);
    if (!query) return;

    this.doc = doc;
    this.container = container;
    this.opts = opts;
    this.query = query;
    this.tab = normalizeGoogleSearchTab(opts.tab ?? detectGoogleSearchTab(doc) ?? "all");
    this.mounted = true;
    this.hiddenByUser = false;

    if (opts.cached?.text.trim()) {
      this.restoreFromCacheEntry(opts.cached);
      return;
    }

    const ttlMinutes = opts.cacheTtlMinutes ?? 60;
    const settleMs = opts.settleMs ?? DEFAULT_SETTLE_MS;
    const startCheck = () => {
      if (!this.mounted || this.hiddenByUser) return;
      if (ttlMinutes > 0 && hasSessionQueryCache()) {
        void readCachedOverview(query, CACHE_SLOT, ttlMinutes, undefined, this.tab).then((stored) => {
          if (!this.mounted || this.hiddenByUser) return;
          if (stored?.text.trim()) {
            this.opts?.onCacheUpdate?.({
              text: stored.text,
              serpResults: stored.serpResults,
              contextSummary: stored.contextSummary,
              turns: stored.turns,
            });
            this.restoreFromCacheEntry(stored);
            return;
          }
          this.connectAndCheckAvailability();
        });
        return;
      }
      this.connectAndCheckAvailability();
    };
    if (settleMs <= 0) {
      startCheck();
    } else {
      this.settleTimer = setTimeout(() => {
        this.settleTimer = null;
        if (this.mounted) startCheck();
      }, settleMs);
    }
  }

  private restoreFromCacheEntry(entry: CachedLocalAiOverview): void {
    this.serpResults = entry.serpResults;
    this.lastOverviewText = entry.text;
    this.lastContextSummary = entry.contextSummary;
    this.completedTurns = [...entry.turns];
    this.hasEmittedChunk = true;
    const view = this.ensureView();
    if (view) {
      if (this.lastContextSummary) {
        view.setContextSummary(
          this.lastContextSummary.serpCount,
          this.lastContextSummary.historyItems,
          this.lastContextSummary.historyConnected,
          this.lastContextSummary.usedHistory,
        );
      }
      view.restoreCachedOverview(entry.text, entry.serpResults, entry.turns);
    }
    this.startSearchLogging();
    this.connectPort();
    if (languageModel()) {
      this.useTabRunner = true;
    }
  }

  private emitCacheUpdate(): void {
    if (!this.lastOverviewText.trim()) return;
    const entry: CachedLocalAiOverview = {
      text: this.lastOverviewText,
      serpResults: this.serpResults,
      contextSummary: this.lastContextSummary,
      turns: [...this.completedTurns],
    };
    this.opts?.onCacheUpdate?.(entry);
    const ttlMinutes = this.opts?.cacheTtlMinutes ?? 60;
    if (ttlMinutes > 0 && !isIncognitoContext()) {
      void writeCachedOverview(this.query, CACHE_SLOT, entry, ttlMinutes, undefined, this.tab);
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
      onRegenerate: () => {
        this.completedTurns = [];
        this.opts?.onCacheUpdate?.(null);
        void deleteCachedOverview(this.query, CACHE_SLOT, this.tab);
        this.startOverview(true);
      },
      onRetryWithoutHistory: () => {
        this.completedTurns = [];
        this.opts?.onCacheUpdate?.(null);
        void deleteCachedOverview(this.query, CACHE_SLOT, this.tab);
        this.startOverview(false);
      },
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

    view.setTab(this.tab);
    this.opts.recordCreated(view.root);
    if (this.opts.prepend && this.container.firstChild) {
      this.container.insertBefore(view.root, this.container.firstChild);
    } else {
      this.container.appendChild(view.root);
    }
    this.view = view;
    this.opts.onViewMounted?.(view.root);
    return view;
  }

  private revealViewForStream(): LocalAiOverviewView | null {
    const isNew = this.view === null;
    const view = this.ensureView();
    if (!view) return null;
    if (isNew) {
      view.beginOverviewStream();
    }
    if (this.pendingContextSummary) {
      const summary = this.pendingContextSummary;
      this.pendingContextSummary = null;
      view.setContextSummary(
        summary.serpCount,
        summary.historyItems,
        summary.historyConnected,
        summary.usedHistory,
      );
    }
    return view;
  }

  private dismissSilently(reason: LocalAiUnavailableReason): void {
    this.pendingContextSummary = null;
    this.activeRequestId = null;
    this.activeKind = null;
    this.view?.destroy();
    this.view = null;
    this.opts?.onUnavailable?.(reason);
  }

  private clearPrepareTimer(): void {
    if (this.prepareTimer !== null) {
      clearTimeout(this.prepareTimer);
      this.prepareTimer = null;
    }
    this.waitingForPrepareRequestId = null;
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
          if (this.useTabRunner && this.waitingForPrepareRequestId && this.waitingForPrepareRequestId === this.activeRequestId) {
            // Graceful degradation: run on-device overview with current page SERP results even if worker disconnected
            const reqId = this.waitingForPrepareRequestId;
            this.clearPrepareTimer();
            this.fallbackRunTabWithoutBackground(reqId);
            return;
          }
          if (!this.useTabRunner && this.activeRequestId) {
            if (!this.view) {
              this.dismissSilently("failed");
            } else {
              this.activeRequestId = null;
              this.activeKind = null;
              this.view.renderError("Connection interrupted. Please try again.");
            }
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

  private handleAvailability(state: "available" | "downloadable" | "downloading" | "unavailable"): void {
    // Only show Local AI Overview when the on-device model is actually available & ready
    if (state !== "available") {
      this.dismissSilently(state === "unavailable" ? "unavailable" : "not-ready");
      return;
    }
    this.startSearchLogging();
    if (this.activeRequestId || this.lastOverviewText) return;
    this.startOverview(true);
  }

  private handleServerMessage(msg: LocalAiServerMessage): void {
    if (!this.mounted || this.hiddenByUser || !msg || typeof msg.type !== "string") return;

    if (msg.type === "AVAILABILITY") {
      if (this.useTabRunner) return;
      this.handleAvailability(msg.state);
      return;
    }

    if (msg.requestId !== this.activeRequestId) return;

    if (msg.type === "STATUS") {
      if (this.activeKind === "overview" && !this.hasEmittedChunk) {
        this.view?.updateStatus(msg.message);
      }
      return;
    }

    if (msg.type === "PREPARED_PROMPT") {
      this.clearPrepareTimer();
      const summary = {
        serpCount: msg.serpCount,
        historyItems: msg.historyItems,
        historyConnected: msg.historyConnected,
        usedHistory: msg.usedHistory,
      };
      this.lastContextSummary = summary;
      if (this.view) {
        this.view.setContextSummary(
          summary.serpCount,
          summary.historyItems,
          summary.historyConnected,
          summary.usedHistory,
        );
      } else {
        this.pendingContextSummary = summary;
      }
      void this.runTabOverview(msg.requestId, msg.systemPrompt, msg.userPrompt);
      return;
    }

    if (msg.type === "CONTEXT_SUMMARY") {
      const summary = {
        serpCount: msg.serpCount,
        historyItems: msg.historyItems,
        historyConnected: msg.historyConnected,
        usedHistory: msg.usedHistory,
      };
      this.lastContextSummary = summary;
      if (this.view) {
        this.view.setContextSummary(
          summary.serpCount,
          summary.historyItems,
          summary.historyConnected,
          summary.usedHistory,
        );
      } else {
        this.pendingContextSummary = summary;
      }
      return;
    }

    if (msg.type === "CHUNK") {
      if (this.activeKind === "overview") {
        if (!msg.fullText.trim()) return;
        this.hasEmittedChunk = true;
        this.lastOverviewText = msg.fullText;
        this.revealViewForStream()?.updateOverviewText(msg.fullText, this.serpResults);
      } else if (this.activeKind === "followup") {
        this.lastFollowUpText = msg.fullText;
        this.view?.updateFollowUpAnswer(msg.fullText, this.serpResults);
      }
      return;
    }

    if (msg.type === "DONE") {
      if (this.activeKind === "overview") {
        if (!this.view || !this.hasEmittedChunk) {
          this.dismissSilently("failed");
          return;
        }
        this.view.finishOverviewStream();
        this.emitCacheUpdate();
      } else if (this.activeKind === "followup") {
        this.view?.finishFollowUpStream();
        if (this.activeFollowUpUser && this.lastFollowUpText.trim()) {
          this.completedTurns.push({ user: this.activeFollowUpUser, assistant: this.lastFollowUpText });
          this.emitCacheUpdate();
        }
        this.activeFollowUpUser = null;
        this.lastFollowUpText = "";
      }
      this.activeRequestId = null;
      this.activeKind = null;
      return;
    }

    if (msg.type === "ERROR") {
      this.clearPrepareTimer();
      if (!this.view || !this.hasEmittedChunk) {
        this.dismissSilently("failed");
        return;
      }
      this.view.renderError(msg.message);
      this.activeRequestId = null;
      this.activeKind = null;
    }
  }

  private fallbackRunTabWithoutBackground(requestId: string): void {
    if (!this.mounted || this.activeRequestId !== requestId) return;
    const { systemPrompt, userPrompt } = buildResearchPrompts(
      {
        requestId,
        query: this.query,
        tab: this.tab,
        serpResults: this.serpResults,
        paaQuestions: this.paaQuestions,
        useHistory: false,
        incognito: isIncognitoContext(),
      },
      [
        ...this.serpResults.map((result) => ({ kind: "serp" as const, result })),
        ...this.paaQuestions.map((question) => ({ kind: "paa" as const, question })),
      ],
    );
    const summary = { serpCount: this.serpResults.length, historyItems: [], historyConnected: false, usedHistory: false };
    if (this.view) {
      this.view.setContextSummary(summary.serpCount, summary.historyItems, summary.historyConnected, summary.usedHistory);
    } else {
      this.pendingContextSummary = summary;
    }
    void this.runTabOverview(requestId, systemPrompt, userPrompt);
  }

  private prewarmTabSession(): AbortController {
    this.tabAbort?.abort();
    this.tabSession?.destroy();
    this.tabSession = null;
    this.tabSessionPromise = null;

    const abort = new AbortController();
    this.tabAbort = abort;
    this.tabSessionPromise = this.tabRunner.createSession(SYSTEM_PROMPT, abort.signal);
    // Prevent unhandled rejection if aborted before runTabOverview awaits it
    this.tabSessionPromise.catch(() => {});
    return abort;
  }

  private async runTabOverview(requestId: string, systemPrompt: string, userPrompt: string): Promise<void> {
    const abort = this.tabAbort ?? new AbortController();
    this.tabAbort = abort;
    const pendingSession = this.tabSessionPromise;
    this.tabSessionPromise = null;

    try {
      this.view?.updateStatus("On-device model ready · Loading it…");
      const session = pendingSession
        ? await pendingSession
        : await this.tabRunner.createSession(systemPrompt, abort.signal);

      if (abort.signal.aborted || !this.mounted || this.activeRequestId !== requestId) {
        session.destroy();
        return;
      }
      this.tabSession = session;

      this.view?.updateStatus("On-device model ready · Synthesizing results…");
      let emitted = false;
      for await (const { fullText } of session.promptStreaming(userPrompt, abort.signal)) {
        if (abort.signal.aborted || !this.mounted || this.activeRequestId !== requestId) return;
        if (fullText.trim()) {
          emitted = true;
          this.hasEmittedChunk = true;
          this.lastOverviewText = fullText;
          this.revealViewForStream()?.updateOverviewText(fullText, this.serpResults);
        }
      }
      if (!abort.signal.aborted && this.mounted && this.activeRequestId === requestId) {
        if (!emitted) {
          if (!this.view || !this.hasEmittedChunk) {
            this.dismissSilently("failed");
          } else {
            this.view.renderError("On-device AI returned an empty response. Try clicking ↻ to regenerate.");
            this.activeRequestId = null;
            this.activeKind = null;
          }
        } else {
          this.view?.finishOverviewStream();
          this.emitCacheUpdate();
          this.activeRequestId = null;
          this.activeKind = null;
        }
      }
    } catch (error) {
      if (abort.signal.aborted || !this.mounted || this.activeRequestId !== requestId) return;
      console.warn("[AltView LocalAI] tab overview failed:", error);
      if (!this.view || !this.hasEmittedChunk) {
        this.dismissSilently("failed");
      } else {
        const msg = error instanceof Error ? error.message : "Failed to generate Local AI Overview.";
        this.view.renderError(msg, { showSettings: msg.includes("Settings") || msg.includes("timed out") });
        this.activeRequestId = null;
        this.activeKind = null;
      }
    } finally {
      if (this.tabAbort === abort) this.tabAbort = null;
    }
  }

  private async createReseededTabSession(signal: AbortSignal): Promise<ModelRunSession> {
    const serpBrief = this.serpResults
      .slice(0, 4)
      .map((r) => `[${r.index}] ${r.title} (${r.domain}): ${r.snippet.slice(0, 110)}`)
      .join("\n");
    const seededSystem = [
      SYSTEM_PROMPT,
      `Original query: ${this.query}`,
      this.tab !== "all" ? `Search tab: ${this.tab}` : "",
      serpBrief ? `Search results:\n${serpBrief}` : "",
      this.lastOverviewText ? `Previous overview:\n${this.lastOverviewText.slice(0, 800)}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    return this.tabRunner.createSession(seededSystem, signal);
  }

  private async runTabFollowUp(requestId: string, message: string): Promise<void> {
    this.tabAbort?.abort();
    const abort = new AbortController();
    this.tabAbort = abort;

    const prompt = `${message}\nAnswer concisely and cite search results [1], [2] when applicable.`;

    const runOnce = async (session: ModelRunSession): Promise<boolean> => {
      let emitted = false;
      for await (const { fullText } of session.promptStreaming(prompt, abort.signal)) {
        if (abort.signal.aborted || !this.mounted || this.activeRequestId !== requestId) return true;
        if (fullText.trim()) emitted = true;
        this.lastFollowUpText = fullText;
        this.view?.updateFollowUpAnswer(fullText, this.serpResults);
      }
      return emitted;
    };

    try {
      if (!this.tabSession) {
        this.tabSession = await this.createReseededTabSession(abort.signal);
      }
      if (abort.signal.aborted || !this.mounted || this.activeRequestId !== requestId) return;

      let emitted: boolean;
      try {
        emitted = await runOnce(this.tabSession);
      } catch (err) {
        if (abort.signal.aborted) throw err;
        // Recover once by re-seeding a fresh session (handles context-window overflow on long chats)
        console.warn("[AltView LocalAI] follow-up session error, re-seeding fresh session:", err);
        this.tabSession.destroy();
        this.tabSession = await this.createReseededTabSession(abort.signal);
        if (abort.signal.aborted || !this.mounted || this.activeRequestId !== requestId) return;
        emitted = await runOnce(this.tabSession);
      }

      if (!abort.signal.aborted && this.mounted && this.activeRequestId === requestId) {
        if (!emitted) {
          this.view?.renderError("On-device AI returned an empty reply. Please try rephrasing.");
        } else {
          this.view?.finishFollowUpStream();
          if (this.activeFollowUpUser && this.lastFollowUpText.trim()) {
            this.completedTurns.push({ user: this.activeFollowUpUser, assistant: this.lastFollowUpText });
            this.emitCacheUpdate();
          }
        }
        this.activeFollowUpUser = null;
        this.lastFollowUpText = "";
        this.activeRequestId = null;
        this.activeKind = null;
      }
    } catch (error) {
      if (abort.signal.aborted || !this.mounted || this.activeRequestId !== requestId) return;
      console.warn("[AltView LocalAI] tab follow-up failed:", error);
      this.view?.renderError(
        error instanceof Error ? error.message : "Failed to answer follow-up.",
      );
      this.activeFollowUpUser = null;
      this.lastFollowUpText = "";
      this.activeRequestId = null;
      this.activeKind = null;
    } finally {
      if (this.tabAbort === abort) this.tabAbort = null;
    }
  }

  private startOverview(useHistory: boolean): void {
    if (!this.doc || !this.mounted) return;

    this.abortActive();
    const { serpResults, paaQuestions } = extractSerpEvidence(this.doc, 8, this.tab);
    this.serpResults = serpResults;
    this.paaQuestions = paaQuestions;
    this.lastOverviewText = "";
    this.pendingContextSummary = null;

    const requestId = `req-${++this.requestCounter}`;
    this.activeRequestId = requestId;
    this.activeKind = "overview";
    this.hasEmittedChunk = false;
    // Reserve the Local AI Overview card space immediately once qualified so streaming text
    // does not shift the page layout as chunks arrive.
    this.revealViewForStream()?.beginOverviewStream("Checking on-device AI readiness…");

    if (this.useTabRunner) {
      this.view?.updateStatus("On-device model ready · Loading it…");
      this.prewarmTabSession();
      this.waitingForPrepareRequestId = requestId;
      this.prepareTimer = setTimeout(() => {
        if (this.waitingForPrepareRequestId === requestId && this.activeRequestId === requestId) {
          this.clearPrepareTimer();
          this.fallbackRunTabWithoutBackground(requestId);
        }
      }, PREPARE_CONTEXT_TIMEOUT_MS);

      const posted = this.postMessage({
        type: "PREPARE_CONTEXT",
        requestId,
        query: this.query,
        tab: this.tab,
        serpResults,
        paaQuestions,
        useHistory,
        incognito: isIncognitoContext(),
      });
      if (!posted) {
        this.clearPrepareTimer();
        this.fallbackRunTabWithoutBackground(requestId);
      }
      return;
    }

    const posted = this.postMessage({
      type: "START",
      requestId,
      query: this.query,
      tab: this.tab,
      serpResults,
      paaQuestions,
      useHistory,
      incognito: isIncognitoContext(),
    });
    if (!posted) {
      if (!this.view) {
        this.dismissSilently("failed");
      } else {
        this.activeRequestId = null;
        this.activeKind = null;
        this.view.renderError("Could not connect to on-device AI. Please reload the page.");
      }
    }
  }

  private sendFollowUp(message: string): void {
    if (!this.mounted || !this.view) return;
    const trimmed = message.trim();
    if (!trimmed) return;

    const requestId = `req-${++this.requestCounter}`;
    this.activeRequestId = requestId;
    this.activeKind = "followup";
    this.activeFollowUpUser = trimmed;
    this.lastFollowUpText = "";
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
    this.clearPrepareTimer();
    this.tabAbort?.abort();
    this.tabAbort = null;
    if (this.tabSessionPromise) {
      const stale = this.tabSessionPromise;
      this.tabSessionPromise = null;
      void stale.then((s) => s.destroy()).catch(() => {});
    }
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
    const el = findSerpElementByIndex(this.doc, index, this.tab);
    if (!el) return;
    if (this.highlightTimer !== null) {
      clearTimeout(this.highlightTimer);
      this.highlightTimer = null;
    }
    el.scrollIntoView?.({ behavior: "smooth", block: "center" });
    el.classList.add("altview-local-ai-highlight");
    this.highlightTimer = setTimeout(() => {
      this.highlightTimer = null;
      el.classList.remove("altview-local-ai-highlight");
    }, 2000);
  }

  unmount(): void {
    this.mounted = false;
    if (this.settleTimer !== null) {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
    if (this.highlightTimer !== null) {
      clearTimeout(this.highlightTimer);
      this.highlightTimer = null;
    }
    this.clearPrepareTimer();
    this.detachClickTracker?.();
    this.detachClickTracker = null;
    this.tabAbort?.abort();
    this.tabAbort = null;
    if (this.tabSessionPromise) {
      const stale = this.tabSessionPromise;
      this.tabSessionPromise = null;
      void stale.then((s) => s.destroy()).catch(() => {});
    }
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
    this.hasEmittedChunk = false;
    this.lastOverviewText = "";
    this.tab = "all";
    this.serpResults = [];
    this.paaQuestions = [];
    this.useTabRunner = false;
    this.pendingContextSummary = null;
    this.lastContextSummary = null;
    this.completedTurns = [];
    this.activeFollowUpUser = null;
    this.lastFollowUpText = "";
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
