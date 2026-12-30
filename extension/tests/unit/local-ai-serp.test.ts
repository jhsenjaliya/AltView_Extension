import { describe, expect, it, vi } from "vitest";
import { attachResultClickTracker, extractSerpEvidence, findSerpElementByIndex } from "../../src/content/local-ai-serp";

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

  it("extracts Google News cards using role=heading, publisher, date, and snippet", () => {
    const doc = document.implementation.createHTMLDocument("News SERP");
    doc.body.innerHTML = `
      <div id="search">
        <div id="rso">
          <div class="SoaBEf">
            <a class="WlydOe" href="https://www.reuters.com/tech/chips-update">
              <div class="NUnG9d">Reuters</div>
              <div role="heading" aria-level="3" class="n0jPhd">New chip factory opens</div>
              <div class="GI74Re">Production begins this quarter with expanded capacity.</div>
              <div class="OSrXXb">2 hours ago</div>
            </a>
          </div>
        </div>
      </div>
    `;

    const { serpResults } = extractSerpEvidence(doc, 8, "news");
    expect(serpResults).toHaveLength(1);
    expect(serpResults[0]).toEqual({
      index: 1,
      title: "New chip factory opens",
      url: "https://www.reuters.com/tech/chips-update",
      domain: "reuters.com",
      snippet: "Reuters · 2 hours ago — Production begins this quarter with expanded capacity.",
    });
    expect(findSerpElementByIndex(doc, 1, "news")?.classList.contains("SoaBEf")).toBe(true);
  });

  it("extracts Google Shopping product cards with sibling links, prices, and merchants", () => {
    const doc = document.implementation.createHTMLDocument("Shopping SERP");
    doc.body.innerHTML = `
      <div id="search">
        <div id="rso">
          <div class="sh-dgr__content">
            <a class="shntl" href="https://www.bestbuy.com/sony-wh1000xm5">Product link</a>
            <h3 class="tAxDx">Sony WH-1000XM5 Wireless Headphones</h3>
            <span class="a8Pemb">$298.00</span>
            <div class="aULzUe">Best Buy</div>
            <span>Free delivery</span>
          </div>
        </div>
      </div>
    `;

    const { serpResults } = extractSerpEvidence(doc, 8, "shopping");
    expect(serpResults).toHaveLength(1);
    expect(serpResults[0]).toEqual({
      index: 1,
      title: "Sony WH-1000XM5 Wireless Headphones",
      url: "https://www.bestbuy.com/sony-wh1000xm5",
      domain: "bestbuy.com",
      snippet: "$298.00 · Best Buy · Free delivery",
    });
    expect(findSerpElementByIndex(doc, 1, "shopping")?.classList.contains("sh-dgr__content")).toBe(true);
  });

  it("extracts Google Forums results and tracks clicks on role=heading cards", () => {
    const doc = document.implementation.createHTMLDocument("Forums SERP");
    doc.body.innerHTML = `
      <div id="search">
        <div id="rso">
          <div class="MjjYud">
            <a href="https://www.reddit.com/r/headphones/comments/abc/sony">
              <div role="heading" aria-level="3">WH-1000XM5 long term comfort?</div>
            </a>
            <div class="VwiC3b">Users report light clamping force and great ANC on flights.</div>
          </div>
        </div>
      </div>
    `;

    const { serpResults } = extractSerpEvidence(doc, 8, "forums");
    expect(serpResults).toHaveLength(1);
    expect(serpResults[0]?.title).toBe("WH-1000XM5 long term comfort?");
    expect(serpResults[0]?.domain).toBe("reddit.com");

    const onClick = vi.fn();
    const detach = attachResultClickTracker(doc, "headphones", onClick);
    doc.querySelector('[role="heading"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(onClick).toHaveBeenCalledWith({
      title: "WH-1000XM5 long term comfort?",
      domain: "reddit.com",
      url: "https://www.reddit.com/r/headphones/comments/abc/sony",
    });
    detach();
  });
});
