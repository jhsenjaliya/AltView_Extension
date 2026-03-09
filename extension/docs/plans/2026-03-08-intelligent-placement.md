# Intelligent Panel Placement Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Ship curated domain presets for 20+ popular sites and auto-learn placement from user behavior (Phase 1), then add layout skeleton detection with semantic zone scoring (Phase 2).

**Architecture:** Extend the existing `SYSTEM_DOMAIN_PLACEMENT_PRESETS` array with curated entries for top sites. Add an auto-learn timer to `ContentRuntime` that saves successful fresh-detection placements as domain layouts after a 45-second quiet period. Phase 2 adds a new `layout-skeleton.ts` module that detects page structure (main content, sidebars, header/footer) and feeds semantic zone multipliers into the existing candidate scoring pipeline.

**Tech Stack:** TypeScript 5.9, Chrome Extensions API (MV3), esbuild, Vitest

---

## Phase 1: Curated Presets + Auto-Learning

### Task 1: Expand curated domain presets

**Files:**
- Modify: `src/shared/constants.ts:34-52` (expand `SYSTEM_DOMAIN_PLACEMENT_PRESETS`)
- Test: `tests/unit/domain-placement-presets.test.ts`

**Step 1: Write tests for new presets**

Add to `tests/unit/domain-placement-presets.test.ts`:

```typescript
it("resolves YouTube watch preset with path prefix", () => {
  const result = resolveDomainPlacementPreset(
    DEFAULT_PREFERENCES,
    "www.youtube.com",
    "/watch",
  );
  expect(result.source).toBe("system");
  expect(result.preset).not.toBeNull();
  expect(result.preset!.pathPrefix).toBe("/watch");
});

it("resolves GitHub repo preset without path prefix", () => {
  const result = resolveDomainPlacementPreset(
    DEFAULT_PREFERENCES,
    "github.com",
    "/anthropics/claude-code",
  );
  expect(result.source).toBe("system");
  expect(result.preset).not.toBeNull();
});

it("does not resolve preset for unknown domain", () => {
  const result = resolveDomainPlacementPreset(
    DEFAULT_PREFERENCES,
    "www.randomsite123.com",
    "/page",
  );
  expect(result.source).toBe("none");
  expect(result.preset).toBeNull();
});

it("resolves Wikipedia article preset", () => {
  const result = resolveDomainPlacementPreset(
    DEFAULT_PREFERENCES,
    "en.wikipedia.org",
    "/wiki/TypeScript",
  );
  expect(result.source).toBe("system");
  expect(result.preset).not.toBeNull();
});
```

**Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/unit/domain-placement-presets.test.ts`
Expected: FAIL — YouTube, GitHub, Wikipedia presets not found

**Step 3: Add curated presets**

Replace the `SYSTEM_DOMAIN_PLACEMENT_PRESETS` array in `src/shared/constants.ts:34-52` with:

```typescript
export const SYSTEM_DOMAIN_PLACEMENT_PRESETS: DomainPlacementPreset[] = [
  // --- Search engines ---
  {
    hostnamePattern: "www.google.com",
    pathPrefix: "/search",
    panelXPercent: 72,
    panelYPercent: 18,
    panelWidthPercent: 24,
    panelHeightPercent: 60,
    enabled: true,
  },
  {
    hostnamePattern: "www.bing.com",
    pathPrefix: "/search",
    panelXPercent: 74,
    panelYPercent: 16,
    panelWidthPercent: 22,
    panelHeightPercent: 55,
    enabled: true,
  },
  {
    hostnamePattern: "duckduckgo.com",
    panelXPercent: 74,
    panelYPercent: 14,
    panelWidthPercent: 22,
    panelHeightPercent: 50,
    enabled: true,
  },
  // --- Social / Feed ---
  {
    hostnamePattern: "www.reddit.com",
    panelXPercent: 78,
    panelYPercent: 12,
    panelWidthPercent: 20,
    panelHeightPercent: 50,
    enabled: true,
  },
  {
    hostnamePattern: "x.com",
    panelXPercent: 78,
    panelYPercent: 10,
    panelWidthPercent: 18,
    panelHeightPercent: 40,
    enabled: true,
  },
  {
    hostnamePattern: "twitter.com",
    panelXPercent: 78,
    panelYPercent: 10,
    panelWidthPercent: 18,
    panelHeightPercent: 40,
    enabled: true,
  },
  {
    hostnamePattern: "www.linkedin.com",
    pathPrefix: "/feed",
    panelXPercent: 76,
    panelYPercent: 14,
    panelWidthPercent: 20,
    panelHeightPercent: 45,
    enabled: true,
  },
  // --- Video ---
  {
    hostnamePattern: "www.youtube.com",
    pathPrefix: "/watch",
    panelXPercent: 72,
    panelYPercent: 62,
    panelWidthPercent: 24,
    panelHeightPercent: 32,
    enabled: true,
  },
  {
    hostnamePattern: "www.youtube.com",
    panelXPercent: 80,
    panelYPercent: 16,
    panelWidthPercent: 16,
    panelHeightPercent: 40,
    enabled: true,
  },
  {
    hostnamePattern: "www.twitch.tv",
    panelXPercent: 74,
    panelYPercent: 60,
    panelWidthPercent: 22,
    panelHeightPercent: 30,
    enabled: true,
  },
  // --- Dev / Docs ---
  {
    hostnamePattern: "github.com",
    panelXPercent: 78,
    panelYPercent: 16,
    panelWidthPercent: 18,
    panelHeightPercent: 50,
    enabled: true,
  },
  {
    hostnamePattern: "gitlab.com",
    panelXPercent: 78,
    panelYPercent: 16,
    panelWidthPercent: 18,
    panelHeightPercent: 50,
    enabled: true,
  },
  {
    hostnamePattern: "stackoverflow.com",
    panelXPercent: 76,
    panelYPercent: 14,
    panelWidthPercent: 20,
    panelHeightPercent: 50,
    enabled: true,
  },
  {
    hostnamePattern: "news.ycombinator.com",
    panelXPercent: 74,
    panelYPercent: 12,
    panelWidthPercent: 22,
    panelHeightPercent: 55,
    enabled: true,
  },
  {
    hostnamePattern: "dev.to",
    panelXPercent: 76,
    panelYPercent: 14,
    panelWidthPercent: 20,
    panelHeightPercent: 50,
    enabled: true,
  },
  // --- Articles / Wiki ---
  {
    hostnamePattern: "wikipedia.org",
    panelXPercent: 78,
    panelYPercent: 14,
    panelWidthPercent: 18,
    panelHeightPercent: 50,
    enabled: true,
  },
  {
    hostnamePattern: "medium.com",
    panelXPercent: 78,
    panelYPercent: 16,
    panelWidthPercent: 18,
    panelHeightPercent: 45,
    enabled: true,
  },
  // --- E-commerce ---
  {
    hostnamePattern: "www.amazon.com",
    panelXPercent: 80,
    panelYPercent: 60,
    panelWidthPercent: 16,
    panelHeightPercent: 28,
    enabled: true,
  },
  {
    hostnamePattern: "www.ebay.com",
    panelXPercent: 78,
    panelYPercent: 58,
    panelWidthPercent: 18,
    panelHeightPercent: 30,
    enabled: true,
  },
  // --- Email / Productivity ---
  {
    hostnamePattern: "mail.google.com",
    panelXPercent: 82,
    panelYPercent: 68,
    panelWidthPercent: 14,
    panelHeightPercent: 24,
    enabled: true,
  },
  {
    hostnamePattern: "outlook.live.com",
    panelXPercent: 82,
    panelYPercent: 68,
    panelWidthPercent: 14,
    panelHeightPercent: 24,
    enabled: true,
  },
  {
    hostnamePattern: "docs.google.com",
    panelXPercent: 82,
    panelYPercent: 70,
    panelWidthPercent: 14,
    panelHeightPercent: 22,
    enabled: true,
  },
];
```

**Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/unit/domain-placement-presets.test.ts`
Expected: ALL PASS

