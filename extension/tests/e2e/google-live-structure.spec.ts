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
    const leftGutter = () => page.locator("#rcnt").evaluate((node) => parseFloat(getComputedStyle(node).gridTemplateColumns));
    expect(await leftGutter()).toBe(278);
    await enable(true, true);
    // Maximizing reclaims the left gutter; with the AI on the right, the freed width also widens the
    // gap before its pane instead of lengthening its text lines.
    await expect.poll(leftGutter).toBeLessThan(278);
    if (side === "right") {
      await expect.poll(() => pane.evaluate((node) => parseFloat(getComputedStyle(node).paddingLeft))).toBeGreaterThan(70);
    }
    await expect(page.locator("#myspace-google-paa")).toHaveCount(0);
    const tools = (await page.locator("#hdtb-tls").boundingBox())!;
    const toolbar = (await page.locator("#myspace-google-search-options").boundingBox())!;
    expect(toolbar.x).toBeGreaterThanOrEqual(tools.x + tools.width);
    const question = page.locator("#rso > #native-questions button");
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
  test(`keeps Questions in results with Google's live AI component on the ${side}`, async ({ page, context, extensionId }) => {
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
    const questions = page.locator("#rso > #native-questions");
    await expect(questions).toBeVisible();
    await expect(page.locator("#native-ai-pane [data-myspace-side-section]")).toHaveCount(0);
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

  // 2. Google's own #rhs already has content: the page stays native. Wide sections are not moved
  //    into #rhs, no side column is added, and nothing latches.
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
  // Past the last warmup rerun (1.9 s), so a late transform would have happened by now.
  await page.waitForTimeout(2200);
  await expect(page.locator("#rso #news-sec")).toBeVisible();
  await expect(page.locator("#rhs > *")).toHaveCount(1);
  await expect(page.locator("#myspace-google-side")).toHaveCount(0);
  await expect(page.locator("[data-myspace-managed]")).toHaveCount(0);
  // The adapter may have looked and backed out ("restored"); it must not be holding the page.
  expect(await page.locator("html").getAttribute("data-myspace-adapter-state")).not.toBe("transformed");

  // 3. Pressing Enter in "Ask anything" when #eKIzJc is nested inside #rso > .ULSxyf > .MjjYud (live q=pitch+vc,
  //    shown in the rail) hands off to in-place AI Mode (&csuir=1&udm=50&aioh=3#aof=1) and renders it visibly.
  //    Google's handler here runs in the window capture phase, before any extension listener can react: the
  //    handoff must work because the AI root never left its native ancestors, not because a restore won a race.
  const handoffUrl = "https://www.google.com/search?q=pitch+vc&newwindow=1";
  const handoffHtml = `<!doctype html><html><head><style>
    body { margin: 0; font-family: Arial, sans-serif; }
    #rcnt.YNk70c { display: grid; grid-template-columns: 28px repeat(20, 36px) minmax(0, 1fr); column-gap: 20px; width: 100%; }
    #center_col { grid-column: 3 / span 12; width: 652px; }
    .Dylz0d:not([data-lf-root]) > :not(.Dylz0d):not([data-lf-root]):not(.DaraOc):not(.ZnszFd) { display: none; }
    .OEFRze .YtJc2b, .OEFRze .b1NYf, .OEFRze .eYq7id { display: contents; }
    .I4P0zd .YNk70c { grid-template-columns: 64px repeat(12, 36px) minmax(0, 1fr); }
    #aim-turn-root { display: none; padding: 24px; background: #f8fafd; border-radius: 16px; min-height: 120px; }
    .OEFRze #aim-turn-root { display: block; grid-column: 2 / -1; }
  </style></head><body id="gsr" class="srp">
    <div id="main"><div id="cnt"><div id="rcnt" class="YNk70c">
      <div class="col" role="main" style="display:contents">
        <div id="center_col" class="s6JM6d"><div id="gevUs"><div id="search"><div><div id="rso">
          <div class="ULSxyf" id="aio-uls"><div class="MjjYud" id="aio-mjj">
            <div id="eKIzJc" class="SePcAf" style="margin-bottom:30px">
              <div class="YzCcne" data-mg-cp="YzCcne">
                <h2 class="VW3apb">AI Overview</h2>
                <div class="hdzaWe">
                  <div class="rPeykc">Pitch VC refers to venture capital firms and startup pitch platforms.</div>
                  <div jsname="rPRdsc" role="button" aria-expanded="true">Show more</div>
                  <div class="eYq7id lk8i6">
                    <div class="lACQkd">
                      <div class="b1NYf" data-xid="aim-bootstrapper-root">
                        <div class="WzWwpc YtJc2b" role="main" data-xid="Lr04i">
                          <div id="aim-turn-root" data-xid="aim-mars-turn-root"></div>
                          <div class="y4VEUd YNk70c">
                            <textarea class="ITIRGe" aria-label="Ask anything"></textarea>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div></div>
          <div class="MjjYud" id="organic-1"><div class="g"><div class="tF2Cxc"><a href="https://pitch.com"><h3>Pitch — Collaborative presentation software</h3></a></div></div></div>
          <div class="MjjYud" id="organic-2"><div class="g"><div class="tF2Cxc"><a href="https://thepitch.show"><h3>The Pitch — Startup podcast & VC fund</h3></a></div></div></div>
        </div></div></div></div></div>
      </div>
    </div></div></div>
    <script>
      (function() {
        const input = document.querySelector("textarea.ITIRGe");
        window.addEventListener("keydown", function(e) {
          if (e.target === input && e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            const q = (input.value || "").trim();
            if (!q) return;
            history.pushState({}, "", "/search?q=pitch+vc&newwindow=1&csuir=1&udm=50&aioh=3#aof=1");
            document.body.classList.add("I4P0zd");
            const ekizjc = document.getElementById("eKIzJc");
            for (let el = ekizjc; el && el !== document.body; el = el.parentElement) {
              el.classList.add("Dylz0d");
            }
            ekizjc.classList.add("OEFRze");
            ekizjc.setAttribute("data-lf-root", "");
            const turnRoot = document.getElementById("aim-turn-root");
            turnRoot.textContent = "AI Mode answer for: " + q;
            input.value = "";
          }
        }, true);
      })();
    </script>
  </body></html>`;
  await page.route(handoffUrl, (route) => route.fulfill({ contentType: "text/html", body: handoffHtml }));
  await page.goto(handoffUrl);
  await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "transformed");
  // The overview is shown in the rail beside the results while it stays inside #rso.
  await expect(page.locator("#center_col #rso #eKIzJc[data-myspace-ai-pinned]")).toBeVisible();
  const pinnedBox = (await page.locator("#eKIzJc").boundingBox())!;
  const resultsBox = (await page.locator("#organic-1").boundingBox())!;
  expect(resultsBox.x).toBe(104); // Native results start on grid line 3.
  expect(pinnedBox.x).toBeGreaterThanOrEqual(resultsBox.x + resultsBox.width);
  const slotBox = (await page.locator("#rhs > .myspace-ai-slot").boundingBox())!;
  expect(Math.abs(slotBox.x - pinnedBox.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(slotBox.y - pinnedBox.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(slotBox.height - pinnedBox.height)).toBeLessThanOrEqual(1);
  const handoffInput = page.locator("textarea.ITIRGe");
  await expect(handoffInput).toBeVisible();
  await handoffInput.fill("what stage do they invest in");
  await handoffInput.press("Enter");

  await expect(page).toHaveURL(/csuir=1&udm=50&aioh=3#aof=1/);
  await expect(page.locator("html")).toHaveAttribute("data-myspace-adapter-state", "restored");
  await expect(page.locator("#rhs")).toHaveCount(0);
  await expect(page.locator("#center_col #rso #eKIzJc")).toBeVisible();
  await expect(page.locator("#aim-turn-root")).toBeVisible();
  await expect(page.locator("#aim-turn-root")).toHaveText("AI Mode answer for: what stage do they invest in");
  const turnBox = (await page.locator("#aim-turn-root").boundingBox())!;
  expect(turnBox.width).toBeGreaterThan(200);
  expect(turnBox.height).toBeGreaterThan(50);
  // Sibling organic search results are hidden by Google's .Dylz0d rule
  await expect(page.locator("#organic-1")).toBeHidden();
  await expect(page.locator("#myspace-google-search-options")).toHaveCount(0);
  await settings.close();
});
