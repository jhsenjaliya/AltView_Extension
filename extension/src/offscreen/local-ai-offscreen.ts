import { createDirectLanguageModelRunner } from "../background/research/model-runner";
import type { ModelRunSession } from "../shared/local-ai-protocol";

export const OFFSCREEN_LLM_PORT = "altview-offscreen-llm";

type OffscreenRequest =
  | { type: "AVAILABILITY"; id: string }
  | { type: "CREATE_SESSION"; id: string; systemPrompt: string }
  | { type: "PROMPT"; id: string; sessionId: string; input: string }
  | { type: "ABORT"; id: string }
  | { type: "DESTROY_SESSION"; sessionId: string };

const runner = createDirectLanguageModelRunner();
const sessions = new Map<string, ModelRunSession>();
const aborts = new Map<string, AbortController>();
let sessionCounter = 0;

if (typeof chrome !== "undefined" && chrome.runtime?.onConnect) {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== OFFSCREEN_LLM_PORT) return;
    const portSessions = new Set<string>();

    const safePost = (msg: unknown) => {
      try {
        port.postMessage(msg);
      } catch {
        // Port disconnected
      }
    };

    port.onMessage.addListener((raw: unknown) => {
      const msg = raw as OffscreenRequest | undefined;
      if (!msg || typeof msg.type !== "string") return;

      if (msg.type === "AVAILABILITY") {
        void runner
          .availability()
          .then((state) => safePost({ type: "AVAILABILITY_RESULT", id: msg.id, state }))
          .catch(() => safePost({ type: "AVAILABILITY_RESULT", id: msg.id, state: "unavailable" }));
        return;
      }

      if (msg.type === "CREATE_SESSION") {
        const abort = new AbortController();
        aborts.set(msg.id, abort);
        void runner
          .createSession(msg.systemPrompt, abort.signal)
          .then((session) => {
            aborts.delete(msg.id);
            if (abort.signal.aborted) {
              session.destroy();
              return;
            }
            const sessionId = `s-${++sessionCounter}`;
            sessions.set(sessionId, session);
            portSessions.add(sessionId);
            safePost({ type: "SESSION_CREATED", id: msg.id, sessionId });
          })
          .catch((error) => {
            aborts.delete(msg.id);
            safePost({
              type: "ERROR",
              id: msg.id,
              message: error instanceof Error ? error.message : "Failed to create on-device session.",
            });
          });
        return;
      }

      if (msg.type === "PROMPT") {
        const session = sessions.get(msg.sessionId);
        if (!session) {
          safePost({ type: "ERROR", id: msg.id, message: "Session not found." });
          return;
        }
        const abort = new AbortController();
        aborts.set(msg.id, abort);
        void (async () => {
          try {
            for await (const chunk of session.promptStreaming(msg.input, abort.signal)) {
              if (abort.signal.aborted) return;
              safePost({ type: "CHUNK", id: msg.id, delta: chunk.delta, fullText: chunk.fullText });
            }
            if (!abort.signal.aborted) {
              safePost({ type: "DONE", id: msg.id });
            }
          } catch (error) {
            if (!abort.signal.aborted) {
              safePost({
                type: "ERROR",
                id: msg.id,
                message: error instanceof Error ? error.message : "On-device prompt failed.",
              });
            }
          } finally {
            aborts.delete(msg.id);
          }
        })();
        return;
      }

      if (msg.type === "ABORT") {
        aborts.get(msg.id)?.abort();
        aborts.delete(msg.id);
        return;
      }

      if (msg.type === "DESTROY_SESSION") {
        sessions.get(msg.sessionId)?.destroy();
        sessions.delete(msg.sessionId);
        portSessions.delete(msg.sessionId);
      }
    });

    port.onDisconnect.addListener(() => {
      for (const sessionId of portSessions) {
        sessions.get(sessionId)?.destroy();
        sessions.delete(sessionId);
      }
      portSessions.clear();
    });
  });
}
