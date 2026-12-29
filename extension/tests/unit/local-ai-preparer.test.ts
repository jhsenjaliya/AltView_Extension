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
    const create = vi.fn(async () => {
      state = "downloading";
      return { prompt: vi.fn(), destroy };
    });

    (globalThis as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: vi.fn(async () => state),
      create,
    };

    const doc = document.implementation.createHTMLDocument("Google");
    const onAvailable = vi.fn();
    const preparer = new OnDeviceModelPreparer();
    preparer.start(doc, onAvailable, { pollMs: 15, maxPolls: 10 });

    await new Promise((r) => setTimeout(r, 10));
    expect(create).not.toHaveBeenCalled();
    expect(onAvailable).not.toHaveBeenCalled();

    // User clicks on the page -> satisfies UserActivation and triggers offline create()
    doc.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    expect(create).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(onAvailable).not.toHaveBeenCalled();

    // Model finishes downloading in the background
    state = "available";
    await new Promise((r) => setTimeout(r, 35));
    expect(onAvailable).toHaveBeenCalledTimes(1);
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
