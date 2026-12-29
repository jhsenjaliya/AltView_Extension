import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleSearchAdapter } from "../../src/content/adapters/google-search-adapter";
import { DEFAULT_PREFERENCES } from "../../src/shared/constants";
import type { LocalAiClientMessage, LocalAiServerMessage } from "../../src/shared/local-ai-protocol";

function renderGooglePage(opts: { query?: string; withKnowledgePanel?: boolean } = {}) {
  const query = opts.query ?? "vitest vs jest performance";
  history.replaceState(null, "", `/search?q=${encodeURIComponent(query)}`);
  const rhsHtml = opts.withKnowledgePanel
    ? `<div id="rhs" style="width: 340px;"><div class="kp-wholepage"><h2>Vitest</h2><p>Knowledge panel details.</p></div></div>`
    : "";
  document.body.innerHTML = `
    <div id="searchform"><textarea name="q">${query}</textarea></div>
    <div id="rcnt" style="display: grid; grid-template-columns: 180px 652px 372px;">
      <div id="center_col" style="grid-column: 2 / 3;">
        <div id="search">
          <div id="rso">
            <div class="MjjYud">
              <div class="tF2Cxc">
                <a href="https://vitest.dev/guide/"><h3>Vitest Guide</h3></a>
                <div class="VwiC3b">Fast Vite-native unit testing framework.</div>
              </div>
            </div>
            <div class="MjjYud">
              <div class="tF2Cxc">
                <a href="https://jestjs.io/"><h3>Jest</h3></a>
                <div class="VwiC3b">Delightful JavaScript testing framework.</div>
              </div>
            </div>
          </div>
        </div>
      </div>
      ${rhsHtml}
    </div>
  `;

  if (opts.withKnowledgePanel) {
    const rhs = document.getElementById("rhs")!;
    Object.defineProperty(rhs, "clientWidth", { value: 340, configurable: true });
    Object.defineProperty(rhs, "offsetWidth", { value: 340, configurable: true });
    rhs.getBoundingClientRect = () =>
      ({ x: 860, y: 100, left: 860, top: 100, right: 1200, bottom: 520, width: 340, height: 420, toJSON: () => ({}) } as DOMRect);
  }
}

function installMockChromePort() {
  const sentToBg: LocalAiClientMessage[] = [];
  const messageListeners: Array<(msg: LocalAiServerMessage) => void> = [];
  const disconnect = vi.fn();

  const port = {
    postMessage: vi.fn((msg: LocalAiClientMessage) => sentToBg.push(msg)),
    disconnect,
    onMessage: { addListener: (fn: (msg: LocalAiServerMessage) => void) => messageListeners.push(fn) },
    onDisconnect: { addListener: vi.fn() },
  };

  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      connect: vi.fn(() => port),
    },
    storage: {
      local: {
        get: vi.fn(async () => ({})),
        set: vi.fn(async () => undefined),
      },
    },
    extension: { inIncognitoContext: false },
  };

  const emitFromBg = (msg: LocalAiServerMessage) => {
    for (const fn of messageListeners) fn(msg);
  };

  return { port, sentToBg, emitFromBg, disconnect };
}

