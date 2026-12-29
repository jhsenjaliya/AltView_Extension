import {
  LOCAL_AI_PORT_NAME,
  type EvidenceItem,
  type EvidenceSource,
  type LocalAiClientMessage,
  type LocalAiServerMessage,
  type ModelRunner,
  type ModelRunSession,
} from "../../shared/local-ai-protocol";
import { buildResearchPrompts, SYSTEM_PROMPT } from "./context-ranker";
import { createGoogleSerpSource, createLocalHistorySource } from "./evidence-sources";
import { createChromeModelRunner } from "./model-runner";

export interface ResearchPortDeps {
  runner: ModelRunner;
  sources: EvidenceSource[];
  hasHistoryPermission: () => Promise<boolean>;
  openSettings: () => void;
}

function safePost(port: chrome.runtime.Port, msg: LocalAiServerMessage): void {
  try {
    port.postMessage(msg);
  } catch {
    // Port may already be disconnected
  }
}

export function createResearchPortHandler(deps: ResearchPortDeps): (port: chrome.runtime.Port) => void {
  return (port: chrome.runtime.Port) => {
    if (port.name !== LOCAL_AI_PORT_NAME) return;

    let activeSession: ModelRunSession | null = null;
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
      activeSession?.destroy();
      activeSession = null;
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

        // Gather evidence and create/clone the model session in parallel for lower TTFT
        const sessionPromise = deps.runner.createSession(SYSTEM_PROMPT, abort.signal);
        const [results, historyConnected] = await Promise.all([
          Promise.all(deps.sources.map((source) => source.gather(safeRequest, abort.signal).catch(() => []))),
          deps.hasHistoryPermission().catch(() => false),
        ]);
        const gathered: EvidenceItem[] = [];
        for (const batch of results) gathered.push(...batch);
        if (abort.signal.aborted || disconnected) {
          void sessionPromise.then((s) => s.destroy()).catch(() => {});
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

        const session = await sessionPromise;
        if (abort.signal.aborted || disconnected) {
          session.destroy();
          return;
        }
        activeSession = session;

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
  const handler = createResearchPortHandler({
    runner: createChromeModelRunner(),
    sources: [createGoogleSerpSource(), createLocalHistorySource({ hasHistoryPermission })],
    hasHistoryPermission,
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
  });
  chrome.runtime.onConnect.addListener(handler);
}
