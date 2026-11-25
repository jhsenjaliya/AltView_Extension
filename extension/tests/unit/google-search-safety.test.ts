import { describe, expect, it } from "vitest";
import {
  GEOMETRY_THRESHOLDS,
  SafetyLifecycle,
  assessIdentity,
  boxesOverlap,
  checkGeometry,
  inheritedTerminalState,
  interactionBlocksMove,
  isLoadingAiOverview,
  qualifiesAsAiOverview,
  type GeometryObservation,
} from "../../src/content/adapters/google-search-safety";

const mount = (html: string): HTMLElement => {
  document.body.innerHTML = html;
  return document.body.firstElementChild as HTMLElement;
};

const observation = (overrides: Partial<GeometryObservation> = {}): GeometryObservation => ({
  viewportWidth: 1440,
  horizontalOverflow: 0,
  results: { left: 100, top: 200, right: 700, bottom: 2000 },
  overview: { left: 760, top: 200, right: 1400, bottom: 900 },
  clips: [],
  controls: [],
  navigation: [],
  ...overrides,
});

describe("AI Overview identity contract", () => {
  it.each([
    ["a recognized label", `<div><h2>AI Overview</h2><p>Plants convert light.</p></div>`, ["label"]],
    ["a recognized accessible name", `<div aria-label="AI Overview"><p>Plants convert light.</p></div>`, ["label"]],
    ["a semantic marker", `<div data-attrid="AIOverview"><p>Plants convert light.</p></div>`, ["semantic-marker"]],
    ["a nested semantic marker", `<div><div data-component="uni-ai-generated-summary"><p>Plants convert light.</p></div></div>`, ["semantic-marker"]],
    ["an opaque marker alone", `<div id="eKIzJc"><p>Plants convert light.</p></div>`, ["opaque-marker"]],
    ["Google's top slot holding AI content", `<div id="Odp5De"><div class="hdzaWe"><p>Plants convert light.</p></div></div>`, ["opaque-marker"]],
  ])("qualifies through %s", (_name, html, signals) => {
    const assessment = assessIdentity(mount(html));
    expect(assessment.signals).toEqual(signals);
    expect(qualifiesAsAiOverview(assessment)).toBe(true);
  });

  it("does not treat Google's top slot as an overview when it holds another module", () => {
    // Live 2026-11-14, q=plumber near me: #Odp5De held the Businesses map and list.
    const assessment = assessIdentity(mount(
      `<div id="Odp5De"><h2>Businesses</h2><div aria-label="Businesses: Location results"><p>Counsil Plumbing, open 24 hours.</p></div></div>`,
    ));
    expect(assessment.signals).toEqual([]);
    expect(qualifiesAsAiOverview(assessment)).toBe(false);
  });

  it("does not treat a large summary with links as an overview", () => {
    const assessment = assessIdentity(mount(
      `<div><h2>Summary</h2><p>${"Long answer text. ".repeat(40)}</p><a href="https://example.com">Source</a></div>`,
    ));
    expect(assessment.signals).toEqual([]);
    expect(qualifiesAsAiOverview(assessment)).toBe(false);
  });

  it("does not recognize a title in an unlisted language", () => {
    expect(qualifiesAsAiOverview(assessIdentity(mount(`<div><h2>Aperçu IA</h2><p>Les plantes.</p></div>`)))).toBe(false);
  });

  it("no number of signals offsets missing answer content", () => {
    const assessment = assessIdentity(mount(
      `<div id="Odp5De" data-attrid="AIOverview"><h2>AI Overview</h2><p>Generating</p></div>`,
    ));
    expect(assessment.signals).toHaveLength(3);
    expect(assessment.content).toBe("placeholder");
    expect(qualifiesAsAiOverview(assessment)).toBe(false);
    expect(isLoadingAiOverview(assessment)).toBe(true);
  });

  it("rejects a marked component inside a hidden ancestor", () => {
    document.body.innerHTML = `<div style="display:none"><div id="Odp5De"><p>Plants convert light.</p></div></div>`;
    const assessment = assessIdentity(document.getElementById("Odp5De")!);
    expect(assessment.visible).toBe(false);
    expect(qualifiesAsAiOverview(assessment)).toBe(false);
    expect(isLoadingAiOverview(assessment)).toBe(false);
  });

  it("ignores headings, buttons and source lists when judging answer content", () => {
    const assessment = assessIdentity(mount(
      `<div id="Odp5De"><h2>AI Overview</h2><button>Show more</button><div class="ai-sources">example.com</div></div>`,
    ));
    expect(assessment.content).toBe("empty");
  });
});

