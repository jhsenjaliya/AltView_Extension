import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import os from "node:os";
import path from "node:path";
import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "../e2e/extension-fixture";
import { ciede2000 } from "./color-difference";

const FIXTURE_ROOT = "http://127.0.0.1:4173/tests/fixtures";
const SEEDS = Array.from({ length: 10 }, (_, index) => index);
const RESULT_PATH = path.resolve(process.cwd(), "test-results/acceptance-results.json");

interface CriterionResult {
  value: number;
  threshold: string;
  passed: boolean;
  samples: number;
}

async function setPreferences(
  context: BrowserContext,
  extensionId: string,
  preferences: Record<string, unknown>,
): Promise<void> {
  const extensionPage = await context.newPage();
  await extensionPage.goto(`chrome-extension://${extensionId}/config.html`);
  await extensionPage.evaluate(async (value) => {
    await chrome.storage.sync.set({ myspace_user_preferences: { myContentEnabled: true, ...value } });
  }, preferences);
  await extensionPage.close();
}

async function panelMode(page: Page): Promise<"panel" | "compact" | "hidden"> {
  const host = page.locator("#myspace-assist-host");
  if ((await host.count()) === 0 || !(await host.isVisible())) {
    return "hidden";
  }
  return host.evaluate((element) => {
    if (element.shadowRoot?.querySelector(".panel")) {
      return "panel";
    }
    return element.shadowRoot?.querySelector(".compact") ? "compact" : "hidden";
  });
}

async function interactiveOverlapCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const host = document.getElementById("myspace-assist-host");
    if (!host || getComputedStyle(host).display === "none") {
      return 0;
    }
    const panel = host.getBoundingClientRect();
    return Array.from(
      document.querySelectorAll<HTMLElement>(
        "a[href], button, input, select, textarea, [role='button']",
      ),
    )
      .filter((element) => !element.closest("[data-myspace-assistant]"))
      .filter((element) => {
        const style = getComputedStyle(element);
        if (
          style.display === "none" ||
          style.visibility === "hidden" ||
          Number.parseFloat(style.opacity || "1") === 0
        ) {
          return false;
        }
        const rect = element.getBoundingClientRect();
        return !(
          rect.right <= panel.left ||
          rect.left >= panel.right ||
          rect.bottom <= panel.top ||
          rect.top >= panel.bottom
        );
      }).length;
  });
}

function percentile(values: number[], fraction: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)] ?? Number.POSITIVE_INFINITY;
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  if (sorted.length === 0) {
    return Number.POSITIVE_INFINITY;
  }
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

