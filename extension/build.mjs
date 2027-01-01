// Bundles each entry point into dist/ and copies the static files. Run: npm run build, then load dist/ as an unpacked extension.
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { config } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Load shared build settings from the repository root, regardless of shell environment.
const extensionDir = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(extensionDir, "../.env") });

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });

await build({
  entryPoints: {
    background: "src/background/index.ts",
    popup: "src/popup/popup.ts",
    settings: "src/settings/settings.ts",
  },
  bundle: true,
  format: "esm",
  target: "chrome120",
  outdir: "dist",
  sourcemap: true,
  logLevel: "info",
  define: {
    __CHURNCE_INGEST_KEY__: JSON.stringify(process.env.CHURNCE_INGEST_KEY ?? ""),
    __CHURNCE_BACKEND_URL__: JSON.stringify(process.env.CHURNCE_BACKEND_URL ?? ""),
    __CHURNCE_DASHBOARD_URL__: JSON.stringify(process.env.CHURNCE_DASHBOARD_URL ?? ""),
  },
});
// Content scripts are injected as classic scripts, so that bundle must not use ESM syntax at the top level.
await build({ entryPoints: { content: "src/content/index.ts" }, bundle: true, format: "iife", target: "chrome120", outdir: "dist", sourcemap: true });

cpSync("manifest.json", "dist/manifest.json");
cpSync("src/popup/popup.html", "dist/popup.html");
cpSync("src/settings/settings.html", "dist/settings.html");
cpSync("src/shared/ui.css", "dist/ui.css");
cpSync("src/favicon.svg", "dist/favicon.svg");
