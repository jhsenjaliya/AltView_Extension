import { languageModel, MODEL_OPTIONS, type Availability, type ModelSession } from "../../shared/language-model";
import type { ModelRunner, ModelRunSession } from "../../shared/local-ai-protocol";

const SESSION_CREATE_TIMEOUT_MS = 45_000;
const COLD_LOAD_NOTICE_DELAY_MS = 2_000;
const FIRST_TOKEN_TIMEOUT_MS = 6_000;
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

export interface DirectRunnerOptions {
  onStatus?: (message: string) => void;
  sessionCreateTimeoutMs?: number;
}

/**
 * Runs `globalThis.LanguageModel` directly in the current Window/Worker context.
 * Aborts the underlying `LanguageModel.create()` on timeout so Chrome's model queue is never leaked.
 */
export function createDirectLanguageModelRunner(opts: DirectRunnerOptions = {}): ModelRunner {
  const createTimeoutMs = opts.sessionCreateTimeoutMs ?? SESSION_CREATE_TIMEOUT_MS;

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
      const createAbort = new AbortController();
      const forwardAbort = () => createAbort.abort();
      if (signal.aborted) {
        throw new Error("Aborted");
      }
      signal.addEventListener("abort", forwardAbort, { once: true });

      let timedOut = false;
      const coldLoadTimer = setTimeout(() => {
        if (!createAbort.signal.aborted) {
          opts.onStatus?.("Loading Chrome's on-device AI… (first search may take 15–30s)");
        }
      }, COLD_LOAD_NOTICE_DELAY_MS);

      const timeoutTimer = setTimeout(() => {
        timedOut = true;
        createAbort.abort();
      }, createTimeoutMs);

      try {
        const rawPromise = api.create({
          ...MODEL_OPTIONS,
          signal: createAbort.signal,
          monitor(target) {
            target.addEventListener("downloadprogress", (event) => {
              const loaded = (event as unknown as { loaded?: number }).loaded;
              if (typeof loaded === "number" && Number.isFinite(loaded)) {
                const pct = Math.max(0, Math.min(100, Math.round(loaded * 100)));
                opts.onStatus?.(`Preparing Chrome's on-device AI (${pct}%)…`);
              }
            });
          },
        });

        // Clean up a late-resolving session if Chrome ignores AbortSignal during create()
        void rawPromise
          .then((lateSession) => {
            if (createAbort.signal.aborted) {
              try {
                lateSession.destroy();
              } catch {
                // Ignore
              }
            }
          })
          .catch(() => {});

        const session = await Promise.race([
          rawPromise,
          abortPromise(createAbort.signal),
        ]);

        console.info(`[AltView LocalAI] LanguageModel.create() ready in ${Date.now() - started}ms`);
        return wrapModelSession(session, systemPrompt);
      } catch (err) {
        if (timedOut) {
          console.warn(`[AltView LocalAI] LanguageModel.create() timed out after ${createTimeoutMs}ms`);
          throw new Error(
            "Chrome's on-device AI timed out while starting. Open Settings to test on-device AI or check chrome://on-device-internals.",
          );
        }
        throw err;
      } finally {
        clearTimeout(coldLoadTimer);
        clearTimeout(timeoutTimer);
        signal.removeEventListener("abort", forwardAbort);
      }
    },
  };
}

export function createChromeModelRunner(): ModelRunner {
  return createDirectLanguageModelRunner();
}