**Step 5: Commit**

```bash
git add src/shared/constants.ts tests/unit/domain-placement-presets.test.ts
git commit -m "feat: add 22 curated domain placement presets for popular sites"
```

---

### Task 2: Add auto-learn constant

**Files:**
- Modify: `src/shared/constants.ts` (add constant)

**Step 1: Add constant**

Add after `LAYOUT_MAX_DIMENSION` in `src/shared/constants.ts`:

```typescript
export const AUTO_LEARN_QUIET_PERIOD_MS = 45_000;
```

**Step 2: Commit**

```bash
git add src/shared/constants.ts
git commit -m "feat: add auto-learn quiet period constant (45s)"
```

---

### Task 3: Write auto-learn timer tests

**Files:**
- Create: `tests/unit/auto-learn.test.ts`

**Step 1: Write the test file**

```typescript
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AUTO_LEARN_QUIET_PERIOD_MS } from "../../src/shared/constants";

// We test the AutoLearnTimer class in isolation
import { AutoLearnTimer } from "../../src/content/auto-learn";

describe("AutoLearnTimer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("calls onLearn after quiet period elapses", () => {
    const onLearn = vi.fn();
    const timer = new AutoLearnTimer(onLearn);

    timer.start({
      panelX: 800,
      panelY: 100,
      panelWidth: 320,
      panelHeight: 400,
    });

    expect(onLearn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(AUTO_LEARN_QUIET_PERIOD_MS);

    expect(onLearn).toHaveBeenCalledOnce();
    expect(onLearn).toHaveBeenCalledWith({
      panelX: 800,
      panelY: 100,
      panelWidth: 320,
      panelHeight: 400,
    });
  });

  it("does not fire if cancelled before quiet period", () => {
    const onLearn = vi.fn();
    const timer = new AutoLearnTimer(onLearn);

    timer.start({
      panelX: 800,
      panelY: 100,
      panelWidth: 320,
      panelHeight: 400,
    });

    vi.advanceTimersByTime(20_000);
    timer.cancel();
    vi.advanceTimersByTime(30_000);

    expect(onLearn).not.toHaveBeenCalled();
  });

  it("resets timer if start is called again", () => {
    const onLearn = vi.fn();
    const timer = new AutoLearnTimer(onLearn);

    timer.start({
      panelX: 800,
      panelY: 100,
      panelWidth: 320,
      panelHeight: 400,
    });

    vi.advanceTimersByTime(30_000);
    expect(onLearn).not.toHaveBeenCalled();

    // Restart with new placement
    timer.start({
      panelX: 900,
      panelY: 200,
      panelWidth: 280,
      panelHeight: 350,
    });

    vi.advanceTimersByTime(AUTO_LEARN_QUIET_PERIOD_MS);

    expect(onLearn).toHaveBeenCalledOnce();
    expect(onLearn).toHaveBeenCalledWith({
      panelX: 900,
      panelY: 200,
      panelWidth: 280,
      panelHeight: 350,
    });
  });

  it("destroy prevents future firing", () => {
    const onLearn = vi.fn();
    const timer = new AutoLearnTimer(onLearn);

    timer.start({
      panelX: 800,
      panelY: 100,
      panelWidth: 320,
      panelHeight: 400,
    });

    timer.destroy();
    vi.advanceTimersByTime(AUTO_LEARN_QUIET_PERIOD_MS + 10_000);

    expect(onLearn).not.toHaveBeenCalled();
  });

  it("isRunning returns correct state", () => {
    const timer = new AutoLearnTimer(vi.fn());

    expect(timer.isRunning()).toBe(false);

    timer.start({
      panelX: 800,
      panelY: 100,
      panelWidth: 320,
      panelHeight: 400,
    });
    expect(timer.isRunning()).toBe(true);

    timer.cancel();
    expect(timer.isRunning()).toBe(false);
  });
});
```

**Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/unit/auto-learn.test.ts`
Expected: FAIL — `auto-learn` module doesn't exist

---

### Task 4: Implement AutoLearnTimer class

**Files:**
- Create: `src/content/auto-learn.ts`

**Step 1: Implement the class**

```typescript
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
```

**Step 2: Run tests to verify they pass**

Run: `npx vitest run tests/unit/auto-learn.test.ts`
Expected: ALL PASS (5 tests)

**Step 3: Commit**

```bash
git add src/content/auto-learn.ts tests/unit/auto-learn.test.ts
git commit -m "feat: add AutoLearnTimer class for placement auto-learning"
```

---

### Task 5: Wire auto-learn into ContentRuntime

**Files:**
- Modify: `src/content/index.ts`

**Step 1: Add imports**

Add to the imports at the top of `src/content/index.ts`:

```typescript
import { AutoLearnTimer } from "./auto-learn";
import type { AutoLearnPlacement } from "./auto-learn";
```

**Step 2: Add fields to ContentRuntime class**

Add after `private contentCard` field (around line 388):

```typescript
private autoLearnTimer: AutoLearnTimer | null = null;
```

**Step 3: Initialize timer in constructor area**

In the `ContentRuntime` class, the `autoLearnTimer` should be initialized with a callback that saves the placement. Add a new method:

```typescript
private initAutoLearn(): void {
  this.autoLearnTimer = new AutoLearnTimer((placement) => {
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    const centerX = placement.panelX + placement.panelWidth / 2;
    const centerY = placement.panelY + placement.panelHeight / 2;

    const layout = {
      width: placement.panelWidth,
      height: placement.panelHeight,
      panelXPercent: (placement.panelX / vw) * 100,
      panelYPercent: (placement.panelY / vh) * 100,
      horizontalAnchor: (centerX >= vw / 2 ? "right" : "left") as "right" | "left",
      verticalAnchor: (centerY >= vh / 2 ? "bottom" : "top") as "bottom" | "top",
      floatEnabled: false,
    };

    void saveDomainRememberedLayout(window.location.hostname, layout);
  });
}
```

**Step 4: Call initAutoLearn in start()**

In the `start()` method, after `this.started = true;`, add:

```typescript
this.initAutoLearn();
```

**Step 5: Start auto-learn timer after fresh detection render**

In `runCycle()`, after the fresh whitespace detection render (around line 1205-1212 area), just before the `} catch` block, add:

```typescript
      // Auto-learn: start timer for fresh-detection placements only
      if (
        stablePlacements.length > 0 &&
        stablePlacements[0].mode === "panel" &&
        !this.pagePanelLayout
      ) {
        this.autoLearnTimer?.start({
          panelX: stablePlacements[0].panelX,
          panelY: stablePlacements[0].panelY,
          panelWidth: stablePlacements[0].panelWidth,
          panelHeight: stablePlacements[0].panelHeight,
        });
      }
