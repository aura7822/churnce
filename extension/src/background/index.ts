/**
 * Service worker: owns the settings, the delivery queue and the content-script registration.
 * It is the only place that talks to the Churnce backend. No AI keys live here, only a write-only ingest key.
 */
import { loadSettings, normalizeOrigin, saveSettings, type OutEvent } from "../shared/config";
import { hostOf, monitoringAllowed, summariseCookies, type OutTxn } from "../shared/consent";
import type { PremiumState } from "../shared/trial";
import { classify, readPageSignals, type PageSignals } from "../shared/sitetype";

const QUEUE_KEY = "queue";
const STATUS_KEY = "status";
const MAX_QUEUE = 500;
const BATCH = 50;
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let flushing = false;

async function queue(): Promise<OutEvent[]> {
  return ((await chrome.storage.local.get(QUEUE_KEY))[QUEUE_KEY] as OutEvent[] | undefined) ?? [];
}
async function setStatus(s: { ok: boolean; message: string }): Promise<void> {
  await chrome.storage.local.set({ [STATUS_KEY]: { ...s, at: new Date().toISOString() } });
}

async function enqueue(ev: OutEvent): Promise<void> {
  const s = await loadSettings();
  if (!s.monitoring || !s.ingestKey || !monitoringAllowed(s.consent) || (await halted())) return; // no explicit consent, or killed/stopped from the dashboard: no monitoring
  const host = ev.site_host.split(":")[0];
  const allowed = s.origins.some((o) => { try { return new URL(o).hostname === host; } catch { return false; } });
  if (!allowed) return; // defence in depth: drop anything from a host that is not authorised
  const q = await queue();
  q.push(ev);
  await chrome.storage.local.set({ [QUEUE_KEY]: q.slice(-MAX_QUEUE) });
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => void flush(), 1200);
}

