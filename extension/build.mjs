// Bundles each entry point into dist/ and copies the static files. Run: npm run build, then load dist/ as an unpacked extension.
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";

// Auto-load the repository's root .env (then extension/.env, then the shell environment, which wins).
// Only connection settings are read: no other secret in the file (database, JWT, LLM keys) ever reaches the extension bundle.
function parseEnv(path) {
  if (!existsSync(path)) return {};
  const out = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}
const fileEnv = { ...parseEnv(new URL("../.env", import.meta.url).pathname), ...parseEnv(new URL("./.env", import.meta.url).pathname) };
const pick = (...keys) => { for (const k of keys) { const v = process.env[k] || fileEnv[k]; if (v) return v; } return ""; };
const BACKEND = pick("CHURNCE_BACKEND_URL", "BACKEND_URL", "VITE_API_URL", "PUBLIC_BACKEND_URL");
const DASHBOARD = pick("CHURNCE_DASHBOARD_URL", "DASHBOARD_URL", "PUBLIC_DASHBOARD_URL");
const INGEST = pick("CHURNCE_INGEST_KEY", "INGEST_KEY");
console.log(`env: backend ${BACKEND || "(default)"} · dashboard ${DASHBOARD || "(default)"} · ingest key ${INGEST ? "loaded" : "not set"}`);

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
    __CHURNCE_INGEST_KEY__: JSON.stringify(INGEST),
    __CHURNCE_BACKEND_URL__: JSON.stringify(BACKEND),
    __CHURNCE_DASHBOARD_URL__: JSON.stringify(DASHBOARD),
  },
});
// Content scripts are injected as classic scripts, so that bundle must not use ESM syntax at the top level.
await build({ entryPoints: { content: "src/content/index.ts" }, bundle: true, format: "iife", target: "chrome120", outdir: "dist", sourcemap: true });

cpSync("manifest.json", "dist/manifest.json");
cpSync("src/popup/popup.html", "dist/popup.html");
cpSync("src/settings/settings.html", "dist/settings.html");
cpSync("src/shared/ui.css", "dist/ui.css");
cpSync("src/favicon.svg", "dist/favicon.svg");
cpSync("src/shared/theme-init.js", "dist/theme-init.js");
