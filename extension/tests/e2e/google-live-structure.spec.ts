import { readFileSync } from "node:fs";
import { expect, test } from "./extension-fixture";

for (const side of ["left", "right"] as const) {
  test(`keeps Google's complete AI component on the saved ${side} side through a transparent wrapper`, async ({ page, context, extensionId }) => {
    await page.setViewportSize({ width: 1657, height: 996 });
    const settings = await context.newPage();
    await settings.goto(`chrome-extension://${extensionId}/config.html`);
    const enable = (enabled: boolean, maximizeContentSpace = false) => settings.evaluate(async ({ enabled, side, maximizeContentSpace }) => {
      await chrome.storage.sync.set({ myspace_user_preferences: {
        enabled, siteRestructuringEnabled: true, googleSearchAiOverviewSide: side, preferencesVersion: 2, googleSearchExtraSections: "edge", googleSearchMaximizeContentSpace: maximizeContentSpace,
      } });
    }, { enabled, side, maximizeContentSpace });
    await enable(true, false);
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        document.querySelector("#native-questions button")?.addEventListener("click", (event) => {
          (event.currentTarget as HTMLElement).setAttribute("aria-expanded", "true");
        });
      });
    });
    const url = "http://127.0.0.1:4173/tests/fixtures/google-search-live-structure.html";
    await page.route(url, (route) => route.fulfill({ contentType: "text/html", body: readFileSync("tests/fixtures/google-search-live-structure.html", "utf8") }));
    await page.goto(url);
    await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");
    const pane = page.locator("#native-ai-pane");
    await expect(pane.locator("#eKIzJc .lACQkd textarea")).toBeVisible();
    await expect(page.locator("#source-cards")).toBeHidden();
    await expect(page.locator(".myspace-ai-rail")).toHaveCount(0);
    const answer = (await page.locator("#native-answer").boundingBox())!;
    const followUp = (await page.locator(".lACQkd textarea").boundingBox())!;
    expect(followUp.y).toBeGreaterThanOrEqual(answer.y + answer.height);
    const ai = (await pane.boundingBox())!;
    const results = (await page.locator("#rso .g").boundingBox())!;
    expect(side === "left" ? ai.x + ai.width : results.x + results.width).toBeLessThanOrEqual(side === "left" ? results.x : ai.x);
    expect(await page.locator("#rcnt").evaluate((node) => parseFloat(getComputedStyle(node).gridTemplateColumns))).toBe(278);
    await enable(true, true);
    await expect.poll(() => page.locator("#rcnt").evaluate((node) => parseFloat(getComputedStyle(node).gridTemplateColumns))).toBeLessThan(278);
    const trigger = page.locator("#myspace-google-paa > button");
    await expect(trigger).toBeVisible();
    const tools = (await page.locator("#hdtb-tls").boundingBox())!;
    const toolbar = (await page.locator("#myspace-google-search-options").boundingBox())!;
    expect(toolbar.x).toBeGreaterThanOrEqual(tools.x + tools.width);
    await trigger.click();
    const question = page.locator("#myspace-google-paa-panel #native-questions button");
    await expect(question).toBeVisible();
    await question.click();
    await expect(question).toHaveAttribute("aria-expanded", "true");
    await enable(false);
    await expect(page.locator("#myspace-google-search-options")).toHaveCount(0);
    await expect(page.locator("#rso > #native-questions")).toBeVisible();
    await expect(page.locator("#source-cards")).toBeVisible();
    expect(await page.locator("#source-cards").getAttribute("style")).toBeNull();
    await expect(page.locator("#transparent-wrapper > #native-ai-pane #eKIzJc")).toBeVisible();
    await settings.close();
  });
}

for (const side of ["left", "right"] as const) {
  test(`stacks Questions below Google's live AI component on the ${side}`, async ({ page, context, extensionId }) => {
    await page.setViewportSize({ width: 1657, height: 996 });
    const settings = await context.newPage();
    await settings.goto(`chrome-extension://${extensionId}/config.html`);
    const enable = (enabled: boolean) => settings.evaluate(async ({ enabled, side }) => {
      await chrome.storage.sync.set({ myspace_user_preferences: {
        enabled, siteRestructuringEnabled: true, googleSearchAiOverviewSide: side, preferencesVersion: 2, googleSearchExtraSections: "side",
      } });
    }, { enabled, side });
    await enable(true);
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        document.querySelector("#native-questions button")?.addEventListener("click", (event) => {
          (event.currentTarget as HTMLElement).setAttribute("aria-expanded", "true");
        });
      });
    });
    const url = "http://127.0.0.1:4173/tests/fixtures/google-search-live-structure.html";
    await page.route(url, (route) => route.fulfill({ contentType: "text/html", body: readFileSync("tests/fixtures/google-search-live-structure.html", "utf8") }));
    await page.goto(url);
    await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");
    const questions = page.locator("#native-ai-pane > #native-questions");
    await expect(questions).toBeVisible();
    const answer = (await page.locator("#eKIzJc").boundingBox())!;
    const box = (await questions.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(answer.y + answer.height);
    const pane = (await page.locator("#native-ai-pane").boundingBox())!;
    const results = (await page.locator("#rso .g").boundingBox())!;
    expect(side === "left" ? pane.x + pane.width : results.x + results.width).toBeLessThanOrEqual(side === "left" ? results.x : pane.x);
    await expect(page.locator("#myspace-google-paa")).toHaveCount(0);
    await questions.locator("button").click();
    await expect(questions.locator("button")).toHaveAttribute("aria-expanded", "true");
    await enable(false);
    await expect(page.locator("#rso > #native-questions")).toBeVisible();
    await settings.close();
  });
}

