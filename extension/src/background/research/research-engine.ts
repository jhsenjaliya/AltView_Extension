import {
  LOCAL_AI_PORT_NAME,
  type EvidenceItem,
  type EvidenceSource,
  type LocalAiClientMessage,
  type LocalAiServerMessage,
  type ModelRunner,
  type ModelRunSession,
} from "../../shared/local-ai-protocol";
import {
  clearLocalAiQueryCache,
  deleteCachedOverview,
  LOCAL_AI_CACHE_MESSAGE_TYPE,
  readCachedOverview,
  writeCachedOverview,
  type StoredLocalAiCacheEntry,
} from "../../shared/local-ai-cache";
import { getUserPreferences, STORAGE_KEYS } from "../../shared/storage";
import { buildResearchPrompts, SYSTEM_PROMPT } from "./context-ranker";
import { createGoogleSerpSource, createLocalHistorySource } from "./evidence-sources";
import { createChromeModelRunner } from "./model-runner";

export interface KeepWarmConfig {
  mode: "off" | "interval" | "always";
  minutes: number;
}

export interface ResearchPortDeps {
  runner: ModelRunner;
  sources: EvidenceSource[];
  hasHistoryPermission: () => Promise<boolean>;
  openSettings: () => void;
  getKeepWarmConfig?: () => Promise<KeepWarmConfig>;
}

const DEFAULT_KEEP_WARM_CONFIG: KeepWarmConfig = { mode: "always", minutes: 10 };

export class WarmSessionPool {
  private baseSession: ModelRunSession | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private config: KeepWarmConfig = DEFAULT_KEEP_WARM_CONFIG;

  constructor(private readonly runner: ModelRunner) {}

  setConfig(config: KeepWarmConfig): void {
    this.config = config;
    if (config.mode === "off") {
      this.clearTimer();
      this.destroyBase();
    } else if (config.mode === "always") {
      this.clearTimer();
    } else if (this.baseSession) {
      this.scheduleIdleDestroy();
    }
  }

  async acquire(systemPrompt: string, signal: AbortSignal): Promise<{ session: ModelRunSession; shared: boolean }> {
    this.clearTimer();

    if (this.config.mode !== "off" && this.baseSession) {
      if (typeof this.baseSession.clone === "function") {
        try {
          const cloned = await this.baseSession.clone(signal);
          this.scheduleIdleDestroyIfNeeded();
          return { session: cloned, shared: false };
        } catch {
          // Base session was evicted or invalid; fall through and recreate.
          this.destroyBase();
        }
      } else {
        const reused = this.baseSession;
        this.scheduleIdleDestroyIfNeeded();
        return { session: reused, shared: true };
      }
    }

    const session = await this.runner.createSession(systemPrompt, signal);
    if (this.config.mode === "off") {
      return { session, shared: false };
    }
    this.baseSession = session;
    if (typeof session.clone === "function") {
      try {
        const cloned = await session.clone(signal);
        this.scheduleIdleDestroyIfNeeded();
        return { session: cloned, shared: false };
      } catch {
        // Fall back to sharing the base session directly.
      }
    }
    this.scheduleIdleDestroyIfNeeded();
    return { session, shared: true };
  }

  release(session: ModelRunSession | null, isShared: boolean): void {
    if (!session) return;
    if (!isShared) {
      session.destroy();
      return;
    }
    if (this.config.mode === "off") {
      if (this.baseSession === session) this.baseSession = null;
      session.destroy();
      return;
    }
    this.scheduleIdleDestroyIfNeeded();
  }

  invalidate(session: ModelRunSession | null): void {
    if (session && this.baseSession === session) {
      this.destroyBase();
    } else {
      session?.destroy();
    }
  }

  private scheduleIdleDestroyIfNeeded(): void {
    if (this.config.mode === "interval") {
      this.scheduleIdleDestroy();
    } else {
      this.clearTimer();
    }
  }

  private scheduleIdleDestroy(): void {
    this.clearTimer();
    const minutes = Math.max(1, Math.min(1440, Math.round(this.config.minutes || 10)));
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.destroyBase();
    }, minutes * 60_000);
  }

  private clearTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  destroyBase(): void {
    this.clearTimer();
    const stale = this.baseSession;
    this.baseSession = null;
    try {
      stale?.destroy();
    } catch {
      // Ignore already-destroyed session errors
    }
  }
}

function safePost(port: chrome.runtime.Port, msg: LocalAiServerMessage): void {
  try {
    port.postMessage(msg);
  } catch {
    // Port may already be disconnected
  }
}

