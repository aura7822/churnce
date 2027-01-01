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
function normalizeOrigin(input) {
  try {
    const u = new URL(input.includes("://") ? input : `https://${input}`);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.origin;
  } catch {
    return null;
  }
}

// src/shared/consent.ts
var REQUIRED_SCOPES = ["session", "user_data"];
function hostOf(origin2) {
  try {
    return new URL(origin2).hostname.toLowerCase();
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
  const paint2 = () => {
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
    paint2();
  });
  host.appendChild(b);
  paint2();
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

// src/shared/terms.ts
var TERMS_VERSION = "2026-12";
var TERMS = [
  { h: "1. Who may use Churnce", p: "You may connect only websites you own or are authorised in writing to monitor. You are responsible for every website you connect and for everyone you give access to." },
  { h: "2. What the service does", p: "The extension observes how visitors move through your website and reports friction signals, performance figures and, if you allow it, transaction outcomes to your Churnce dashboard, where they are analysed to help you reduce customer churn." },
  { h: "3. Accounts and credentials", p: "Each role (data analyst, developer, website owner) can be created once per website. You receive a website ID and a random password once. Keep them private: you are responsible for activity under them. Lost passwords cannot be recovered." },
  { h: "4. Plans and payment", p: "Every website starts with a 30-day free plan. Ruby and Gold unlock additional features and are priced in Kenya shillings (KES). When a paid period ends, paid features lock until you renew. Prices and features may change with notice." },
  { h: "5. Acceptable use", p: "You must not use Churnce to collect personal or sensitive data, to monitor people without notice where the law requires it, to attack or overload a system, or to break any law. We may suspend, blacklist or remove a website that does." },
  { h: "6. Suspension and removal", p: "An administrator may stop a website's activity, remove its captured data, or blacklist it. The platform can also be paused as a whole for maintenance or safety." },
  { h: "7. Availability and liability", p: "The service is provided as is. Insights are decision support, not advice. To the extent the law allows, Churnce is not liable for indirect or consequential loss." }
];
var DATA_CONSENT = [
  { h: "What is collected", p: "A random per-visit session id; page routes; element categories; timings, load and layout performance; device class and viewport; connection type; referrer category; counts of scripts that failed; scroll depth and time on page; commerce signals such as prices, currency, cart size and which payment methods are offered." },
  { h: "Customer emails (contacts)", p: "If you tick this optional box, the extension reports an email address only when your own page exposes it (a data-churnce-email element, a churnce:customer-email meta tag or a mailto link in an account area). Nothing typed into a form is read. An address on its own never allows an email to be sent: the customer must have opted in." },
  { h: "Transactions (finance)", p: "When a page confirms or fails a payment, the extension may report the type, status, amount, currency, payment-method category and failure reason, with the site's own opaque reference, to power the liquidity and finance views." },
  { h: "What is never collected", p: "Keystrokes, form values, passwords, card or account numbers, payer names, emails, addresses, cookie names or values, page text, or any other personal or sensitive information. This is enforced in the extension before anything leaves the browser." },
  { h: "Your visitors", p: "You confirm that visitors are informed about this monitoring wherever the law requires (for example in your privacy notice). Data is anonymous usage data and is not sold." },
  { h: "Control", p: "You can switch monitoring off at any time from the extension, and an administrator can stop or remove a website's data. Consent covers the website you are authorising and lasts until you withdraw it." }
];

// src/settings/settings.ts
initTheme();
var $ = (id) => document.getElementById(id);
var ask = (m) => chrome.runtime.sendMessage(m);
var ROLES = { website_owner: "Website owner", data_analyst: "Data analyst", developer: "Developer" };
var TITLES = ["Your website", "Terms of service", "Authorise this website", "Your login details", "Welcome"];
var step = 1;
var maxStep = 1;
var registered = [];
var origin = "";
var creds = null;
function go(n) {
  step = n;
  maxStep = Math.max(maxStep, n);
  document.querySelectorAll(".step").forEach((el) => {
    el.hidden = el.dataset.s !== String(n);
  });
  document.querySelectorAll("#flow li").forEach((li) => {
    const k = Number(li.dataset.s);
    li.className = k < n ? "done" : k === n ? "now" : "";
    li.tabIndex = k < n && n < 5 ? 0 : -1;
    li.onclick = () => {
      if (k < n && n < 4) go(k);
    };
  });
  const pct = Math.round((n - 1) / 4 * 100) + (n === 5 ? 0 : 0);
  $("pct").textContent = `${n === 5 ? 100 : pct}%`;
  $("stepTitle").textContent = `Step ${n} of 5 \xB7 ${TITLES[n - 1]}`;
  const bar = $("bar");
  bar.setAttribute("aria-valuenow", String(n === 5 ? 100 : pct));
  bar.firstElementChild.style.width = `${n === 5 ? 100 : pct}%`;
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function clauses(into, list) {
  into.replaceChildren(
    ...list.flatMap((c) => {
      const h = document.createElement("h3"), p = document.createElement("p");
      h.textContent = c.h;
      p.textContent = c.p;
      return [h, p];
    }),
    Object.assign(document.createElement("p"), { className: "note", textContent: `Version ${TERMS_VERSION}` })
  );
}
async function renderLink() {
  const l = await readLink();
  paintLink(l, { led: "led", text: "linkText" });
  paintLink(l, { led: "led3", text: "w3Text", rtt: "w3Rtt" });
  const s = await loadSettings();
  $("origins").replaceChildren(...s.origins.map((o) => {
    const li = document.createElement("li");
    const t = document.createElement("span");
    t.className = "mono";
    t.textContent = hostOf(o) ?? o;
    const b = document.createElement("button");
    b.className = "secondary";
    b.type = "button";
    b.textContent = "Remove";
    b.onclick = async () => {
      await ask({ kind: "revoke", origin: o });
      await renderLink();
    };
    li.append(t, b);
    return li;
  }));
  const tog = $("monitorToggle");
  tog.checked = s.monitoring;
  tog.disabled = !s.consent;
  const { status } = await chrome.storage.local.get("status");
  $("statusLine").textContent = status ? `${status.message} (${new Date(status.at).toLocaleTimeString()})` : "Nothing sent yet.";
  document.body.classList.remove("loading");
}
async function init() {
  const s = await loadSettings();
  const q = new URLSearchParams(location.search);
  const sel = $("siteType");
  for (const [k, v] of Object.entries(SITE_TYPES)) sel.add(new Option(v, k));
  const det = (await chrome.storage.local.get("detected")).detected ?? null;
  origin = normalizeOrigin(q.get("origin") ?? q.get("connect") ?? det?.origin ?? "") ?? "";
  $("origin").value = origin;
  sel.value = q.get("type") || det?.type || "other";
  $("siteName").value = (q.get("title") ?? det?.title ?? "").slice(0, 80);
  $("typeHint").textContent = det && det.type === sel.value ? "Churnce detected this type from the page. Change it if it is wrong." : "Pick the type that best describes the website.";
  $("backend").value = s.backendUrl;
  $("key").value = s.ingestKey ? "chn-embedded-key" : "";
  $("dashUrl").value = s.dashboardUrl;
  const roleSel = $("role");
  for (const [k, v] of Object.entries(ROLES)) roleSel.add(new Option(v, k));
  clauses($("docT"), TERMS);
  clauses($("docD"), DATA_CONSENT);
  await renderLink();
  go(1);
}
$("n1").addEventListener("click", async () => {
  const m = $("m1"), btn = $("n1");
  const o = normalizeOrigin($("origin").value);
  if (!o) {
    m.textContent = "Enter a valid website address, for example https://shop.example.com.";
    return;
  }
  origin = o;
  btn.disabled = true;
  m.textContent = "Connecting to the dashboard\u2026";
  const s = await loadSettings();
  const granted = await chrome.permissions.request({ origins: [`${s.backendUrl.replace(/\/$/, "")}/*`] });
  if (!granted) {
    m.textContent = "Access to the dashboard service was declined, so the extension cannot connect.";
    btn.disabled = false;
    return;
  }
  const r = await ask({ kind: "site:enrol", origin, siteType: $("siteType").value, title: $("siteName").value });
  btn.disabled = false;
  if (!r.ok) {
    m.textContent = r.error ?? "Could not connect.";
    return;
  }
  registered = r.registered_roles ?? [];
  m.textContent = "";
  const roleSel = $("role");
  [...roleSel.options].forEach((op) => {
    const taken = registered.includes(op.value);
    op.disabled = taken;
    op.textContent = `${ROLES[op.value]}${taken ? " (already created)" : ""}`;
  });
  const free = [...roleSel.options].find((op) => !op.disabled);
  if (free) roleSel.value = free.value;
  $("roleNote").textContent = free ? "A website can create each role only once." : "Every role already exists for this website. Sign in with an existing website ID, or ask an administrator.";
  $("n3").disabled = !free;
  go(2);
});
var tabs = (which) => {
  $("docT").hidden = which !== "T";
  $("docD").hidden = which !== "D";
  for (const k of ["T", "D"]) {
    const t = $(`tab${k}`);
    t.classList.toggle("on", k === which);
    t.setAttribute("aria-selected", String(k === which));
  }
};
$("tabT").addEventListener("click", () => tabs("T"));
$("tabD").addEventListener("click", () => tabs("D"));
$("agree").addEventListener("change", () => {
  $("n2").disabled = !$("agree").checked;
});
$("b2").addEventListener("click", () => go(1));
$("n2").addEventListener("click", async () => {
  const consent = { scopes: [...REQUIRED_SCOPES, "finance", "contacts"], acceptedAt: (/* @__PURE__ */ new Date()).toISOString(), extensionVersion: chrome.runtime.getManifest().version };
  await saveSettings({ consent });
  go(3);
});
function paint(stages, state, notes) {
  $("progSteps").replaceChildren(...stages.map((st, i) => {
    const li = document.createElement("li");
    li.className = state[i] === "wait" ? "" : state[i];
    const dot = Object.assign(document.createElement("span"), { className: "dot", textContent: state[i] === "done" ? "\u2713" : state[i] === "fail" ? "!" : state[i] === "now" ? "" : String(i + 1) });
    const t = Object.assign(document.createElement("span"), { textContent: st.label }), n = Object.assign(document.createElement("small"), { textContent: notes[i] ?? "" });
    li.append(dot, t, n);
    return li;
  }));
}
$("b3").addEventListener("click", () => go(2));
$("n3").addEventListener("click", async () => {
  const m = $("m3"), btn = $("n3");
  const dash = normalizeOrigin($("dashUrl").value);
  const name = $("siteName").value.trim(), owner = $("ownerName").value.trim();
  const role = $("role").value;
  if (!dash) {
    m.textContent = "Paste a valid dashboard link (https://\u2026).";
    return;
  }
  if (!name || !owner) {
    m.textContent = "Enter the website name and the owner name.";
    return;
  }
  btn.disabled = true;
  m.textContent = "";
  let granted = false;
  try {
    granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
  } catch {
    granted = false;
  }
  if (!granted) {
    m.textContent = "Permission declined. Nothing will be observed on that website.";
    btn.disabled = false;
    return;
  }
  let out = null;
  const stages = [
    { label: "Authorising the website in the extension", run: async () => {
      const r = await ask({ kind: "authorize", origin });
      if (!r.ok) throw new Error("Could not register the website.");
      await saveSettings({ dashboardUrl: dash });
      return hostOf(origin) ?? "";
    } },
    { label: "Creating your login", run: async () => {
      const r = await ask({ kind: "site:credentials", origin, role, name, owner });
      if (!r.ok || !r.website_id) throw new Error(r.error ?? "Could not create the login.");
      out = { id: r.website_id, pw: r.password ?? "" };
      return "created";
    } },
    { label: "Switching monitoring on", run: async () => {
      await saveSettings({ monitoring: true });
      await ask({ kind: "sync" });
      return "on";
    } },
    { label: "First contact with the dashboard", run: async () => {
      const r = await ask({ kind: "site:ping", origin });
      if (!r.ok) throw new Error(r.error ?? "The dashboard did not answer.");
      return `${r.rtt_ms} ms`;
    } }
  ];
  const state = stages.map(() => "wait"), notes = [];
  $("prog").hidden = false;
  paint(stages, state, notes);
  let ok = true;
  for (let i = 0; i < stages.length && ok; i++) {
    state[i] = "now";
    paint(stages, state, notes);
    try {
      notes[i] = await stages[i].run() ?? "";
      state[i] = "done";
    } catch (e) {
      state[i] = "fail";
      notes[i] = "";
      ok = false;
      m.textContent = e.message;
    }
    paint(stages, state, notes);
    if (ok) await new Promise((r) => setTimeout(r, 200));
  }
  btn.disabled = !ok ? false : true;
  if (!ok || !out) return;
  const o = out;
  creds = { id: o.id, pw: o.pw, role, name };
  $("cId").value = o.id;
  $("cPw").value = o.pw;
  $("cRole").textContent = ROLES[role];
  go(4);
});
document.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", async () => {
  await navigator.clipboard.writeText($(b.dataset.copy).value);
  b.classList.add("flash");
  setTimeout(() => b.classList.remove("flash"), 1200);
}));
$("copyBoth").addEventListener("click", async () => {
  if (creds) await navigator.clipboard.writeText(`Website ID: ${creds.id}
Password: ${creds.pw}`);
});
$("stored").addEventListener("change", () => {
  $("n4").disabled = !$("stored").checked;
});
$("n4").addEventListener("click", () => {
  $("welcome").textContent = `Welcome, ${creds?.name ?? "your website"}`;
  $("cPw").value = "";
  go(5);
});
$("openDash").addEventListener("click", async () => {
  window.open((await loadSettings()).dashboardUrl, "_blank", "noopener");
});
$("loginBtn").addEventListener("click", async () => {
  window.open((await loadSettings()).dashboardUrl, "_blank", "noopener");
});
$("pingW").addEventListener("click", async () => {
  await ask({ kind: "site:ping", origin });
  await renderLink();
});
$("monitorToggle").addEventListener("change", async () => {
  await saveSettings({ monitoring: $("monitorToggle").checked });
  await ask({ kind: "sync" });
  await renderLink();
});
chrome.storage.onChanged.addListener((c) => {
  if (c.link || c.status || c.settings) void renderLink();
});
setInterval(() => {
  void ask({ kind: "site:heartbeat" });
  void renderLink();
}, 1e4);
void init();
//# sourceMappingURL=settings.js.map
