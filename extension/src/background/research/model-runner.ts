import { languageModel, MODEL_OPTIONS, type Availability, type ModelSession } from "../../shared/language-model";
import type { ModelRunner, ModelRunSession } from "../../shared/local-ai-protocol";

const OFFSCREEN_URL = "offscreen.html";
const OFFSCREEN_LLM_PORT = "altview-offscreen-llm";
const SESSION_CREATE_TIMEOUT_MS = 12_000;
const FIRST_TOKEN_TIMEOUT_MS = 6_000;
const PROMPT_FALLBACK_TIMEOUT_MS = 20_000;

/**
 * Chrome's Prompt API `promptStreaming()` has varied between yielding incremental deltas
 * and cumulative full text across Chrome versions. This helper normalizes both safely.
 */
export function normalizeStreamChunk(
  accumulated: string,
  chunk: string,
): { delta: string; fullText: string } {
  if (!chunk) return { delta: "", fullText: accumulated };
  if (accumulated && chunk.startsWith(accumulated)) {
    const delta = chunk.slice(accumulated.length);
    return { delta, fullText: chunk };
  }
  return { delta: chunk, fullText: accumulated + chunk };
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function abortPromise(signal: AbortSignal): Promise<never> {
  return new Promise<never>((_resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("Aborted"));
      return;
    }
    signal.addEventListener("abort", () => reject(new Error("Aborted")), { once: true });
  });
}

export function wrapModelSession(
  session: ModelSession,
  fallbackSystemPrompt?: string,
  opts?: { firstTokenTimeoutMs?: number; fallbackTimeoutMs?: number },
): ModelRunSession {
  let pendingSystemPrefix = fallbackSystemPrompt ? `${fallbackSystemPrompt}\n\n` : "";
  const firstTokenMs = opts?.firstTokenTimeoutMs ?? FIRST_TOKEN_TIMEOUT_MS;
  const fallbackMs = opts?.fallbackTimeoutMs ?? PROMPT_FALLBACK_TIMEOUT_MS;

  return {
    async *promptStreaming(input: string, signal: AbortSignal) {
      const fullInput = pendingSystemPrefix ? `${pendingSystemPrefix}${input}` : input;
      pendingSystemPrefix = "";
      let accumulated = "";
      const started = Date.now();

      if (typeof session.promptStreaming === "function") {
        const streamAbort = new AbortController();
        const forwardAbort = () => streamAbort.abort();
        signal.addEventListener("abort", forwardAbort, { once: true });

        let timedOutBeforeFirstToken = false;
        let receivedAny = false;
        const firstTokenTimer = setTimeout(() => {
          if (!receivedAny) {
            timedOutBeforeFirstToken = true;
            streamAbort.abort();
          }
        }, firstTokenMs);
        const aborted = abortPromise(streamAbort.signal);

        try {
          const stream = session.promptStreaming(fullInput, { signal: streamAbort.signal }) as
            | ReadableStream<string>
            | AsyncIterable<string>;

          if (stream && typeof (stream as ReadableStream<string>).getReader === "function") {
            const reader = (stream as ReadableStream<string>).getReader();
            try {
              while (!streamAbort.signal.aborted) {
                const { value, done } = await Promise.race([reader.read(), aborted]);
                if (done) break;
                if (!receivedAny) {
                  receivedAny = true;
                  clearTimeout(firstTokenTimer);
                  console.info(`[AltView LocalAI] first streamed chunk in ${Date.now() - started}ms`);
                }
                const next = normalizeStreamChunk(accumulated, String(value ?? ""));
                accumulated = next.fullText;
                if (next.delta) yield next;
              }
            } finally {
              void reader.cancel().catch(() => {});
              try {
                reader.releaseLock();
              } catch {
                // Ignore if already released
              }
            }
          } else {
            const iterator = (stream as AsyncIterable<string>)[Symbol.asyncIterator]();
            while (!streamAbort.signal.aborted) {
              const { value, done } = await Promise.race([iterator.next(), aborted]);
              if (done) break;
              if (!receivedAny) {
                receivedAny = true;
                clearTimeout(firstTokenTimer);
                console.info(`[AltView LocalAI] first streamed chunk in ${Date.now() - started}ms`);
              }
              const next = normalizeStreamChunk(accumulated, String(value ?? ""));
              accumulated = next.fullText;
              if (next.delta) yield next;
            }
          }

          if (receivedAny || signal.aborted) return;
        } catch (err) {
          if (signal.aborted) throw err;
          if (timedOutBeforeFirstToken) {
            console.warn(`[AltView LocalAI] promptStreaming timed out after ${firstTokenMs}ms, falling back to prompt().`);
          } else {
            console.warn("[AltView LocalAI] promptStreaming failed, falling back to prompt():", err);
          }
        } finally {
          clearTimeout(firstTokenTimer);
          signal.removeEventListener("abort", forwardAbort);
        }
      }

      if (signal.aborted) return;
      const fallbackStart = Date.now();
      const full = await withTimeout(
        session.prompt(fullInput, { signal }),
        fallbackMs,
        "On-device AI timed out while generating the overview.",
      );
      console.info(`[AltView LocalAI] prompt() fallback completed in ${Date.now() - fallbackStart}ms`);
      if (!signal.aborted && full) {
        yield { delta: full, fullText: full };
      }
    },
    destroy() {
      try {
        session.destroy();
      } catch {
        // Ignore already-destroyed session errors
      }
    },
  };
}

