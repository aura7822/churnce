// src/shared/config.ts
var BUILD_KEY = true ? "chn_live_eJ-VX9evSi_QgkQY_an-LFhJIAQX3nor" : "";
var BUILD_BACKEND = "https://churnce.onrender.com" ? "https://churnce.onrender.com" : "https://churnce.onrender.com";
var BUILD_DASH = "" ? "" : "https://churnce.vercel.app/";
var DEFAULTS = { backendUrl: BUILD_BACKEND, ingestKey: BUILD_KEY, origins: [], monitoring: false, consent: null, dashboardUrl: BUILD_DASH };
async function loadSettings() {
  const got = await chrome.storage.local.get("settings");
  return { ...DEFAULTS, ...got.settings };
}
async function saveSettings(patch) {
  const next = { ...await loadSettings(), ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}

// src/shared/consent.ts
var REQUIRED_SCOPES = ["session", "user_data"];
function monitoringAllowed(c) {
  return !!c && REQUIRED_SCOPES.every((s) => c.scopes.includes(s));
}
function hostOf(origin) {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return null;
  }
}

// src/shared/linkview.ts
var NONE = { connected: false, killed: false, suspended: false, rtt_ms: null, last_beat: null, error: null };
async function readLink() {
  return { ...NONE, ...(await chrome.storage.local.get("link")).link };
}
function describeLink(l, now = Date.now()) {
  const age = l.last_beat ? (now - Date.parse(l.last_beat)) / 1e3 : Infinity;
  const detail = l.last_beat ? `Last contact ${age < 5 ? "just now" : age < 90 ? `${Math.round(age)} s ago` : new Date(l.last_beat).toLocaleTimeString()}` : "No contact yet";
  if (l.killed) return { tone: "bad", text: "Paused by administrator", detail: "All activity is stopped until the dashboard is restored." };
  if (l.suspended) return { tone: "bad", text: "Website stopped", detail: "An administrator stopped this website's activity." };
  if (l.connected && age <= 75) return { tone: "on", text: "Connected to dashboard", detail };
  if (l.error) return { tone: "bad", text: "Not connected", detail: l.error };
  return { tone: "", text: l.last_beat ? "Connection idle" : "Not connected yet", detail };
}
function paintLink(l, ids) {
  const d = describeLink(l);
  const g = (id) => document.getElementById(id);
  const led = g(ids.led);
  if (led) led.className = `led ${d.tone}`;
  const t = g(ids.text);
  if (t) t.textContent = d.text;
  const r = ids.rtt && g(ids.rtt);
  if (r) r.textContent = l.rtt_ms ? `${l.rtt_ms} ms` : "\u2013 ms";
  const dt = ids.detail && g(ids.detail);
  if (dt) dt.textContent = d.detail;
}

// src/shared/theme.ts
var KEY = "churnce.ext.theme";
var read = () => {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "light" || v === "dark") return v;
  } catch {
  }
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
};
var apply = (m) => {
  document.documentElement.dataset.theme = m;
  document.documentElement.style.colorScheme = m;
};
function initTheme() {
  apply(read());
  const host = document.querySelector(".topbar .row") ?? document.querySelector(".topbar");
  if (!host || host.querySelector("#themeBtn")) return;
  const b = document.createElement("button");
  b.type = "button";
  b.id = "themeBtn";
  b.className = "secondary icon";
  b.setAttribute("aria-label", "Switch colour mode");
  const paint = () => {
    const dark = document.documentElement.dataset.theme === "dark";
    b.title = dark ? "Switch to light mode" : "Switch to dark mode";
    b.innerHTML = dark ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>' : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  };
  b.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    apply(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
    }
    paint();
  });
  host.appendChild(b);
  paint();
}

// src/shared/sitetype.ts
var SITE_TYPES = {
  commercial: "Commercial / e-commerce",
  educational: "Educational",
  government: "Government / public sector",
  nonprofit: "Non-profit / NGO",
  news_media: "News and media",
  healthcare: "Healthcare",
  finance: "Banking and finance",
  technology: "Technology / SaaS",
  community: "Social / community",
  entertainment: "Entertainment and gaming",
  travel: "Travel and hospitality",
  personal: "Personal / portfolio",
  other: "Other"
};

