import { loadSettings, normalizeOrigin, saveSettings } from "../shared/config";
import { hostOf, REQUIRED_SCOPES, type Consent } from "../shared/consent";
import { paintLink, readLink } from "../shared/linkview";
import { initTheme } from "../shared/theme";
initTheme();
import { SITE_TYPES, type SiteType } from "../shared/sitetype";
import { DATA_CONSENT, TERMS, TERMS_VERSION, type Clause } from "../shared/terms";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ask = <R = Record<string, unknown>>(m: Record<string, unknown>) => chrome.runtime.sendMessage(m) as Promise<R & { ok: boolean; error?: string }>;
const ROLES: Record<string, string> = { website_owner: "Website owner", data_analyst: "Data analyst", developer: "Developer" };
const TITLES = ["Your website", "Terms of service", "Authorise this website", "Your login details", "Welcome"];
let step = 1, maxStep = 1, registered: string[] = [], origin = "";
let creds: { id: string; pw: string; role: string; name: string } | null = null;

function go(n: number): void {
  step = n; maxStep = Math.max(maxStep, n);
  document.querySelectorAll<HTMLElement>(".step").forEach((el) => { el.hidden = el.dataset.s !== String(n); });
  document.querySelectorAll<HTMLElement>("#flow li").forEach((li) => {
    const k = Number(li.dataset.s);
    li.className = k < n ? "done" : k === n ? "now" : "";
    li.tabIndex = k < n && n < 5 ? 0 : -1; // finished steps can be revisited; nothing goes back once the credentials have been issued
    li.onclick = () => { if (k < n && n < 4) go(k); };
  });
  const pct = Math.round(((n - 1) / 4) * 100) + (n === 5 ? 0 : 0);
  $("pct").textContent = `${n === 5 ? 100 : pct}%`;
  $("stepTitle").textContent = `Step ${n} of 5 · ${TITLES[n - 1]}`;
  const bar = $("bar"); bar.setAttribute("aria-valuenow", String(n === 5 ? 100 : pct)); (bar.firstElementChild as HTMLElement).style.width = `${n === 5 ? 100 : pct}%`;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function clauses(into: HTMLElement, list: Clause[]): void {
  into.replaceChildren(...list.flatMap((c) => { const h = document.createElement("h3"), p = document.createElement("p"); h.textContent = c.h; p.textContent = c.p; return [h, p]; }),
    Object.assign(document.createElement("p"), { className: "note", textContent: `Version ${TERMS_VERSION}` }));
}

async function renderLink(): Promise<void> {
  const l = await readLink();
  paintLink(l, { led: "led", text: "linkText" }); paintLink(l, { led: "led3", text: "w3Text", rtt: "w3Rtt" });
  const s = await loadSettings();
  $("origins").replaceChildren(...s.origins.map((o) => {
    const li = document.createElement("li");
    const t = document.createElement("span"); t.className = "mono"; t.textContent = hostOf(o) ?? o;
    const b = document.createElement("button"); b.className = "secondary"; b.type = "button"; b.textContent = "Remove";
    b.onclick = async () => { await ask({ kind: "revoke", origin: o }); await renderLink(); };
    li.append(t, b); return li;
  }));
  const tog = $<HTMLInputElement>("monitorToggle"); tog.checked = s.monitoring; tog.disabled = !s.consent;
  const { status } = await chrome.storage.local.get("status");
  $("statusLine").textContent = status ? `${status.message} (${new Date(status.at).toLocaleTimeString()})` : "Nothing sent yet.";
  document.body.classList.remove("loading");
}

async function init(): Promise<void> {
  const s = await loadSettings();
  const q = new URLSearchParams(location.search);
  const sel = $<HTMLSelectElement>("siteType");
  for (const [k, v] of Object.entries(SITE_TYPES)) sel.add(new Option(v, k));
  const det = ((await chrome.storage.local.get("detected")).detected ?? null) as { origin: string; type: SiteType; title: string } | null;
  origin = normalizeOrigin(q.get("origin") ?? q.get("connect") ?? det?.origin ?? "") ?? "";
  $<HTMLInputElement>("origin").value = origin;
  sel.value = (q.get("type") as SiteType) || det?.type || "other";
  $<HTMLInputElement>("siteName").value = (q.get("title") ?? det?.title ?? "").slice(0, 80);
  $("typeHint").textContent = det && det.type === sel.value ? "Churnce detected this type from the page. Change it if it is wrong." : "Pick the type that best describes the website.";
  $<HTMLInputElement>("backend").value = s.backendUrl; $<HTMLInputElement>("key").value = s.ingestKey ? "chn-embedded-key" : "";
  $<HTMLInputElement>("dashUrl").value = s.dashboardUrl;
  const roleSel = $<HTMLSelectElement>("role"); for (const [k, v] of Object.entries(ROLES)) roleSel.add(new Option(v, k));
  clauses($("docT"), TERMS); clauses($("docD"), DATA_CONSENT);
  await renderLink();
  go(1);
}

// Step 1: the website and its type. Enrolling here records the type and tells us which roles already exist.
$("n1").addEventListener("click", async () => {
  const m = $("m1"), btn = $<HTMLButtonElement>("n1");
  const o = normalizeOrigin($<HTMLInputElement>("origin").value);
  if (!o) { m.textContent = "Enter a valid website address, for example https://shop.example.com."; return; }
  origin = o; btn.disabled = true; m.textContent = "Connecting to the dashboard…";
  const s = await loadSettings();
  const granted = await chrome.permissions.request({ origins: [`${s.backendUrl.replace(/\/$/, "")}/*`] }); // lets the extension reach the dashboard service
  if (!granted) { m.textContent = "Access to the dashboard service was declined, so the extension cannot connect."; btn.disabled = false; return; }
  const r = await ask<{ registered_roles?: string[] }>({ kind: "site:enrol", origin, siteType: $<HTMLSelectElement>("siteType").value, title: $<HTMLInputElement>("siteName").value });
  btn.disabled = false;
  if (!r.ok) { m.textContent = r.error ?? "Could not connect."; return; }
  registered = r.registered_roles ?? []; m.textContent = "";
  const roleSel = $<HTMLSelectElement>("role");
  [...roleSel.options].forEach((op) => { const taken = registered.includes(op.value); op.disabled = taken; op.textContent = `${ROLES[op.value]}${taken ? " (already created)" : ""}`; });
  const free = [...roleSel.options].find((op) => !op.disabled);
  if (free) roleSel.value = free.value;
  $("roleNote").textContent = free ? "A website can create each role only once." : "Every role already exists for this website. Sign in with an existing website ID, or ask an administrator.";
  $<HTMLButtonElement>("n3").disabled = !free;
  go(2);
});

// Step 2: terms and data collection consent
const tabs = (which: "T" | "D") => {
  $("docT").hidden = which !== "T"; $("docD").hidden = which !== "D";
  for (const k of ["T", "D"] as const) { const t = $(`tab${k}`); t.classList.toggle("on", k === which); t.setAttribute("aria-selected", String(k === which)); }
};
$("tabT").addEventListener("click", () => tabs("T")); $("tabD").addEventListener("click", () => tabs("D"));
$("agree").addEventListener("change", () => { $<HTMLButtonElement>("n2").disabled = !$<HTMLInputElement>("agree").checked; });
$("b2").addEventListener("click", () => go(1));
$("n2").addEventListener("click", async () => {
  const consent: Consent = { scopes: [...REQUIRED_SCOPES, "finance", "contacts"], acceptedAt: new Date().toISOString(), extensionVersion: chrome.runtime.getManifest().version };
  await saveSettings({ consent });
  go(3);
});

// Step 3: authorise, then create the login. Each stage reports what really happened.
type Stage = { label: string; run: () => Promise<string | void> };
function paint(stages: Stage[], state: string[], notes: string[]): void {
  $("progSteps").replaceChildren(...stages.map((st, i) => {
    const li = document.createElement("li"); li.className = state[i] === "wait" ? "" : state[i];
    const dot = Object.assign(document.createElement("span"), { className: "dot", textContent: state[i] === "done" ? "✓" : state[i] === "fail" ? "!" : state[i] === "now" ? "" : String(i + 1) });
    const t = Object.assign(document.createElement("span"), { textContent: st.label }), n = Object.assign(document.createElement("small"), { textContent: notes[i] ?? "" });
    li.append(dot, t, n); return li;
  }));
}
$("b3").addEventListener("click", () => go(2));
$("n3").addEventListener("click", async () => {
  const m = $("m3"), btn = $<HTMLButtonElement>("n3");
  const dash = normalizeOrigin($<HTMLInputElement>("dashUrl").value);
  const name = $<HTMLInputElement>("siteName").value.trim(), owner = $<HTMLInputElement>("ownerName").value.trim();
  const role = $<HTMLSelectElement>("role").value;
  if (!dash) { m.textContent = "Paste a valid dashboard link (https://…)."; return; }
  if (!name || !owner) { m.textContent = "Enter the website name and the owner name."; return; }
  btn.disabled = true; m.textContent = "";
  // The browser permission prompt must come first, straight from the click.
  let granted = false;
  try { granted = await chrome.permissions.request({ origins: [`${origin}/*`] }); } catch { granted = false; }
  if (!granted) { m.textContent = "Permission declined. Nothing will be observed on that website."; btn.disabled = false; return; }
  let out: { id: string; pw: string } | null = null;
  const stages: Stage[] = [
    { label: "Authorising the website in the extension", run: async () => { const r = await ask({ kind: "authorize", origin }); if (!r.ok) throw new Error("Could not register the website."); await saveSettings({ dashboardUrl: dash }); return hostOf(origin) ?? ""; } },
    { label: "Creating your login", run: async () => { const r = await ask<{ website_id?: string; password?: string }>({ kind: "site:credentials", origin, role, name, owner }); if (!r.ok || !r.website_id) throw new Error(r.error ?? "Could not create the login."); out = { id: r.website_id, pw: r.password ?? "" }; return "created"; } },
    { label: "Switching monitoring on", run: async () => { await saveSettings({ monitoring: true }); await ask({ kind: "sync" }); return "on"; } },
    { label: "First contact with the dashboard", run: async () => { const r = await ask<{ rtt_ms?: number }>({ kind: "site:ping", origin }); if (!r.ok) throw new Error(r.error ?? "The dashboard did not answer."); return `${r.rtt_ms} ms`; } },
  ];
  const state = stages.map(() => "wait"), notes: string[] = [];
  $("prog").hidden = false; paint(stages, state, notes);
  let ok = true;
  for (let i = 0; i < stages.length && ok; i++) {
    state[i] = "now"; paint(stages, state, notes);
    try { notes[i] = (await stages[i].run()) ?? ""; state[i] = "done"; }
    catch (e) { state[i] = "fail"; notes[i] = ""; ok = false; m.textContent = (e as Error).message; }
    paint(stages, state, notes);
    if (ok) await new Promise((r) => setTimeout(r, 200));
  }
  btn.disabled = !ok ? false : true;
  if (!ok || !out) return;
  const o = out as { id: string; pw: string };
  creds = { id: o.id, pw: o.pw, role, name };
  $<HTMLInputElement>("cId").value = o.id; $<HTMLInputElement>("cPw").value = o.pw; $("cRole").textContent = ROLES[role];
  go(4);
});

// Step 4: copy the credentials, then continue
document.querySelectorAll<HTMLButtonElement>("[data-copy]").forEach((b) => b.addEventListener("click", async () => {
  await navigator.clipboard.writeText($<HTMLInputElement>(b.dataset.copy!).value);
  b.classList.add("flash"); setTimeout(() => b.classList.remove("flash"), 1200);
}));
$("copyBoth").addEventListener("click", async () => { if (creds) await navigator.clipboard.writeText(`Website ID: ${creds.id}\nPassword: ${creds.pw}`); });
$("stored").addEventListener("change", () => { $<HTMLButtonElement>("n4").disabled = !$<HTMLInputElement>("stored").checked; });
$("n4").addEventListener("click", () => {
  $("welcome").textContent = `Welcome, ${creds?.name ?? "your website"}`;
  $<HTMLInputElement>("cPw").value = ""; // the password does not stay on screen after the owner confirms it is stored
  go(5);
});

// Step 5
$("openDash").addEventListener("click", async () => { window.open((await loadSettings()).dashboardUrl, "_blank", "noopener"); });
$("loginBtn").addEventListener("click", async () => { window.open((await loadSettings()).dashboardUrl, "_blank", "noopener"); });
$("pingW").addEventListener("click", async () => { await ask({ kind: "site:ping", origin }); await renderLink(); });
$("monitorToggle").addEventListener("change", async () => { await saveSettings({ monitoring: $<HTMLInputElement>("monitorToggle").checked }); await ask({ kind: "sync" }); await renderLink(); });
chrome.storage.onChanged.addListener((c) => { if (c.link || c.status || c.settings) void renderLink(); });
setInterval(() => { void ask({ kind: "site:heartbeat" }); void renderLink(); }, 10000);
void init();
