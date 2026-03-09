import { AUTO_LEARN_QUIET_PERIOD_MS } from "../shared/constants";

export interface AutoLearnPlacement {
  panelX: number;
  panelY: number;
  panelWidth: number;
  panelHeight: number;
}

export class AutoLearnTimer {
  private timerId: ReturnType<typeof setTimeout> | null = null;
  private readonly onLearn: (placement: AutoLearnPlacement) => void;

  constructor(onLearn: (placement: AutoLearnPlacement) => void) {
    this.onLearn = onLearn;
  }

  start(placement: AutoLearnPlacement): void {
    this.cancel();
    this.timerId = setTimeout(() => {
      this.timerId = null;
      this.onLearn(placement);
    }, AUTO_LEARN_QUIET_PERIOD_MS);
  }

  cancel(): void {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  isRunning(): boolean {
    return this.timerId !== null;
  }

  destroy(): void {
    this.cancel();
  }
}
