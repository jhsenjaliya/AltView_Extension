import { afterEach, describe, expect, it, vi } from "vitest";
import { OnDeviceModelPreparer } from "../../src/content/adapters/local-ai-preparer";

describe("OnDeviceModelPreparer", () => {
  afterEach(() => {
    delete (globalThis as unknown as { LanguageModel?: unknown }).LanguageModel;
    vi.restoreAllMocks();
  });

  it("triggers offline download on user gesture when downloadable and invokes onAvailable once ready", async () => {
    let state: "downloadable" | "downloading" | "available" = "downloadable";
    const destroy = vi.fn();
    const create = vi.fn(async (opts: { monitor?: (target: EventTarget) => void }) => {
      state = "downloading";
      const target = new EventTarget();
      opts.monitor?.(target);
      const ev = new Event("downloadprogress");
      Object.defineProperty(ev, "loaded", { value: 0.65 });
      target.dispatchEvent(ev);
      return { prompt: vi.fn(), destroy };
    });

    (globalThis as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: vi.fn(async () => state),
      create,
    };

    const doc = document.implementation.createHTMLDocument("Google");
    const onAvailable = vi.fn();
    const onProgress = vi.fn();
    const preparer = new OnDeviceModelPreparer();
    preparer.start(doc, onAvailable, { pollMs: 15, maxPolls: 10, onProgress });

    await new Promise((r) => setTimeout(r, 10));
    expect(create).not.toHaveBeenCalled();
    expect(onAvailable).not.toHaveBeenCalled();
    expect(onProgress).toHaveBeenCalledWith({ phase: "downloadable" });

    // User clicks on the page -> satisfies UserActivation and triggers offline create()
    doc.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    expect(create).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(onProgress).toHaveBeenCalledWith({ phase: "downloading", progress: 0.65 });
    expect(onAvailable).not.toHaveBeenCalled();

    // Model finishes downloading in the background
    state = "available";
    await new Promise((r) => setTimeout(r, 35));
    expect(onAvailable).toHaveBeenCalledTimes(1);
  });

  it("waits for another gesture when Chrome does not count the first as a user activation", async () => {
    const create = vi.fn()
      .mockRejectedValueOnce(new DOMException("needs a gesture", "NotAllowedError"))
      .mockResolvedValue({ prompt: vi.fn(), destroy: vi.fn() });
    (globalThis as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: vi.fn(async () => "downloadable"),
      create,
    };

    const doc = document.implementation.createHTMLDocument("Google");
    const preparer = new OnDeviceModelPreparer();
    preparer.start(doc, vi.fn(), { pollMs: 1000 });
    await new Promise((r) => setTimeout(r, 10));
    doc.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await new Promise((r) => setTimeout(r, 10));
    doc.dispatchEvent(new MouseEvent("click"));
    await new Promise((r) => setTimeout(r, 10));

    expect(create).toHaveBeenCalledTimes(2);
    preparer.stop();
  });

  it("stops immediately without polling when availability is unavailable", async () => {
    const availability = vi.fn(async () => "unavailable");
    (globalThis as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability,
      create: vi.fn(),
    };

    const doc = document.implementation.createHTMLDocument("Google");
    const onAvailable = vi.fn();
    const preparer = new OnDeviceModelPreparer();
    preparer.start(doc, onAvailable, { pollMs: 10, maxPolls: 5 });

    await new Promise((r) => setTimeout(r, 40));
    expect(availability).toHaveBeenCalledTimes(1);
    expect(onAvailable).not.toHaveBeenCalled();
  });
});
