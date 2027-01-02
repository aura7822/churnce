import { loadSettings, saveSettings } from "../shared/config";
import { hostOf, monitoringAllowed } from "../shared/consent";
import { paintLink, readLink } from "../shared/linkview";
import { initTheme } from "../shared/theme";
initTheme();
import { SITE_TYPES, type SiteType } from "../shared/sitetype";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
interface Detected { origin: string; host: string; title: string; type: SiteType; confidence: number; reasons: string[]; auto?: SiteType }
let tick: ReturnType<typeof setInterval> | undefined;

async function detected(): Promise<Detected | null> { return ((await chrome.storage.local.get("detected")).detected as Detected | null | undefined) ?? null; }

async function render(): Promise<void> {
  const s = await loadSettings();
  const d = await detected();
  const { status, queue } = await chrome.storage.local.get(["status", "queue"]);
  const link = await readLink();
  paintLink(link, { led: "led", text: "linkText" });

  $("noSite").hidden = !!d; $("siteBlock").hidden = !d;
  if (d) {
    $("host").textContent = d.host;
    // The website type is shown only in this drop-down; the page is never a grid of categories.
    const sel = $<HTMLSelectElement>("typeSel");
    if (!sel.options.length) for (const [k, v] of Object.entries(SITE_TYPES)) sel.add(new Option(v, k));
    sel.value = d.type;
  }
  const consented = monitoringAllowed(s.consent), ready = !!s.ingestKey && s.origins.length > 0 && consented;
  $("monText").textContent = s.monitoring ? "Monitoring on" : "Monitoring off";
  $<HTMLButtonElement>("toggle").textContent = s.monitoring ? "Turn off" : "Turn on";
  $<HTMLButtonElement>("toggle").disabled = !ready && !s.monitoring;
  $("sites").textContent = !s.origins.length ? "" : consented ? s.origins.map((o) => hostOf(o) ?? o).join(", ") : "Finish setup to start monitoring.";
  $("status").textContent = status ? `${status.message} · ${new Date(status.at).toLocaleTimeString()}` : "";
  $("queue").textContent = ((queue as unknown[] | undefined)?.length ? `${(queue as unknown[]).length} waiting to send` : "");
  document.body.classList.remove("loading");
}

async function setType(t: SiteType): Promise<void> {
  const d = await detected();
  if (!d) return;
  await chrome.storage.local.set({ detected: { ...d, auto: d.auto ?? d.type, type: t } });
  const s = await loadSettings();
  if (s.origins.includes(d.origin)) await chrome.runtime.sendMessage({ kind: "site:enrol", origin: d.origin, siteType: t, title: d.title }); // already connected: keep the dashboard in step
  await render();
}

$<HTMLSelectElement>("typeSel").addEventListener("change", (e) => void setType((e.target as HTMLSelectElement).value as SiteType));
$("configure").addEventListener("click", async () => {
  const d = await detected();
  location.href = `settings.html${d ? `?origin=${encodeURIComponent(d.origin)}&type=${d.type}&title=${encodeURIComponent(d.title.slice(0, 80))}` : ""}`;
});
$("loginBtn").addEventListener("click", async () => { window.open((await loadSettings()).dashboardUrl, "_blank", "noopener"); });
$("toggle").addEventListener("click", async () => {
  const s = await loadSettings();
  await saveSettings({ monitoring: !s.monitoring });
  await chrome.runtime.sendMessage({ kind: "sync" });
  await render();
});
$("ping").addEventListener("click", async () => {
  const out = $("pingOut"), btn = $<HTMLButtonElement>("ping");
  btn.disabled = true; out.textContent = "…";
  const d = await detected();
  const r = (await chrome.runtime.sendMessage({ kind: "site:ping", origin: d?.origin })) as { ok: boolean; rtt_ms?: number; error?: string };
  out.textContent = r.ok ? `${r.rtt_ms} ms` : r.error ?? "No answer";
  btn.disabled = false;
  await render();
});
chrome.storage.onChanged.addListener(() => void render());
/** Keeps the link fresh while this page is open: heartbeat for connected sites, a plain ping before any site is connected. */
async function keepAlive(): Promise<void> {
  const s = await loadSettings();
  if (s.origins.length) await chrome.runtime.sendMessage({ kind: "site:heartbeat" });
  else { const d = await detected(); if (d) await chrome.runtime.sendMessage({ kind: "site:ping", origin: d.origin }); }
}
void keepAlive();
tick = setInterval(() => void keepAlive(), 10000);
setInterval(() => void render(), 1000);
window.addEventListener("pagehide", () => clearInterval(tick));
void render();
