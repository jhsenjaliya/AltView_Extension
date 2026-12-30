import { describe, expect, it, vi } from "vitest";
import {
  createDirectLanguageModelRunner,
  normalizeStreamChunk,
  wrapModelSession,
} from "../../src/background/research/model-runner";
import { createResearchPortHandler, WarmSessionPool } from "../../src/background/research/research-engine";
import {
  LOCAL_AI_PORT_NAME,
  type LocalAiClientMessage,
  type LocalAiServerMessage,
  type ModelRunner,
  type ModelRunSession,
} from "../../src/shared/local-ai-protocol";
import { createGoogleSerpSource } from "../../src/background/research/evidence-sources";

function createFakePort(name = LOCAL_AI_PORT_NAME) {
  const messageListeners: Array<(msg: unknown) => void> = [];
  const disconnectListeners: Array<() => void> = [];
  const sent: LocalAiServerMessage[] = [];
  const port = {
    name,
    postMessage: vi.fn((msg: LocalAiServerMessage) => {
      sent.push(msg);
    }),
    onMessage: {
      addListener: (fn: (msg: unknown) => void) => messageListeners.push(fn),
    },
    onDisconnect: {
      addListener: (fn: () => void) => disconnectListeners.push(fn),
    },
    emitMessage: (msg: LocalAiClientMessage) => {
      for (const fn of messageListeners) fn(msg);
    },
    emitDisconnect: () => {
      for (const fn of disconnectListeners) fn();
    },
  };
  return { port: port as unknown as chrome.runtime.Port & typeof port, sent };
}

