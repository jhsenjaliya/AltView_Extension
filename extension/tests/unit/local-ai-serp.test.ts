import { describe, expect, it, vi } from "vitest";
import { attachResultClickTracker, extractSerpEvidence } from "../../src/content/local-ai-serp";

describe("local-ai-serp", () => {
  it("extracts organic results, skips sponsored ads, and collects People Also Ask questions", () => {
    const doc = document.implementation.createHTMLDocument("SERP");
    doc.body.innerHTML = `
      <div id="tads">
        <div class="MjjYud">
          <a href="https://ads.example.com/buy"><h3>Sponsored Ad Result</h3></a>
          <div class="VwiC3b">Buy now from sponsor</div>
        </div>
      </div>
      <div id="search">
        <div id="rso">
          <div class="MjjYud">
            <a href="https://www.vitest.dev/guide/"><h3>Vitest Guide</h3></a>
            <div class="VwiC3b">Next generation testing framework powered by Vite.</div>
          </div>
          <div class="MjjYud">
            <a href="https://jestjs.io/docs/getting-started"><h3>Jest Getting Started</h3></a>
            <div class="VwiC3b">Delightful JavaScript testing framework with zero config.</div>
          </div>
          <div class="related-question-pair" data-q="Is Vitest faster than Jest?">
            <div role="button">Is Vitest faster than Jest?</div>
          </div>
        </div>
      </div>
    `;

    const { serpResults, paaQuestions } = extractSerpEvidence(doc);
    expect(serpResults).toHaveLength(2);
    expect(serpResults[0]).toEqual({
      index: 1,
      title: "Vitest Guide",
      url: "https://www.vitest.dev/guide/",
      domain: "vitest.dev",
      snippet: "Next generation testing framework powered by Vite.",
    });
    expect(serpResults[1]?.index).toBe(2);
    expect(serpResults[1]?.domain).toBe("jestjs.io");
    expect(paaQuestions).toEqual(["Is Vitest faster than Jest?"]);
  });

  it("tracks clicks on organic results and detaches cleanly", () => {
    const doc = document.implementation.createHTMLDocument("SERP");
    doc.body.innerHTML = `
      <div id="search">
        <div class="MjjYud">
          <a id="link1" href="https://vitest.dev/guide/"><h3>Vitest Guide</h3></a>
        </div>
      </div>
    `;
    const onClick = vi.fn();
    const detach = attachResultClickTracker(doc, "vitest vs jest", onClick);

    const h3 = doc.querySelector("h3")!;
    h3.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledWith({
      title: "Vitest Guide",
      domain: "vitest.dev",
      url: "https://vitest.dev/guide/",
    });

    detach();
    h3.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