```

**Step 6: Cancel auto-learn on user interaction**

Add `this.autoLearnTimer?.cancel();` at the beginning of each interaction handler:

- `handleDragEnd()` (line 606)
- `handleManualResize()` (line 562)
- `handleClose()` (line 641)
- `handleFloatToggle()` (line 649)

**Step 7: Destroy timer in destroy()**

Find the `destroy()` method and add:

```typescript
this.autoLearnTimer?.destroy();
this.autoLearnTimer = null;
```

**Step 8: Build and run all tests**

Run: `npm run build && npm test`
Expected: Build succeeds, all tests pass

**Step 9: Commit**

```bash
git add src/content/index.ts
git commit -m "feat: wire auto-learn timer into ContentRuntime lifecycle"
```

---

### Task 5b: Additive scroll-based panel injection

**Files:**
- Modify: `src/content/observers.ts` (lower scroll threshold)
- Modify: `src/content/index.ts` (additive rendering logic)

**Problem:** Currently the scroll threshold requires 85% of viewport height scroll before re-detecting. And when it does re-detect, it replaces all panels rather than keeping existing ones and adding new ones in freshly-visible whitespace.

**Step 1: Lower scroll re-detection threshold**

In `src/content/observers.ts`, change the vertical scroll threshold from 85% to 40% of viewport height so detection triggers sooner:

```typescript
const thresholdY = Math.max(
  SCROLL_REDETECT_STEP_PX,
  Math.floor(window.innerHeight * 0.4),  // was 0.85
);
```

**Step 2: Track rendered panel positions to avoid replacing them**

In `src/content/index.ts`, the `buildPlacements()` method already handles multi-box placement with overlap checks. The key change is in `resolveStablePlacements()` — existing panels that are still in viewport should be preserved, and new panels should be added to fill newly-visible whitespace.

Add a method to filter candidates that overlap existing rendered panels:

```typescript
private filterCandidatesAwayFromExistingPanels(
  candidates: WhitespaceCandidate[],
): WhitespaceCandidate[] {
  if (this.lastRenderedPlacements.length === 0) return candidates;

  return candidates.filter((candidate) => {
    return !this.lastRenderedPlacements.some((placement) => {
      if (placement.mode !== "panel") return false;
      const viewportX = placement.panelX - window.scrollX;
      const viewportY = placement.panelY - window.scrollY;
      return intersectionRatio(
        { panelX: viewportX, panelY: viewportY, panelWidth: placement.panelWidth, panelHeight: placement.panelHeight },
        { panelX: candidate.x, panelY: candidate.y, panelWidth: candidate.width, panelHeight: candidate.height },
      ) >= 0.3;
    });
  });
}
```

**Step 3: In runCycle(), merge new panels with existing stable ones**

After the fresh detection section, instead of replacing `lastRenderedPlacements`, merge:
- Keep existing panels that are still visible in viewport
- Add new panels from fresh detection up to `maxAssistBoxes`

**Step 4: Build and test**

Run: `npm run build && npm test`

**Step 5: Commit**

```bash
git add src/content/observers.ts src/content/index.ts
git commit -m "feat: additive scroll-based panel injection with lower threshold"
```

---

### Task 6: Build and full validation

**Files:**
- None (validation only)

**Step 1: Run full build**

Run: `npm run build`
Expected: Clean build, no errors

**Step 2: Run all tests**

Run: `npm test`
Expected: All unit + integration tests pass

**Step 3: Run type check**

Run: `npx tsc --noEmit`
Expected: No type errors

**Step 4: Commit any remaining fixes**

---

## Phase 2: Layout Skeleton Detection + Semantic Zones (follow-up)

> These tasks are documented for the next iteration. Do not implement until Phase 1 is shipped and validated.

### Task 7: Define PageSkeleton types

**Files:**
- Modify: `src/shared/types.ts`

Add `PageSkeleton` and `LayoutType` types as specified in the design doc.

### Task 8: Implement layout-skeleton.ts

**Files:**
- Create: `src/content/layout-skeleton.ts`
- Create: `tests/unit/layout-skeleton.test.ts`

Implement `detectPageSkeleton()` with main content detection, sidebar detection, header/footer detection, and layout classification. TDD: write tests with mock DOMs first.

### Task 9: Add semantic zone scoring

**Files:**
- Modify: `src/content/placement-engine.ts`
- Modify: `src/shared/types.ts` (add `semanticBonus` to `WhitespaceCandidate`)
- Modify: `tests/unit/placement-engine.test.ts`

Add a `classifySemanticZone()` function that takes a candidate rect and a `PageSkeleton` and returns a score multiplier. Integrate into `createPanelRectForCandidate()`.

### Task 10: Wire skeleton into detection pipeline

**Files:**
- Modify: `src/content/index.ts`
- Modify: `src/content/detector.ts`

Call `detectPageSkeleton()` once per page load (cache the result), pass it to `detectWhitespaceCandidates()` and `decidePlacement()`.

### Task 11: Content-aware sizing

**Files:**
- Modify: `src/content/placement-engine.ts`

When skeleton data is available and a sidebar or main content column is detected, derive panel width from the page element width instead of user preferences.

---

## Phase 3: Content Mirror / Symmetry (future)

> Documented for future iteration. Not scoped for implementation now.

### Task 12: Design token extraction
### Task 13: Mirror placement logic
### Task 14: Apply extracted tokens to panel chrome
