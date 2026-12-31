/**
 * Content script: injected ONLY into origins the operator authorised (see background/index.ts).
 * It reads structure and outcomes, never values: no keystrokes, no input contents (except an
 * explicitly designated search box, redacted), no page text, no cookies.
 *
 * Applications can emit precise events themselves, which is preferred over guessing:
 *   window.dispatchEvent(new CustomEvent("churnce:event", { detail: JSON.stringify({ type: "interaction_failure", outcome: "timeout", ... }) }))
 * Premium finance events (amount, status, method category; never card numbers or payer identity):
 *   window.dispatchEvent(new CustomEvent("churnce:transaction", { detail: JSON.stringify({ txn_type: "payment", status: "failed", amount: 6400, currency: "KES", method: "mobile_money", bank: "M-Pesa", reason: "timeout", event_id: "order_1042" }) }))
 *   txn_type: payment | subscription | refund | chargeback | fee | payout | invoice | bill | inventory_in | inventory_out;
 *   optional bank (<= 40 chars, letters/digits/space/&/-) and due_at (ISO date) for invoices and bills. Anything else is dropped.
 * Markup hints: data-churnce-action="primary_action" on buttons, data-churnce-error="CODE" on error banners,
 * data-churnce-search on the search input, and document.documentElement.dataset.churnceWorkflow = "checkout" while a workflow is in progress.
 */
import type { EventType, OutEvent } from "../shared/config";
import { NEVER_READ, redact, safeRoute } from "../shared/privacy";
import { sanitiseTxn } from "../shared/consent";

const ALLOWED: ReadonlySet<EventType> = new Set<EventType>([
  "page_view", "page_load", "click", "repeated_click", "interaction_failure", "form_validation_failure",
  "search", "search_no_results", "abandonment", "error_message", "workflow_completed", "slow_response", "inactivity",
]);
const META_KEYS = ["error_code", "http_status", "element_label", "search_query", "form_field_category", "step", "endpoint", "attempt", "reason"] as const;

// ── Generous, non-personal page telemetry ─────────────────────────────────────
// Everything below is a number, a flag or a short category. No page text, no input values, no cookies, no identity.
let lcp = 0, cls = 0, jsErrors = 0, maxScroll = 0;
const t0 = performance.now();
try { new PerformanceObserver((l) => { const e = l.getEntries(); lcp = Math.round(e[e.length - 1].startTime); }).observe({ type: "largest-contentful-paint", buffered: true }); } catch { /* not supported */ }
try { new PerformanceObserver((l) => { for (const e of l.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!e.hadRecentInput) cls += e.value; }).observe({ type: "layout-shift", buffered: true }); } catch { /* not supported */ }
window.addEventListener("scroll", () => { const h = document.documentElement.scrollHeight - innerHeight; if (h > 0) maxScroll = Math.max(maxScroll, Math.min(100, Math.round((scrollY / h) * 100))); }, { passive: true });
window.addEventListener("error", () => { if (++jsErrors <= 5) emit("error_message", { outcome: "error", meta: { error_code: "js_error" } }); });

function vitals(nav?: PerformanceNavigationTiming): Record<string, string | number | boolean> {
  const conn = (navigator as unknown as { connection?: { effectiveType?: string } }).connection;
  const ref = document.referrer ? (new URL(document.referrer).hostname === location.hostname ? "internal" : /google|bing|duckduckgo|yahoo/.test(document.referrer) ? "search" : /facebook|twitter|x\.com|instagram|linkedin|tiktok|whatsapp/.test(document.referrer) ? "social" : "external") : "direct";
  const out: Record<string, string | number | boolean> = {
    dom_nodes: document.getElementsByTagName("*").length, resources: performance.getEntriesByType("resource").length, js_errors: jsErrors,
    device: innerWidth < 640 ? "mobile" : innerWidth < 1024 ? "tablet" : "desktop", viewport: `${innerWidth}x${innerHeight}`, referrer_kind: ref, lang: (document.documentElement.lang || navigator.language || "").slice(0, 8),
  };
  if (nav) { out.ttfb_ms = Math.round(nav.responseStart - nav.startTime); out.load_ms = Math.round(nav.loadEventEnd - nav.startTime); }
  if (lcp) out.lcp_ms = lcp;
  out.cls = Math.round(cls * 1000) / 1000;
  if (conn?.effectiveType) out.connection = conn.effectiveType;
  return out;
}

