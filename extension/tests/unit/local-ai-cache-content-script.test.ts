import { afterEach, describe, expect, it, vi } from "vitest";
import { readCachedOverview, writeCachedOverview } from "../../src/shared/local-ai-cache";

describe("Local AI cache from a content script", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("goes through the background worker when Chrome refuses session storage to the page", async () => {
    const refused = () => Promise.reject(new Error("Access to storage is not allowed from this context."));
    const sendMessage = vi.fn(async (message: { action: string }) =>
      message.action === "get" ? { entry: { text: "cached" } } : { ok: true },
    );
    vi.stubGlobal("chrome", { storage: { session: { get: refused, set: refused } }, runtime: { sendMessage } });

    expect((await readCachedOverview("solar panels", true, 60))?.text).toBe("cached");
    await writeCachedOverview("solar panels", true, { text: "new", serpResults: [], contextSummary: null, turns: [] }, 60);
    expect(sendMessage.mock.calls.map(([message]) => message.action)).toEqual(["get", "set"]);
  });
});
