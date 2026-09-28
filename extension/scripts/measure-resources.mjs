import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { chromium } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extensionRoot = path.resolve(__dirname, "..");
const distPath = path.resolve(extensionRoot, "dist");

// Start fixture server on an ephemeral port
function startServer() {
  const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".png": "image/png",
  };

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const relativePath = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const filePath = path.resolve(extensionRoot, relativePath);
    if (!filePath.startsWith(extensionRoot + path.sep)) {
      response.writeHead(403);
      response.end("forbidden");
      return;
    }

    try {
      const metadata = await stat(filePath);
      if (!metadata.isFile()) throw new Error("not a file");
      response.writeHead(200, {
        "cache-control": "no-store",
        "content-type": contentTypes[path.extname(filePath)] ?? "application/octet-stream",
      });
      createReadStream(filePath).pipe(response);
    } catch {
      response.writeHead(404);
      response.end("not found");
    }
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      resolve({ server, port });
    });
  });
}

function parseMetrics(rawList) {
  const map = {};
  for (const item of rawList) {
    map[item.name] = item.value;
  }
  return map;
}

async function runScenario({ withExtension, baseUrl, fixturePath }) {
  const args = withExtension
    ? [
        `--disable-extensions-except=${distPath}`,
        `--load-extension=${distPath}`,
      ]
    : [];

  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args,
  });

  let swActive = false;
  if (withExtension) {
    let [sw] = context.serviceWorkers();
    if (!sw) {
      try {
        sw = await context.waitForEvent("serviceworker", { timeout: 3000 });
      } catch {}
    }
    swActive = Boolean(sw);
  }

  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");

  // 1. Navigation & Initial Load
  const url = `${baseUrl}/${fixturePath}`;
  const navStart = performance.now();
  await page.goto(url, { waitUntil: "networkidle" });
  // wait small settle time for content script observers to complete initial detection
  await page.waitForTimeout(600);
  const navEnd = performance.now();

  const loadMetricsRaw = (await cdp.send("Performance.getMetrics")).metrics;
  const loadMetrics = parseMetrics(loadMetricsRaw);

  // 2. Idle Test (Hands off for 3 seconds)
  // We want to see if any CPU, style recalcs, or layout tasks run when nobody is interacting
  const idleStartMetricsRaw = (await cdp.send("Performance.getMetrics")).metrics;
  const idleStart = parseMetrics(idleStartMetricsRaw);

  await page.waitForTimeout(3000);

  const idleEndMetricsRaw = (await cdp.send("Performance.getMetrics")).metrics;
  const idleEnd = parseMetrics(idleEndMetricsRaw);

  const idleDelta = {
    taskDurationMs: ((idleEnd.TaskDuration || 0) - (idleStart.TaskDuration || 0)) * 1000,
    scriptDurationMs: ((idleEnd.ScriptDuration || 0) - (idleStart.ScriptDuration || 0)) * 1000,
    layoutCountDelta: (idleEnd.LayoutCount || 0) - (idleStart.LayoutCount || 0),
    recalcStyleCountDelta: (idleEnd.RecalcStyleCount || 0) - (idleStart.RecalcStyleCount || 0),
    heapDeltaKB: ((idleEnd.JSHeapUsedSize || 0) - (idleStart.JSHeapUsedSize || 0)) / 1024,
  };

  // 3. User Scrolling Interaction Test (Scroll down & up 6 times)
  const scrollStartMetricsRaw = (await cdp.send("Performance.getMetrics")).metrics;
  const scrollStart = parseMetrics(scrollStartMetricsRaw);

  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(100);
  }
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, -500);
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(500); // let debounce settle

  const scrollEndMetricsRaw = (await cdp.send("Performance.getMetrics")).metrics;
  const scrollEnd = parseMetrics(scrollEndMetricsRaw);

  const scrollDelta = {
    taskDurationMs: ((scrollEnd.TaskDuration || 0) - (scrollStart.TaskDuration || 0)) * 1000,
    scriptDurationMs: ((scrollEnd.ScriptDuration || 0) - (scrollStart.ScriptDuration || 0)) * 1000,
    layoutCountDelta: (scrollEnd.LayoutCount || 0) - (scrollStart.LayoutCount || 0),
    recalcStyleCountDelta: (scrollEnd.RecalcStyleCount || 0) - (scrollStart.RecalcStyleCount || 0),
    heapUsedKB: (scrollEnd.JSHeapUsedSize || 0) / 1024,
  };

  // 4. Dynamic DOM Mutation Test (Injecting 20 cards dynamically)
  const mutationStartMetricsRaw = (await cdp.send("Performance.getMetrics")).metrics;
  const mutationStart = parseMetrics(mutationStartMetricsRaw);

  await page.evaluate(() => {
    const container = document.body;
    for (let i = 0; i < 20; i++) {
      const div = document.createElement("div");
      div.className = "dynamic-card";
      div.style.height = "100px";
      div.style.margin = "10px";
      div.textContent = `Dynamic item ${i}`;
      container.appendChild(div);
    }
  });
  await page.waitForTimeout(600); // wait for observer debounce

  const mutationEndMetricsRaw = (await cdp.send("Performance.getMetrics")).metrics;
  const mutationEnd = parseMetrics(mutationEndMetricsRaw);

  const mutationDelta = {
    taskDurationMs: ((mutationEnd.TaskDuration || 0) - (mutationStart.TaskDuration || 0)) * 1000,
    scriptDurationMs: ((mutationEnd.ScriptDuration || 0) - (mutationStart.ScriptDuration || 0)) * 1000,
    layoutCountDelta: (mutationEnd.LayoutCount || 0) - (mutationStart.LayoutCount || 0),
    recalcStyleCountDelta: (mutationEnd.RecalcStyleCount || 0) - (mutationStart.RecalcStyleCount || 0),
    heapUsedKB: (mutationEnd.JSHeapUsedSize || 0) / 1024,
  };

  // Injected elements verification
  const injectedPanelCount = await page.evaluate(() => {
    return document.querySelectorAll("[data-myspace-assistant], [data-myspace-assistant-debug], .myspace-ai-rail").length;
  });

  await context.close();

  return {
    wallTimeMs: navEnd - navStart,
    loadMetrics: {
      taskDurationMs: (loadMetrics.TaskDuration || 0) * 1000,
      scriptDurationMs: (loadMetrics.ScriptDuration || 0) * 1000,
      layoutDurationMs: (loadMetrics.LayoutDuration || 0) * 1000,
      recalcStyleDurationMs: (loadMetrics.RecalcStyleDuration || 0) * 1000,
      layoutCount: loadMetrics.LayoutCount || 0,
      recalcStyleCount: loadMetrics.RecalcStyleCount || 0,
      nodes: loadMetrics.Nodes || 0,
      heapUsedKB: (loadMetrics.JSHeapUsedSize || 0) / 1024,
      eventListeners: loadMetrics.JSEventListeners || 0,
    },
    idleDelta,
    scrollDelta,
    mutationDelta,
    injectedPanelCount,
    swActive,
  };
}

async function main() {
  const { server, port } = await startServer();
  const baseUrl = `http://127.0.0.1:${port}`;

  const fixtures = [
    "tests/fixtures/google-search-with-ai-overview.html",
    "tests/fixtures/feed-grid.html",
    "tests/fixtures/right-rail.html"
  ];

  const results = {};

  try {
    for (const fixture of fixtures) {
      console.log(`\n======================================================`);
      console.log(`Benchmarking: ${fixture}`);
      console.log(`======================================================`);

      console.log("-> Running Baseline (Clean Chromium, No Extension)...");
      const baseline = await runScenario({ withExtension: false, baseUrl, fixturePath: fixture });

      console.log("-> Running With Extension (MySpace Whitespace Assistant)...");
      const ext = await runScenario({ withExtension: true, baseUrl, fixturePath: fixture });

      results[fixture] = { baseline, ext };
    }

    console.log("\n### FINAL PROFILED METRICS JSON ###\n");
    console.log(JSON.stringify(results, null, 2));

  } finally {
    server.close();
  }
}

main().catch(err => {
  console.error("Benchmark error:", err);
  process.exit(1);
});
