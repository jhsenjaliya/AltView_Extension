import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalAiSettingsController } from "../../src/settings/local-ai-controls";
import { STORAGE_KEYS } from "../../src/shared/storage";

function renderControlsDom() {
  document.body.innerHTML = `
    <input id="localAiUseChromeHistory" type="checkbox" />
    <div id="localAiModelStatus"></div>
    <button id="localAiDownloadModel" hidden>Download on-device AI</button>
    <button id="localAiClearHistory">Clear search history</button>
  `;
}

describe("LocalAiSettingsController", () => {
  beforeEach(() => {
    renderControlsDom();
  });

  afterEach(() => {
    document.body.innerHTML = "";
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
    delete (globalThis as unknown as { LanguageModel?: unknown }).LanguageModel;
    vi.restoreAllMocks();
  });

  it("requests and removes optional history permission and reverts checkbox if denied", async () => {
    const request = vi.fn(async () => false);
    const remove = vi.fn(async () => true);
    const contains = vi.fn(async () => false);
    const removeStorage = vi.fn(async () => undefined);
    (globalThis as unknown as { chrome: unknown }).chrome = {
      permissions: { request, remove, contains },
      storage: { local: { remove: removeStorage } },
    };

    const status = vi.fn();
    const controller = new LocalAiSettingsController({ onStatus: status });
    controller.bind();
    await new Promise((r) => setTimeout(r, 10));

    const toggle = document.getElementById("localAiUseChromeHistory") as HTMLInputElement;
    // Denied request reverts checkbox
    toggle.checked = true;
    await controller.handleHistoryToggle();
    expect(request).toHaveBeenCalledWith({ permissions: ["history"] });
    expect(toggle.checked).toBe(false);

    // Granted request keeps checkbox checked
    request.mockResolvedValueOnce(true);
    toggle.checked = true;
    await controller.handleHistoryToggle();
    expect(toggle.checked).toBe(true);

    // Disabling removes permission
    toggle.checked = false;
    await controller.handleHistoryToggle();
    expect(remove).toHaveBeenCalledWith({ permissions: ["history"] });

    // Clear history removes local search log key
    await controller.handleClearHistory();
    expect(removeStorage).toHaveBeenCalledWith(STORAGE_KEYS.LOCAL_SEARCH_LOG);
    expect(status).toHaveBeenCalledWith("Cleared local search history");
  });

  it("shows downloadable button and triggers model download with progress on click", async () => {
    (globalThis as unknown as { chrome: unknown }).chrome = {
      permissions: { contains: vi.fn(async () => false) },
    };
    const destroy = vi.fn();
    const create = vi.fn(async (opts: { monitor?: (t: EventTarget) => void }) => {
      const target = new EventTarget();
      opts.monitor?.(target);
      const ev = new Event("downloadprogress");
      Object.defineProperty(ev, "loaded", { value: 0.5 });
      target.dispatchEvent(ev);
      return { prompt: vi.fn(), destroy };
    });
    (globalThis as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: vi.fn(async () => "downloadable"),
      create,
    };

    const status = vi.fn();
    const controller = new LocalAiSettingsController({ onStatus: status });
    controller.bind();
    await new Promise((r) => setTimeout(r, 10));

    const statusEl = document.getElementById("localAiModelStatus")!;
    const downloadBtn = document.getElementById("localAiDownloadModel") as HTMLButtonElement;
    expect(statusEl.textContent).toContain("Download required");
    expect(downloadBtn.hidden).toBe(false);

    await controller.handleDownloadModel();
    expect(create).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(statusEl.textContent).toBe("On-device AI: Ready");
    expect(downloadBtn.hidden).toBe(true);
  });
});
