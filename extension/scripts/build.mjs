import { build } from "esbuild";
import { cp, mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, "..");
const dist = path.join(root, "dist");

const STATIC_FILES = ["manifest.json", "config.html", "assets"];
// Only the icon set the manifest references ships; store screenshots and alternative
// icon sets stay in the repo for the listing and design work.
const SHIPPED_ASSETS = ["assets/icons/altview"];

async function buildAll() {
  // Chrome loads the unpacked extension straight from dist/, so the folder is updated in
  // place rather than deleted: removing it under a loaded extension leaves Chrome with a
  // broken service worker and popup until the extension is reloaded by hand.
  await mkdir(dist, { recursive: true });

  const result = await build({
    entryPoints: {
      content: path.join(root, "src/content/index.ts"),
      background: path.join(root, "src/background/service-worker.ts"),
      options: path.join(root, "src/settings/options.ts"),
    },
    outdir: dist,
    bundle: true,
    define: {
      __SITE_VIEW_CATALOG_URL__: JSON.stringify(process.env.ALTVIEW_SITE_CATALOG_URL ?? ""),
      __MYSPACE_ACCEPTANCE__: JSON.stringify(
        process.env.MYSPACE_ACCEPTANCE === "1",
      ),
    },
    format: "iife",
    target: ["chrome120"],
    minify: true,
    sourcemap: true,
    metafile: true,
    legalComments: "none",
    logLevel: "info",
  });

  for (const file of ["manifest.json", "config.html"]) {
    await cp(path.join(root, file), path.join(dist, file));
  }
  await rm(path.join(dist, "assets"), { recursive: true, force: true });
  for (const asset of SHIPPED_ASSETS) {
    await cp(path.join(root, asset), path.join(dist, asset), { recursive: true });
  }

  const produced = new Set([
    ...STATIC_FILES,
    ...Object.keys(result.metafile.outputs).map((output) => path.basename(output)),
  ]);
  for (const entry of await readdir(dist)) {
    if (!produced.has(entry)) {
      await rm(path.join(dist, entry), { recursive: true, force: true });
    }
  }

  for (const file of [
    "content.js",
    "content.js.map",
    "background.js",
    "background.js.map",
    "options.js",
    "options.js.map",
  ]) {
    await cp(path.join(dist, file), path.join(root, file));
  }
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
