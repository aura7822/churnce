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
function monitoringAllowed(c) {
  return !!c && REQUIRED_SCOPES.every((s) => c.scopes.includes(s));
}
function summariseCookies(cookies) {
  const n = (f) => Math.min(5e3, cookies.filter((c) => !!f(c)).length);
  return { total: Math.min(5e3, cookies.length), session_cookies: n((c) => c.session), secure: n((c) => c.secure), http_only: n((c) => c.httpOnly), session_present: cookies.some((c) => c.session) };
}
function hostOf(origin) {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return null;
  }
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
var RULES = {
  commercial: { words: /\b(shop|store|cart|checkout|buy|sale|deals?|products?|order|delivery|price|boutique|marketplace|retail|add to (cart|bag|basket))\b/i, ld: /(Product|Offer|Store|OnlineStore|Organization|LocalBusiness|Restaurant|Brand)/ },
  educational: { words: /\b(university|college|school|academy|campus|students?|admissions?|courses?|curriculum|lecturers?|faculty|e-?learning|tuition|scholarships?)\b/i, ld: /(EducationalOrganization|CollegeOrUniversity|School|Course)/, tld: /(\.edu(\.[a-z]{2})?|\.ac\.[a-z]{2}|\.sch\.[a-z]{2}|\.sc\.ke)$/i },
  government: { words: /\b(government|ministry|county|municipal(ity)?|public service|parliament|state house|citizens?|e-?citizen|tax authority|department of)\b/i, ld: /(GovernmentOrganization|GovernmentOffice|GovernmentService)/, tld: /(\.gov(\.[a-z]{2})?|\.go\.[a-z]{2}|\.mil)$/i },
  nonprofit: { words: /\b(donate|donation|charity|foundation|ngo|non-?profit|volunteer|our mission|humanitarian|fundrais\w+)\b/i, ld: /(NGO|Nonprofit)/ },
  news_media: { words: /\b(news|breaking|headlines|editorial|journalist|opinion|newsroom|press|latest stories|subscribe to our newsletter)\b/i, ld: /(NewsArticle|NewsMediaOrganization|Article|BlogPosting|ReportageNewsArticle)/ },
  healthcare: { words: /\b(hospital|clinic|doctors?|patients?|health ?care|pharmacy|medical|appointments?|dental|wellness|diagnos\w+)\b/i, ld: /(MedicalOrganization|Hospital|Physician|MedicalClinic|Pharmacy|Dentist)/ },
  finance: { words: /\b(bank|banking|loans?|insurance|invest\w*|mortgage|savings|credit|sacco|forex|wallet|mobile money|pension|fintech)\b/i, ld: /(BankOrCreditUnion|FinancialService|InsuranceAgency|BankAccount)/ },
  technology: { words: /\b(software|saas|api|developers?|cloud|platform|devops|open source|documentation|dashboard|integrations?|ai|machine learning|startup)\b/i, ld: /(SoftwareApplication|WebApplication|MobileApplication|TechArticle)/, tld: /\.(io|dev|ai|tech|app)$/i },
  community: { words: /\b(community|forum|members?|discussions?|social network|follow|groups?|threads?|profiles?|join the conversation)\b/i, ld: /(DiscussionForumPosting|SocialMediaPosting|ProfilePage)/ },
  entertainment: { words: /\b(games?|gaming|movies?|music|streaming|watch|episodes?|tickets|concerts?|podcasts?|esports|playlist)\b/i, ld: /(VideoGame|Movie|MusicRecording|TVSeries|MusicAlbum|VideoObject)/ },
  travel: { words: /\b(hotels?|resorts?|flights?|bookings?|tours?|safaris?|travel|destinations?|holiday|accommodation|car hire|itinerary)\b/i, ld: /(Hotel|LodgingBusiness|TravelAgency|TouristAttraction|Flight|TouristTrip)/ },
  personal: { words: /\b(portfolio|my blog|about me|resume|curriculum vitae|freelance|hire me|personal website)\b/i, ld: /(Person|ProfilePage)/ }
};
function classify(sig) {
  const score = /* @__PURE__ */ new Map();
  const why = /* @__PURE__ */ new Map();
  const add = (t, n, reason) => {
    score.set(t, (score.get(t) ?? 0) + n);
    (why.get(t) ?? why.set(t, []).get(t)).push(reason);
  };
  const text = `${sig.title} ${sig.description} ${sig.headings} ${sig.host}`;
  for (const [t, r] of Object.entries(RULES)) {
    if (r.tld?.test(sig.host)) add(t, 6, `the address ends like a ${SITE_TYPES[t].toLowerCase()} site`);
    const hits = new Set((text.match(new RegExp(r.words.source, "gi")) ?? []).map((h) => h.toLowerCase()));
    if (hits.size) add(t, Math.min(6, hits.size * 1.5), `mentions ${[...hits].slice(0, 3).join(", ")}`);
    if (sig.ldTypes.some((x) => r.ld.test(x)) && !(t === "commercial" && sig.ldTypes.every((x) => /^(Organization|LocalBusiness|Brand)$/.test(x)))) add(t, 5, "structured data describes it that way");
  }
  if (sig.hasCart) add("commercial", 5, "has a cart or checkout");
  if (sig.hasPrice) add("commercial", 2, "shows prices");
  if (/^(article|blog)$/i.test(sig.ogType)) add("news_media", 2, "page is marked as an article");
  if (/^(product|og:product)/i.test(sig.ogType)) add("commercial", 3, "page is marked as a product");
  if (/\.org(\.[a-z]{2})?$/i.test(sig.host)) add("nonprofit", 2, "uses a .org address");
  const ranked = [...score.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([type, n]) => ({ type, score: Math.round(n * 10) / 10 }));
  if (!ranked.length || ranked[0].score < 3) return { type: "other", confidence: 0.2, ranked: ranked.slice(0, 3), reasons: ["not enough clear signals on this page"] };
  const top = ranked[0], second = ranked[1]?.score ?? 0;
  return { type: top.type, confidence: Math.min(0.95, Math.round((0.45 + (top.score - second) / (top.score + second + 4) + Math.min(0.25, top.score / 40)) * 100) / 100), ranked: ranked.slice(0, 4), reasons: why.get(top.type)?.slice(0, 3) ?? [] };
}
function readPageSignals() {
  const q = (s) => document.querySelector(s);
  const meta = (n) => q(`meta[name="${n}"],meta[property="${n}"]`)?.getAttribute("content") ?? "";
  const ld = [];
  document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
    try {
      const walk = (v) => {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === "object") {
          const o = v;
          const t = o["@type"];
          if (typeof t === "string") ld.push(t);
          else if (Array.isArray(t)) t.forEach((x) => typeof x === "string" && ld.push(x));
          walk(o["@graph"]);
        }
      };
      walk(JSON.parse(s.textContent ?? "null"));
    } catch {
    }
  });
  const heads = [...document.querySelectorAll("h1,h2,nav a")].slice(0, 40).map((h) => (h.textContent ?? "").trim().slice(0, 60)).join(" ");
  const hasCart = !!q('[href*="cart" i],[href*="checkout" i],[class*="cart" i],[id*="cart" i],[aria-label*="cart" i],button[name="add-to-cart"]');
  const hasPrice = !!q('[itemprop="price"],[class*="price" i],[data-price]') || /\b(KES|KSh|USD|\$|€|£)\s?\d/.test(document.body?.innerText.slice(0, 4e3) ?? "");
  const hasLogin = !!q('input[type="password"],a[href*="login" i],a[href*="sign-in" i]');
  return { host: location.hostname, title: document.title.slice(0, 160), description: (meta("description") || meta("og:description")).slice(0, 300), headings: heads, ldTypes: ld.slice(0, 20), ogType: meta("og:type"), hasCart, hasPrice, hasLogin, lang: document.documentElement.lang || "" };
}