test("preserves sticky follow-up wrapper in AI Overview and avoids clipping wide #rhs carousels", async ({ page, context, extensionId }) => {
  await page.setViewportSize({ width: 1680, height: 1000 });
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/config.html`);
  await settings.evaluate(async () => {
    await chrome.storage.sync.set({
      myspace_user_preferences: {
        enabled: true,
        siteRestructuringEnabled: true,
        googleSearchAiOverviewSide: "right",
        googleSearchExtraSections: "side",
      },
    });
  });

  // 1. Sticky .eYq7id wrapper inside live-structure AI Overview stays sticky and usable,
  //    and submitting a follow-up question via Enter or the Send button keeps the AI Overview intact.
  const aioUrl = "https://www.google.com/search?q=sticky-followup-regression";
  const aioHtml = readFileSync("tests/fixtures/google-search-live-structure.html", "utf8")
    .replace("</head>", "<style>.spacer{height:1600px}</style></head>")
    .replace("<h2>AI Overview</h2>", "<h2><style>.aio-hdr{color:#1a73e8}</style>AI Overview</h2>")
    .replace(
      '<div class="lACQkd"><textarea aria-label="Ask anything"></textarea></div>',
      `<div class="spacer">Long AI overview body content</div>
       <div class="eYq7id lk8i6" style="position: sticky; bottom: 0px;">
         <div class="lACQkd">
           <div class="follow-up-bar" data-component="follow-up">
             <textarea aria-label="Ask anything"></textarea>
             <button type="button" id="ask-anything-send" aria-label="Send">Send</button>
           </div>
         </div>
       </div>
       <script>
         (function() {
           const pane = document.getElementById("native-ai-pane");
           const ekizjc = document.getElementById("eKIzJc");
           const input = pane.querySelector("textarea[aria-label='Ask anything']");
           const send = document.getElementById("ask-anything-send");
           function submitQuestion() {
             const q = (input.value || "").trim();
             if (!q) return;
             const turn = document.createElement("div");
             turn.className = "hdzaWe follow-up-response";
             turn.innerHTML = '<div class="h7Tj7e"><p class="follow-up-answer">' + q + '</p></div><button jsname="rPRdsc" aria-expanded="true">Show less</button>';
             ekizjc.appendChild(turn);
             input.value = "";
           }
           pane.addEventListener("keydown", function(e) {
             if (e.target === input && e.key === "Enter" && !e.shiftKey) {
               e.preventDefault();
               submitQuestion();
             }
           });
           pane.addEventListener("click", function(e) {
             if (e.target && e.target.closest("#ask-anything-send")) {
               submitQuestion();
             }
           });
         })();
       </script>`,
    );
  await page.route(aioUrl, (route) => route.fulfill({ contentType: "text/html", body: aioHtml }));
  await page.goto(aioUrl);
  await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");
  const pos = await page.locator(".eYq7id").evaluate((el) => getComputedStyle(el).position);
  expect(pos).toBe("sticky");
  const askAnything = page.locator(".eYq7id textarea[aria-label='Ask anything']");
  await expect(askAnything).toBeVisible();
  await askAnything.fill("how does it convert DC to AC?");
  await expect(askAnything).toHaveValue("how does it convert DC to AC?");
  await askAnything.press("Enter");
  await expect(page.locator("#native-ai-pane .follow-up-answer").first()).toHaveText("how does it convert DC to AC?");
  await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");

  await askAnything.fill("what about battery storage?");
  await page.locator("#ask-anything-send").click();
  await expect(page.locator("#native-ai-pane .follow-up-answer").nth(1)).toHaveText("what about battery storage?");
  await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");

  // 2. Native #rhs receiving wide carousel sections stays constrained <= 600px without POST_APPLY_CLIPPED
  const rhsUrl = "https://www.google.com/search?q=broadcom+stock";
  const rhsHtml = `<!doctype html><html><head><style>
    #rcnt { display: grid; grid-template-columns: 260px repeat(20, 36px) 280px; column-gap: 20px; width: 100%; }
    #center_col { grid-column: 2 / span 12; width: 652px; }
    #rhs { grid-column: span 7 / -2; }
  </style></head><body>
    <div id="rcnt">
      <div id="center_col"><div id="search"><div id="rso">
        <div class="ULSxyf" id="news-sec"><div class="MjjYud"><h2 role="heading" aria-level="2">News</h2><div class="SePcAf" style="width:1048px;height:40px">Wide carousel</div></div></div>
        <div class="MjjYud"><div class="tF2Cxc"><a href="https://example.com/1"><h3>Broadcom Inc</h3></a></div></div>
      </div></div></div>
      <div id="rhs"><div id="jOAHU"><h2>Overview</h2><p>Broadcom Inc.</p></div></div>
    </div>
  </body></html>`;
  await page.route(rhsUrl, (route) => route.fulfill({ contentType: "text/html", body: rhsHtml }));
  await page.goto(rhsUrl);
  await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");
  const rhsBox = (await page.locator("#rhs").boundingBox())!;
  expect(rhsBox.width).toBeLessThanOrEqual(600);
  await expect(page.locator("#rhs #news-sec")).toBeVisible();
  await settings.close();
});
