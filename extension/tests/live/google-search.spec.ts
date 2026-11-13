import { expect, test } from "../e2e/extension-fixture";
import queries from "./google-search-queries.json";

const selected = new Set((process.env.MYVIEW_GOOGLE_QUERY_IDS || "").split(",").filter(Boolean));
// Skip before extension/browser fixtures run, so regular CI never contacts Google.
test.skip(process.env.MYVIEW_LIVE_GOOGLE !== "1", "Opt-in live Google verification");

for (const candidate of queries) {
  const run = candidate.mode === "manual" || (selected.size > 0 && !selected.has(candidate.id)) ? test.skip : test;
  run(`live Google: ${candidate.id} — ${candidate.section}`, async ({ page, context, extensionId }, testInfo) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const settings = await context.newPage();
    await settings.goto(`chrome-extension://${extensionId}/config.html`);
    const setEnabled = async (enabled: boolean) => settings.evaluate(async (value) => {
      await chrome.storage.sync.set({ myspace_user_preferences: {
        enabled: value, siteRestructuringEnabled: value,
        googleSearchAiOverviewSide: "left", googleSearchVideosPlacement: "edge",
        googleSearchPeopleAlsoAskPlacement: "edge",
        googleSearchRelatedSearchesPlacement: "edge",
        domainSettings: { "google.com": { alternateViewEnabled: value, contentBoxesEnabled: false } },
      } });
    }, enabled);
    await setEnabled(false);
    const url = new URL("https://www.google.com/search");
    url.searchParams.set("q", candidate.query);
    url.searchParams.set("hl", "en");
    for (const [key, value] of Object.entries(candidate.params)) url.searchParams.set(key, value!);
    const record: Record<string, unknown> = {
      id: candidate.id, url: url.href, timestamp: new Date().toISOString(),
      browser: context.browser()?.version(), viewport: page.viewportSize(), status: "candidate",
      note: candidate.note,
    };
    const evidence = async (name: string) => {
      await testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });
    };
    const stop = async (status: string, reason: string) => {
      record.status = status;
      record.reason = reason;
      testInfo.annotations.push({ type: status, description: reason });
      try { await evidence(status); } catch { /* Preserve the original observation if screenshot capture also fails. */ }
      test.skip(true, reason);
    };
    try {
      try {
        await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 25_000 });
      } catch (error) {
        await stop("blocked", `Navigation failed: ${String(error)}`);
      }
      if (/consent[.]google|\/sorry\//.test(page.url()) ||
        /before you continue to google|unusual traffic|not a robot/i.test(await page.locator("body").innerText())) {
        await stop("blocked", "Consent or challenge requires a separate manual browser run");
      }
      try {
        await page.locator(candidate.mode === "specialist" ? "#search, #rcnt" : "#rso").first().waitFor({ state: "attached", timeout: 10_000 });
      } catch {
        await stop("not observed", "Native results container not detected; inspect page before changing selectors");
      }
      record.language = await page.locator("html").getAttribute("lang");
      record.direction = await page.locator("html").getAttribute("dir");
      record.country = "Not inferred from UI language or query; record manually";
      await evidence("native");
      if (candidate.mode === "specialist" || candidate.mode === "rtl") {
        if (candidate.mode === "rtl" && record.direction !== "rtl") {
          await stop("not observed", "The loaded page did not expose the expected RTL direction");
        }
        await setEnabled(true);
        // Negative route checks also have deterministic unit coverage.
        await page.waitForTimeout(2000);
        await expect(page.locator("#myspace-google-videos, #myspace-google-paa, #myspace-google-related")).toHaveCount(0);
        await expect(page.locator("html")).not.toHaveAttribute("data-myspace-adapter-state", "transformed");
        record.status = "extension verified";
        record.scope = "Native-route smoke test only; no rich-module placement coverage";
        await evidence("native-route");
        return;
      }

      const isQuestions = candidate.mode === "edge-questions";
      const isRelated = candidate.mode === "edge-related";
      const headingPattern = isRelated ? /^(?:people also search for|related searches)$/i : isQuestions ? /^people also ask$/i : /^videos$/i;
      try {
        await page.locator(isRelated ? '#rcnt h2, #rcnt h3, #rcnt [role="heading"]' : '#rso h2, #rso h3, #rso [role="heading"]')
          .filter({ hasText: headingPattern })
          .first().waitFor({ state: "attached", timeout: 8_000 });
      } catch {
        await stop("not observed", "Expected heading was not detected within the observation window");
      }
      const observed = await page.evaluate(({ questions, related }) => {
        const root = document.getElementById(related ? "rcnt" : "rso");
        if (!root) return false;
        const heading = Array.from(root.querySelectorAll<HTMLElement>('h2, h3, [role="heading"]'))
          .find((node) => (related ? /^(?:people also search for|related searches)$/i : questions ? /^people also ask$/i : /^videos$/i).test((node.textContent || "").trim()) &&
            !node.closest("#Odp5De, #ai-overview-block, .hdzaWe, .g, .tF2Cxc, [data-snc]"));
        if (!heading) return false;
        let module = heading.closest<HTMLElement>(".ULSxyf, .MjjYud") || heading.parentElement;
        if (related) {
          module = heading.parentElement;
          while (module && module !== root) {
            if (module.matches("#center_col, #search, #rso") || module.querySelector(".g, .tF2Cxc, [data-snc], #Odp5De, .hdzaWe")) return false;
            const queries = new Set(Array.from(module.querySelectorAll<HTMLAnchorElement>("a[href]")).flatMap((link) => {
              const url = new URL(link.href, document.baseURI);
              return (url.origin === location.origin || /(^|\.)google\.[a-z.]+$/.test(url.hostname)) && url.pathname === "/search" && url.searchParams.get("q") ? [url.searchParams.get("q")] : [];
            }));
            if (queries.size >= 2) break;
            module = module.parentElement;
          }
        }
        if (!questions && !related) while (module && module !== root && !module.querySelector("img, video") &&
          !Array.from(module.querySelectorAll("h3")).some((node) => node !== heading)) module = module.parentElement;
        if (!module || module === root) return false;
        module.setAttribute("data-myview-live-target", "true");
        (window as any).__myviewLive = {
          module, parent: module.parentNode, next: module.nextSibling,
          links: Array.from(module.querySelectorAll<HTMLAnchorElement>("a[href]"), (link) => link.href),
        };
        return true;
      }, { questions: isQuestions, related: isRelated });
      if (!observed) await stop("not observed", `Native ${isRelated ? "Related searches" : isQuestions ? "People also ask" : "Videos"} section not detected`);
      record.status = "observed";
      const target = page.locator('[data-myview-live-target="true"]');
      const links = await target.locator("a[href]").evaluateAll((nodes) => nodes.map((node) => (node as HTMLAnchorElement).href));
      record.nativeLinks = links;
      await setEnabled(true);
      if (candidate.mode === "native-videos") {
        await page.waitForTimeout(2000);
        await expect(page.locator("#myspace-google-videos")).toHaveCount(0);
        await expect(target).toBeVisible();
      } else {
        const hostId = isRelated ? "myspace-google-related" : isQuestions ? "myspace-google-paa" : "myspace-google-videos";
        const trigger = page.locator(`#${hostId} > button`);
        const panel = page.locator(`#${hostId}-panel`);
        await expect(trigger).toBeVisible();
        await expect(panel.locator('[data-myview-live-target="true"]')).toHaveCount(1);
        await expect(target).toBeHidden();
        await trigger.hover();
        await expect(target).toBeVisible();
        await trigger.click();
        await expect(trigger).toHaveAttribute("aria-pressed", "true");
        await page.mouse.move(1400, 850);
        await page.waitForTimeout(1100);
        await expect(target).toBeVisible();
        const box = await panel.boundingBox();
        const triggerBox = await trigger.boundingBox();
        expect(box).not.toBeNull();
        expect(triggerBox).not.toBeNull();
        expect(box!.y).toBeGreaterThanOrEqual(triggerBox!.y + triggerBox!.height + 4);
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.y).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(1440);
        expect(box!.y + box!.height).toBeLessThanOrEqual(900);
        await evidence("panel-open");
        await page.keyboard.press("Escape");
        await expect(target).toBeHidden();
      }
      expect(await target.locator("a[href]").evaluateAll((nodes) => nodes.map((node) => (node as HTMLAnchorElement).href))).toEqual(links);
      await setEnabled(false);
      await expect(page.locator("#myspace-google-videos, #myspace-google-paa, #myspace-google-related")).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => {
        const saved = (window as any).__myviewLive;
        return saved.module.parentNode === saved.parent && saved.module.nextSibling === saved.next;
      })).toBe(true);
      await expect(target).toBeVisible();
      await evidence("restored");
      record.status = "extension verified";
      record.scope = "Observed native module relocation, pin, Escape, bounds, link preservation and restoration";
    } catch (error) {
      if (record.status !== "blocked" && record.status !== "not observed") record.status = "failed";
      throw error;
    } finally {
      record.runnerStatus = testInfo.status;
      await testInfo.attach("observation.json", {
        body: JSON.stringify(record, null, 2), contentType: "application/json",
      });
      await settings.close();
    }
  });
}