describe("model-runner and research-engine", () => {
  it("normalizes both incremental and cumulative streaming chunks without duplication", () => {
    // Incremental
    let acc = "";
    const inc1 = normalizeStreamChunk(acc, "Hello");
    acc = inc1.fullText;
    const inc2 = normalizeStreamChunk(acc, " world");
    expect(inc1).toEqual({ delta: "Hello", fullText: "Hello" });
    expect(inc2).toEqual({ delta: " world", fullText: "Hello world" });

    // Cumulative
    acc = "";
    const cum1 = normalizeStreamChunk(acc, "Hello");
    acc = cum1.fullText;
    const cum2 = normalizeStreamChunk(acc, "Hello world");
    expect(cum1).toEqual({ delta: "Hello", fullText: "Hello" });
    expect(cum2).toEqual({ delta: " world", fullText: "Hello world" });
  });

  it("streams overview and supports follow-up on the same session, then cleans up on disconnect", async () => {
    const destroy = vi.fn();
    let callCount = 0;
    const session: ModelRunSession = {
      async *promptStreaming(_input, _signal) {
        callCount++;
        if (callCount === 1) {
          yield { delta: "Answer ", fullText: "Answer " };
          yield { delta: "[1].", fullText: "Answer [1]." };
        } else {
          yield { delta: "Follow-up reply.", fullText: "Follow-up reply." };
        }
      },
      destroy,
    };
    const runner: ModelRunner = {
      availability: vi.fn(async () => "available" as const),
      createSession: vi.fn(async () => session),
    };
    const openSettings = vi.fn();

    const handler = createResearchPortHandler({
      runner,
      sources: [createGoogleSerpSource()],
      hasHistoryPermission: async () => false,
      openSettings,
    });

    const { port, sent } = createFakePort();
    handler(port);
    await new Promise((r) => setTimeout(r, 10));
    expect(sent[0]).toEqual({ type: "AVAILABILITY", state: "available", historyConnected: false });

    port.emitMessage({
      type: "START",
      requestId: "r1",
      query: "vitest vs jest",
      serpResults: [{ index: 1, title: "Vitest", url: "https://vitest.dev", domain: "vitest.dev", snippet: "Fast." }],
      paaQuestions: [],
      useHistory: false,
    });
    await new Promise((r) => setTimeout(r, 20));

    expect(sent.some((m) => m.type === "CONTEXT_SUMMARY" && m.serpCount === 1)).toBe(true);
    expect(sent.filter((m) => m.type === "CHUNK")).toHaveLength(2);
    expect(sent.some((m) => m.type === "DONE" && m.requestId === "r1")).toBe(true);
    expect(runner.createSession).toHaveBeenCalledTimes(1);

    // Follow-up reuses the same session
    port.emitMessage({ type: "FOLLOW_UP", requestId: "r2", message: "What about speed?" });
    await new Promise((r) => setTimeout(r, 20));
    expect(runner.createSession).toHaveBeenCalledTimes(1);
    expect(sent.some((m) => m.type === "CHUNK" && m.requestId === "r2" && m.fullText === "Follow-up reply.")).toBe(true);
    expect(sent.some((m) => m.type === "DONE" && m.requestId === "r2")).toBe(true);

    // Open settings
    port.emitMessage({ type: "OPEN_SETTINGS", section: "local-ai-overview" });
    expect(openSettings).toHaveBeenCalledTimes(1);

    // Disconnect destroys session
    port.emitDisconnect();
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("re-seeds a fresh session when FOLLOW_UP arrives with priorContext after reconnect", async () => {
    const createSession = vi.fn(async (systemPrompt: string): Promise<ModelRunSession> => {
      expect(systemPrompt).toContain("Original query: vitest vs jest");
      expect(systemPrompt).toContain("Previous overview:\nVitest is faster");
      return {
        async *promptStreaming() {
          yield { delta: "Seeded reply", fullText: "Seeded reply" };
        },
        destroy: vi.fn(),
      };
    });
    const handler = createResearchPortHandler({
      runner: { availability: async () => "available", createSession },
      sources: [],
      hasHistoryPermission: async () => false,
      openSettings: vi.fn(),
    });
    const { port, sent } = createFakePort();
    handler(port);
    await new Promise((r) => setTimeout(r, 10));

    port.emitMessage({
      type: "FOLLOW_UP",
      requestId: "f1",
      message: "Does it support jsdom?",
      priorContext: {
        query: "vitest vs jest",
        overviewText: "Vitest is faster [1].",
        serpResults: [{ index: 1, title: "Vitest", url: "https://vitest.dev", domain: "vitest.dev", snippet: "Fast." }],
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(sent.some((m) => m.type === "CHUNK" && m.fullText === "Seeded reply")).toBe(true);
  });

  it("breaks out of a hung ReadableStream.read() on first-token timeout and falls back to prompt()", async () => {
    const hungStream = new ReadableStream<string>({
      start() {
        // Never enqueues or closes
      },
    });
    const fakeSession = {
      promptStreaming: vi.fn(() => hungStream as unknown as AsyncIterable<string>),
      prompt: vi.fn(async () => "Fallback answer [1]."),
      destroy: vi.fn(),
    };

    const wrapped = wrapModelSession(fakeSession, "System rules", {
      firstTokenTimeoutMs: 40,
      fallbackTimeoutMs: 1000,
    });
    const chunks: string[] = [];
    for await (const c of wrapped.promptStreaming("User query", new AbortController().signal)) {
      chunks.push(c.fullText);
    }
    expect(fakeSession.prompt).toHaveBeenCalledTimes(1);
    expect(chunks).toEqual(["Fallback answer [1]."]);
  });

  it("aborts underlying LanguageModel.create() signal and destroys late session on create timeout", async () => {
    const lateDestroy = vi.fn();
    let capturedSignal: AbortSignal | undefined;
    let resolveLate!: (s: { prompt: () => Promise<string>; destroy: () => void }) => void;

    (globalThis as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: vi.fn(async () => "available"),
      create: vi.fn((opts: { signal?: AbortSignal }) => {
        capturedSignal = opts.signal;
        return new Promise((resolve) => {
          resolveLate = resolve;
        });
      }),
    };

    try {
      const runner = createDirectLanguageModelRunner({ sessionCreateTimeoutMs: 30 });
      await expect(runner.createSession("sys", new AbortController().signal)).rejects.toThrow(
        "timed out while starting",
      );
      expect(capturedSignal?.aborted).toBe(true);

      // Late resolution must destroy the orphaned session
      resolveLate({ prompt: vi.fn(), destroy: lateDestroy });
      await new Promise((r) => setTimeout(r, 10));
      expect(lateDestroy).toHaveBeenCalledTimes(1);
    } finally {
      delete (globalThis as unknown as { LanguageModel?: unknown }).LanguageModel;
    }
  });

  it("emits checking -> loading -> synthesizing STATUS messages and keeps shared session warm in always mode", async () => {
    const baseDestroy = vi.fn();
    const clonedDestroy = vi.fn();
    const clone = vi.fn(async (): Promise<ModelRunSession> => ({
      async *promptStreaming() {
        yield { delta: "Warm ", fullText: "Warm " };
        yield { delta: "reply.", fullText: "Warm reply." };
      },
      destroy: clonedDestroy,
    }));
    const baseSession: ModelRunSession = {
      async *promptStreaming() {
        yield { delta: "Base", fullText: "Base" };
      },
      clone,
      destroy: baseDestroy,
    };
    const runner: ModelRunner = {
      availability: vi.fn(async () => "available" as const),
      createSession: vi.fn(async () => baseSession),
    };
    const pool = new WarmSessionPool(runner);
    const handler = createResearchPortHandler(
      {
        runner,
        sources: [],
        hasHistoryPermission: async () => false,
        openSettings: vi.fn(),
        getKeepWarmConfig: async () => ({ mode: "always", minutes: 10 }),
      },
      pool,
    );

    const p1 = createFakePort();
    handler(p1.port);
    await new Promise((r) => setTimeout(r, 10));
    p1.port.emitMessage({
      type: "START",
      requestId: "w1",
      query: "first",
      serpResults: [],
      paaQuestions: [],
      useHistory: false,
    });
    await new Promise((r) => setTimeout(r, 20));
    const statuses = p1.sent.filter((m) => m.type === "STATUS").map((m) => (m as { phase: string }).phase);
    expect(statuses).toEqual(["checking", "loading", "synthesizing"]);
    p1.port.emitDisconnect();
    expect(baseDestroy).not.toHaveBeenCalled();

    // Second port reuses the warm base session via clone() without calling createSession again
    const p2 = createFakePort();
    handler(p2.port);
    await new Promise((r) => setTimeout(r, 10));
    p2.port.emitMessage({
      type: "START",
      requestId: "w2",
      query: "second",
      serpResults: [],
      paaQuestions: [],
      useHistory: false,
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(runner.createSession).toHaveBeenCalledTimes(1);
    expect(clone).toHaveBeenCalledTimes(2);
    expect(baseDestroy).not.toHaveBeenCalled();

    // Switching mode to "off" destroys the warm base session immediately
    pool.setConfig({ mode: "off", minutes: 10 });
    expect(baseDestroy).toHaveBeenCalledTimes(1);
  });

  it("does not share un-clonable sessions across concurrent acquires", async () => {
    const destroyA = vi.fn();
    const destroyB = vi.fn();
    let count = 0;
    const runner: ModelRunner = {
      availability: vi.fn(async () => "available" as const),
      createSession: vi.fn(async (): Promise<ModelRunSession> => {
        count += 1;
        const destroy = count === 1 ? destroyA : destroyB;
        return {
          async *promptStreaming() {
            yield { delta: "ok", fullText: "ok" };
          },
          destroy,
        };
      }),
    };

    const pool = new WarmSessionPool(runner);
    const ac = new AbortController();
    const first = await pool.acquire("sys", ac.signal);
    const second = await pool.acquire("sys", ac.signal);

    expect(first.shared).toBe(false);
    expect(second.shared).toBe(false);
    expect(first.session).not.toBe(second.session);
    expect(runner.createSession).toHaveBeenCalledTimes(2);

    pool.release(first.session, first.shared);
    pool.release(second.session, second.shared);
    expect(destroyA).toHaveBeenCalledTimes(1);
    expect(destroyB).toHaveBeenCalledTimes(1);
  });
});
