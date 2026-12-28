import { languageModel, MODEL_OPTIONS, type Availability, type ModelSession } from "../../shared/language-model";
import type { ModelRunner, ModelRunSession } from "../../shared/local-ai-protocol";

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

function wrapModelSession(session: ModelSession): ModelRunSession {
  return {
    async *promptStreaming(input: string, signal: AbortSignal) {
      let accumulated = "";
      if (typeof session.promptStreaming === "function") {
        const stream = session.promptStreaming(input, { signal });
        for await (const rawChunk of stream) {
          if (signal.aborted) break;
          const next = normalizeStreamChunk(accumulated, String(rawChunk ?? ""));
          accumulated = next.fullText;
          if (next.delta) yield next;
        }
        return;
      }
      // Graceful fallback if only non-streaming prompt() is present
      const full = await session.prompt(input, { signal });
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

export function createChromeModelRunner(): ModelRunner {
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
      const availability = await api.availability(MODEL_OPTIONS);
      if (availability !== "available") {
        throw new Error(`On-device model is not ready (status: ${availability}).`);
      }
      const session = await api.create({
        ...MODEL_OPTIONS,
        signal,
        monitor() {},
        initialPrompts: [{ role: "system", content: systemPrompt }],
      });
      return wrapModelSession(session);
    },
  };
}
