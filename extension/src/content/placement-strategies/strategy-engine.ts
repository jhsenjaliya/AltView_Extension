import type { PlacementDecision } from "../../shared/types";
import { ColumnContinuationStrategy } from "./column-continuation-strategy";
import { HeroCompanionStrategy } from "./hero-companion-strategy";
import type {
  PlacementStrategy,
  PlacementStrategyContext,
} from "./strategy-types";

export class PlacementStrategyEngine {
  private readonly strategies: PlacementStrategy[];

  constructor(customStrategies?: PlacementStrategy[]) {
    this.strategies = customStrategies ?? [
      new HeroCompanionStrategy(),
      new ColumnContinuationStrategy(),
    ];
  }

  registerStrategy(strategy: PlacementStrategy): void {
    this.strategies.push(strategy);
  }

  getStrategies(): readonly PlacementStrategy[] {
    return this.strategies;
  }

  evaluateStrategies(context: PlacementStrategyContext): PlacementDecision | null {
    for (const strategy of this.strategies) {
      try {
        if (strategy.canApply(context)) {
          const decision = strategy.solve(context);
          if (decision && decision.mode !== "hidden") {
            return decision;
          }
        }
      } catch {
        // Graceful error recovery: if an experimental strategy fails, allow fallback to continue
      }
    }
    return null;
  }
}

export const defaultStrategyEngine = new PlacementStrategyEngine();
