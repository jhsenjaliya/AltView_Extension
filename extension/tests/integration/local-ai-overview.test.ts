import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleSearchAdapter } from "../../src/content/adapters/google-search-adapter";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";
import { STORAGE_KEYS } from "../../src/shared/storage";
import { createResearchPortHandler } from "../../src/background/research/research-engine";
import { createGoogleSerpSource, createLocalHistorySource } from "../../src/background/research/evidence-sources";
import { LOCAL_AI_PORT_NAME, type ModelRunner, type ModelRunSession } from "../../src/shared/local-ai-protocol";

function createBidirectionalPortPair(name: string) {
  const clientMsgListeners: Array<(msg: unknown) => void> = [];
  const clientDiscListeners: Array<() => void> = [];
  const serverMsgListeners: Array<(msg: unknown) => void> = [];
  const serverDiscListeners: Array<() => void> = [];

  const clientPort = {
    name,
    postMessage: (msg: unknown) => {
      queueMicrotask(() => {
        for (const fn of serverMsgListeners) fn(msg);
      });
    },
    disconnect: () => {
      for (const fn of serverDiscListeners) fn();
    },
    onMessage: { addListener: (fn: (msg: unknown) => void) => clientMsgListeners.push(fn) },
    onDisconnect: { addListener: (fn: () => void) => clientDiscListeners.push(fn) },
  };

  const serverPort = {
    name,
    postMessage: (msg: unknown) => {
      queueMicrotask(() => {
        for (const fn of clientMsgListeners) fn(msg);
      });
    },
    disconnect: () => {
      for (const fn of clientDiscListeners) fn();
    },
    onMessage: { addListener: (fn: (msg: unknown) => void) => serverMsgListeners.push(fn) },
    onDisconnect: { addListener: (fn: () => void) => serverDiscListeners.push(fn) },
  };

  return {
    clientPort: clientPort as unknown as chrome.runtime.Port,
    serverPort: serverPort as unknown as chrome.runtime.Port,
  };
}

describe("Local AI Overview end-to-end integration", () => {
  let origWidth: number;
  let origUrl: string;
  let adapter: GoogleSearchAdapter;

  beforeEach(() => {
    origWidth = window.innerWidth;
    origUrl = location.href;
    Object.defineProperty(window, "innerWidth", { value: 1657, configurable: true });
    adapter = new GoogleSearchAdapter("right");
    adapter.setLocalAiSettleMs(0);
  });

  afterEach(() => {
    adapter.restore();
    document.body.innerHTML = "";
    history.replaceState(null, "", origUrl);
    Object.defineProperty(window, "innerWidth", { value: origWidth, configurable: true });
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
    vi.restoreAllMocks();
  });

  it("streams an overview with local history context, handles follow-up chat, and restores cleanly", async () => {
    const store: Record<string, unknown> = {
      [STORAGE_KEYS.LOCAL_SEARCH_LOG]: [
        {
          id: "prev-1",
          query: "vitest coverage setup",
          normalizedTokens: ["vitest", "coverage", "setup"],
          timestamp: Date.now() - 10 * 60 * 1000,
          clickedResults: [],
        },
      ],
    };

    let releaseFirstChunk!: () => void;
    const firstChunkGate = new Promise<void>((resolve) => {
      releaseFirstChunk = resolve;
    });

    const destroy = vi.fn();
    let turn = 0;
    const runner: ModelRunner = {
      availability: async () => "available",
      createSession: async (): Promise<ModelRunSession> => ({
        async *promptStreaming() {
          turn++;
          if (turn === 1) {
            await firstChunkGate;
            yield { delta: "**Vitest** is faster ", fullText: "**Vitest** is faster " };
            yield { delta: "than Jest [1].\n- Native ESM support [1]", fullText: "**Vitest** is faster than Jest [1].\n- Native ESM support [1]" };
          } else {
            yield { delta: "Yes, v8 coverage is built-in [1].", fullText: "Yes, v8 coverage is built-in [1]." };
          }
        },
        destroy,
      }),
    };

    const bgHandler = createResearchPortHandler({
      runner,
      sources: [createGoogleSerpSource(), createLocalHistorySource({ hasHistoryPermission: async () => false })],
      hasHistoryPermission: async () => false,
      openSettings: vi.fn(),
    });

    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        connect: ({ name }: { name: string }) => {
          const { clientPort, serverPort } = createBidirectionalPortPair(name);
          if (name === LOCAL_AI_PORT_NAME) bgHandler(serverPort);
          return clientPort;
        },
      },
      storage: {
        local: {
          get: async (key: string) => ({ [key]: store[key] }),
          set: async (items: Record<string, unknown>) => {
            Object.assign(store, items);
          },
        },
      },
      extension: { inIncognitoContext: false },
    };

    history.replaceState(null, "", "/search?q=vitest+vs+jest+performance");
    document.body.innerHTML = `
      <div id="searchform"><textarea name="q">vitest vs jest performance</textarea></div>
      <div id="rcnt" style="display: grid; grid-template-columns: 180px 652px 372px;">
        <div id="center_col" style="grid-column: 2 / 3;">
          <div id="search">
            <div id="rso">
              <div class="MjjYud">
                <div class="tF2Cxc">
                  <a href="https://vitest.dev/guide/"><h3>Vitest Guide</h3></a>
                  <div class="VwiC3b">Fast Vite-native unit testing framework with v8 coverage.</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchLocalAiOverview: true });
    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(adapter.apply(document, probe)).toBe(true);

    await new Promise((r) => setTimeout(r, 30));
    // Card reserves space immediately once qualified while model is loading/synthesizing
    const reservedCard = document.querySelector<HTMLElement>("[data-altview-local-ai]");
    expect(reservedCard).not.toBeNull();
    expect(reservedCard?.textContent).toMatch(/Checking on-device AI readiness|Loading on-device AI model|Synthesizing results on-device/);
    expect(document.getElementById("altview-local-ai-overview-styles")?.textContent).toContain("min-height: 312px;");

    releaseFirstChunk();
    await new Promise((r) => setTimeout(r, 60));

    const card = document.querySelector<HTMLElement>("[data-altview-local-ai]");
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("Vitest is faster than Jest");
    const contextToggle = card!.querySelector<HTMLButtonElement>(".altview-local-ai-context-toggle")!;
    expect(contextToggle.textContent).toBe("Context ▸");
    contextToggle.click();
    expect(card?.textContent).toContain("vitest coverage setup");

    // Submit follow-up question
    const input = card!.querySelector<HTMLInputElement>(".altview-local-ai-chat-input")!;
    const form = card!.querySelector<HTMLFormElement>(".altview-local-ai-chat-form")!;
    input.value = "What about coverage?";
    form.dispatchEvent(new Event("submit", { cancelable: true }));

    await new Promise((r) => setTimeout(r, 60));
    expect(card?.textContent).toContain("Yes, v8 coverage is built-in");

    // Restore cleans DOM (including injected style tag) and destroys background LLM session
    adapter.restore();
    expect(document.querySelector("[data-altview-local-ai]")).toBeNull();
    expect(document.getElementById("altview-local-ai-overview-styles")).toBeNull();
    expect(destroy).toHaveBeenCalledTimes(1);
  });
});