export function createResearchPortHandler(
  deps: ResearchPortDeps,
  externalPool?: WarmSessionPool,
): (port: chrome.runtime.Port) => void {
  const pool = externalPool ?? new WarmSessionPool(deps.runner);
  return (port: chrome.runtime.Port) => {
    if (port.name !== LOCAL_AI_PORT_NAME) return;

    let activeSession: ModelRunSession | null = null;
    let activeSessionShared = false;
    let activeAbort: AbortController | null = null;
    let activeRequestId: string | null = null;
    let activePrepareAbort: AbortController | null = null;
    let disconnected = false;

    const cleanupSession = () => {
      activeAbort?.abort();
      activeAbort = null;
      activeRequestId = null;
      activePrepareAbort?.abort();
      activePrepareAbort = null;
      const stale = activeSession;
      const wasShared = activeSessionShared;
      activeSession = null;
      activeSessionShared = false;
      pool.release(stale, wasShared);
    };

    const syncKeepWarmConfig = async () => {
      if (!deps.getKeepWarmConfig) {
        // Default to "off" in unit tests that do not supply a keep-warm config provider
        // so existing single-port lifecycle semantics stay explicit unless configured.
        pool.setConfig({ mode: "off", minutes: 10 });
        return;
      }
      try {
        const cfg = await deps.getKeepWarmConfig();
        pool.setConfig(cfg);
      } catch {
        // Keep current config on read error
      }
    };

    const sendAvailability = async () => {
      const [state, historyConnected] = await Promise.all([
        deps.runner.availability(),
        deps.hasHistoryPermission().catch(() => false),
      ]);
      if (!disconnected) {
        safePost(port, { type: "AVAILABILITY", state, historyConnected });
      }
    };

    void sendAvailability();

    const handleStart = async (msg: Extract<LocalAiClientMessage, { type: "START" }>) => {
      cleanupSession();
      const abort = new AbortController();
      activeAbort = abort;
      activeRequestId = msg.requestId;
      const incognito = Boolean(msg.incognito || port.sender?.tab?.incognito);
      const safeRequest = { ...msg, incognito };

      try {
        await syncKeepWarmConfig();
        safePost(port, {
          type: "STATUS",
          requestId: msg.requestId,
          phase: "checking",
          message: "Checking on-device AI readiness…",
        });
        const state = await deps.runner.availability();
        if (abort.signal.aborted || disconnected) return;
        if (state !== "available") {
          safePost(port, {
            type: "ERROR",
            requestId: msg.requestId,
            code: "UNAVAILABLE",
            message: `On-device AI is ${state}.`,
          });
          return;
        }

        safePost(port, {
          type: "STATUS",
          requestId: msg.requestId,
          phase: "loading",
          message: "On-device model ready · Loading it…",
        });
        // Gather evidence and create/clone the model session in parallel for lower TTFT
        const sessionPromise = pool.acquire(SYSTEM_PROMPT, abort.signal);
        const [results, historyConnected] = await Promise.all([
          Promise.all(deps.sources.map((source) => source.gather(safeRequest, abort.signal).catch(() => []))),
          deps.hasHistoryPermission().catch(() => false),
        ]);
        const gathered: EvidenceItem[] = [];
        for (const batch of results) gathered.push(...batch);
        if (abort.signal.aborted || disconnected) {
          void sessionPromise.then(({ session, shared }) => pool.release(session, shared)).catch(() => {});
          return;
        }

        const { userPrompt, usedHistory } = buildResearchPrompts(safeRequest, gathered);

        safePost(port, {
          type: "CONTEXT_SUMMARY",
          requestId: msg.requestId,
          serpCount: safeRequest.serpResults.length,
          historyItems: usedHistory.map((h) => ({
            label: h.label,
            source: h.source,
            timestamp: h.timestamp,
          })),
          historyConnected,
          usedHistory: safeRequest.useHistory && !safeRequest.incognito,
        });

        const { session, shared } = await sessionPromise;
        if (abort.signal.aborted || disconnected) {
          pool.release(session, shared);
          return;
        }
        activeSession = session;
        activeSessionShared = shared;

        safePost(port, {
          type: "STATUS",
          requestId: msg.requestId,
          phase: "synthesizing",
          message: "On-device model ready · Synthesizing results…",
        });

        let emitted = false;
        for await (const { delta, fullText } of session.promptStreaming(userPrompt, abort.signal)) {
          if (abort.signal.aborted || disconnected) return;
          if (fullText.trim()) emitted = true;
          safePost(port, {
            type: "CHUNK",
            requestId: msg.requestId,
            delta,
            fullText,
          });
        }
        if (!abort.signal.aborted && !disconnected) {
          if (!emitted) {
            safePost(port, {
              type: "ERROR",
              requestId: msg.requestId,
              code: "MODEL_ERROR",
              message: "On-device AI returned an empty response. Try clicking ↻ to regenerate.",
            });
          } else {
            safePost(port, { type: "DONE", requestId: msg.requestId });
          }
        }
      } catch (error) {
        if (abort.signal.aborted || disconnected) return;
        console.warn("[AltView LocalAI] overview generation failed:", error);
        safePost(port, {
          type: "ERROR",
          requestId: msg.requestId,
          code: "MODEL_ERROR",
          message: error instanceof Error ? error.message : "Failed to generate Local AI Overview.",
        });
      } finally {
        if (activeAbort === abort) {
          activeAbort = null;
          activeRequestId = null;
        }
      }
    };

    const handleFollowUp = async (msg: Extract<LocalAiClientMessage, { type: "FOLLOW_UP" }>) => {
      activeAbort?.abort();
      const abort = new AbortController();
      activeAbort = abort;
      activeRequestId = msg.requestId;

      try {
        // Re-seed a fresh session if the MV3 worker suspended and the port reconnected
        if (!activeSession && msg.priorContext) {
          const serpBrief = msg.priorContext.serpResults
            .slice(0, 6)
            .map((r) => `[${r.index}] ${r.title} (${r.domain}): ${r.snippet.slice(0, 160)}`)
            .join("\n");
          const seededSystem = [
            SYSTEM_PROMPT,
            `Original query: ${msg.priorContext.query}`,
            serpBrief ? `Search results:\n${serpBrief}` : "",
            `Previous overview:\n${msg.priorContext.overviewText.slice(0, 1200)}`,
          ]
            .filter(Boolean)
            .join("\n\n");
          const seeded = await deps.runner.createSession(seededSystem, abort.signal);
          if (abort.signal.aborted || disconnected || activeAbort !== abort) {
            seeded.destroy();
            return;
          }
          activeSession = seeded;
        }

        if (!activeSession) {
          safePost(port, {
            type: "ERROR",
            requestId: msg.requestId,
            code: "NO_SESSION",
            message: "No active overview session. Regenerate the overview first.",
          });
          return;
        }

        const prompt = `${msg.message.trim().slice(0, 500)}\nAnswer concisely and cite search results [1], [2] when applicable.`;
        let emitted = false;
        for await (const { delta, fullText } of activeSession.promptStreaming(prompt, abort.signal)) {
          if (abort.signal.aborted || disconnected) return;
          if (fullText.trim()) emitted = true;
          safePost(port, {
            type: "CHUNK",
            requestId: msg.requestId,
            delta,
            fullText,
          });
        }
        if (!abort.signal.aborted && !disconnected) {
          if (!emitted) {
            safePost(port, {
              type: "ERROR",
              requestId: msg.requestId,
              code: "MODEL_ERROR",
              message: "On-device AI returned an empty reply. Please try rephrasing.",
            });
          } else {
            safePost(port, { type: "DONE", requestId: msg.requestId });
          }
        }
      } catch (error) {
        if (abort.signal.aborted || disconnected) return;
        console.warn("[AltView LocalAI] follow-up failed:", error);
        safePost(port, {
          type: "ERROR",
          requestId: msg.requestId,
          code: "MODEL_ERROR",
          message: error instanceof Error ? error.message : "Failed to answer follow-up.",
        });
      } finally {
        if (activeAbort === abort) {
          activeAbort = null;
          activeRequestId = null;
        }
      }
    };

    const handlePrepareContext = async (msg: Extract<LocalAiClientMessage, { type: "PREPARE_CONTEXT" }>) => {
      activePrepareAbort?.abort();
      const abort = new AbortController();
      activePrepareAbort = abort;
      const incognito = Boolean(msg.incognito || port.sender?.tab?.incognito);
      const safeRequest = { ...msg, incognito };
      try {
        const [results, historyConnected] = await Promise.all([
          Promise.all(deps.sources.map((source) => source.gather(safeRequest, abort.signal).catch(() => []))),
          deps.hasHistoryPermission().catch(() => false),
        ]);
        if (abort.signal.aborted || disconnected) return;
        const gathered: EvidenceItem[] = [];
        for (const batch of results) gathered.push(...batch);
        const { systemPrompt, userPrompt, usedHistory } = buildResearchPrompts(safeRequest, gathered);
        safePost(port, {
          type: "PREPARED_PROMPT",
          requestId: msg.requestId,
          systemPrompt,
          userPrompt,
          serpCount: safeRequest.serpResults.length,
          historyItems: usedHistory.map((h) => ({
            label: h.label,
            source: h.source,
            timestamp: h.timestamp,
          })),
          historyConnected,
          usedHistory: safeRequest.useHistory && !safeRequest.incognito,
        });
      } catch (error) {
        if (abort.signal.aborted || disconnected) return;
        safePost(port, {
          type: "ERROR",
          requestId: msg.requestId,
          code: "MODEL_ERROR",
          message: error instanceof Error ? error.message : "Failed to gather local context.",
        });
      } finally {
        if (activePrepareAbort === abort) {
          activePrepareAbort = null;
        }
      }
    };

    port.onMessage.addListener((raw: unknown) => {
      const msg = raw as LocalAiClientMessage | undefined;
      if (!msg || typeof msg.type !== "string") return;
      if (msg.type === "START") {
        void handleStart(msg);
      } else if (msg.type === "PREPARE_CONTEXT") {
        void handlePrepareContext(msg);
      } else if (msg.type === "FOLLOW_UP") {
        void handleFollowUp(msg);
      } else if (msg.type === "ABORT") {
        if (!msg.requestId || msg.requestId === activeRequestId) {
          activeAbort?.abort();
          activeAbort = null;
          activeRequestId = null;
        }
      } else if (msg.type === "OPEN_SETTINGS") {
        deps.openSettings();
      }
    });

    port.onDisconnect.addListener(() => {
      disconnected = true;
      cleanupSession();
    });
  };
}