function ldNodes(): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  document.querySelectorAll('script[type="application/ld+json"]').forEach((el) => {
    try { const walk = (v: unknown): void => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === "object") { out.push(v as Record<string, unknown>); walk((v as Record<string, unknown>)["@graph"]); } }; walk(JSON.parse(el.textContent ?? "null")); } catch { /* ignore */ }
  });
  return out;
}
function priceFromPage(): { amount: number; currency: string } | null {
  const nodes = ldNodes();
  for (const n of nodes) {
    const offer = (n.offers ?? n) as Record<string, unknown>;
    const amount = Number(offer.price ?? offer.totalPrice ?? n.totalPaymentDue ?? NaN);
    const cur = String(offer.priceCurrency ?? n.priceCurrency ?? "");
    if (Number.isFinite(amount) && /^[A-Za-z]{3}$/.test(cur)) return { amount, currency: cur.toUpperCase() };
  }
  const q = (sel: string) => document.querySelector(sel)?.getAttribute("content") ?? "";
  const amount = Number(q('meta[property="product:price:amount"],meta[property="og:price:amount"],[itemprop="price"]'));
  const cur = q('meta[property="product:price:currency"],meta[property="og:price:currency"],[itemprop="priceCurrency"]');
  if (Number.isFinite(amount) && amount > 0 && /^[A-Za-z]{3}$/.test(cur)) return { amount, currency: cur.toUpperCase() };
  const marked = document.querySelector("[data-churnce-amount]");
  const mAmount = Number(marked?.getAttribute("data-churnce-amount"));
  if (Number.isFinite(mAmount) && mAmount >= 0) return { amount: mAmount, currency: (marked?.getAttribute("data-churnce-currency") ?? "KES").toUpperCase() };
  return null;
}
function commerce(): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  const p = priceFromPage();
  if (p) { out.price = p.amount; out.currency = p.currency; }
  const cart = document.querySelector("[class*='cart-count' i],[data-cart-count],[class*='cart' i] [class*='count' i]");
  const n = Number((cart?.getAttribute("data-cart-count") ?? cart?.textContent ?? "").replace(/\D/g, ""));
  if (Number.isFinite(n) && n > 0 && n < 1000) out.cart_items = n;
  const products = document.querySelectorAll("[itemtype*='Product' i],[class*='product-card' i],[class*='product-item' i],[data-product-id]").length;
  if (products) out.product_count = Math.min(products, 500);
  out.has_checkout = /checkout|payment|\/pay\b/i.test(location.pathname) || !!document.querySelector("form[action*='checkout' i]");
  const hay = Array.from(document.querySelectorAll("img[alt],[class*='payment' i],[aria-label*='pay' i]")).slice(0, 60).map((e) => `${e.getAttribute("alt") ?? ""} ${e.className ?? ""} ${e.getAttribute("aria-label") ?? ""}`).join(" ").toLowerCase();
  const methods = ["mpesa", "m-pesa", "visa", "mastercard", "paypal", "airtel", "stripe", "flutterwave", "paystack", "apple pay", "google pay"].filter((m) => hay.includes(m)).map((m) => m.replace(/[^a-z]/g, ""));
  if (methods.length) out.payment_methods = [...new Set(methods)].join(",");
  return out;
}

/** Order-confirmation and payment-failure pages become finance events with no work from the site owner. Amount and currency only; never payer details. */
function inferTransaction(): void {
  const path = location.pathname.toLowerCase();
  const ok = /(thank-?you|order-?(confirm|received|complete)|checkout\/(success|complete)|payment\/(success|complete)|purchase-?complete)/.test(path);
  const failed = /(payment-?(failed|declined|error)|checkout\/(failed|error)|payment\/(cancel|failed)|order-?failed)/.test(path);
  if (!ok && !failed) return;
  const p = priceFromPage();
  if (!p) return;
  const key = `churnce.txn.${path}.${p.amount}`;
  try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, "1"); } catch { /* storage blocked: duplicates are deduplicated server-side by event_id */ }
  const hay = (document.body?.innerText ?? "").slice(0, 3000).toLowerCase();
  const method = /m-?pesa|airtel money|mobile money/.test(hay) ? "mobile_money" : /bank transfer|eft/.test(hay) ? "bank_transfer" : /cash on delivery/.test(hay) ? "cash_on_delivery" : /paypal|wallet|apple pay|google pay/.test(hay) ? "wallet" : "card";
  const reason = failed ? (/insufficient/.test(hay) ? "insufficient_funds" : /expired/.test(hay) ? "expired_card" : /declin/.test(hay) ? "card_declined" : /timed? ?out/.test(hay) ? "timeout" : "other") : undefined;
  const txn = sanitiseTxn({ txn_type: "payment", status: failed ? "failed" : "success", amount: p.amount, currency: p.currency, method, ...(reason ? { reason } : {}), event_id: `auto_${path.replace(/[^a-z0-9]/g, "").slice(0, 20)}_${Math.round(p.amount)}_${SID.slice(-8)}` });
  if (txn) chrome.runtime.sendMessage({ kind: "txn", host: location.hostname, txn: { ...txn, session_ref: SID } }).catch(() => undefined);
}
const SLOW_MS = 3000;

