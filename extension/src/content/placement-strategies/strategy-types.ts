import type {
  DominantCardSize,
  FocalLandmark,
  PlacementDecision,
  UserPreferences,
  ViewportSnapshot,
  WhitespaceCandidate,
} from "../../shared/types";
import type { PlacementSizingModel } from "../placement-engine";

export interface PlacementStrategyContext {
  snapshot: ViewportSnapshot;
  candidates: WhitespaceCandidate[];
  prefs: UserPreferences;
  sizingModel: PlacementSizingModel;
  doc?: Document;
}

export interface PlacementStrategy {
  readonly id: string;
  readonly name: string;

  /**
   * Quick check to see if this strategy is eligible on this page given the current snapshot and preferences.
   */
  canApply(context: PlacementStrategyContext): boolean;

  /**
   * Attempts to solve and synthesize a placement decision. Returns null if this strategy cannot
   * produce a safe, collision-free placement, allowing fallback strategies to try.
   */
  solve(context: PlacementStrategyContext): PlacementDecision | null;
}