describe("interaction check", () => {
  it("blocks a move while the user types inside the component", () => {
    const root = mount(`<div><textarea id="follow"></textarea></div>`);
    expect(interactionBlocksMove(document, [root])).toBe(false);
    document.getElementById("follow")!.focus();
    expect(interactionBlocksMove(document, [root])).toBe(true);
  });

  it("blocks a move while focus is on a follow-up send button or ARIA textbox inside .lACQkd", () => {
    const root = mount(`<div><div class="lACQkd"><div role="textbox" tabindex="0" id="custom-box"></div><button id="send-btn">Send</button></div></div>`);
    document.getElementById("custom-box")!.focus();
    expect(interactionBlocksMove(document, [root])).toBe(true);
    document.getElementById("send-btn")!.focus();
    expect(interactionBlocksMove(document, [root])).toBe(true);
  });

  it("ignores focus outside the nodes that move", () => {
    document.body.innerHTML = `<textarea id="search"></textarea><div id="answer"><p>Answer</p></div>`;
    document.getElementById("search")!.focus();
    expect(interactionBlocksMove(document, [document.getElementById("answer")!])).toBe(false);
  });

  it("blocks a move while media inside the module is playing", () => {
    const root = mount(`<div><video></video></div>`);
    Object.defineProperty(root.querySelector("video")!, "paused", { configurable: true, value: false });
    expect(interactionBlocksMove(document, [root])).toBe(true);
  });
});

describe("geometry contract", () => {
  it("accepts side-by-side panes", () => {
    expect(checkGeometry(observation(), observation())).toBeNull();
  });

  it("tolerates fractional-pixel contact between panes", () => {
    const touching = observation({ overview: { left: 700 - GEOMETRY_THRESHOLDS.tolerancePx, top: 200, right: 1400, bottom: 900 } });
    expect(checkGeometry(null, touching)).toBeNull();
  });

  it("reports overlapping panes", () => {
    expect(checkGeometry(null, observation({ overview: { left: 600, top: 200, right: 1300, bottom: 900 } }))).toBe("POST_APPLY_OVERLAP");
  });

  it("reports panes stacked vertically instead of side-by-side", () => {
    expect(checkGeometry(null, observation({
      results: { left: 100, top: 200, right: 700, bottom: 600 },
      overview: { left: 740, top: 600, right: 1300, bottom: 900 },
    }))).toBe("POST_APPLY_STACKED");
  });

  it("does not treat stacked panes as overlapping", () => {
    expect(boxesOverlap({ left: 0, top: 0, right: 500, bottom: 100 }, { left: 0, top: 100, right: 500, bottom: 300 }, 2)).toBe(false);
  });

  it("reports horizontal overflow only when the extension introduced it", () => {
    expect(checkGeometry(observation(), observation({ horizontalOverflow: 40 }))).toBe("POST_APPLY_OVERFLOW");
    expect(checkGeometry(observation({ horizontalOverflow: 40 }), observation({ horizontalOverflow: 40 }))).toBeNull();
  });

  it("reports a pane squeezed below the usable width or pushed off screen", () => {
    expect(checkGeometry(null, observation({ overview: { left: 760, top: 200, right: 900, bottom: 900 } }))).toBe("POST_APPLY_CLIPPED");
    expect(checkGeometry(null, observation({ overview: { left: 1000, top: 200, right: 1500, bottom: 900 } }))).toBe("POST_APPLY_CLIPPED");
  });

  it("reports newly clipped content but not content that was already clipped", () => {
    const clipped = observation({ clips: [{ scrollWidth: 700, clientWidth: 500 }] });
    expect(checkGeometry(observation({ clips: [{ scrollWidth: 500, clientWidth: 500 }] }), clipped)).toBe("POST_APPLY_CLIPPED");
    expect(checkGeometry(clipped, clipped)).toBeNull();
  });

  it("reports an extension control covering native navigation", () => {
    const control = { left: 900, top: 100, right: 1000, bottom: 130 };
    expect(checkGeometry(null, observation({ controls: [control], navigation: [{ left: 950, top: 100, right: 1050, bottom: 130 }] }))).toBe("POST_APPLY_OBSTRUCTED");
    expect(checkGeometry(null, observation({ controls: [control], navigation: [{ left: 700, top: 100, right: 800, bottom: 130 }] }))).toBeNull();
  });

  it("skips panes that cannot be measured", () => {
    expect(checkGeometry(null, observation({ results: { left: 0, top: 0, right: 0, bottom: 0 }, overview: null }))).toBeNull();
  });
});

