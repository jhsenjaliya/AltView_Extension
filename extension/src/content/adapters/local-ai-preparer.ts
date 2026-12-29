import { languageModel, MODEL_OPTIONS } from "../../shared/language-model";

export interface PreparerOptions {
  pollMs?: number;
  maxPolls?: number;
}

const DEFAULT_POLL_MS = 10_000;
const DEFAULT_MAX_POLLS = 30;

/**
 * Silently prepares Chrome's on-device `LanguageModel` in the background when it is
 * `"downloadable"` or `"downloading"`:
 * - On `"downloadable"`, waits for the user's next real interaction (`click` or `keydown`)
 *   to satisfy Chrome's UserActivation rule and trigger the offline download.
 * - Polls `availability()` until Chrome reports `"available"`, then invokes `onAvailable()`.
 * - Never writes to the page DOM.
 */
export class OnDeviceModelPreparer {
  private doc: Document | null = null;
  private onAvailable: (() => void) | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private abort: AbortController | null = null;
  private detachGesture: (() => void) | null = null;
  private active = false;
  private downloadTriggered = false;
  private pollsRemaining = 0;
  private pollMs = DEFAULT_POLL_MS;

  start(doc: Document, onAvailable: () => void, opts: PreparerOptions = {}): void {
    if (this.active && this.doc === doc) return;
    this.stop();

    const api = languageModel();
    if (!api) return;

    this.doc = doc;
    this.onAvailable = onAvailable;
    this.pollMs = opts.pollMs ?? DEFAULT_POLL_MS;
    this.pollsRemaining = opts.maxPolls ?? DEFAULT_MAX_POLLS;
    this.active = true;
    this.downloadTriggered = false;
    this.abort = new AbortController();

    void this.checkAndPrepare();
  }

  private async checkAndPrepare(): Promise<void> {
    if (!this.active || !this.doc) return;
    const api = languageModel();
    if (!api) {
      this.stop();
      return;
    }

    let state: "available" | "downloadable" | "downloading" | "unavailable";
    try {
      state = await api.availability(MODEL_OPTIONS);
    } catch {
      this.stop();
      return;
    }
    if (!this.active) return;

    if (state === "available") {
      const cb = this.onAvailable;
      this.stop();
      cb?.();
      return;
    }

    if (state === "unavailable") {
      this.stop();
      return;
    }

    if (state === "downloadable" && !this.downloadTriggered && !this.detachGesture) {
      this.attachGestureTrigger();
    }

    this.schedulePoll();
  }

  private attachGestureTrigger(): void {
    if (!this.doc || this.detachGesture) return;
    const doc = this.doc;

    const triggerDownload = () => {
      this.detachGesture?.();
      this.detachGesture = null;
      if (!this.active || this.downloadTriggered) return;
      const api = languageModel();
      if (!api || !this.abort) return;

      this.downloadTriggered = true;
      void api
        .create({ ...MODEL_OPTIONS, signal: this.abort.signal, monitor() {} })
        .then((session) => {
          try {
            session.destroy();
          } catch {
            // Ignore
          }
          if (this.active) {
            void this.checkAndPrepare();
          }
        })
        .catch(() => {
          // Download may continue asynchronously; polling will pick up when available
        });
    };

    doc.addEventListener("click", triggerDownload, { capture: true, passive: true });
    doc.addEventListener("keydown", triggerDownload, { capture: true, passive: true });
    this.detachGesture = () => {
      doc.removeEventListener("click", triggerDownload, { capture: true });
      doc.removeEventListener("keydown", triggerDownload, { capture: true });
    };
  }

  private schedulePoll(): void {
    if (!this.active || this.pollTimer !== null || this.pollsRemaining <= 0) return;
    this.pollsRemaining--;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      if (this.active) {
        void this.checkAndPrepare();
      }
    }, this.pollMs);
  }

  stop(): void {
    this.active = false;
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    this.detachGesture?.();
    this.detachGesture = null;
    this.abort?.abort();
    this.abort = null;
    this.doc = null;
    this.onAvailable = null;
    this.downloadTriggered = false;
  }
}
