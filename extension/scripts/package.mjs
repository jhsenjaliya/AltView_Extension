import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, "..");
const dist = path.join(root, "dist");
const manifestPath = path.join(root, "manifest.json");

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const version = manifest.version || "0.1.0";
const zipName = `altview-v${version}.zip`;
const zipPath = path.join(root, zipName);

console.log(`Packaging AltView v${version} for Chrome Web Store...`);

if (process.env.ALTVIEW_SITE_CATALOG_URL) {
  console.error("Store builds cannot include a remote site catalog. Unset ALTVIEW_SITE_CATALOG_URL before packaging.");
  process.exit(1);
}

// Refuse to package a test or acceptance build: those add local fixture hosts to the
// manifest and compile in test-only behaviour.
const distManifest = readFileSync(path.join(dist, "manifest.json"), "utf8");
if (
  JSON.stringify(JSON.parse(distManifest)) !== JSON.stringify(manifest) ||
  process.env.ALTVIEW_TEST_BUILD === "1" ||
  process.env.MYSPACE_ACCEPTANCE === "1"
) {
  console.error("dist/ holds a test build. Run `pnpm run package` without test flags.");
  process.exit(1);
}

if (existsSync(zipPath)) {
  rmSync(zipPath);
}

// Create clean zip from dist directory, excluding source maps and system artifacts
try {
  execFileSync(
    "zip",
    ["-r", "-q", zipPath, ".", "-x", "*.map", "-x", "*.DS_Store*", "-x", "*__MACOSX*"],
    {
      cwd: dist,
    },
  );
  console.log(`Successfully created launch package: ${zipName}`);
  console.log(`Path: ${zipPath}`);
} catch (error) {
  console.error("Failed to create zip package:", error);
  process.exit(1);
}