describe("SafetyLifecycle", () => {
  it("applies only from a non-terminal state and latches after a failure", () => {
    const life = new SafetyLifecycle();
    expect(life.mayEvaluate("k")).toBe(true);
    life.beginApplying();
    life.activate();
    expect(life.mayEvaluate("k")).toBe(false);
    expect(life.fail("POST_APPLY_OVERLAP", true)).toBe("disabled");
    expect(life.mayEvaluate("other")).toBe(false);
    life.plannedRestore();
    life.navigated();
    expect(life.state).toBe("disabled");
    expect(life.reason).toBe("POST_APPLY_OVERLAP");
  });

  it("records an incomplete restoration as its own terminal state", () => {
    const life = new SafetyLifecycle();
    life.beginApplying();
    expect(life.fail("RESTORE_OWNERSHIP_CONFLICT", false)).toBe("restoration-incomplete");
    expect(life.terminal).toBe(true);
  });

  it("returns to idle after a planned restore and changes generation", () => {
    const life = new SafetyLifecycle();
    const generation = life.beginApplying();
    life.activate();
    life.plannedRestore();
    expect(life.state).toBe("idle");
    expect(life.generation).toBeGreaterThan(generation);
    expect(life.mayEvaluate("k")).toBe(true);
  });

  it("keeps a declined document quiet until its key changes", () => {
    const life = new SafetyLifecycle();
    life.decline("INSUFFICIENT_LAYOUT_SPACE", "width=900");
    expect(life.mayEvaluate("width=900")).toBe(false);
    expect(life.state).toBe("declined");
    expect(life.mayEvaluate("width=1440")).toBe(true);
    expect(life.state).toBe("idle");
  });

  it("stops waiting once the limit expires", () => {
    let now = 0;
    const life = new SafetyLifecycle({ waitMs: 1000, evaluations: 10, replans: 1 }, () => now);
    expect(life.wait("COMPONENT_LOADING")).toBe(true);
    expect(life.state).toBe("waiting");
    now = 1001;
    expect(life.wait("COMPONENT_LOADING")).toBe(false);
  });

  it("restarts waiting after a same-document navigation without clearing a latch", () => {
    let now = 0;
    const life = new SafetyLifecycle({ waitMs: 1000, evaluations: 10, replans: 1 }, () => now);
    life.wait("COMPONENT_LOADING");
    now = 900;
    life.navigated();
    now = 1500;
    expect(life.wait("COMPONENT_LOADING")).toBe(true);
  });

  it("limits evaluations and re-plans per document", () => {
    const life = new SafetyLifecycle({ waitMs: 1000, evaluations: 2, replans: 1 });
    expect(life.beginEvaluation()).toBe(true);
    expect(life.beginEvaluation()).toBe(true);
    expect(life.beginEvaluation()).toBe(false);
    expect(life.countReplan()).toBe(true);
    expect(life.countReplan()).toBe(false);
  });

  it("rejects a transition the table does not allow", () => {
    const life = new SafetyLifecycle();
    expect(() => life.activate()).toThrow(/idle -> active/);
  });
});

describe("document marker", () => {
  it("inherits a terminal marker left by an earlier runtime", () => {
    document.body.innerHTML = "";
    document.documentElement.dataset.myspaceAdapterState = "disabled";
    expect(inheritedTerminalState(document)).toBe("disabled");
    delete document.documentElement.dataset.myspaceAdapterState;
  });

  it("treats orphaned managed nodes as an incomplete restoration", () => {
    document.body.innerHTML = `<div data-myspace-managed="true"></div>`;
    expect(inheritedTerminalState(document)).toBe("restoration-incomplete");
    document.body.innerHTML = `<div></div>`;
    expect(inheritedTerminalState(document)).toBeNull();
  });
});
