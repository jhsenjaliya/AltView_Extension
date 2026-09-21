import { build } from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, "..");
const dist = path.join(root, "dist");

async function buildAll() {
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });

  await build({
    entryPoints: {
      content: path.join(root, "src/content/index.ts"),
      background: path.join(root, "src/background/service-worker.ts"),
      options: path.join(root, "src/settings/options.ts"),
    },
    outdir: dist,
    bundle: true,
    define: {
      __MYSPACE_ACCEPTANCE__: JSON.stringify(
        process.env.MYSPACE_ACCEPTANCE === "1",
      ),
    },
    format: "iife",
    target: ["chrome120"],
    sourcemap: true,
    legalComments: "none",
    logLevel: "info",
  });

  await cp(path.join(root, "manifest.json"), path.join(dist, "manifest.json"));
  await cp(path.join(root, "options.html"), path.join(dist, "options.html"));
  await cp(path.join(root, "config.html"), path.join(dist, "config.html"));
  await cp(path.join(root, "assets"), path.join(dist, "assets"), { recursive: true });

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