// src/background/index.ts
var QUEUE_KEY = "queue";
var STATUS_KEY = "status";
var MAX_QUEUE = 500;
var BATCH = 50;
var flushTimer;
var flushing = false;
async function queue() {
  return (await chrome.storage.local.get(QUEUE_KEY))[QUEUE_KEY] ?? [];
}
async function setStatus(s) {
  await chrome.storage.local.set({ [STATUS_KEY]: { ...s, at: (/* @__PURE__ */ new Date()).toISOString() } });
}
async function enqueue(ev) {
  const s = await loadSettings();
  if (!s.monitoring || !s.ingestKey || !monitoringAllowed(s.consent) || await halted()) return;
  const host = ev.site_host.split(":")[0];
  const allowed = s.origins.some((o) => {
    try {
      return new URL(o).hostname === host;
    } catch {
      return false;
    }
  });
  if (!allowed) return;
  const q = await queue();
  q.push(ev);
  await chrome.storage.local.set({ [QUEUE_KEY]: q.slice(-MAX_QUEUE) });
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => void flush(), 1200);
}
async function flush() {
  if (flushing) return;
  flushing = true;
  try {
    const s = await loadSettings();
    let q = await queue();
    while (q.length && s.monitoring && s.ingestKey && monitoringAllowed(s.consent) && !await halted()) {
      const batch = q.slice(0, BATCH);
      const res = await fetch(`${s.backendUrl.replace(/\/$/, "")}/api/v1/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Churnce-Key": s.ingestKey },
        body: JSON.stringify({ events: batch })
      });
      if (res.status === 401 || res.status === 403) {
        await setStatus({ ok: false, message: "Ingest key rejected. Check the key in settings." });
        return;
      }
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        q = q.slice(batch.length);
        await chrome.storage.local.set({ [QUEUE_KEY]: q });
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      q = q.slice(batch.length);
      await chrome.storage.local.set({ [QUEUE_KEY]: q });
      await setStatus({ ok: true, message: `Delivered ${batch.length} event(s)` });
    }
  } catch (err) {
    await setStatus({ ok: false, message: `Backend unreachable, will retry (${err.message})` });
  } finally {
    flushing = false;
  }
}
var syncing = Promise.resolve();
function syncContentScripts() {
  syncing = syncing.then(doSync, doSync);
  return syncing;
}
async function doSync() {
  const s = await loadSettings();
  const existing = await chrome.scripting.getRegisteredContentScripts();
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: existing.map((x) => x.id) });
  const granted = [];
  for (const o of s.origins) if (await chrome.permissions.contains({ origins: [`${o}/*`] })) granted.push(`${o}/*`);
  if (s.monitoring && granted.length && monitoringAllowed(s.consent)) {
    await chrome.scripting.registerContentScripts([{ id: "churnce-extension", matches: granted, js: ["content.js"], runAt: "document_idle", persistAcrossSessions: true }]);
  }
}
var SITE_STATE = "siteState";
async function readState() {
  return (await chrome.storage.local.get(SITE_STATE))[SITE_STATE] ?? {};
}
async function patchState(origin, p) {
  const all = await readState();
  const previous = all[origin];
  all[origin] = {
    premium: p.premium ?? previous?.premium ?? { active: false, source: null, trial_ends_at: null, seconds_left: 0 },
    capture: p.capture ?? previous?.capture ?? { state: "running" },
    rtt_ms: p.rtt_ms !== void 0 ? p.rtt_ms : previous?.rtt_ms ?? null,
    website_id: p.website_id !== void 0 ? p.website_id : previous?.website_id ?? null,
    at: p.at ?? previous?.at ?? (/* @__PURE__ */ new Date()).toISOString()
  };
  await chrome.storage.local.set({ [SITE_STATE]: all });
}
async function problem(res) {
  try {
    const j = await res.json();
    return typeof j.detail === "string" ? j.detail : `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}
async function beat(origin, s, cookies) {
  const host = hostOf(origin);
  if (!host) return { ok: false, error: "Not a valid website address" };
  const prev = (await readState())[origin];
  const t0 = performance.now();
  try {
    const res = await fetch(`${s.backendUrl.replace(/\/$/, "")}/api/v1/sites/heartbeat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Churnce-Key": s.ingestKey },
      body: JSON.stringify({
        site_host: host,
        monitoring: s.monitoring && monitoringAllowed(s.consent),
        ...prev?.rtt_ms ? { rtt_ms: Math.min(6e4, Math.round(prev.rtt_ms)) } : {},
        consent: s.consent ? { scopes: s.consent.scopes, accepted_at: s.consent.acceptedAt, extension_version: s.consent.extensionVersion } : { scopes: [] },
        ...cookies ? { cookies } : {}
      })
    });
    const rtt = Math.round(performance.now() - t0);
    if (!res.ok) await setLink({ connected: res.status === 423, killed: res.status === 423, rtt_ms: null, error: res.status === 423 ? "The platform is paused by an administrator" : `Dashboard answered HTTP ${res.status}` });
    if (!res.ok) return { ok: false, status: res.status, rtt_ms: rtt, error: res.status === 401 ? "The ingest key was rejected" : res.status === 403 ? "The backend does not list this domain as authorised for your tenant" : `Backend answered HTTP ${res.status}` };
    const j = await res.json();
    await setLink({ connected: true, killed: !!j.killed, suspended: !!j.suspended, rtt_ms: rtt, last_beat: (/* @__PURE__ */ new Date()).toISOString(), error: null, ...j.site_type ? { site_type: j.site_type } : {} });
    if (j.ping_id) void api(s, `/sites/ping/${encodeURIComponent(j.ping_id)}/answer`, {});
    await patchState(origin, { rtt_ms: rtt, at: (/* @__PURE__ */ new Date()).toISOString(), ...j.premium ? { premium: j.premium } : {}, ...j.finance_capture ? { capture: j.finance_capture } : {}, website_id: j.website_id ?? prev?.website_id ?? null });
    return { ok: true, rtt_ms: rtt, premium: j.premium, capture: j.finance_capture, website_id: j.website_id ?? null };
  } catch (e) {
    await setLink({ connected: false, rtt_ms: null, error: "Dashboard unreachable" });
    return { ok: false, error: `Backend unreachable (${e.message})` };
  }
}
async function heartbeat() {
  const s = await loadSettings();
  if (!s.ingestKey || !s.origins.length) return;
  const cookiesOk = !!s.consent?.scopes.includes("cookies") && await chrome.permissions.contains({ permissions: ["cookies"] });
  for (const origin of s.origins) {
    let cookies;
    if (cookiesOk) {
      try {
        cookies = summariseCookies(await chrome.cookies.getAll({ url: `${origin}/` }));
      } catch {
        cookies = void 0;
      }
    }
    const r = await beat(origin, s, cookies);
    if (!r.ok && r.status && r.status !== 403) await setStatus({ ok: false, message: `Heartbeat for ${hostOf(origin)} failed (${r.error})` });
  }
}
async function handshake(origin) {
  const s = await loadSettings();
  if (!s.ingestKey) return { ok: false, error: "Save the ingest key first" };
  if (!s.origins.includes(origin)) return { ok: false, error: "Authorise this site first" };
  return beat(origin, s);
}
async function startTrial(origin) {
  const s = await loadSettings();
  const host = hostOf(origin);
  if (!host || !s.origins.includes(origin)) return { ok: false, error: "Authorise this site first" };
  const res = await fetch(`${s.backendUrl.replace(/\/$/, "")}/api/v1/sites/trial`, { method: "POST", headers: { "Content-Type": "application/json", "X-Churnce-Key": s.ingestKey }, body: JSON.stringify({ site_host: host }) });
  if (!res.ok) {
    await beat(origin, s);
    return { ok: false, error: await problem(res) };
  }
  const j = await res.json();
  await patchState(origin, { premium: j.premium });
  await beat(origin, s);
  return { ok: true, premium: j.premium };
}
var TXN_QUEUE = "txnQueue";
var FINANCE_STATUS = "financeStatus";
var txnTimer;
var txnFlushing = false;
async function enqueueTxn(host, txn) {
  const s = await loadSettings();
  if (!s.monitoring || !s.ingestKey || !monitoringAllowed(s.consent) || !s.consent?.scopes.includes("finance") || await halted()) return;
  const origin = s.origins.find((o) => hostOf(o) === host.split(":")[0]);
  if (!origin) return;
  const st = (await readState())[origin];
  if (st && (st.capture.state !== "running" || !st.premium.active)) return;
  const q = (await chrome.storage.local.get(TXN_QUEUE))[TXN_QUEUE] ?? [];
  q.push({ host: host.split(":")[0], txn });
  await chrome.storage.local.set({ [TXN_QUEUE]: q.slice(-MAX_QUEUE) });
  clearTimeout(txnTimer);
  txnTimer = setTimeout(() => void flushTxns(), 1500);
}
async function flushTxns() {
  if (txnFlushing) return;
  txnFlushing = true;
  const note = (ok, message) => chrome.storage.local.set({ [FINANCE_STATUS]: { ok, message, at: (/* @__PURE__ */ new Date()).toISOString() } });
  try {
    const s = await loadSettings();
    let q = (await chrome.storage.local.get(TXN_QUEUE))[TXN_QUEUE] ?? [];
    while (q.length && s.ingestKey && !await halted()) {
      const host = q[0].host;
      const batch = q.filter((x) => x.host === host).slice(0, BATCH);
      const res = await fetch(`${s.backendUrl.replace(/\/$/, "")}/api/v1/finance/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Churnce-Key": s.ingestKey },
        body: JSON.stringify({ site_host: host, events: batch.map((b) => b.txn) })
      });
      if (res.status === 402) {
        await note(false, "Premium is not active for this website, so transactions are not stored. Start the free trial in the plans card.");
        q = q.filter((x) => x !== batch[0] && !batch.includes(x));
        await chrome.storage.local.set({ [TXN_QUEUE]: q });
        return;
      }
      if (res.status === 403) {
        await note(false, "The backend refused finance events: check the domain is authorised and finance consent was sent.");
        q = q.filter((x) => !batch.includes(x));
        await chrome.storage.local.set({ [TXN_QUEUE]: q });
        return;
      }
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        q = q.filter((x) => !batch.includes(x));
        await chrome.storage.local.set({ [TXN_QUEUE]: q });
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      q = q.filter((x) => !batch.includes(x));
      await chrome.storage.local.set({ [TXN_QUEUE]: q });
      await note(true, `Delivered ${batch.length} transaction event(s)`);
    }
  } catch (err) {
    await note(false, `Backend unreachable, will retry (${err.message})`);
  } finally {
    txnFlushing = false;
  }
}
var seenContacts = /* @__PURE__ */ new Set();
async function sendContact(host, ref, email, source) {
  const s = await loadSettings();
  if (!s.monitoring || !s.ingestKey || !monitoringAllowed(s.consent) || !s.consent?.scopes.includes("contacts") || await halted()) return;
  const key = `${ref}|${email}`;
  if (seenContacts.has(key) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return;
  seenContacts.add(key);
  try {
    await fetch(`${s.backendUrl.replace(/\/$/, "")}/api/v1/contacts/ingest`, { method: "POST", headers: { "Content-Type": "application/json", "X-Churnce-Key": s.ingestKey }, body: JSON.stringify({ site_host: host.split(":")[0], session_ref: ref, email, source }) });
  } catch {
    seenContacts.delete(key);
  }
}
var LINK = "link";
var NO_LINK = { connected: false, killed: false, suspended: false, rtt_ms: null, last_beat: null, error: null };
async function getLink() {
  return { ...NO_LINK, ...(await chrome.storage.local.get(LINK))[LINK] };
}
async function setLink(p) {
  await chrome.storage.local.set({ [LINK]: { ...await getLink(), ...p } });
}
async function halted() {
  const l = await getLink();
  return l.killed || l.suspended;
}
async function api(s, path, body) {
  try {
    const res = await fetch(`${s.backendUrl.replace(/\/$/, "")}/api/v1${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Churnce-Key": s.ingestKey }, body: JSON.stringify(body), signal: AbortSignal.timeout(15e3) });
    if (!res.ok) return { ok: false, status: res.status, error: await problem(res) };
    return { ok: true, status: res.status, data: await res.json() };
  } catch (e) {
    return { ok: false, status: 0, error: e.name === "TimeoutError" ? "The dashboard took too long to answer." : "Could not reach the dashboard. Check your connection." };
  }
}
async function enrol(origin, siteType, title) {
  const s = await loadSettings();
  const host = hostOf(origin);
  if (!host) return { ok: false, error: "That is not a valid website address." };
  if (!s.ingestKey) return { ok: false, error: "This build has no connection key. Rebuild the extension with CHURNCE_INGEST_KEY set." };
  const r = await api(s, "/sites/enrol", { site_host: host, site_type: siteType, title: title.slice(0, 160) });
  if (!r.ok) return { ok: false, error: r.status === 403 ? "This website is not allowed to connect (it may be blacklisted)." : r.error };
  await saveSettings({ origins: [.../* @__PURE__ */ new Set([...s.origins, origin])] });
  return { ok: true, registered_roles: r.data?.registered_roles ?? [] };
}
async function credentials(origin, role, name, owner) {
  const s = await loadSettings();
  const host = hostOf(origin);
  if (!host) return { ok: false, error: "That is not a valid website address." };
  if (!name.trim() || !owner.trim()) return { ok: false, error: "Enter the website name and the owner name." };
  const r = await api(s, "/sites/credentials", { site_host: host, role, name: name.trim(), owner_name: owner.trim(), agreed: !!s.consent });
  if (!r.ok) return { ok: false, error: r.status === 409 ? "This website already has a login for that role. Change the role to one that is not yet created." : r.error };
  const ids = (await chrome.storage.local.get("siteIds")).siteIds ?? {};
  ids[origin] = { website_id: r.data.website_id, name: r.data.name ?? name, owner_name: owner, role };
  await chrome.storage.local.set({ siteIds: ids });
  void heartbeat();
  return { ok: true, website_id: r.data.website_id, password: r.data.password, role: r.data.role };
}
async function ping(origin) {
  const s = await loadSettings();
  const host = hostOf(origin ?? s.origins[0] ?? "");
  if (!host) return { ok: false, error: "No website is connected yet." };
  const t0 = performance.now();
  const r = await api(s, "/sites/ping", { site_host: host });
  const rtt = Math.round(performance.now() - t0);
  if (!r.ok) {
    await setLink({ connected: false, error: r.error ?? "No answer", rtt_ms: null });
    return { ok: false, error: r.error };
  }
  await setLink({ connected: true, rtt_ms: rtt, error: null, killed: !!r.data?.killed, last_beat: (/* @__PURE__ */ new Date()).toISOString() });
  return { ok: true, rtt_ms: rtt, killed: !!r.data?.killed };
}
async function detectActive() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let detected = null;
  if (tab?.id && tab.url && /^https?:/.test(tab.url)) {
    try {
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPageSignals });
      const d = classify(result);
      detected = { origin: new URL(tab.url).origin, host: new URL(tab.url).hostname, title: tab.title ?? "", url: tab.url, ...d, at: (/* @__PURE__ */ new Date()).toISOString() };
    } catch {
      const u = new URL(tab.url);
      detected = { origin: u.origin, host: u.hostname, title: tab.title ?? "", url: tab.url, type: "other", confidence: 0, ranked: [], reasons: ["this page could not be read"], at: (/* @__PURE__ */ new Date()).toISOString() };
    }
  }
  await chrome.storage.local.set({ detected });
}
chrome.action.onClicked.addListener(() => {
  void (async () => {
    await detectActive();
    const url = chrome.runtime.getURL("popup.html");
    const [existing] = await chrome.tabs.query({ url });
    if (existing?.id) {
      await chrome.tabs.update(existing.id, { active: true });
      if (existing.windowId) await chrome.windows.update(existing.windowId, { focused: true });
      await chrome.tabs.reload(existing.id);
    } else await chrome.tabs.create({ url });
    void heartbeat();
  })();
});
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  const fail = (e) => reply({ ok: false, error: e.message });
  if (msg.kind === "site:handshake" && msg.origin) {
    void handshake(msg.origin).then(reply).catch(fail);
    return true;
  }
  if (msg.kind === "trial:start" && msg.origin) {
    void startTrial(msg.origin).then(reply).catch(fail);
    return true;
  }
  if (msg.kind === "site:enrol") {
    const m = msg;
    void enrol(m.origin, m.siteType, m.title).then(reply).catch(fail);
    return true;
  }
  if (msg.kind === "site:credentials") {
    const m = msg;
    void credentials(m.origin, m.role, m.name, m.owner).then(reply).catch(fail);
    return true;
  }
  if (msg.kind === "site:ping") {
    void ping(msg.origin).then(reply).catch(fail);
    return true;
  }
  if (msg.kind === "contact") {
    const m = msg;
    void sendContact(m.host, m.ref, m.email, m.source);
    return false;
  }
  if (msg.kind === "txn") {
    const m = msg;
    void enqueueTxn(m.host, m.txn);
    return false;
  }
  if (msg.kind === "site:heartbeat") {
    void heartbeat().then(() => reply({ ok: true }));
    return true;
  }
  if (msg.kind === "event") {
    void enqueue(msg.event);
    return false;
  }
  if (msg.kind === "sync") {
    void syncContentScripts().then(() => reply({ ok: true }));
    return true;
  }
  if (msg.kind === "authorize" && msg.origin) {
    const origin = normalizeOrigin(msg.origin);
    if (!origin) {
      reply({ ok: false });
      return false;
    }
    void loadSettings().then(async (s) => {
      await saveSettings({ origins: [.../* @__PURE__ */ new Set([...s.origins, origin])] });
      await syncContentScripts();
      reply({ ok: true });
    });
    return true;
  }
  if (msg.kind === "revoke" && msg.origin) {
    void loadSettings().then(async (s) => {
      await saveSettings({ origins: s.origins.filter((o) => o !== msg.origin) });
      await chrome.permissions.remove({ origins: [`${msg.origin}/*`] }).catch(() => false);
      await syncContentScripts();
      reply({ ok: true });
    });
    return true;
  }
  return false;
});
chrome.runtime.onInstalled.addListener(() => void syncContentScripts());
chrome.runtime.onStartup.addListener(() => {
  void flush();
  void heartbeat();
});
chrome.alarms.create("flush", { periodInMinutes: 1 });
chrome.alarms.create("heartbeat", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "flush") {
    void flush();
    void flushTxns();
  }
  if (a.name === "heartbeat") void heartbeat();
});
chrome.storage.onChanged.addListener((c) => {
  if (c.settings) void syncContentScripts();
});
//# sourceMappingURL=background.js.map