// src/popup/popup.ts
initTheme();
var $ = (id) => document.getElementById(id);
var tick;
async function detected() {
  return (await chrome.storage.local.get("detected")).detected ?? null;
}
async function render() {
  const s = await loadSettings();
  const d = await detected();
  const { status, queue } = await chrome.storage.local.get(["status", "queue"]);
  const link = await readLink();
  paintLink(link, { led: "led", text: "linkText" });
  paintLink(link, { led: "led2", text: "conText", rtt: "rtt", detail: "beatLine" });
  $("noSite").hidden = !!d;
  $("siteBlock").hidden = !d;
  if (d) {
    const auto = d.auto ?? d.type;
    $("host").textContent = d.host;
    $("siteTitle").textContent = d.title;
    $("detected").replaceChildren(Object.assign(document.createElement("span"), { className: "big", textContent: SITE_TYPES[d.type] }));
    $("conf").textContent = d.auto && d.auto !== d.type ? "chosen by you" : d.confidence ? `${Math.round(d.confidence * 100)}% sure` : "low confidence";
    $("why").textContent = d.auto && d.auto !== d.type ? `You changed this. Churnce first detected: ${SITE_TYPES[auto]}.` : d.reasons.length ? `Because it ${d.reasons.join("; ")}.` : "";
    const sel = $("typeSel");
    if (!sel.options.length) for (const [k, v] of Object.entries(SITE_TYPES)) sel.add(new Option(v, k));
    sel.value = d.type;
    $("typeGrid").replaceChildren(...Object.keys(SITE_TYPES).map((k) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `type-chip ${k === d.type ? "on" : ""} ${k === auto ? "auto" : ""}`;
      b.textContent = SITE_TYPES[k];
      b.setAttribute("aria-pressed", String(k === d.type));
      b.onclick = () => void setType(k);
      return b;
    }));
  }
  const consented = monitoringAllowed(s.consent), ready = !!s.ingestKey && s.origins.length > 0 && consented;
  $("monText").textContent = s.monitoring ? "Monitoring on" : "Monitoring off";
  $("toggle").textContent = s.monitoring ? "Turn off" : "Turn on";
  $("toggle").disabled = !ready && !s.monitoring;
  $("sites").textContent = !s.origins.length ? "No website connected yet. Press Configure to set one up." : consented ? `${s.origins.map((o) => hostOf(o) ?? o).join(", ")} connected.` : "Accept the terms in setup to start monitoring.";
  $("status").textContent = status ? `${status.message} (${new Date(status.at).toLocaleTimeString()})` : "Nothing sent yet.";
  $("queue").textContent = `${queue?.length ?? 0} event(s) waiting to send`;
  document.body.classList.remove("loading");
}
async function setType(t) {
  const d = await detected();
  if (!d) return;
  await chrome.storage.local.set({ detected: { ...d, auto: d.auto ?? d.type, type: t } });
  const s = await loadSettings();
  if (s.origins.includes(d.origin)) await chrome.runtime.sendMessage({ kind: "site:enrol", origin: d.origin, siteType: t, title: d.title });
  await render();
}
$("typeSel").addEventListener("change", (e) => void setType(e.target.value));
$("configure").addEventListener("click", async () => {
  const d = await detected();
  location.href = `settings.html${d ? `?origin=${encodeURIComponent(d.origin)}&type=${d.type}&title=${encodeURIComponent(d.title.slice(0, 80))}` : ""}`;
});
$("loginBtn").addEventListener("click", async () => {
  window.open((await loadSettings()).dashboardUrl, "_blank", "noopener");
});
$("toggle").addEventListener("click", async () => {
  const s = await loadSettings();
  await saveSettings({ monitoring: !s.monitoring });
  await chrome.runtime.sendMessage({ kind: "sync" });
  await render();
});
$("ping").addEventListener("click", async () => {
  const out = $("pingOut"), btn = $("ping");
  btn.disabled = true;
  out.textContent = "Pinging the dashboard\u2026";
  const d = await detected();
  const r = await chrome.runtime.sendMessage({ kind: "site:ping", origin: d?.origin });
  out.textContent = r.ok ? `Pong in ${r.rtt_ms} ms` : r.error ?? "No answer";
  btn.disabled = false;
  await render();
});
chrome.storage.onChanged.addListener(() => void render());
async function keepAlive() {
  const s = await loadSettings();
  if (s.origins.length) await chrome.runtime.sendMessage({ kind: "site:heartbeat" });
  else {
    const d = await detected();
    if (d) await chrome.runtime.sendMessage({ kind: "site:ping", origin: d.origin });
  }
}
void keepAlive();
tick = setInterval(() => void keepAlive(), 1e4);
setInterval(() => void render(), 1e3);
window.addEventListener("pagehide", () => clearInterval(tick));
void render();
//# sourceMappingURL=popup.js.map