export function installLocalAiOverview(): void {
  if (typeof chrome === "undefined" || !chrome.runtime?.onConnect) return;
  const hasHistoryPermission = async () => {
    try {
      return await chrome.permissions.contains({ permissions: ["history"] });
    } catch {
      return false;
    }
  };
  const runner = createChromeModelRunner();
  const pool = new WarmSessionPool(runner);
  const getKeepWarmConfig = async (): Promise<KeepWarmConfig> => {
    const prefs = await getUserPreferences();
    return {
      mode: prefs.googleSearchLocalAiKeepWarmMode,
      minutes: prefs.googleSearchLocalAiKeepWarmMinutes,
    };
  };
  void getKeepWarmConfig().then((cfg) => pool.setConfig(cfg)).catch(() => {});
  chrome.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== "sync" || !changes[STORAGE_KEYS.USER_PREFERENCES]) return;
    void getKeepWarmConfig().then((cfg) => pool.setConfig(cfg)).catch(() => {});
  });
  const handler = createResearchPortHandler(
    {
      runner,
      sources: [createGoogleSerpSource(), createLocalHistorySource({ hasHistoryPermission })],
      hasHistoryPermission,
      getKeepWarmConfig,
      openSettings: () => {
        try {
          if (chrome.tabs?.create && chrome.runtime?.getURL) {
            void chrome.tabs.create({ url: chrome.runtime.getURL("config.html#local-ai-overview") });
          } else {
            void chrome.runtime.openOptionsPage();
          }
        } catch {
          // Ignore if options page cannot be opened
        }
      },
    },
    pool,
  );
  chrome.runtime.onConnect.addListener(handler);
  chrome.runtime.onMessage?.addListener((message, sender, sendResponse) => {
    if (!message || message.type !== LOCAL_AI_CACHE_MESSAGE_TYPE) return false;
    if (sender?.tab?.incognito) {
      sendResponse({ entry: null });
      return false;
    }
    const action = message.action as string | undefined;
    if (action === "get") {
      void readCachedOverview(
        String(message.query ?? ""),
        Boolean(message.useHistory),
        Number(message.ttlMinutes ?? 0),
        typeof message.now === "number" ? message.now : undefined,
      )
        .then((entry) => sendResponse({ entry }))
        .catch(() => sendResponse({ entry: null }));
      return true;
    }
    if (action === "set") {
      void writeCachedOverview(
        String(message.query ?? ""),
        Boolean(message.useHistory),
        message.entry as Omit<StoredLocalAiCacheEntry, "cachedAt">,
        Number(message.ttlMinutes ?? 0),
        typeof message.now === "number" ? message.now : undefined,
      )
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    if (action === "delete") {
      void deleteCachedOverview(String(message.query ?? ""), Boolean(message.useHistory))
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    if (action === "clear") {
      void clearLocalAiQueryCache()
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    return false;
  });
}