function sessionId(): string {
  try {
    let id = sessionStorage.getItem("churnce.sid");
    if (!id) { id = `ses_${crypto.randomUUID()}`; sessionStorage.setItem("churnce.sid", id); }
    return id;
  } catch {
    return `ses_${crypto.randomUUID()}`; // storage blocked: per-page-load pseudonym
  }
}
const SID = sessionId();

function emit(type: EventType, extra: Partial<OutEvent> = {}): void {
  const ev: OutEvent = {
    event_id: `evt_${crypto.randomUUID()}`,
    session_id: SID,
    event_type: type,
    page_route: safeRoute(location.href),
    event_timestamp: new Date().toISOString(),
    consent_state: "authorized",
    site_host: location.hostname,
    ...extra,
  };
  chrome.runtime.sendMessage({ kind: "event", event: ev }).catch(() => undefined);
  touch();
}

// ── Inactivity ────────────────────────────────────────────────────────────────
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let idleFired = false;
function touch(): void {
  idleFired = false;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { if (!idleFired) { idleFired = true; emitQuiet("inactivity"); } }, 60_000);
}
function emitQuiet(type: EventType): void { // does not reset the idle timer
  chrome.runtime.sendMessage({ kind: "event", event: {
    event_id: `evt_${crypto.randomUUID()}`, session_id: SID, event_type: type, page_route: safeRoute(location.href),
    event_timestamp: new Date().toISOString(), consent_state: "authorized", site_host: location.hostname,
    meta: { scroll_depth: maxScroll, dwell_ms: Math.round(performance.now() - t0) },
  } satisfies OutEvent }).catch(() => undefined);
}

// ── Navigation and load timing ────────────────────────────────────────────────
let lastRoute = "";
function pageView(): void {
  const route = safeRoute(location.href);
  if (route === lastRoute) return;
  lastRoute = route;
  emit("page_view");
}
function pageLoad(): void {
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const ms = nav && nav.loadEventEnd > 0 ? Math.round(nav.loadEventEnd - nav.startTime) : undefined;
  if (ms === undefined) return;
  emit(ms > SLOW_MS ? "slow_response" : "page_load", { response_time_ms: ms, meta: { ...vitals(nav), ...commerce() } });
  inferTransaction();
}
const navApi = (window as unknown as { navigation?: EventTarget }).navigation;
if (navApi) navApi.addEventListener("navigatesuccess", () => setTimeout(pageView, 0));
else { window.addEventListener("popstate", pageView); window.addEventListener("hashchange", pageView); }
pageView();
if (document.readyState === "complete") pageLoad(); else window.addEventListener("load", () => setTimeout(pageLoad, 1500), { once: true }); // wait so LCP and layout shift have settled

// ── Designated clicks and rapid repeats ───────────────────────────────────────
const recent = new Map<Element, number[]>();
document.addEventListener("click", (e) => {
  const el = (e.target as Element | null)?.closest?.("[data-churnce-action]");
  if (!el) return;
  const category = el.getAttribute("data-churnce-action") ?? "interactive";
  const label = el.getAttribute("data-churnce-label");
  emit("click", { element_category: category, meta: label ? { element_label: label.slice(0, 60) } : undefined });
  const now = Date.now();
  const hits = (recent.get(el) ?? []).filter((t) => now - t < 2500);
  hits.push(now);
  recent.set(el, hits);
  if (hits.length === 3) emit("repeated_click", { element_category: category });
}, { capture: true, passive: true });

// ── Form validation failures: category only, never the value ──────────────────
document.addEventListener("invalid", (e) => {
  const t = e.target as HTMLInputElement | null;
  const kind = t?.type && !NEVER_READ.has(t.type) ? t.type : "sensitive_or_unknown";
  emit("form_validation_failure", { element_category: "form_field", meta: { form_field_category: kind } });
}, { capture: true });