test("meets repository-controlled success thresholds", async ({ page, context, extensionId }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    let cumulativeLayoutShift = 0;
    if (typeof PerformanceObserver !== "undefined") {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Array<PerformanceEntry & { value?: number; hadRecentInput?: boolean }>) {
          if (!entry.hadRecentInput) {
            cumulativeLayoutShift += entry.value ?? 0;
          }
        }
      });
      observer.observe({ type: "layout-shift", buffered: true });
    }
    Object.defineProperty(window, "__myspaceAcceptanceCls", {
      configurable: true,
      get: () => cumulativeLayoutShift,
    });
  });
  await setPreferences(context, extensionId, {
    enabled: true,
    blockedDomains: [],
    allowedDomains: ["127.0.0.1"],
    panelOccupancyPercent: 50,
    minWhitespaceWidthPx: 380,
    minWhitespaceHeightPx: 180,
    panelSidePreference: "right",
    preferDomainPlacementPresets: false,
    domainPlacementPresets: [],
    enabledContentTypes: ["calendar"],
    fallbackMode: "calendar",
    contentSource: "local",
    providerRecommendationsEnabled: false,
    panelTheme: "matched",
    debugShowAllWhitespace: false,
  });

  const classCounts: Record<string, number> = {
    "right-rail": 0,
    "tall-narrow-rail": 0,
    "dense-no-space": 0,
    "dynamic-overlap": 0,
    rtl: 0,
    "options-popup-shell": 0,
  };
  const eligibleModes: Array<"panel" | "compact" | "hidden"> = [];
  const tallModes: Array<"panel" | "compact" | "hidden"> = [];
  const denseModes: Array<"panel" | "compact" | "hidden"> = [];
  const layoutShifts: number[] = [];
  const placementLatencies: number[] = [];
  const colorDifferences: number[] = [];
  let overlapIncidents = 0;
  let overlapSamples = 0;

  for (const seed of SEEDS) {
    for (const fixture of ["right-rail", "tall-narrow-rail", "rtl"] as const) {
      await page.goto(`${FIXTURE_ROOT}/${fixture}.html?seed=${seed}`);
      await page.waitForTimeout(250);
      const mode = await panelMode(page);
      eligibleModes.push(mode);
      if (fixture === "tall-narrow-rail") {
        tallModes.push(mode);
      }
      overlapIncidents += (await interactiveOverlapCount(page)) > 0 ? 1 : 0;
      overlapSamples += 1;
      classCounts[fixture] += 1;
      layoutShifts.push(
        await page.evaluate(
          () => (window as Window & { __myspaceAcceptanceCls?: number }).__myspaceAcceptanceCls ?? 0,
        ),
      );

      if (fixture === "right-rail" && mode === "panel") {
        const colors = await page.locator("#myspace-assist-host").evaluate((host) => ({
          page: getComputedStyle(document.body).backgroundColor,
          panel: (host as HTMLElement).style.getPropertyValue("--myspace-panel-bg"),
        }));
        colorDifferences.push(ciede2000(colors.page, colors.panel));
      }
    }

    await page.goto(`${FIXTURE_ROOT}/dynamic-overlap.html?seed=${seed}`);
    await page.waitForTimeout(250);
    const dynamicMode = await panelMode(page);
    eligibleModes.push(dynamicMode);
    classCounts["dynamic-overlap"] += 1;
    layoutShifts.push(
      await page.evaluate(
        () => (window as Window & { __myspaceAcceptanceCls?: number }).__myspaceAcceptanceCls ?? 0,
      ),
    );
    overlapIncidents += (await interactiveOverlapCount(page)) > 0 ? 1 : 0;
    overlapSamples += 1;
    const initialRect = await page.locator("#myspace-assist-host").boundingBox();
    if (initialRect && dynamicMode !== "hidden") {
      const startedAt = await page.evaluate((rect) => {
        const blocker = document.createElement("button");
        blocker.id = "acceptance-dynamic-blocker";
        blocker.type = "button";
        blocker.textContent = "Dynamic blocker";
        blocker.style.cssText = `position:absolute;z-index:2147483640;left:${rect.x + scrollX}px;top:${rect.y + scrollY}px;width:${rect.width}px;height:${rect.height}px`;
        document.body.appendChild(blocker);
        return performance.now();
      }, initialRect);
      const latencyHandle = await page.waitForFunction(
        ({ initial, started }) => {
          const host = document.getElementById("myspace-assist-host");
          if (!host || getComputedStyle(host).display === "none") {
            return performance.now() - started;
          }
          const current = host.getBoundingClientRect();
          if (Math.abs(current.x - initial.x) > 8 || Math.abs(current.y - initial.y) > 8) {
            return performance.now() - started;
          }
          return 0;
        },
        { initial: initialRect, started: startedAt },
        { polling: 8, timeout: 5_000 },
      );
      placementLatencies.push(await latencyHandle.jsonValue());
      overlapIncidents += (await interactiveOverlapCount(page)) > 0 ? 1 : 0;
      overlapSamples += 1;
    } else {
      placementLatencies.push(Number.POSITIVE_INFINITY);
    }

    await page.goto(`${FIXTURE_ROOT}/dense-no-space.html?seed=${seed}`);
    await page.waitForTimeout(250);
    denseModes.push(await panelMode(page));
    classCounts["dense-no-space"] += 1;
    layoutShifts.push(
      await page.evaluate(
        () => (window as Window & { __myspaceAcceptanceCls?: number }).__myspaceAcceptanceCls ?? 0,
      ),
    );

    await page.goto(`${FIXTURE_ROOT}/options-popup-shell.html?seed=${seed}`);
    await page.waitForTimeout(60);
    classCounts["options-popup-shell"] += 1;
    layoutShifts.push(
      await page.evaluate(
        () => (window as Window & { __myspaceAcceptanceCls?: number }).__myspaceAcceptanceCls ?? 0,
      ),
    );
  }

  const extensionPage = await context.newPage();
  await extensionPage.goto(`chrome-extension://${extensionId}/config.html`);
  await context.route("https://acceptance-timeout.test/cards", async (route) => {
    await delay(480);
    await route.abort("timedout").catch(() => undefined);
  });
  const fallbackLatencies: number[] = [];
  for (const seed of SEEDS) {
    const latency = await extensionPage.evaluate(async (requestSeed) => {
      const started = performance.now();
      const response = await chrome.runtime.sendMessage({
        type: "MYSPACE_ASSIST_CONTENT_REQUEST",
        payload: {
          requestId: `acceptance-fallback-${requestSeed}`,
          pageContext: {
            urlClass: "other",
            domain: "127.0.0.1",
            titleTokens: ["acceptance"],
            queryTokens: [],
            language: "en",
          },
          placement: { mode: "panel", width: 320, height: 180 },
          preferences: {
            fallbackMode: "calendar",
            selectedContentType: "remote",
            enabledContentTypes: ["remote"],
            contentSource: "remote",
            remoteEndpoint: "https://acceptance-timeout.test/cards",
            apiAccounts: {
              weatherLocation: "New York",
              openWeatherApiKey: "",
              newsApiKey: "",
              newsCountryCode: "us",
              apiNinjasApiKey: "",
              nasaApiKey: "DEMO_KEY",
              marketAssetId: "bitcoin",
              marketCurrency: "usd",
            },
            providerRecommendationsEnabled: true,
          },
        },
      }) as { ok?: boolean; response?: { card?: { source?: string } } };
      if (!response.ok || response.response?.card?.source !== "local") {
        return Number.POSITIVE_INFINITY;
      }
      return performance.now() - started;
    }, seed);
    fallbackLatencies.push(latency);
  }

  let overflowIncidents = 0;
  for (const width of [480, 540, 560]) {
    await extensionPage.setViewportSize({ width, height: 720 });
    await extensionPage.goto(`chrome-extension://${extensionId}/config.html?acceptance=${width}`);
    const overflow = await extensionPage.evaluate(
      () => document.documentElement.scrollWidth !== document.documentElement.clientWidth,
    );
    overflowIncidents += overflow ? 1 : 0;
  }

  await extensionPage.evaluate(async () => {
    await chrome.storage.sync.set({
      myspace_user_preferences: { myContentEnabled: true,
        enabled: true,
        allowedDomains: ["127.0.0.1"],
        preferDomainPlacementPresets: true,
        domainPlacementPresets: [
          {
            hostnamePattern: "127.0.0.1",
            pathPrefix: "/tests/fixtures/right-rail.html",
            panelXPercent: 70,
            panelYPercent: 10,
            panelWidthPercent: 25,
            panelHeightPercent: 60,
            enabled: true,
          },
        ],
        enabledContentTypes: ["calendar"],
        contentSource: "local",
        providerRecommendationsEnabled: false,
        debugShowAllWhitespace: false,
      },
    });
  });
  const presetResults: boolean[] = [];
  for (const seed of SEEDS) {
    await page.goto(`${FIXTURE_ROOT}/right-rail.html?seed=${seed}`);
    await page.waitForTimeout(250);
    const reusedWithoutDetection = await page.evaluate(() => {
      const panel = document.getElementById("myspace-assist-host");
      const detectorInvocations = Number(
        document.documentElement.dataset.myspaceDetectorInvocations ?? "0",
      );
      return Boolean(
        panel?.shadowRoot?.querySelector(".panel") && detectorInvocations === 0,
      );
    });
    presetResults.push(reusedWithoutDetection);
  }

  const browserUserAgent = await extensionPage.evaluate(() => navigator.userAgent);
  await extensionPage.close();
  const panelSelectionRate =
    eligibleModes.filter((mode) => mode === "panel").length / eligibleModes.length;
  const overlapRate = overlapIncidents / Math.max(1, overlapSamples);
  const fallbackRate =
    fallbackLatencies.filter((latency) => latency <= 500).length /
    fallbackLatencies.length;
  const colorMatchRate =
    colorDifferences.filter((difference) => difference <= 3).length /
    Math.max(1, colorDifferences.length);
  const tallPanelRate =
    tallModes.filter((mode) => mode === "panel").length / tallModes.length;
  const denseHiddenRate =
    denseModes.filter((mode) => mode === "hidden").length / denseModes.length;
  const presetRate =
    presetResults.filter(Boolean).length / presetResults.length;
  const criteria: Record<string, CriterionResult> = {
    "SC-001": {
      value: panelSelectionRate,
      threshold: ">= 0.90 eligible panel selections",
      passed: panelSelectionRate >= 0.9,
      samples: eligibleModes.length,
    },
    "SC-002": {
      value: median(layoutShifts),
      threshold: "median CLS <= 0.01",
      passed: median(layoutShifts) <= 0.01,
      samples: layoutShifts.length,
    },
    "SC-003": {
      value: percentile(placementLatencies, 0.95),
      threshold: "p95 < 150ms",
      passed: percentile(placementLatencies, 0.95) < 150,
      samples: placementLatencies.length,
    },
    "SC-004": {
      value: overlapRate,
      threshold: "overlap rate < 0.02",
      passed: overlapRate < 0.02,
      samples: overlapSamples,
    },
    "SC-005": {
      value: fallbackRate,
      threshold: ">= 0.80 local fallback within 500ms",
      passed: fallbackRate >= 0.8,
      samples: fallbackLatencies.length,
    },
    "SC-007": {
      value: overflowIncidents,
      threshold: "0 overflow incidents",
      passed: overflowIncidents === 0,
      samples: 3,
    },
    "SC-008": {
      value: colorMatchRate,
      threshold: ">= 0.90 captures with CIEDE2000 deltaE <= 3.0",
      passed: colorMatchRate >= 0.9,
      samples: colorDifferences.length,
    },
    "SC-009": {
      value: tallPanelRate,
      threshold: ">= 0.85 tall-rail panel mode",
      passed: tallPanelRate >= 0.85,
      samples: tallModes.length,
    },
    "SC-010": {
      value: denseHiddenRate,
      threshold: ">= 0.98 dense fixtures hidden",
      passed: denseHiddenRate >= 0.98,
      samples: denseModes.length,
    },
    "SC-011": {
      value: presetRate,
      threshold: ">= 0.90 preset reuse with zero detector invocations",
      passed: presetRate >= 0.9,
      samples: presetResults.length,
    },
  };
  const cpu = os.cpus()[0];
  const result = {
    generatedAt: new Date().toISOString(),
    corpus: {
      version: "2026-08-22.1",
      seeds: SEEDS,
      classCounts,
    },
    environment: {
      browserUserAgent,
      browserVersion:
        browserUserAgent.match(/(?:Headless)?Chrome\/([^ ]+)/)?.[1] ?? "unknown",
      node: process.version,
      os: {
        platform: os.platform(),
        release: os.release(),
        arch: os.arch(),
      },
      cpu: cpu
        ? { model: cpu.model, speedMHz: cpu.speed }
        : { model: "unknown", speedMHz: 0 },
    },
    criteria,
    measurements: {
      layoutShifts,
      placementLatenciesMs: placementLatencies,
      fallbackLatenciesMs: fallbackLatencies,
      colorDifferencesCiede2000: colorDifferences,
      eligibleModes,
      tallModes,
      denseModes,
      presetResults,
    },
  };

  await mkdir(path.dirname(RESULT_PATH), { recursive: true });
  await writeFile(RESULT_PATH, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  const failures = Object.entries(criteria)
    .filter(([, criterion]) => !criterion.passed)
    .map(([identifier]) => identifier);
  expect(failures, `Acceptance failures; inspect ${RESULT_PATH}`).toEqual([]);
});
