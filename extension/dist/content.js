"use strict";
(() => {
  // src/shared/privacy.ts
  var PATTERNS = [
    // Government identifiers (labelled national ID / passport, KRA PIN) and IBAN-shaped strings. Over-redacting here is deliberate.
    [/\b(?:national\s*id|id\s*(?:no|number)|passport(?:\s*(?:no|number))?)\b\s*[:#.]?\s*[A-Z0-9]{6,12}\b/gi, "[id-number]"],
    [/\bID\s*[:#]?\s*\d{7,9}\b/g, "[id-number]"],
    [/\b[AP]\d{9}[A-Z]\b/g, "[id-number]"],
    [/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g, "[bank-account]"],
    [/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, "[email]"],
    [/\b(?:\d[ -]?){13,19}\b/g, "[number]"],
    [/\b(?:\+?\d{1,3}[ -]?)?(?:\(?\d{2,4}\)?[ -]?){2,4}\d{2,4}\b/g, "[phone]"],
    [/\b(?:eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}|[A-Za-z0-9_-]{32,})\b/g, "[token]"]
  ];
  function redact(text) {
    return PATTERNS.reduce((t, [re, label]) => t.replace(re, label), text);
  }
  function safeRoute(href) {
    try {
      const u = new URL(href);
      return u.pathname || "/";
    } catch {
      return "/";
    }
  }
  var NEVER_READ = /* @__PURE__ */ new Set(["password", "hidden", "file", "tel", "email"]);

  // src/shared/consent.ts
  var TXN_TYPES = ["payment", "subscription", "refund", "chargeback", "fee", "payout", "invoice", "bill", "inventory_in", "inventory_out"];
  var TXN_STATUS = ["success", "failed", "pending"];
  var TXN_METHODS = ["card", "mobile_money", "bank_transfer", "wallet", "cash_on_delivery", "other"];
  var TXN_REASONS = ["insufficient_funds", "card_declined", "expired_card", "fraud_check", "timeout", "network", "issuer_unavailable", "processing_error", "cancelled_by_user", "other"];
  var pick = (list, v, fallback) => typeof v === "string" && list.includes(v) ? v : fallback;
  function sanitiseTxn(d, now = /* @__PURE__ */ new Date()) {
    const amount = typeof d.amount === "number" ? d.amount : NaN;
    if (!Number.isFinite(amount) || amount < 0 || amount > 1e9) return null;
    const currency = typeof d.currency === "string" && /^[A-Za-z]{3}$/.test(d.currency) ? d.currency.toUpperCase() : null;
    if (!currency || typeof d.txn_type !== "string" || !TXN_TYPES.includes(d.txn_type)) return null;
    if (typeof d.status !== "string" || !TXN_STATUS.includes(d.status)) return null;
    const ref = typeof d.event_id === "string" && /^[\w.:-]{3,60}$/.test(d.event_id) ? d.event_id : null;
    if (ref && /\d{13,}/.test(ref)) return null;
    const status = d.status;
    const bankRaw = typeof d.bank === "string" ? d.bank.trim() : "";
    const bank = bankRaw && bankRaw.length <= 40 && /^[A-Za-z0-9 &-]+$/.test(bankRaw) && !/\d{6,}/.test(bankRaw) ? bankRaw : void 0;
    const dueMs = typeof d.due_at === "string" ? Date.parse(d.due_at) : NaN;
    const due_at = Number.isFinite(dueMs) ? new Date(dueMs).toISOString() : void 0;
    return {
      event_id: ref ?? `txn_${Math.random().toString(36).slice(2, 12)}`,
      txn_type: d.txn_type,
      status,
      amount: Math.round(amount * 100) / 100,
      currency,
      method: pick(TXN_METHODS, d.method, "other"),
      ...status === "failed" ? { reason: pick(TXN_REASONS, d.reason, "other") } : {},
      occurred_at: now.toISOString(),
      ...bank ? { bank } : {},
      ...due_at ? { due_at } : {}
    };
  }

  // src/content/index.ts
  var ALLOWED = /* @__PURE__ */ new Set([
    "page_view",
    "page_load",
    "click",
    "repeated_click",
    "interaction_failure",
    "form_validation_failure",
    "search",
    "search_no_results",
    "abandonment",
    "error_message",
    "workflow_completed",
    "slow_response",
    "inactivity"
  ]);
  var META_KEYS = ["error_code", "http_status", "element_label", "search_query", "form_field_category", "step", "endpoint", "attempt", "reason"];
  var lcp = 0;
  var cls = 0;
  var jsErrors = 0;
  var maxScroll = 0;
  var t0 = performance.now();
  try {
    new PerformanceObserver((l) => {
      const e = l.getEntries();
      lcp = Math.round(e[e.length - 1].startTime);
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch {
  }
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (!e.hadRecentInput) cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  } catch {
  }
  window.addEventListener("scroll", () => {
    const h = document.documentElement.scrollHeight - innerHeight;
    if (h > 0) maxScroll = Math.max(maxScroll, Math.min(100, Math.round(scrollY / h * 100)));
  }, { passive: true });
  window.addEventListener("error", () => {
    if (++jsErrors <= 5) emit("error_message", { outcome: "error", meta: { error_code: "js_error" } });
  });
  function vitals(nav) {
    const conn = navigator.connection;
    const ref = document.referrer ? new URL(document.referrer).hostname === location.hostname ? "internal" : /google|bing|duckduckgo|yahoo/.test(document.referrer) ? "search" : /facebook|twitter|x\.com|instagram|linkedin|tiktok|whatsapp/.test(document.referrer) ? "social" : "external" : "direct";
    const out = {
      dom_nodes: document.getElementsByTagName("*").length,
      resources: performance.getEntriesByType("resource").length,
      js_errors: jsErrors,
      device: innerWidth < 640 ? "mobile" : innerWidth < 1024 ? "tablet" : "desktop",
      viewport: `${innerWidth}x${innerHeight}`,
      referrer_kind: ref,
      lang: (document.documentElement.lang || navigator.language || "").slice(0, 8)
    };
    if (nav) {
      out.ttfb_ms = Math.round(nav.responseStart - nav.startTime);
      out.load_ms = Math.round(nav.loadEventEnd - nav.startTime);
    }
    if (lcp) out.lcp_ms = lcp;
    out.cls = Math.round(cls * 1e3) / 1e3;
    if (conn?.effectiveType) out.connection = conn.effectiveType;
    return out;
  }
  function ldNodes() {
    const out = [];
    document.querySelectorAll('script[type="application/ld+json"]').forEach((el) => {
      try {
        const walk = (v) => {
          if (Array.isArray(v)) v.forEach(walk);
          else if (v && typeof v === "object") {
            out.push(v);
            walk(v["@graph"]);
          }
        };
        walk(JSON.parse(el.textContent ?? "null"));
      } catch {
      }
    });
    return out;
  }
  function priceFromPage() {
    const nodes = ldNodes();
    for (const n of nodes) {
      const offer = n.offers ?? n;
      const amount2 = Number(offer.price ?? offer.totalPrice ?? n.totalPaymentDue ?? NaN);
      const cur2 = String(offer.priceCurrency ?? n.priceCurrency ?? "");
      if (Number.isFinite(amount2) && /^[A-Za-z]{3}$/.test(cur2)) return { amount: amount2, currency: cur2.toUpperCase() };
    }
    const q = (sel) => document.querySelector(sel)?.getAttribute("content") ?? "";
    const amount = Number(q('meta[property="product:price:amount"],meta[property="og:price:amount"],[itemprop="price"]'));
    const cur = q('meta[property="product:price:currency"],meta[property="og:price:currency"],[itemprop="priceCurrency"]');
    if (Number.isFinite(amount) && amount > 0 && /^[A-Za-z]{3}$/.test(cur)) return { amount, currency: cur.toUpperCase() };
    const marked = document.querySelector("[data-churnce-amount]");
    const mAmount = Number(marked?.getAttribute("data-churnce-amount"));
    if (Number.isFinite(mAmount) && mAmount >= 0) return { amount: mAmount, currency: (marked?.getAttribute("data-churnce-currency") ?? "KES").toUpperCase() };
    return null;
  }
  function commerce() {
    const out = {};
    const p = priceFromPage();
    if (p) {
      out.price = p.amount;
      out.currency = p.currency;
    }
    const cart = document.querySelector("[class*='cart-count' i],[data-cart-count],[class*='cart' i] [class*='count' i]");
    const n = Number((cart?.getAttribute("data-cart-count") ?? cart?.textContent ?? "").replace(/\D/g, ""));
    if (Number.isFinite(n) && n > 0 && n < 1e3) out.cart_items = n;
    const products = document.querySelectorAll("[itemtype*='Product' i],[class*='product-card' i],[class*='product-item' i],[data-product-id]").length;
    if (products) out.product_count = Math.min(products, 500);
    out.has_checkout = /checkout|payment|\/pay\b/i.test(location.pathname) || !!document.querySelector("form[action*='checkout' i]");
    const hay = Array.from(document.querySelectorAll("img[alt],[class*='payment' i],[aria-label*='pay' i]")).slice(0, 60).map((e) => `${e.getAttribute("alt") ?? ""} ${e.className ?? ""} ${e.getAttribute("aria-label") ?? ""}`).join(" ").toLowerCase();
    const methods = ["mpesa", "m-pesa", "visa", "mastercard", "paypal", "airtel", "stripe", "flutterwave", "paystack", "apple pay", "google pay"].filter((m) => hay.includes(m)).map((m) => m.replace(/[^a-z]/g, ""));
    if (methods.length) out.payment_methods = [...new Set(methods)].join(",");
    return out;
  }
  function inferTransaction() {
    const path = location.pathname.toLowerCase();
    const ok = /(thank-?you|order-?(confirm|received|complete)|checkout\/(success|complete)|payment\/(success|complete)|purchase-?complete)/.test(path);
    const failed = /(payment-?(failed|declined|error)|checkout\/(failed|error)|payment\/(cancel|failed)|order-?failed)/.test(path);
    if (!ok && !failed) return;
    const p = priceFromPage();
    if (!p) return;
    const key = `churnce.txn.${path}.${p.amount}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
    }
    const hay = (document.body?.innerText ?? "").slice(0, 3e3).toLowerCase();
    const method = /m-?pesa|airtel money|mobile money/.test(hay) ? "mobile_money" : /bank transfer|eft/.test(hay) ? "bank_transfer" : /cash on delivery/.test(hay) ? "cash_on_delivery" : /paypal|wallet|apple pay|google pay/.test(hay) ? "wallet" : "card";
    const reason = failed ? /insufficient/.test(hay) ? "insufficient_funds" : /expired/.test(hay) ? "expired_card" : /declin/.test(hay) ? "card_declined" : /timed? ?out/.test(hay) ? "timeout" : "other" : void 0;
    const txn = sanitiseTxn({ txn_type: "payment", status: failed ? "failed" : "success", amount: p.amount, currency: p.currency, method, ...reason ? { reason } : {}, event_id: `auto_${path.replace(/[^a-z0-9]/g, "").slice(0, 20)}_${Math.round(p.amount)}_${SID.slice(-8)}` });
    if (txn) chrome.runtime.sendMessage({ kind: "txn", host: location.hostname, txn: { ...txn, session_ref: SID } }).catch(() => void 0);
  }
  var SLOW_MS = 3e3;
  function sessionId() {
    try {
      let id = sessionStorage.getItem("churnce.sid");
      if (!id) {
        id = `ses_${crypto.randomUUID()}`;
        sessionStorage.setItem("churnce.sid", id);
      }
      return id;
    } catch {
      return `ses_${crypto.randomUUID()}`;
    }
  }
  var SID = sessionId();
  function emit(type, extra = {}) {
    const ev = {
      event_id: `evt_${crypto.randomUUID()}`,
      session_id: SID,
      event_type: type,
      page_route: safeRoute(location.href),
      event_timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      consent_state: "authorized",
      site_host: location.hostname,
      ...extra
    };
    chrome.runtime.sendMessage({ kind: "event", event: ev }).catch(() => void 0);
    touch();
  }
  var idleTimer;
  var idleFired = false;
  function touch() {
    idleFired = false;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (!idleFired) {
        idleFired = true;
        emitQuiet("inactivity");
      }
    }, 6e4);
  }
  function emitQuiet(type) {
    chrome.runtime.sendMessage({ kind: "event", event: {
      event_id: `evt_${crypto.randomUUID()}`,
      session_id: SID,
      event_type: type,
      page_route: safeRoute(location.href),
      event_timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      consent_state: "authorized",
      site_host: location.hostname,
      meta: { scroll_depth: maxScroll, dwell_ms: Math.round(performance.now() - t0) }
    } }).catch(() => void 0);
  }
  var lastRoute = "";
  function pageView() {
    const route = safeRoute(location.href);
    if (route === lastRoute) return;
    lastRoute = route;
    emit("page_view");
  }
  function pageLoad() {
    const nav = performance.getEntriesByType("navigation")[0];
    const ms = nav && nav.loadEventEnd > 0 ? Math.round(nav.loadEventEnd - nav.startTime) : void 0;
    if (ms === void 0) return;
    emit(ms > SLOW_MS ? "slow_response" : "page_load", { response_time_ms: ms, meta: { ...vitals(nav), ...commerce() } });
    inferTransaction();
  }
  var navApi = window.navigation;
  if (navApi) navApi.addEventListener("navigatesuccess", () => setTimeout(pageView, 0));
  else {
    window.addEventListener("popstate", pageView);
    window.addEventListener("hashchange", pageView);
  }
  pageView();
  if (document.readyState === "complete") pageLoad();
  else window.addEventListener("load", () => setTimeout(pageLoad, 1500), { once: true });
  var recent = /* @__PURE__ */ new Map();
  document.addEventListener("click", (e) => {
    const el = e.target?.closest?.("[data-churnce-action]");
    if (!el) return;
    const category = el.getAttribute("data-churnce-action") ?? "interactive";
    const label = el.getAttribute("data-churnce-label");
    emit("click", { element_category: category, meta: label ? { element_label: label.slice(0, 60) } : void 0 });
    const now = Date.now();
    const hits = (recent.get(el) ?? []).filter((t) => now - t < 2500);
    hits.push(now);
    recent.set(el, hits);
    if (hits.length === 3) emit("repeated_click", { element_category: category });
  }, { capture: true, passive: true });
  document.addEventListener("invalid", (e) => {
    const t = e.target;
    const kind = t?.type && !NEVER_READ.has(t.type) ? t.type : "sensitive_or_unknown";
    emit("form_validation_failure", { element_category: "form_field", meta: { form_field_category: kind } });
  }, { capture: true });
  var seen = /* @__PURE__ */ new WeakSet();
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
  document.addEventListener("submit", (e) => {
    const input = e.target?.querySelector?.("input[data-churnce-search]");
    if (input?.value) emit("search", { meta: { search_query: redact(input.value).slice(0, 80) } });
  }, { capture: true });
  window.addEventListener("churnce:event", (e) => {
    let d;
    try {
      d = JSON.parse(String(e.detail));
    } catch {
      return;
    }
    const type = d.type;
    if (!ALLOWED.has(type)) return;
    const meta = {};
    const src = d.meta ?? {};
    for (const k of META_KEYS) {
      const v = src[k];
      if (typeof v === "number" || typeof v === "boolean") meta[k] = v;
      else if (typeof v === "string") meta[k] = redact(v).slice(0, 200);
    }
    emit(type, {
      element_category: typeof d.element_category === "string" ? d.element_category.slice(0, 60) : void 0,
      outcome: typeof d.outcome === "string" ? d.outcome.slice(0, 30) : void 0,
      response_time_ms: typeof d.response_time_ms === "number" ? Math.round(d.response_time_ms) : void 0,
      meta: Object.keys(meta).length ? meta : void 0
    });
  });
  window.addEventListener("churnce:transaction", (e) => {
    let d;
    try {
      d = JSON.parse(String(e.detail));
    } catch {
      return;
    }
    const txn = sanitiseTxn(d);
    if (txn) chrome.runtime.sendMessage({ kind: "txn", host: location.hostname, txn: { ...txn, session_ref: SID } }).catch(() => void 0);
  });
  var EMAIL_RE = /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,24}$/;
  function scanContacts() {
    const found = /* @__PURE__ */ new Map();
    const add = (v, src) => {
      const e = (v ?? "").trim().toLowerCase();
      if (EMAIL_RE.test(e)) found.set(e, src);
    };
    document.querySelectorAll("[data-churnce-email]").forEach((el) => add(el.dataset.churnceEmail || el.textContent, "data-attribute"));
    add(document.querySelector('meta[name="churnce:customer-email"]')?.content, "meta");
    document.querySelectorAll('script[type="application/ld+json"]').forEach((sc) => {
      try {
        const j = JSON.parse(sc.textContent ?? "null");
        if (j && typeof j.email === "string") add(j.email.replace(/^mailto:/i, ""), "json-ld");
      } catch {
      }
    });
    document.querySelectorAll('[data-account] a[href^="mailto:"], [data-user] a[href^="mailto:"], header a[href^="mailto:"][data-customer]').forEach((a) => add(decodeURIComponent(a.getAttribute("href").slice(7).split("?")[0]), "mailto"));
    found.forEach((src, email) => chrome.runtime.sendMessage({ kind: "contact", host: location.hostname, ref: SID, email, source: src }).catch(() => void 0));
  }
  scanContacts();
  new MutationObserver(() => {
    clearTimeout(scanTimer);
    scanTimer = window.setTimeout(scanContacts, 1500);
  }).observe(document.documentElement, { childList: true, subtree: true });
  var scanTimer = 0;
  var abandoned = false;
  function maybeAbandon() {
    const wf = document.documentElement.dataset.churnceWorkflow;
    if (wf && !abandoned) {
      abandoned = true;
      emit("abandonment", { outcome: "abandoned", meta: { step: wf.slice(0, 40) } });
    }
  }
  window.addEventListener("pagehide", maybeAbandon);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") maybeAbandon();
    else abandoned = false;
  });
  touch();
})();
//# sourceMappingURL=content.js.map
