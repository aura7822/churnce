import { loadSettings, saveSettings } from "../shared/config";
import { hostOf, monitoringAllowed } from "../shared/consent";
import { normalizeOrigin } from "../shared/config";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
type State = { capture: { state: string }; rtt_ms: number | null };
let tick: ReturnType<typeof setInterval> | undefined;

async function render(): Promise<void> {
  const s = await loadSettings();
  const { status, queue, siteState } = await chrome.storage.local.get(["status", "queue", "siteState"]);
  const states = (siteState ?? {}) as Record<string, State>;
  const consented = monitoringAllowed(s.consent);
  const ready = !!s.ingestKey && s.origins.length > 0 && consented;
  $("led").className = `led ${s.monitoring && ready ? (status?.ok === false ? "bad" : "on") : ""}`;
  $("stateText").textContent = s.monitoring ? "Monitoring" : "Off";
  const rtt = s.origins.map((o) => states[o]?.rtt_ms).find(Boolean);
  $("rtt").textContent = rtt ? `ping ${rtt} ms` : "ping – ms";
  $<HTMLButtonElement>("toggle").textContent = s.monitoring ? "Turn off" : "Turn on";
  $<HTMLButtonElement>("toggle").disabled = !ready && !s.monitoring;
  $("sites").textContent = !s.origins.length ? "No authorised sites yet. Add one in settings." : consented ? "" : "Owner consent not granted yet. Open settings to grant permissions.";
  $("siteList").replaceChildren(...s.origins.map((o) => {
    const st = states[o];
    const row = document.createElement("div");
    row.className = "site-row";
    const name = document.createElement("span");
    name.className = "mono"; name.textContent = hostOf(o) ?? o;
    const pill = document.createElement("span");
    pill.className = `pill ${st ? "ok" : ""}`; pill.textContent = st ? st.capture.state : "waiting"; // plans live in the dashboard, after sign-in
    row.append(name, pill);
    return row;
  }));
  $("status").textContent = status ? `${status.message} (${new Date(status.at).toLocaleTimeString()})` : "Nothing sent yet.";
  $("queue").textContent = `${(queue as unknown[] | undefined)?.length ?? 0} event(s) waiting to send`;
  await renderCurrentSite(s.origins);
  document.body.classList.remove("loading");
}

/** Detect the website the popup was opened on and, when it is not connected yet, draw the eye to "Connect website". */
async function renderCurrentSite(connected: string[]): Promise<void> {
  const box = $("siteNow");
  let origin: string | null = null;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url && /^https?:/i.test(tab.url)) origin = normalizeOrigin(new URL(tab.url).origin);
  } catch { /* no active tab or no access: the card simply stays hidden */ }
  box.hidden = !origin;
  if (!origin) return;
  const isConnected = connected.includes(origin);
  $("curHost").textContent = hostOf(origin) ?? origin;
  const btn = $<HTMLButtonElement>("connect");
  btn.textContent = isConnected ? "Connected ✓" : "Connect website";
  btn.className = `accent connect-cta ${isConnected ? "done" : "highlight"}`;
  btn.disabled = isConnected;
  btn.dataset.origin = origin;
}

$("toggle").addEventListener("click", async () => {
  const s = await loadSettings();
  await saveSettings({ monitoring: !s.monitoring });
  await chrome.runtime.sendMessage({ kind: "sync" });
  await render();
});
$("connect").addEventListener("click", () => {
  const origin = $("connect").dataset.origin;
  if (!origin) return;
  void chrome.tabs.create({ url: chrome.runtime.getURL(`settings.html?connect=${encodeURIComponent(origin)}`) }).then(() => window.close());
});
$("settings").addEventListener("click", () => void chrome.runtime.openOptionsPage());
chrome.storage.onChanged.addListener(() => void render());
tick = setInterval(() => void render(), 1000);
window.addEventListener("pagehide", () => clearInterval(tick));
void render();
