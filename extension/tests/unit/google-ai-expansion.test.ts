import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AiOverviewExpander,
  EXPANSION_LIMITS,
  findOverviewExpander,
} from "../../src/content/adapters/google-ai-expansion";

const EXPANDER = `
  <div jsname="rPRdsc" id="expander" role="button" aria-label="Show more AI Overview"
       jsaction="trigger.OiPALb" aria-expanded="false"><span>Show more</span></div>`;

function mount(html: string): { pane: HTMLElement; answer: HTMLElement } {
  document.body.innerHTML = `<div id="pane"><div id="answer">${html}</div><div id="other"></div></div>`;
  return { pane: document.getElementById("pane")!, answer: document.getElementById("answer")! };
}

/** Makes a control behave like Google's toggle, and counts its clicks. */
function toggle(control: HTMLElement): ReturnType<typeof vi.fn> {
  const handler = vi.fn(() => {
    control.setAttribute("aria-expanded", control.getAttribute("aria-expanded") === "true" ? "false" : "true");
  });
  control.addEventListener("click", handler);
  return handler;
}

describe("AiOverviewExpander", () => {
  let expander: AiOverviewExpander;
  let allowed: boolean;
  const onExpanded = vi.fn();
  const host = { mayAct: () => allowed, onExpanded };

  beforeEach(() => {
    vi.useFakeTimers();
    expander = new AiOverviewExpander();
    allowed = true;
    onExpanded.mockClear();
  });

  afterEach(() => {
    expander.reset();
    vi.useRealTimers();
    delete document.documentElement.dataset.myspaceAiOverviewExpanded;
    document.body.innerHTML = "";
  });

  it("clicks a collapsed expander once and reports the expansion", () => {
    const { pane, answer } = mount(EXPANDER);
    const clicks = toggle(document.getElementById("expander")!);
    expander.start(pane, answer, host);
    vi.advanceTimersByTime(30_000);
    expect(clicks).toHaveBeenCalledTimes(1);
    expect(onExpanded).toHaveBeenCalledTimes(1);
    expect(document.documentElement.dataset.myspaceAiOverviewExpanded).toBe("true");
  });

  it("does not click an overview Google already expanded", () => {
    const { pane, answer } = mount(EXPANDER.replace('aria-expanded="false"', 'aria-expanded="true"'));
    const clicks = toggle(document.getElementById("expander")!);
    expander.start(pane, answer, host);
    vi.advanceTimersByTime(30_000);
    expect(clicks).not.toHaveBeenCalled();
    expect(document.getElementById("expander")!.getAttribute("aria-expanded")).toBe("true");
  });

  it("waits for an expander that arrives late", async () => {
    const { pane, answer } = mount("<p>Streaming…</p>");
    expander.start(pane, answer, host);
    vi.advanceTimersByTime(8_000);
    answer.insertAdjacentHTML("beforeend", EXPANDER);
    const clicks = toggle(document.getElementById("expander")!);
    await vi.advanceTimersByTimeAsync(EXPANSION_LIMITS.pollMs * 2);
    expect(clicks).toHaveBeenCalledTimes(1);
  });

  it("gives up watching at the deadline", () => {
    const { pane, answer } = mount("<p>Short answer</p>");
    expander.start(pane, answer, host);
    vi.advanceTimersByTime(EXPANSION_LIMITS.watchMs + 1_000);
    answer.insertAdjacentHTML("beforeend", EXPANDER);
    const clicks = toggle(document.getElementById("expander")!);
    vi.advanceTimersByTime(10_000);
    expect(clicks).not.toHaveBeenCalled();
  });

  it("waits until the answer has rendered into its clamp", () => {
    const { pane, answer } = mount(`<div class="h7Tj7e" id="clamp"></div>${EXPANDER}`);
    const clamp = document.getElementById("clamp")!;
    let scrollHeight = 0;
    Object.defineProperty(clamp, "scrollHeight", { get: () => scrollHeight });
    Object.defineProperty(clamp, "clientHeight", { get: () => Math.min(scrollHeight, 380) });
    const clicks = toggle(document.getElementById("expander")!);
    expander.start(pane, answer, host);
    vi.advanceTimersByTime(2_000);
    expect(clicks).not.toHaveBeenCalled();
    scrollHeight = 900;
    vi.advanceTimersByTime(EXPANSION_LIMITS.pollMs * 2);
    expect(clicks).toHaveBeenCalledTimes(1);
  });

  it("does not click while the layout is not active", () => {
    const { pane, answer } = mount(EXPANDER);
    const clicks = toggle(document.getElementById("expander")!);
    allowed = false;
    expander.start(pane, answer, host);
    vi.advanceTimersByTime(3_000);
    expect(clicks).not.toHaveBeenCalled();
    allowed = true;
    vi.advanceTimersByTime(EXPANSION_LIMITS.pollMs * 2);
    expect(clicks).toHaveBeenCalledTimes(1);
  });

  it("does not click while the user is typing inside the overview", () => {
    const { pane, answer } = mount(`${EXPANDER}<textarea id="ask"></textarea>`);
    const clicks = toggle(document.getElementById("expander")!);
    document.getElementById("ask")!.focus();
    expander.start(pane, answer, host);
    vi.advanceTimersByTime(3_000);
    expect(clicks).not.toHaveBeenCalled();
    (document.activeElement as HTMLElement).blur();
    vi.advanceTimersByTime(EXPANSION_LIMITS.pollMs * 2);
    expect(clicks).toHaveBeenCalledTimes(1);
  });

  it("retries once when Google swallows the first click, then leaves the control alone", () => {
    const { pane, answer } = mount(EXPANDER);
    const control = document.getElementById("expander")!;
    const clicks = vi.fn();
    control.addEventListener("click", clicks);
    expander.start(pane, answer, host);
    expect(clicks).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(EXPANSION_LIMITS.verifyMs - 500);
    expect(clicks).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(clicks).toHaveBeenCalledTimes(EXPANSION_LIMITS.clicksPerControl);
    expect(control.getAttribute("aria-expanded")).toBe("false");
  });

  it("accepts an expansion that Google reports late, without a second click", () => {
    const { pane, answer } = mount(EXPANDER);
    const control = document.getElementById("expander")!;
    const clicks = vi.fn(() => setTimeout(() => control.setAttribute("aria-expanded", "true"), 1_500));
    control.addEventListener("click", clicks);
    expander.start(pane, answer, host);
    vi.advanceTimersByTime(30_000);
    expect(clicks).toHaveBeenCalledTimes(1);
    expect(control.getAttribute("aria-expanded")).toBe("true");
    expect(onExpanded).toHaveBeenCalledTimes(1);
  });

  it("leaves an overview collapsed after the user collapses it again", () => {
    const { pane, answer } = mount(EXPANDER);
    const control = document.getElementById("expander")!;
    const clicks = toggle(control);
    expander.start(pane, answer, host);
    expect(clicks).toHaveBeenCalledTimes(1);
    control.click(); // the user collapses it
    expander.start(pane, answer, host); // the adapter amends or re-plans
    vi.advanceTimersByTime(30_000);
    expect(clicks).toHaveBeenCalledTimes(2);
    expect(control.getAttribute("aria-expanded")).toBe("false");
  });

  it("expands a re-rendered overview, within the per-search click cap", () => {
    const { pane, answer } = mount(EXPANDER);
    let total = 0;
    for (let round = 0; round < EXPANSION_LIMITS.clicksPerSearch + 2; round += 1) {
      answer.innerHTML = EXPANDER;
      const control = document.getElementById("expander")!;
      control.addEventListener("click", () => {
        total += 1;
        control.setAttribute("aria-expanded", "true");
      });
      expander.start(pane, answer, host);
      vi.advanceTimersByTime(1_000);
    }
    expect(total).toBe(EXPANSION_LIMITS.clicksPerSearch);
  });

  it("forgets the previous search on reset", () => {
    const { pane, answer } = mount(EXPANDER);
    const control = document.getElementById("expander")!;
    const clicks = toggle(control);
    expander.start(pane, answer, host);
    control.click();
    expander.reset();
    expander.start(pane, answer, host);
    expect(clicks).toHaveBeenCalledTimes(3);
    expect(control.getAttribute("aria-expanded")).toBe("true");
  });

  it("stops clicking once stopped", () => {
    const { pane, answer } = mount("<p>Streaming…</p>");
    expander.start(pane, answer, host);
    expander.stop();
    answer.insertAdjacentHTML("beforeend", EXPANDER);
    const clicks = toggle(document.getElementById("expander")!);
    vi.advanceTimersByTime(10_000);
    expect(clicks).not.toHaveBeenCalled();
  });
});

describe("findOverviewExpander", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("ignores menus, feedback and other disclosure buttons", () => {
    const { pane, answer } = mount(`
      <div role="button" aria-label="More options for this response" aria-expanded="false" aria-haspopup="menu"></div>
      <div role="button" aria-label="What went wrong feedback survey" aria-expanded="false"></div>
      <button aria-label="Add files, tools, and select a model" aria-expanded="false"></button>
      <button aria-expanded="false">Show less related results</button>`);
    expect(findOverviewExpander(pane, answer)).toBeNull();
  });

  it("accepts a generic 'Show more' button only inside the identified answer", () => {
    const { pane, answer } = mount("<p>Answer</p>");
    document.getElementById("other")!.innerHTML = '<button id="stray" aria-expanded="false">Show more</button>';
    expect(findOverviewExpander(pane, answer)).toBeNull();
    answer.insertAdjacentHTML("beforeend", '<button id="own" aria-expanded="false">Show more</button>');
    expect(findOverviewExpander(pane, answer)?.id).toBe("own");
  });

  it("ignores a control that does not declare its state", () => {
    const { pane, answer } = mount('<div jsname="rPRdsc" role="button">Show more</div>');
    expect(findOverviewExpander(pane, answer)).toBeNull();
  });
});