describe("GoogleSearchAdapter Local AI Overview integration", () => {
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

  it("mounts Local AI Overview only once output streams, and cleans up on restore", async () => {
    const { sentToBg, emitFromBg, disconnect } = installMockChromePort();
    renderGooglePage();
    adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchLocalAiOverview: true });

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(adapter.apply(document, probe)).toBe(true);

    const side = document.getElementById("myspace-google-side");
    expect(side).not.toBeNull();

    emitFromBg({ type: "AVAILABILITY", state: "available", historyConnected: false });
    await new Promise((r) => setTimeout(r, 20));

    // Reserved card mounts immediately once qualified so streaming content does not shift layout
    const startMsg = sentToBg.find((m) => m.type === "START");
    expect(startMsg).toBeDefined();
    const card = side?.querySelector("[data-altview-local-ai]");
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("Checking on-device AI readiness");
    expect(document.getElementById("altview-local-ai-overview-styles")?.textContent).toContain("min-height: 312px;");
    expect(document.getElementById("altview-local-ai-status")).toBeNull();

    // STATUS updates drive accurate loading/synthesizing progression before first chunk
    const reqId = (startMsg as Extract<LocalAiClientMessage, { type: "START" }>).requestId;
    emitFromBg({
      type: "STATUS",
      requestId: reqId,
      phase: "loading",
      message: "Loading on-device AI model…",
    });
    expect(card?.textContent).toContain("Loading on-device AI model…");

    // Streams content in place and strips any redundant "Local AI Overview:" prefix
    emitFromBg({
      type: "CONTEXT_SUMMARY",
      requestId: reqId,
      serpCount: 2,
      historyItems: [],
      historyConnected: false,
      usedHistory: false,
    });
    emitFromBg({
      type: "CHUNK",
      requestId: reqId,
      delta: "Local AI Overview: Vitest is faster [1].",
      fullText: "Local AI Overview: Vitest is faster [1].",
    });
    emitFromBg({ type: "DONE", requestId: reqId });
    await new Promise((r) => setTimeout(r, 20));

    expect(side?.querySelector("[data-altview-local-ai]")?.textContent).toContain("Vitest is faster");
    expect(side?.querySelector(".altview-local-ai-body")?.textContent).not.toContain("Local AI Overview:");

    // Regression check: our own <h2>AI Overview</h2> must never trigger native AI Overview self-invalidation
    const reprobe = adapter.probe(document);
    expect(reprobe.status).toBe("eligible");
    expect(reprobe.reason).toBe("transformed");

    // Restore cleanly removes Local AI Overview and sends ABORT if active
    adapter.restore();
    expect(document.querySelector("[data-altview-local-ai]")).toBeNull();
    expect(disconnect).toHaveBeenCalled();
  });

  it("caches completed Local AI Overview across config changes and clears cache on Regenerate", async () => {
    const { sentToBg, emitFromBg } = installMockChromePort();
    renderGooglePage();
    adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchLocalAiOverview: true });

    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    emitFromBg({ type: "AVAILABILITY", state: "available", historyConnected: false });
    await new Promise((r) => setTimeout(r, 20));

    const firstStart = sentToBg.find((m) => m.type === "START") as Extract<LocalAiClientMessage, { type: "START" }>;
    expect(firstStart).toBeDefined();
    emitFromBg({ type: "CHUNK", requestId: firstStart.requestId, delta: "Cached summary [1].", fullText: "Cached summary [1]." });
    emitFromBg({ type: "DONE", requestId: firstStart.requestId });
    await new Promise((r) => setTimeout(r, 20));

    // Config change restores & re-applies, but must reuse cached overview without another START
    adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchLocalAiOverview: true, googleSearchResultDensity: "compact" });
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    await new Promise((r) => setTimeout(r, 20));

    expect(sentToBg.filter((m) => m.type === "START")).toHaveLength(1);
    expect(document.querySelector("[data-altview-local-ai]")?.textContent).toContain("Cached summary");

    // Clicking Regenerate clears the cache and starts a fresh request
    const regenBtn = document.querySelector<HTMLButtonElement>('[aria-label="Regenerate Local AI Overview"]')!;
    regenBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(sentToBg.filter((m) => m.type === "START")).toHaveLength(2);
  });

  it("keeps the overview regenerated without history as the cached one for the query", async () => {
    const { sentToBg, emitFromBg } = installMockChromePort();
    const sendMessage = vi.fn(async (_message: Record<string, unknown>) => ({ entry: null }));
    Object.assign((globalThis as unknown as { chrome: { runtime: object } }).chrome.runtime, { sendMessage });
    renderGooglePage();
    adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchLocalAiOverview: true });
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    await new Promise((r) => setTimeout(r, 20)); // the cache is asked first
    emitFromBg({ type: "AVAILABILITY", state: "available", historyConnected: false });
    await new Promise((r) => setTimeout(r, 20));

    const finish = async (text: string, usedHistory: boolean) => {
      const starts = sentToBg.filter((m) => m.type === "START") as Array<Extract<LocalAiClientMessage, { type: "START" }>>;
      const requestId = starts[starts.length - 1]!.requestId;
      const historyItems = usedHistory ? [{ label: "old search", source: "search-log" as const, timestamp: 1 }] : [];
      emitFromBg({ type: "CONTEXT_SUMMARY", requestId, serpCount: 2, historyItems, historyConnected: false, usedHistory });
      emitFromBg({ type: "CHUNK", requestId, delta: text, fullText: text });
      emitFromBg({ type: "DONE", requestId });
      await new Promise((r) => setTimeout(r, 40));
    };
    await finish("With history.", true);
    const retry = Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Retry without history")!;
    retry.click();
    await new Promise((r) => setTimeout(r, 20));
    await finish("Without history.", false);

    const cacheCalls = sendMessage.mock.calls.map(([message]) => message).filter((m) => m.action !== undefined);
    expect(new Set(cacheCalls.map((m) => m.useHistory))).toEqual(new Set([true]));
    const saved = cacheCalls.filter((m) => m.action === "set").pop() as { entry: { text: string } };
    expect(saved.entry.text).toBe("Without history.");
  });

  it("attaches dual-edge resize handles on Local AI Overview, remembers custom width, and updates without regenerating", async () => {
    const { sentToBg, emitFromBg } = installMockChromePort();
    renderGooglePage();
    adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchLocalAiOverview: true, googleSearchAiOverviewWidthPct: 52000 / window.innerWidth });

    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    emitFromBg({ type: "AVAILABILITY", state: "available", historyConnected: false });
    await new Promise((r) => setTimeout(r, 20));

    const firstStart = sentToBg.find((m) => m.type === "START") as Extract<LocalAiClientMessage, { type: "START" }>;
    emitFromBg({ type: "CHUNK", requestId: firstStart.requestId, delta: "Resizable summary.", fullText: "Resizable summary." });
    emitFromBg({ type: "DONE", requestId: firstStart.requestId });
    await new Promise((r) => setTimeout(r, 20));

    const side = document.getElementById("myspace-google-side")!;
    const card = side.querySelector<HTMLElement>(":scope > .altview-local-ai-card")!;
    expect(card.style.width).toBe("520px");
    expect(side.style.width).toBe("100%");
    expect(card.querySelector('[data-altview-ai-resize="true"][data-edge="left"]')).not.toBeNull();
    expect(card.querySelector('[data-altview-ai-resize="true"][data-edge="right"]')).not.toBeNull();

    // Updating googleSearchAiOverviewWidthPx applies in place without re-running Local AI
    adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchLocalAiOverview: true, googleSearchAiOverviewWidthPct: 64000 / window.innerWidth });
    expect(card.style.width).toBe("640px");
    expect(sentToBg.filter((m) => m.type === "START")).toHaveLength(1);

    adapter.restore();
    expect(document.querySelector("[data-altview-ai-resize]")).toBeNull();
  });

  it("sizes the card as a share of the window until it is dragged, following window resizes", async () => {
    const { emitFromBg } = installMockChromePort();
    renderGooglePage();
    const initial = window.innerWidth;
    const setWindow = (value: number) => Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value });
    try {
      setWindow(1728);
      adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchLocalAiOverview: true });
      expect(adapter.apply(document, adapter.probe(document))).toBe(true);
      await new Promise((r) => setTimeout(r, 20));
      emitFromBg({ type: "AVAILABILITY", state: "available", historyConnected: false });
      await new Promise((r) => setTimeout(r, 20));
      const card = document.querySelector<HTMLElement>(".altview-local-ai-card")!;
      expect(card.style.width).toBe("600px");
      setWindow(1440);
      window.dispatchEvent(new Event("resize"));
      await new Promise((r) => setTimeout(r, 250));
      expect(card.style.width).toBe("500px");
    } finally {
      setWindow(initial);
    }
  });

  it("moves only the dragged edge of the card, and remembers where it was left", async () => {
    const { sentToBg, emitFromBg } = installMockChromePort();
    Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1500 });
    renderGooglePage();
    adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchLocalAiOverview: true, googleSearchAiOverviewWidthPct: 100 / 3 });
    expect(adapter.apply(document, adapter.probe(document))).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    emitFromBg({ type: "AVAILABILITY", state: "available", historyConnected: false });
    await new Promise((r) => setTimeout(r, 20));
    const start = sentToBg.find((m) => m.type === "START") as Extract<LocalAiClientMessage, { type: "START" }>;
    emitFromBg({ type: "CHUNK", requestId: start.requestId, delta: "Summary.", fullText: "Summary." });
    emitFromBg({ type: "DONE", requestId: start.requestId });
    await new Promise((r) => setTimeout(r, 20));

    // Pane: content starts 100px in from x=600; the page ends at 1500.
    const pane = document.getElementById("myspace-google-side")!;
    const card = pane.querySelector<HTMLElement>(":scope > .altview-local-ai-card")!;
    pane.style.paddingLeft = "100px";
    pane.getBoundingClientRect = () => ({ left: 600, width: 900 }) as DOMRect;
    const edges = () => {
      const left = 700 + (Number.parseFloat(card.style.marginLeft) || 0);
      return [left, left + Number.parseFloat(card.style.width)];
    };
    const press = (edge: "left" | "right", key: "ArrowLeft" | "ArrowRight") => card
      .querySelector(`[data-edge="${edge}"]`)!
      .dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey: true, bubbles: true }));

    press("right", "ArrowRight");
    expect(edges()).toEqual([700, 1248]);
    press("left", "ArrowLeft");
    expect(edges()).toEqual([652, 1248]);
    press("left", "ArrowRight");
    press("left", "ArrowRight");
    expect(edges()).toEqual([748, 1248]);
    press("right", "ArrowLeft");
    expect(edges()).toEqual([748, 1200]);
    // The right edge stops at the page margin without pushing the left one.
    for (let i = 0; i < 12; i++) press("right", "ArrowRight");
    const [left, right] = edges();
    expect(left).toBe(748);
    expect(right).toBeLessThanOrEqual(1500);
    expect(right).toBeGreaterThan(1450);

    // Preferences coming back from storage put the card where it was.
    card.style.marginLeft = "0px";
    adapter.configure({
      ...DEFAULT_PREFERENCES, googleSearchLocalAiOverview: true,
      googleSearchAiOverviewWidthPct: 100 / 3, googleSearchAiOverviewOffsetPx: 20,
    });
    expect(edges()).toEqual([720, 1220]);
    delete (document.documentElement as unknown as Record<string, unknown>).clientWidth;
  });

  it("hides Local AI Overview completely and restores page when model is downloadable, unavailable, or errors before output", async () => {
    const { sentToBg, emitFromBg } = installMockChromePort();
    renderGooglePage();
    adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchLocalAiOverview: true });

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(adapter.apply(document, probe)).toBe(true);

    emitFromBg({ type: "AVAILABILITY", state: "downloadable", historyConnected: false });
    await new Promise((r) => setTimeout(r, 20));

    expect(document.querySelector("[data-altview-local-ai]")).toBeNull();
    expect(document.getElementById("myspace-google-side")).toBeNull();
    expect(sentToBg.some((m) => m.type === "START")).toBe(false);
    // Subsequent probe stays dismissed for the same URL rather than re-mounting in a loop
    expect(adapter.probe(document).status).toBe("ineligible");
  });

  it("triggers offline preparation when downloadable and re-enables Local AI Overview once available", async () => {
    let modelState: "downloadable" | "available" = "downloadable";
    (globalThis as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: vi.fn(async () => modelState),
      create: vi.fn(async () => ({ prompt: vi.fn(), destroy: vi.fn() })),
    };

    try {
      installMockChromePort();
      renderGooglePage();
      const invalidate = vi.fn();
      adapter.setInvalidationHandler(invalidate);
      adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchLocalAiOverview: true });

      const probe = adapter.probe(document);
      expect(adapter.apply(document, probe)).toBe(true);
      await new Promise((r) => setTimeout(r, 20));

      // Dismissed while downloadable -> side host cleaned up, no card shown, toolbar indicator active
      expect(document.getElementById("myspace-google-side")).toBeNull();
      expect(document.getElementById("altview-local-ai-status")).not.toBeNull();
      expect(adapter.probe(document).status).toBe("ineligible");

      // Model becomes available -> preparer fires onAvailable via click + check and clears indicator
      modelState = "available";
      document.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));

      expect(invalidate).toHaveBeenCalled();
      expect(document.getElementById("altview-local-ai-status")).toBeNull();
      expect(adapter.probe(document).status).toBe("eligible");
    } finally {
      delete (globalThis as unknown as { LanguageModel?: unknown }).LanguageModel;
    }
  });

  it("does not show an error card and tears down side host if generation fails before first chunk", async () => {
    const { sentToBg, emitFromBg } = installMockChromePort();
    renderGooglePage();
    adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchLocalAiOverview: true });

    const probe = adapter.probe(document);
    expect(adapter.apply(document, probe)).toBe(true);
    emitFromBg({ type: "AVAILABILITY", state: "available", historyConnected: false });
    await new Promise((r) => setTimeout(r, 10));

    const startMsg = sentToBg.find((m) => m.type === "START") as Extract<LocalAiClientMessage, { type: "START" }>;
    emitFromBg({ type: "ERROR", requestId: startMsg.requestId, code: "MODEL_ERROR", message: "Timed out" });
    await new Promise((r) => setTimeout(r, 10));

    expect(document.querySelector("[data-altview-local-ai]")).toBeNull();
    expect(document.getElementById("myspace-google-side")).toBeNull();
    expect(adapter.probe(document).status).toBe("ineligible");
  });

  it("yields cleanly and aborts Local AI Overview when a native Google AI Overview streams in late", async () => {
    const { sentToBg, emitFromBg } = installMockChromePort();
    renderGooglePage();
    adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchLocalAiOverview: true });

    const probe = adapter.probe(document);
    expect(probe.status).toBe("eligible");
    expect(adapter.apply(document, probe)).toBe(true);

    emitFromBg({ type: "AVAILABILITY", state: "available", historyConnected: false });
    await new Promise((r) => setTimeout(r, 10));
    const startMsg = sentToBg.find((m) => m.type === "START") as Extract<LocalAiClientMessage, { type: "START" }>;
    emitFromBg({ type: "CHUNK", requestId: startMsg.requestId, delta: "Draft...", fullText: "Draft..." });
    await new Promise((r) => setTimeout(r, 10));
    expect(document.querySelector("[data-altview-local-ai]")).not.toBeNull();

    // Native AI Overview arrives late
    const nativeAio = document.createElement("div");
    nativeAio.id = "Odp5De";
    nativeAio.innerHTML = "<h2>AI Overview</h2><p>Google's native AI Overview arrived.</p>";
    document.getElementById("center_col")!.prepend(nativeAio);

    const reprobe = adapter.probe(document);
    expect(reprobe.status).toBe("ineligible");
    expect(reprobe.reason).toBe("target-invalidated");

    adapter.restore();
    expect(document.querySelector("[data-altview-local-ai]")).toBeNull();
    expect(sentToBg.some((m) => m.type === "ABORT")).toBe(true);
  });

  it("places Local AI Overview above #rhs Knowledge Panel when configured 'above', and skips when 'keep-only'", async () => {
    const { sentToBg, emitFromBg } = installMockChromePort();
    renderGooglePage({ withKnowledgePanel: true });
    adapter.configure({
      ...DEFAULT_PREFERENCES,
      googleSearchLocalAiOverview: true,
      googleSearchKnowledgePanelMode: "above",
    });

    const probeAbove = adapter.probe(document);
    expect(probeAbove.status).toBe("eligible");
    expect(adapter.apply(document, probeAbove)).toBe(true);

    emitFromBg({ type: "AVAILABILITY", state: "available", historyConnected: false });
    await new Promise((r) => setTimeout(r, 10));
    const startMsg = sentToBg.find((m) => m.type === "START") as Extract<LocalAiClientMessage, { type: "START" }>;
    emitFromBg({ type: "CHUNK", requestId: startMsg.requestId, delta: "Overview.", fullText: "Overview." });
    await new Promise((r) => setTimeout(r, 10));

    const rhs = document.getElementById("rhs")!;
    expect(rhs.firstElementChild?.getAttribute("data-altview-local-ai")).toBe("true");
    expect(rhs.querySelector(".kp-wholepage")).not.toBeNull();

    adapter.restore();

    // Keep-only skips Local AI Overview on Knowledge Panel pages
    renderGooglePage({ withKnowledgePanel: true });
    const adapterKeep = new GoogleSearchAdapter("right");
    adapterKeep.setLocalAiSettleMs(0);
    adapterKeep.configure({
      ...DEFAULT_PREFERENCES,
      googleSearchLocalAiOverview: true,
      googleSearchKnowledgePanelMode: "keep-only",
    });
    const probeKeep = adapterKeep.probe(document);
    expect(probeKeep.status).toBe("ineligible");
  });

  it("respects googleSearchLocalAiOverview === false by not activating when no fallback sections exist", () => {
    installMockChromePort();
    renderGooglePage();
    adapter.configure({ ...DEFAULT_PREFERENCES, googleSearchLocalAiOverview: false });

    const probe = adapter.probe(document);
    expect(probe.status).toBe("ineligible");
  });
});