/** Runs `globalThis.LanguageModel` directly in the current Window/Worker context. */
export function createDirectLanguageModelRunner(): ModelRunner {
  return {
    async availability(): Promise<Availability> {
      const api = languageModel();
      if (!api) return "unavailable";
      try {
        return await api.availability(MODEL_OPTIONS);
      } catch {
        return "unavailable";
      }
    },
    async createSession(systemPrompt: string, signal: AbortSignal): Promise<ModelRunSession> {
      const api = languageModel();
      if (!api) {
        throw new Error("On-device LanguageModel API is unavailable.");
      }
      const started = Date.now();
      const session = await withTimeout(
        api.create({
          ...MODEL_OPTIONS,
          signal,
          monitor() {},
        }),
        SESSION_CREATE_TIMEOUT_MS,
        "Timed out starting Chrome's on-device AI session.",
      );
      console.info(`[AltView LocalAI] LanguageModel.create() ready in ${Date.now() - started}ms`);
      return wrapModelSession(session, systemPrompt);
    },
  };
}

let creatingOffscreen: Promise<void> | null = null;

async function ensureOffscreenDocument(): Promise<boolean> {
  if (typeof chrome === "undefined" || !chrome.offscreen?.createDocument) return false;
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_URL);
  if (typeof chrome.runtime.getContexts === "function") {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT" as chrome.runtime.ContextType],
      documentUrls: [offscreenUrl],
    });
    if (existing.length > 0) return true;
  }
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_URL,
        reasons: ["WORKERS" as chrome.offscreen.Reason],
        justification: "Run Chrome's on-device LanguageModel API in a Window context.",
      })
      .finally(() => {
        creatingOffscreen = null;
      });
  }
  try {
    await creatingOffscreen;
    return true;
  } catch {
    return false;
  }
}

type OffscreenMessage =
  | { type: "AVAILABILITY_RESULT"; id: string; state: Availability }
  | { type: "SESSION_CREATED"; id: string; sessionId: string }
  | { type: "CHUNK"; id: string; delta: string; fullText: string }
  | { type: "DONE"; id: string }
  | { type: "ERROR"; id: string; message: string };

let offscreenMsgCounter = 0;

