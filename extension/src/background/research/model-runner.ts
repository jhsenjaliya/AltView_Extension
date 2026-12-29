import { languageModel, MODEL_OPTIONS, type Availability, type ModelSession } from "../../shared/language-model";
import type { ModelRunner, ModelRunSession } from "../../shared/local-ai-protocol";

const OFFSCREEN_URL = "offscreen.html";
const OFFSCREEN_LLM_PORT = "altview-offscreen-llm";
const SESSION_CREATE_TIMEOUT_MS = 15_000;
const FIRST_TOKEN_TIMEOUT_MS = 8_000;
const PROMPT_FALLBACK_TIMEOUT_MS = 25_000;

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

function wrapModelSession(session: ModelSession, fallbackSystemPrompt?: string): ModelRunSession {
  let pendingSystemPrefix = fallbackSystemPrompt ? `${fallbackSystemPrompt}\n\n` : "";

  return {
    async *promptStreaming(input: string, signal: AbortSignal) {
      const fullInput = pendingSystemPrefix ? `${pendingSystemPrefix}${input}` : input;
      pendingSystemPrefix = "";
      let accumulated = "";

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
        }, FIRST_TOKEN_TIMEOUT_MS);

        try {
          const stream = session.promptStreaming(fullInput, { signal: streamAbort.signal }) as
            | ReadableStream<string>
            | AsyncIterable<string>;

          if (stream && typeof (stream as ReadableStream<string>).getReader === "function") {
            const reader = (stream as ReadableStream<string>).getReader();
            try {
              while (!streamAbort.signal.aborted) {
                const { value, done } = await reader.read();
                if (done) break;
                receivedAny = true;
                clearTimeout(firstTokenTimer);
                const next = normalizeStreamChunk(accumulated, String(value ?? ""));
                accumulated = next.fullText;
                if (next.delta) yield next;
              }
            } finally {
              try {
                await reader.cancel();
              } catch {
                // Ignore cancel errors on finished stream
              }
              reader.releaseLock();
            }
          } else {
            for await (const rawChunk of stream as AsyncIterable<string>) {
              if (streamAbort.signal.aborted) break;
              receivedAny = true;
              clearTimeout(firstTokenTimer);
              const next = normalizeStreamChunk(accumulated, String(rawChunk ?? ""));
              accumulated = next.fullText;
              if (next.delta) yield next;
            }
          }

          if (receivedAny || signal.aborted) return;
        } catch (err) {
          if (signal.aborted) throw err;
          if (!timedOutBeforeFirstToken) {
            console.warn("[AltView LocalAI] promptStreaming failed, falling back to prompt():", err);
          } else {
            console.warn("[AltView LocalAI] promptStreaming timed out before first token, falling back to prompt().");
          }
        } finally {
          clearTimeout(firstTokenTimer);
          signal.removeEventListener("abort", forwardAbort);
        }
      }

      if (signal.aborted) return;
      const full = await withTimeout(
        session.prompt(fullInput, { signal }),
        PROMPT_FALLBACK_TIMEOUT_MS,
        "On-device AI timed out while generating the overview.",
      );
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

/** Runs `globalThis.LanguageModel` directly in the current Window/Worker context, with base-session clone caching. */
export function createDirectLanguageModelRunner(): ModelRunner {
  let cachedSystemPrompt: string | null = null;
  let cachedBaseSession: ModelSession | null = null;
  let cachedAvailability: Availability | null = null;

  const createRawSession = async (systemPrompt: string, signal: AbortSignal): Promise<{ session: ModelSession; fallbackPrefix?: string }> => {
    const api = languageModel();
    if (!api) {
      throw new Error("On-device LanguageModel API is unavailable.");
    }
    if (cachedAvailability !== "available") {
      cachedAvailability = await api.availability(MODEL_OPTIONS);
      if (cachedAvailability !== "available") {
        throw new Error(`On-device model is not ready (status: ${cachedAvailability}).`);
      }
    }

    // Fast path: clone pre-warmed base session for the same system prompt
    if (cachedBaseSession && cachedSystemPrompt === systemPrompt && typeof cachedBaseSession.clone === "function") {
      try {
        const cloned = await withTimeout(
          cachedBaseSession.clone({ signal }),
          SESSION_CREATE_TIMEOUT_MS,
          "Timed out cloning on-device AI session.",
        );
        return { session: cloned };
      } catch (err) {
        if (signal.aborted) throw err;
        try {
          cachedBaseSession.destroy();
        } catch {
          // Ignore
        }
        cachedBaseSession = null;
        cachedSystemPrompt = null;
      }
    }

    try {
      const base = await withTimeout(
        api.create({
          ...MODEL_OPTIONS,
          signal,
          monitor() {},
          initialPrompts: [{ role: "system", content: systemPrompt }],
        }),
        SESSION_CREATE_TIMEOUT_MS,
        "Timed out starting on-device AI session.",
      );
      if (typeof base.clone === "function") {
        try {
          cachedBaseSession?.destroy();
        } catch {
          // Ignore
        }
        cachedBaseSession = base;
        cachedSystemPrompt = systemPrompt;
        const cloned = await base.clone({ signal });
        return { session: cloned };
      }
      return { session: base };
    } catch (err) {
      if (signal.aborted) throw err;
      console.warn("[AltView LocalAI] LanguageModel.create with initialPrompts failed, retrying plain create:", err);
      const session = await withTimeout(
        api.create({
          ...MODEL_OPTIONS,
          signal,
          monitor() {},
        }),
        SESSION_CREATE_TIMEOUT_MS,
        "Timed out starting on-device AI session.",
      );
      return { session, fallbackPrefix: systemPrompt };
    }
  };

  return {
    async availability(): Promise<Availability> {
      const api = languageModel();
      if (!api) return "unavailable";
      try {
        const state = await api.availability(MODEL_OPTIONS);
        cachedAvailability = state;
        return state;
      } catch {
        return "unavailable";
      }
    },
    async createSession(systemPrompt: string, signal: AbortSignal): Promise<ModelRunSession> {
      const { session, fallbackPrefix } = await createRawSession(systemPrompt, signal);
      return wrapModelSession(session, fallbackPrefix);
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
      if (languageModel()) return direct.availability();
      return offscreen.availability();
    },
    async createSession(systemPrompt: string, signal: AbortSignal): Promise<ModelRunSession> {
      if (languageModel()) return direct.createSession(systemPrompt, signal);
      return offscreen.createSession(systemPrompt, signal);
    },
  };
}