async function flush(): Promise<void> {
  if (flushing) return;
  flushing = true;
  try {
    const s = await loadSettings();
    let q = await queue();
    while (q.length && s.monitoring && s.ingestKey && monitoringAllowed(s.consent) && !(await halted())) {
      const batch = q.slice(0, BATCH);
      const res = await fetch(`${s.backendUrl.replace(/\/$/, "")}/api/v1/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Churnce-Key": s.ingestKey },
        body: JSON.stringify({ events: batch }),
      });
      if (res.status === 401 || res.status === 403) { await setStatus({ ok: false, message: "Ingest key rejected. Check the key in settings." }); return; }
      if (res.status >= 400 && res.status < 500 && res.status !== 429) { q = q.slice(batch.length); await chrome.storage.local.set({ [QUEUE_KEY]: q }); continue; } // malformed: drop, do not loop
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      q = q.slice(batch.length);
      await chrome.storage.local.set({ [QUEUE_KEY]: q });
      await setStatus({ ok: true, message: `Delivered ${batch.length} event(s)` });
    }
  } catch (err) {
    await setStatus({ ok: false, message: `Backend unreachable, will retry (${(err as Error).message})` });
  } finally {
    flushing = false;
  }
}

/** Registers the content script for exactly the origins that were authorised, and nothing else. */
let syncing: Promise<void> = Promise.resolve();
function syncContentScripts(): Promise<void> {
  syncing = syncing.then(doSync, doSync); // serialised: concurrent unregister/register calls would collide on the script id
  return syncing;
}
async function doSync(): Promise<void> {
  const s = await loadSettings();
  const existing = await chrome.scripting.getRegisteredContentScripts();
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: existing.map((x) => x.id) });
  const granted: string[] = [];
  for (const o of s.origins) if (await chrome.permissions.contains({ origins: [`${o}/*`] })) granted.push(`${o}/*`);
  if (s.monitoring && granted.length && monitoringAllowed(s.consent)) {
    await chrome.scripting.registerContentScripts([{ id: "churnce-extension", matches: granted, js: ["content.js"], runAt: "document_idle", persistAcrossSessions: true }]);
  }
}

// ── Connected-site heartbeat, handshake and per-site state ─────────────────────
const SITE_STATE = "siteState";
type CaptureStateName = "running" | "paused" | "stopped";
export interface SiteState { premium: PremiumState & { trial_used?: boolean }; capture: { state: CaptureStateName }; rtt_ms: number | null; website_id: string | null; at: string }

async function readState(): Promise<Record<string, SiteState>> {
  return ((await chrome.storage.local.get(SITE_STATE))[SITE_STATE] as Record<string, SiteState> | undefined) ?? {};
}
async function patchState(origin: string, p: Partial<SiteState>): Promise<void> {
  const all = await readState();
  const previous = all[origin];
  all[origin] = {
    premium: p.premium ?? previous?.premium ?? { active: false, source: null, trial_ends_at: null, seconds_left: 0 },
    capture: p.capture ?? previous?.capture ?? { state: "running" },
    rtt_ms: p.rtt_ms !== undefined ? p.rtt_ms : previous?.rtt_ms ?? null,
    website_id: p.website_id !== undefined ? p.website_id : previous?.website_id ?? null,
    at: p.at ?? previous?.at ?? new Date().toISOString(),
  };
  await chrome.storage.local.set({ [SITE_STATE]: all });
}
async function problem(res: Response): Promise<string> {
  try { const j = await res.json(); return typeof j.detail === "string" ? j.detail : `HTTP ${res.status}`; } catch { return `HTTP ${res.status}`; }
}

interface Beat { ok: boolean; status?: number; rtt_ms?: number; error?: string; premium?: SiteState["premium"]; capture?: SiteState["capture"]; website_id?: string | null }

/** One heartbeat for one origin: tells the backend the site is live and what consent the owner gave, and learns the plan, trial and capture state. */
async function beat(origin: string, s: Awaited<ReturnType<typeof loadSettings>>, cookies?: ReturnType<typeof summariseCookies>): Promise<Beat> {
  const host = hostOf(origin);
  if (!host) return { ok: false, error: "Not a valid website address" };
  const prev = (await readState())[origin];
  const t0 = performance.now();
  try {
    const res = await fetch(`${s.backendUrl.replace(/\/$/, "")}/api/v1/sites/heartbeat`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Churnce-Key": s.ingestKey },
      body: JSON.stringify({
        site_host: host, monitoring: s.monitoring && monitoringAllowed(s.consent), ...(prev?.rtt_ms ? { rtt_ms: Math.min(60000, Math.round(prev.rtt_ms)) } : {}),
        consent: s.consent ? { scopes: s.consent.scopes, accepted_at: s.consent.acceptedAt, extension_version: s.consent.extensionVersion } : { scopes: [] },
        ...(cookies ? { cookies } : {}),
      }),
    });
    const rtt = Math.round(performance.now() - t0);
    if (!res.ok) await setLink({ connected: res.status === 423, killed: res.status === 423, rtt_ms: null, error: res.status === 423 ? "The platform is paused by an administrator" : `Dashboard answered HTTP ${res.status}` });
    if (!res.ok) return { ok: false, status: res.status, rtt_ms: rtt, error: res.status === 401 ? "The ingest key was rejected" : res.status === 403 ? "The backend does not list this domain as authorised for your tenant" : `Backend answered HTTP ${res.status}` };
    const j = (await res.json()) as { premium?: SiteState["premium"]; finance_capture?: { state: CaptureStateName }; website_id?: string | null; killed?: boolean; suspended?: boolean; site_type?: string; ping_id?: string | null };
    await setLink({ connected: true, killed: !!j.killed, suspended: !!j.suspended, rtt_ms: rtt, last_beat: new Date().toISOString(), error: null, ...(j.site_type ? { site_type: j.site_type } : {}) });
    if (j.ping_id) void api(s, `/sites/ping/${encodeURIComponent(j.ping_id)}/answer`, {}); // the dashboard pinged us: answer straight away
    await patchState(origin, { rtt_ms: rtt, at: new Date().toISOString(), ...(j.premium ? { premium: j.premium } : {}), ...(j.finance_capture ? { capture: j.finance_capture } : {}), website_id: j.website_id ?? prev?.website_id ?? null });
    return { ok: true, rtt_ms: rtt, premium: j.premium, capture: j.finance_capture, website_id: j.website_id ?? null };
  } catch (e) {
    await setLink({ connected: false, rtt_ms: null, error: "Dashboard unreachable" });
    return { ok: false, error: `Backend unreachable (${(e as Error).message})` };
  }
}

async function heartbeat(): Promise<void> {
  const s = await loadSettings();
  if (!s.ingestKey || !s.origins.length) return;
  const cookiesOk = !!s.consent?.scopes.includes("cookies") && (await chrome.permissions.contains({ permissions: ["cookies"] }));
  for (const origin of s.origins) {
    let cookies;
    if (cookiesOk) { try { cookies = summariseCookies(await chrome.cookies.getAll({ url: `${origin}/` })); } catch { cookies = undefined; } }
    const r = await beat(origin, s, cookies);
    if (!r.ok && r.status && r.status !== 403) await setStatus({ ok: false, message: `Heartbeat for ${hostOf(origin)} failed (${r.error})` });
  }
}

/** Authorise-site step: a live round trip so the settings window can show real progress and the latency. */
async function handshake(origin: string): Promise<Beat> {
  const s = await loadSettings();
  if (!s.ingestKey) return { ok: false, error: "Save the ingest key first" };
  if (!s.origins.includes(origin)) return { ok: false, error: "Authorise this site first" };
  return beat(origin, s);
}

/** Starts the 72-hour Premium trial for the website id of this origin (once per website id). */
async function startTrial(origin: string): Promise<{ ok: boolean; error?: string; premium?: SiteState["premium"] }> {
  const s = await loadSettings();
  const host = hostOf(origin);
  if (!host || !s.origins.includes(origin)) return { ok: false, error: "Authorise this site first" };
  const res = await fetch(`${s.backendUrl.replace(/\/$/, "")}/api/v1/sites/trial`, { method: "POST", headers: { "Content-Type": "application/json", "X-Churnce-Key": s.ingestKey }, body: JSON.stringify({ site_host: host }) });
  if (!res.ok) { await beat(origin, s); return { ok: false, error: await problem(res) }; }
  const j = (await res.json()) as { premium: SiteState["premium"] };
  await patchState(origin, { premium: j.premium });
  await beat(origin, s);
  return { ok: true, premium: j.premium };
}

// ── Premium: finance events ────────────────────────────────────────────────────
const TXN_QUEUE = "txnQueue";
const FINANCE_STATUS = "financeStatus";
let txnTimer: ReturnType<typeof setTimeout> | undefined;
let txnFlushing = false;
type QTxn = { host: string; txn: OutTxn };

async function enqueueTxn(host: string, txn: OutTxn): Promise<void> {
  const s = await loadSettings();
  // Finance capture needs monitoring on, the base consent AND the separate finance consent.
  if (!s.monitoring || !s.ingestKey || !monitoringAllowed(s.consent) || !s.consent?.scopes.includes("finance") || (await halted())) return;
  const origin = s.origins.find((o) => hostOf(o) === host.split(":")[0]);
  if (!origin) return;
  const st = (await readState())[origin]; // paused or stopped from the dashboard, or no Premium/trial: keep nothing back
  if (st && (st.capture.state !== "running" || !st.premium.active)) return;
  const q = (((await chrome.storage.local.get(TXN_QUEUE))[TXN_QUEUE]) as QTxn[] | undefined) ?? [];
  q.push({ host: host.split(":")[0], txn });
  await chrome.storage.local.set({ [TXN_QUEUE]: q.slice(-MAX_QUEUE) });
  clearTimeout(txnTimer);
  txnTimer = setTimeout(() => void flushTxns(), 1500);
}

async function flushTxns(): Promise<void> {
  if (txnFlushing) return;
  txnFlushing = true;
  const note = (ok: boolean, message: string) => chrome.storage.local.set({ [FINANCE_STATUS]: { ok, message, at: new Date().toISOString() } });
  try {
    const s = await loadSettings();
    let q = (((await chrome.storage.local.get(TXN_QUEUE))[TXN_QUEUE]) as QTxn[] | undefined) ?? [];
    while (q.length && s.ingestKey && !(await halted())) {
      const host = q[0].host;
      const batch = q.filter((x) => x.host === host).slice(0, BATCH);
      const res = await fetch(`${s.backendUrl.replace(/\/$/, "")}/api/v1/finance/events`, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Churnce-Key": s.ingestKey },
        body: JSON.stringify({ site_host: host, events: batch.map((b) => b.txn) }),
      });
      if (res.status === 402) { await note(false, "Premium is not active for this website, so transactions are not stored. Start the free trial in the plans card."); q = q.filter((x) => x !== batch[0] && !batch.includes(x)); await chrome.storage.local.set({ [TXN_QUEUE]: q }); return; }
      if (res.status === 403) { await note(false, "The backend refused finance events: check the domain is authorised and finance consent was sent."); q = q.filter((x) => !batch.includes(x)); await chrome.storage.local.set({ [TXN_QUEUE]: q }); return; }
      if (res.status >= 400 && res.status < 500 && res.status !== 429) { q = q.filter((x) => !batch.includes(x)); await chrome.storage.local.set({ [TXN_QUEUE]: q }); continue; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      q = q.filter((x) => !batch.includes(x));
      await chrome.storage.local.set({ [TXN_QUEUE]: q });
      await note(true, `Delivered ${batch.length} transaction event(s)`);
    }
  } catch (err) {
    await note(false, `Backend unreachable, will retry (${(err as Error).message})`);
  } finally {
    txnFlushing = false;
  }
}

// ── Contacts: an email the page itself exposes, sent only with the separate `contacts` consent ──
const seenContacts = new Set<string>();
async function sendContact(host: string, ref: string, email: string, source: string): Promise<void> {
  const s = await loadSettings();
  if (!s.monitoring || !s.ingestKey || !monitoringAllowed(s.consent) || !s.consent?.scopes.includes("contacts") || (await halted())) return;
  const key = `${ref}|${email}`;
  if (seenContacts.has(key) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return;
  seenContacts.add(key);
  try {
    await fetch(`${s.backendUrl.replace(/\/$/, "")}/api/v1/contacts/ingest`, { method: "POST", headers: { "Content-Type": "application/json", "X-Churnce-Key": s.ingestKey }, body: JSON.stringify({ site_host: host.split(":")[0], session_ref: ref, email, source }) });
  } catch { seenContacts.delete(key); }
}

// ── Enrolment, credentials, link state and ping ────────────────────────────────
const LINK = "link";
export interface Link { connected: boolean; killed: boolean; suspended: boolean; rtt_ms: number | null; last_beat: string | null; error: string | null; site_type?: string }
const NO_LINK: Link = { connected: false, killed: false, suspended: false, rtt_ms: null, last_beat: null, error: null };
async function getLink(): Promise<Link> { return { ...NO_LINK, ...(((await chrome.storage.local.get(LINK))[LINK]) as Partial<Link> | undefined) }; }
async function setLink(p: Partial<Link>): Promise<void> { await chrome.storage.local.set({ [LINK]: { ...(await getLink()), ...p } }); }
/** When the platform kill switch is on, or the site was stopped, nothing is collected or sent. */
async function halted(): Promise<boolean> { const l = await getLink(); return l.killed || l.suspended; }

async function api<T>(s: Awaited<ReturnType<typeof loadSettings>>, path: string, body: unknown): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
  try {
    const res = await fetch(`${s.backendUrl.replace(/\/$/, "")}/api/v1${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Churnce-Key": s.ingestKey }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    if (!res.ok) return { ok: false, status: res.status, error: await problem(res) };
    return { ok: true, status: res.status, data: (await res.json()) as T };
  } catch (e) {
    return { ok: false, status: 0, error: (e as Error).name === "TimeoutError" ? "The dashboard took too long to answer." : "Could not reach the dashboard. Check your connection." };
  }
}

/** Step 1 of setup: registers the site with the dashboard (idempotent) and records its type. Allowed origins are granted here, so nothing else has to be typed. */
async function enrol(origin: string, siteType: string, title: string): Promise<{ ok: boolean; error?: string; registered_roles?: string[] }> {
  const s = await loadSettings();
  const host = hostOf(origin);
  if (!host) return { ok: false, error: "That is not a valid website address." };
  if (!s.ingestKey) return { ok: false, error: "This build has no connection key. Rebuild the extension with CHURNCE_INGEST_KEY set." };
  const r = await api<{ registered_roles?: string[] }>(s, "/sites/enrol", { site_host: host, site_type: siteType, title: title.slice(0, 160) });
  if (!r.ok) return { ok: false, error: r.status === 403 ? "This website is not allowed to connect (it may be blacklisted)." : r.error };
  await saveSettings({ origins: [...new Set([...s.origins, origin])] });
  return { ok: true, registered_roles: r.data?.registered_roles ?? [] };
}

/** Final step: asks for this role's website id and a random password. The password is returned once and is not stored here. */
async function credentials(origin: string, role: string, name: string, owner: string): Promise<{ ok: boolean; error?: string; website_id?: string; password?: string; role?: string }> {
  const s = await loadSettings();
  const host = hostOf(origin);
  if (!host) return { ok: false, error: "That is not a valid website address." };
  if (!name.trim() || !owner.trim()) return { ok: false, error: "Enter the website name and the owner name." };
  const r = await api<{ website_id: string; password: string; role: string; name: string }>(s, "/sites/credentials", { site_host: host, role, name: name.trim(), owner_name: owner.trim(), agreed: !!s.consent });
  if (!r.ok) return { ok: false, error: r.status === 409 ? "This website already has a login for that role. Change the role to one that is not yet created." : r.error };
  const ids = ((await chrome.storage.local.get("siteIds")).siteIds as Record<string, unknown> | undefined) ?? {};
  ids[origin] = { website_id: r.data!.website_id, name: r.data!.name ?? name, owner_name: owner, role }; // ids are not secret; the password never touches storage
  await chrome.storage.local.set({ siteIds: ids });
  void heartbeat();
  return { ok: true, website_id: r.data!.website_id, password: r.data!.password, role: r.data!.role };
}

/** Extension -> dashboard ping with a measured round trip. */
async function ping(origin?: string): Promise<{ ok: boolean; rtt_ms?: number; killed?: boolean; error?: string }> {
  const s = await loadSettings();
  const host = hostOf(origin ?? s.origins[0] ?? "");
  if (!host) return { ok: false, error: "No website is connected yet." };
  const t0 = performance.now();
  const r = await api<{ killed?: boolean }>(s, "/sites/ping", { site_host: host });
  const rtt = Math.round(performance.now() - t0);
  if (!r.ok) { await setLink({ connected: false, error: r.error ?? "No answer", rtt_ms: null }); return { ok: false, error: r.error }; }
  await setLink({ connected: true, rtt_ms: rtt, error: null, killed: !!r.data?.killed, last_beat: new Date().toISOString() });
  return { ok: true, rtt_ms: rtt, killed: !!r.data?.killed };
}

/** Remember which website the toolbar click was made on and what it looked like. */
async function detectActive(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let detected: Record<string, unknown> | null = null;
  if (tab?.id && tab.url && /^https?:/.test(tab.url)) {
    try {
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPageSignals });
      const d = classify(result as PageSignals);
      detected = { origin: new URL(tab.url).origin, host: new URL(tab.url).hostname, title: tab.title ?? "", url: tab.url, ...d, at: new Date().toISOString() };
    } catch {
      const u = new URL(tab.url);
      detected = { origin: u.origin, host: u.hostname, title: tab.title ?? "", url: tab.url, type: "other", confidence: 0, ranked: [], reasons: ["this page could not be read"], at: new Date().toISOString() };
    }
  }
  await chrome.storage.local.set({ detected });
}

chrome.action.onClicked.addListener(() => {
  void (async () => {
    await detectActive();
    const url = chrome.runtime.getURL("popup.html");
    const [existing] = await chrome.tabs.query({ url });
    if (existing?.id) { await chrome.tabs.update(existing.id, { active: true }); if (existing.windowId) await chrome.windows.update(existing.windowId, { focused: true }); await chrome.tabs.reload(existing.id); }
    else await chrome.tabs.create({ url });
    void heartbeat();
  })();
});

chrome.runtime.onMessage.addListener((msg: { kind: string; origin?: string }, _sender, reply) => {
  const fail = (e: Error) => reply({ ok: false, error: e.message });
  if (msg.kind === "site:handshake" && msg.origin) { void handshake(msg.origin).then(reply).catch(fail); return true; }
  if (msg.kind === "trial:start" && msg.origin) { void startTrial(msg.origin).then(reply).catch(fail); return true; }
  if (msg.kind === "site:enrol") { const m = msg as unknown as { origin: string; siteType: string; title: string }; void enrol(m.origin, m.siteType, m.title).then(reply).catch(fail); return true; }
  if (msg.kind === "site:credentials") { const m = msg as unknown as { origin: string; role: string; name: string; owner: string }; void credentials(m.origin, m.role, m.name, m.owner).then(reply).catch(fail); return true; }
  if (msg.kind === "site:ping") { void ping(msg.origin).then(reply).catch(fail); return true; }
  if (msg.kind === "contact") { const m = msg as unknown as { host: string; ref: string; email: string; source: string }; void sendContact(m.host, m.ref, m.email, m.source); return false; }
  if (msg.kind === "txn") { const m = msg as unknown as { host: string; txn: OutTxn }; void enqueueTxn(m.host, m.txn); return false; }
  if (msg.kind === "site:heartbeat") { void heartbeat().then(() => reply({ ok: true })); return true; }
  if (msg.kind === "event") { void enqueue((msg as unknown as { event: OutEvent }).event); return false; }
  if (msg.kind === "sync") { void syncContentScripts().then(() => reply({ ok: true })); return true; }
  if (msg.kind === "authorize" && msg.origin) {
    const origin = normalizeOrigin(msg.origin);
    if (!origin) { reply({ ok: false }); return false; }
    void loadSettings().then(async (s) => { await saveSettings({ origins: [...new Set([...s.origins, origin])] }); await syncContentScripts(); reply({ ok: true }); });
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
chrome.runtime.onStartup.addListener(() => { void flush(); void heartbeat(); });
chrome.alarms.create("flush", { periodInMinutes: 1 });
chrome.alarms.create("heartbeat", { periodInMinutes: 0.5 }); // backend treats a site as live for 90 s
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "flush") { void flush(); void flushTxns(); } if (a.name === "heartbeat") void heartbeat(); });
chrome.storage.onChanged.addListener((c) => { if (c.settings) void syncContentScripts(); });