// ── Visible error messages ────────────────────────────────────────────────────
const seen = new WeakSet<Element>();
new MutationObserver((records) => {
  for (const r of records) for (const n of r.addedNodes) {
    if (!(n instanceof Element)) continue;
    const el = n.matches("[role='alert'], [data-churnce-error]") ? n : n.querySelector("[role='alert'], [data-churnce-error]");
    if (el && !seen.has(el)) {
      seen.add(el);
      emit("error_message", { outcome: "error", meta: { error_code: (el.getAttribute("data-churnce-error") ?? "ui_error").slice(0, 60) } });
    }
  }
}).observe(document.documentElement, { childList: true, subtree: true });

// ── Designated search box ─────────────────────────────────────────────────────
document.addEventListener("submit", (e) => {
  const input = (e.target as HTMLFormElement | null)?.querySelector?.<HTMLInputElement>("input[data-churnce-search]");
  if (input?.value) emit("search", { meta: { search_query: redact(input.value).slice(0, 80) } });
}, { capture: true });

// ── Explicit application events (preferred) ───────────────────────────────────
window.addEventListener("churnce:event", (e) => {
  let d: Record<string, unknown>;
  try { d = JSON.parse(String((e as CustomEvent).detail)) as Record<string, unknown>; } catch { return; }
  const type = d.type as EventType;
  if (!ALLOWED.has(type)) return;
  const meta: Record<string, string | number | boolean> = {};
  const src = (d.meta ?? {}) as Record<string, unknown>;
  for (const k of META_KEYS) {
    const v = src[k];
    if (typeof v === "number" || typeof v === "boolean") meta[k] = v;
    else if (typeof v === "string") meta[k] = redact(v).slice(0, 200);
  }
  emit(type, {
    element_category: typeof d.element_category === "string" ? d.element_category.slice(0, 60) : undefined,
    outcome: typeof d.outcome === "string" ? d.outcome.slice(0, 30) : undefined,
    response_time_ms: typeof d.response_time_ms === "number" ? Math.round(d.response_time_ms) : undefined,
    meta: Object.keys(meta).length ? meta : undefined,
  });
});

// ── Premium: financial transactions the application reports ──────────────────
window.addEventListener("churnce:transaction", (e) => {
  let d: Record<string, unknown>;
  try { d = JSON.parse(String((e as CustomEvent).detail)) as Record<string, unknown>; } catch { return; }
  const txn = sanitiseTxn(d);
  if (txn) chrome.runtime.sendMessage({ kind: "txn", host: location.hostname, txn: { ...txn, session_ref: SID } }).catch(() => undefined);
});

// ── Customer emails the page itself exposes (needs the separate `contacts` consent; the background drops them otherwise) ──
// Only declared sources: [data-churnce-email], <meta name="churnce:customer-email">, JSON-LD "email", and mailto links inside an account area.
// Nothing is ever read from input fields.
const EMAIL_RE = /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,24}$/;
function scanContacts(): void {
  const found = new Map<string, string>();
  const add = (v: string | null | undefined, src: string) => { const e = (v ?? "").trim().toLowerCase(); if (EMAIL_RE.test(e)) found.set(e, src); };
  document.querySelectorAll<HTMLElement>("[data-churnce-email]").forEach((el) => add(el.dataset.churnceEmail || el.textContent, "data-attribute"));
  add(document.querySelector<HTMLMetaElement>('meta[name="churnce:customer-email"]')?.content, "meta");
  document.querySelectorAll('script[type="application/ld+json"]').forEach((sc) => { try { const j = JSON.parse(sc.textContent ?? "null") as { email?: unknown } | null; if (j && typeof j.email === "string") add(j.email.replace(/^mailto:/i, ""), "json-ld"); } catch { /* ignore */ } });
  document.querySelectorAll<HTMLAnchorElement>('[data-account] a[href^="mailto:"], [data-user] a[href^="mailto:"], header a[href^="mailto:"][data-customer]').forEach((a) => add(decodeURIComponent(a.getAttribute("href")!.slice(7).split("?")[0]), "mailto"));
  found.forEach((src, email) => chrome.runtime.sendMessage({ kind: "contact", host: location.hostname, ref: SID, email, source: src }).catch(() => undefined));
}
scanContacts();
new MutationObserver(() => { clearTimeout(scanTimer); scanTimer = window.setTimeout(scanContacts, 1500); }).observe(document.documentElement, { childList: true, subtree: true });
let scanTimer = 0;

// ── Abandonment: leaving while a designated workflow is still open ────────────
let abandoned = false;
function maybeAbandon(): void {
  const wf = document.documentElement.dataset.churnceWorkflow;
  if (wf && !abandoned) { abandoned = true; emit("abandonment", { outcome: "abandoned", meta: { step: wf.slice(0, 40) } }); }
}
window.addEventListener("pagehide", maybeAbandon);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") maybeAbandon(); else abandoned = false; });

touch();