function createOffscreenRunner(): ModelRunner {
  let sharedPort: chrome.runtime.Port | null = null;
  const listeners = new Map<string, (msg: OffscreenMessage) => void>();

  const getPort = async (): Promise<chrome.runtime.Port> => {
    const ready = await ensureOffscreenDocument();
    if (!ready) throw new Error("Offscreen document unavailable.");
    if (sharedPort) return sharedPort;
    const port = chrome.runtime.connect({ name: OFFSCREEN_LLM_PORT });
    port.onMessage.addListener((raw: unknown) => {
      const msg = raw as OffscreenMessage | undefined;
      if (!msg?.id) return;
      listeners.get(msg.id)?.(msg);
    });
    port.onDisconnect.addListener(() => {
      if (sharedPort === port) sharedPort = null;
      for (const [id, fn] of listeners) {
        fn({ type: "ERROR", id, message: "Offscreen AI runner disconnected." });
      }
      listeners.clear();
    });
    sharedPort = port;
    return port;
  };

  return {
    async availability(): Promise<Availability> {
      try {
        const port = await getPort();
        const id = `avail-${++offscreenMsgCounter}`;
        return await new Promise<Availability>((resolve) => {
          const timer = setTimeout(() => {
            listeners.delete(id);
            resolve("unavailable");
          }, 5000);
          listeners.set(id, (msg) => {
            clearTimeout(timer);
            listeners.delete(id);
            resolve(msg.type === "AVAILABILITY_RESULT" ? msg.state : "unavailable");
          });
          port.postMessage({ type: "AVAILABILITY", id });
        });
      } catch {
        return "unavailable";
      }
    },

    async createSession(systemPrompt: string, signal: AbortSignal): Promise<ModelRunSession> {
      const port = await getPort();
      const id = `create-${++offscreenMsgCounter}`;
      const sessionId = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", onAbort);
          listeners.delete(id);
          try {
            port.postMessage({ type: "ABORT", id });
          } catch {
            // Ignore
          }
          reject(new Error("Timed out starting Chrome's on-device AI session."));
        }, SESSION_CREATE_TIMEOUT_MS + 2000);
        const onAbort = () => {
          clearTimeout(timer);
          listeners.delete(id);
          try {
            port.postMessage({ type: "ABORT", id });
          } catch {
            // Ignore
          }
          reject(new Error("Aborted"));
        };
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
        listeners.set(id, (msg) => {
          clearTimeout(timer);
          signal.removeEventListener("abort", onAbort);
          listeners.delete(id);
          if (msg.type === "SESSION_CREATED") resolve(msg.sessionId);
          else reject(new Error(msg.type === "ERROR" ? msg.message : "Failed to create session."));
        });
        port.postMessage({ type: "CREATE_SESSION", id, systemPrompt });
      });

      return {
        async *promptStreaming(input: string, promptSignal: AbortSignal) {
          const activePort = await getPort();
          const promptId = `prompt-${++offscreenMsgCounter}`;
          const queue: Array<{ delta: string; fullText: string }> = [];
          let done = false;
          let err: Error | null = null;
          let wake: (() => void) | null = null;

          const notify = () => {
            const fn = wake;
            wake = null;
            fn?.();
          };

          const overallTimer = setTimeout(() => {
            if (!done) {
              err = new Error("On-device AI timed out while generating the overview.");
              done = true;
              listeners.delete(promptId);
              try {
                activePort.postMessage({ type: "ABORT", id: promptId });
              } catch {
                // Ignore
              }
              notify();
            }
          }, FIRST_TOKEN_TIMEOUT_MS + PROMPT_FALLBACK_TIMEOUT_MS + 3000);

          const onAbort = () => {
            clearTimeout(overallTimer);
            done = true;
            listeners.delete(promptId);
            try {
              activePort.postMessage({ type: "ABORT", id: promptId });
            } catch {
              // Ignore
            }
            notify();
          };
          promptSignal.addEventListener("abort", onAbort, { once: true });

          listeners.set(promptId, (msg) => {
            if (msg.type === "CHUNK") {
              queue.push({ delta: msg.delta, fullText: msg.fullText });
              notify();
            } else if (msg.type === "DONE") {
              clearTimeout(overallTimer);
              done = true;
              listeners.delete(promptId);
              promptSignal.removeEventListener("abort", onAbort);
              notify();
            } else if (msg.type === "ERROR") {
              clearTimeout(overallTimer);
              err = new Error(msg.message);
              done = true;
              listeners.delete(promptId);
              promptSignal.removeEventListener("abort", onAbort);
              notify();
            }
          });

          activePort.postMessage({ type: "PROMPT", id: promptId, sessionId, input });

          while (!done || queue.length > 0) {
            if (queue.length > 0) {
              yield queue.shift()!;
              continue;
            }
            if (done) break;
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
          }
          clearTimeout(overallTimer);
          if (err && !promptSignal.aborted) throw err;
        },

        destroy() {
          try {
            sharedPort?.postMessage({ type: "DESTROY_SESSION", sessionId });
          } catch {
            // Ignore
          }
        },
      };
    },
  };
}

/**
 * Uses `globalThis.LanguageModel` directly when exposed in the service worker, and
 * automatically delegates to the offscreen Window runner when Chrome restricts
 * `LanguageModel` to Window contexts.
 */
export function createChromeModelRunner(): ModelRunner {
  const direct = createDirectLanguageModelRunner();
  const offscreen = createOffscreenRunner();
  return {
    async availability(): Promise<Availability> {
      const hasDirect = Boolean(languageModel());
      console.info(`[AltView LocalAI] runner mode: ${hasDirect ? "direct-sw" : "offscreen-window"}`);
      if (hasDirect) return direct.availability();
      return offscreen.availability();
    },
    async createSession(systemPrompt: string, signal: AbortSignal): Promise<ModelRunSession> {
      if (languageModel()) return direct.createSession(systemPrompt, signal);
      return offscreen.createSession(systemPrompt, signal);
    },
  };
}
