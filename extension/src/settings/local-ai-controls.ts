import { languageModel, MODEL_OPTIONS, type Availability } from "../shared/language-model";
import { clearSearchLog } from "../shared/local-search-log";

export interface LocalAiControlsDeps {
  doc?: Document;
  onStatus?: (message: string) => void;
}

export class LocalAiSettingsController {
  private readonly doc: Document;
  private readonly onStatus: (message: string) => void;
  private downloading = false;

  constructor(deps: LocalAiControlsDeps = {}) {
    this.doc = deps.doc ?? document;
    this.onStatus = deps.onStatus ?? (() => {});
  }

  private get historyToggle(): HTMLInputElement | null {
    return this.doc.getElementById("localAiUseChromeHistory") as HTMLInputElement | null;
  }

  private get statusEl(): HTMLElement | null {
    return this.doc.getElementById("localAiModelStatus");
  }

  private get downloadBtn(): HTMLButtonElement | null {
    return this.doc.getElementById("localAiDownloadModel") as HTMLButtonElement | null;
  }

  private get testBtn(): HTMLButtonElement | null {
    return this.doc.getElementById("localAiTestModel") as HTMLButtonElement | null;
  }

  private get clearBtn(): HTMLButtonElement | null {
    return this.doc.getElementById("localAiClearHistory") as HTMLButtonElement | null;
  }

  bind(): void {
    this.historyToggle?.addEventListener("change", () => {
      void this.handleHistoryToggle();
    });
    this.clearBtn?.addEventListener("click", () => {
      void this.handleClearHistory();
    });
    this.downloadBtn?.addEventListener("click", () => {
      void this.handleDownloadModel();
    });
    this.testBtn?.addEventListener("click", () => {
      void this.handleTestModel();
    });
    void this.refresh();
  }

  async refresh(): Promise<void> {
    await Promise.all([this.refreshHistoryPermission(), this.refreshModelAvailability()]);
  }

  async refreshHistoryPermission(): Promise<void> {
    const toggle = this.historyToggle;
    if (!toggle) return;
    try {
      const granted =
        typeof chrome !== "undefined" && chrome.permissions?.contains
          ? await chrome.permissions.contains({ permissions: ["history"] })
          : false;
      toggle.checked = Boolean(granted);
    } catch {
      toggle.checked = false;
    }
  }

  async refreshModelAvailability(): Promise<Availability> {
    const api = languageModel();
    let state: Availability = "unavailable";
    if (api) {
      try {
        state = await api.availability(MODEL_OPTIONS);
      } catch {
        state = "unavailable";
      }
    }
    this.renderAvailability(state);
    return state;
  }

  private renderAvailability(state: Availability, progress?: number): void {
    const status = this.statusEl;
    const downloadBtn = this.downloadBtn;
    const testBtn = this.testBtn;
    if (downloadBtn) {
      downloadBtn.hidden = state !== "downloadable" || this.downloading;
      downloadBtn.disabled = this.downloading;
    }
    if (testBtn) {
      testBtn.hidden = state !== "available";
    }
    if (!status) return;
    if (state === "available") {
      status.textContent = "On-device AI: Ready";
    } else if (state === "downloadable") {
      status.textContent = "On-device AI: Download required (one-time)";
    } else if (state === "downloading") {
      status.textContent =
        typeof progress === "number"
          ? `On-device AI: Downloading (${Math.round(progress * 100)}%)…`
          : "On-device AI: Downloading…";
    } else {
      status.textContent = "On-device AI: Unavailable on this browser";
    }
  }

  async handleHistoryToggle(): Promise<void> {
    const toggle = this.historyToggle;
    if (!toggle) return;
    if (typeof chrome === "undefined" || !chrome.permissions) {
      toggle.checked = false;
      return;
    }
    if (toggle.checked) {
      try {
        const granted = await chrome.permissions.request({ permissions: ["history"] });
        toggle.checked = Boolean(granted);
        this.onStatus(
          granted
            ? "Using history to improve results"
            : "Chrome browsing history permission was not granted",
        );
      } catch {
        toggle.checked = false;
        this.onStatus("Could not request Chrome browsing history permission");
      }
    } else {
      try {
        await chrome.permissions.remove({ permissions: ["history"] });
        this.onStatus("History is no longer used");
      } catch {
        await this.refreshHistoryPermission();
      }
    }
  }

  async handleTestModel(): Promise<void> {
    const api = languageModel();
    const status = this.statusEl;
    const testBtn = this.testBtn;
    if (!api || !status) return;
    if (testBtn) testBtn.disabled = true;
    status.textContent = "On-device AI: Testing session…";
    const started = Date.now();
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 30_000);
    let session: Awaited<ReturnType<typeof api.create>> | undefined;
    try {
      session = await api.create({ ...MODEL_OPTIONS, signal: abort.signal, monitor() {} });
      const reply = await session.prompt("Reply with OK.", { signal: abort.signal });
      const ms = Date.now() - started;
      status.textContent = `On-device AI: Verified (${ms}ms — "${reply.trim().slice(0, 20)}")`;
    } catch (err) {
      const msg = abort.signal.aborted
        ? "Timed out after 30s — check chrome://on-device-internals or chrome://components"
        : (err instanceof Error ? err.message : "Failed");
      status.textContent = `On-device AI test failed: ${msg}`;
    } finally {
      clearTimeout(timer);
      session?.destroy();
      if (testBtn) testBtn.disabled = false;
    }
  }

  async handleClearHistory(): Promise<void> {
    try {
      await clearSearchLog();
      this.onStatus("Cleared local search history");
    } catch {
      this.onStatus("Could not clear local search history");
    }
  }

  async handleDownloadModel(): Promise<void> {
    const api = languageModel();
    if (!api || this.downloading) return;
    this.downloading = true;
    this.renderAvailability("downloading", 0);
    try {
      const session = await api.create({
        ...MODEL_OPTIONS,
        monitor: (target) => {
          target.addEventListener("downloadprogress", (event) => {
            const loaded = (event as unknown as { loaded?: number }).loaded;
            if (typeof loaded === "number") {
              this.renderAvailability("downloading", loaded);
            }
          });
        },
      });
      session.destroy();
      this.downloading = false;
      this.renderAvailability("available");
      this.onStatus("Chrome on-device AI is ready");
    } catch {
      this.downloading = false;
      await this.refreshModelAvailability();
      this.onStatus("Could not download Chrome on-device AI");
    }
  }
}
