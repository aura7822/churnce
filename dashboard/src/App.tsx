import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useRipple } from "./hooks/useRipple";
import { useAuth } from "./hooks/useAuth";
import { useLiveMessages, useResource } from "./hooks/useLive";
import { useToast } from "./hooks/useToast";
import { useSiteView } from "./services/siteView";
import { AnalyserPage } from "./pages/AnalyserPage";
import { useRoute } from "./hooks/useRoute";
import { api } from "./services/api";
import { NAV_BASE, Shell, type NavDef } from "./components/Shell";
import { Button, PageSkeleton, Skeleton } from "./components/ui";
import { IconEye, IconLock, IconRedact } from "./components/icons";
import { Boot } from "./components/Boot";
import { LoginFilm } from "./components/LoginFilm";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LogsPage } from "./pages/LogsPage";
import { OverviewPage } from "./pages/OverviewPage";
import { EventsPage } from "./pages/EventsPage";
import { ChunksPage } from "./pages/ChunksPage";
import { FinancePage } from "./pages/FinancePage";
import { ActionsPage } from "./pages/ActionsPage";
import { EmailsPage } from "./pages/EmailsPage";
import { Forbidden } from "./components/Forbidden";
import { ROLE_LABEL } from "./services/format";
import { SupportPage } from "./pages/SupportPage";
import { ringBell } from "./hooks/useBell";
import { SitesPage } from "./pages/SitesPage";
import { DocsPage } from "./pages/DocsPage";
import { ProPage } from "./pages/ProPage";
import { Locked, NotFound } from "./components/Locked";
import { SiteOwnLogs } from "./components/SiteOwnLogs";
import { SystemProvider, useSystem } from "./hooks/useSystem";
import { useEntitlements } from "./hooks/useEntitlements";

/** Pages that matter to each website role. Anything else is a custom 404 for that role, so people only ever see pages tied to their work. */
const ALL_SITE = ["overview", "events", "chunks", "rag", "governance", "finance", "analyser", "actions", "emails", "logs", "pro", "docs", "support"];
const ROLE_ROUTES: Record<string, string[]> = {
  // Website Owner: read-only views of the live analytics, plans, navigation and the AI chat. No backend logs.
  website_owner: ["overview", "events", "chunks", "finance", "actions", "emails", "pro", "docs", "support"],
  // Analysts and developers open every section relevant to their connected website.
  data_analyst: ALL_SITE,
  developer: ALL_SITE,
};
const KNOWN_ROUTES = new Set([...NAV_BASE.map((n) => n.id), "docs", "rag", "governance", "support"]);

function DocsUpdateNotifier() {
  const toast = useToast();
  useLiveMessages((message) => {
    if (message.type === "docs_published") {
      const title = typeof message.title === "string" ? message.title : "Documentation";
      toast.ok(`${title} has an approved update. Open Documentation to view it.`);
    }
  });
  return null;
}

/** Extension → dashboard pings and the answers to dashboard → extension pings. A bell tone plays with the toast.
 *  Administrators hear every site; a website-ID session only hears its own website. */
function PingNotifier() {
  const toast = useToast();
  const { me } = useAuth();
  useLiveMessages((m) => {
    if (m.type !== "extension_ping" && m.type !== "extension_pong") return;
    const host = typeof m.host === "string" ? m.host : "";
    if (me?.scope && me.scope.site_host !== host) return;
    ringBell();
    toast.ok(m.type === "extension_ping" ? `Ping received from ${host || "an extension"}` : `${host || "The extension"} answered your ping: pong received`);
  });
  return null;
}

function Login({ onStart, onFail }: { onStart: () => void; onFail: () => void }) {
  const { login, loginSite } = useAuth();
  const { killed } = useSystem();
  const [tab, setTab] = useState<"account" | "website">("account");
  const [websiteId, setWebsiteId] = useState(() => (/[?&]site=([\w-]+)/.exec(location.hash)?.[1] ?? "").toUpperCase());
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    onStart(); // armed before the session exists so the loading screen is the first thing shown after sign-in
    try { if (tab === "website") await loginSite(websiteId, password); else await login(email.trim(), password); } catch (err) { onFail(); setError((err as Error).message); } finally { setBusy(false); }
  }

  return (
    <div className="login">
      <div className="login-card film-card">
        <section className="login-hero film-pane" aria-label="How Churnce works">
          <div className="row" style={{ gap: 12 }}>
            
            <div className="brand-name">Churnce®</div>
            <div className="script-title film-kicker">Understand the friction. <em>Bring customers back.</em></div>
          </div>
          <LoginFilm />
        </section>
        <form className="login-form" onSubmit={submit} aria-label="Sign in">
          <div>
            <div className="eyebrow">Churnce®</div>
            <h2 style={{ fontSize: 28, marginTop: 6 }}>Sign in</h2>
          </div>
          <div className="tabs" role="tablist" aria-label="Sign-in method">
            <button type="button" role="tab" aria-selected={tab === "account"} className={tab === "account" ? "on" : ""} onClick={() => { setTab("account"); setError(null); }}>Account</button>
            <button type="button" role="tab" aria-selected={tab === "website"} className={tab === "website" ? "on" : ""} onClick={() => { setTab("website"); setError(null); }}>Website ID</button>
          </div>
          {tab === "account" ? (
            <div className="field">
              <label htmlFor="email">Email</label>
              <input id="email" className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
          ) : (
            <>
              <div className="field">
                <label htmlFor="wid">Website ID</label>
                <input id="wid" className="input mono" autoComplete="username" placeholder="WS-ABC123" required value={websiteId} onChange={(e) => setWebsiteId(e.target.value.toUpperCase())} />
              </div>
            </>
          )}
          <div className="field">
            <label htmlFor="password">Password</label>
            <div className="password-entry">
              <input id="password" className="input" type={showPassword ? "text" : "password"} autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
              <button
                type="button"
                className="password-peek"
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                title={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword((visible) => !visible)}
              >
                {showPassword ? <IconRedact /> : <IconEye />}
              </button>
            </div>
          </div>
          {killed && <div className="banner" role="status">The system is paused by an administrator. Only administrators can sign in until it is restored.</div>}
          {error && <div className="banner" role="alert">{error}</div>}
          <Button variant="clay" busy={busy} icon={<IconLock />} type="submit">Enter control room</Button>
        </form>
      </div>
    </div>
  );
}

function Authed() {
  const { me, can } = useAuth();
  const [route] = useRoute("overview");
  const view = useSiteView();
  const { has } = useEntitlements();
  const metrics = useResource(api.metrics, ["metrics"], [view.host]);
  const m = metrics.data;

  const scoped = !!me?.scope;
  // Sections a role cannot open stay in the menu, marked with a lock, and open the custom 403 page.
  const roleList = scoped ? ROLE_ROUTES[me?.user.role ?? ""] ?? ["overview", "docs", "pro"] : null;
  const allowed = (id: string, perm?: string) => {
    if (scoped && id === "sites") return false; // administrator-only
    if (scoped && id === "emails") return true; // every website role may open it; only Website Owner can act
    return !perm || can(perm);
  };
  const planLocked = (id: string) => scoped && ((id === "analyser" && !has("analyser")) || (id === "finance" && !has("finance")));
  const nav = useMemo<NavDef[]>(() => NAV_BASE.filter((n) => !roleList || roleList.includes(n.id)).map((n) => {
    const pip = n.id === "chunks" ? m?.chunks_pending_review : n.id === "actions" ? m?.actions_awaiting_approval : 0;
    const hint = n.id === "chunks" && (m?.chunks_pending_review ?? 0) > 0 ? "view processing" : n.id === "emails" && (m?.emails_draft ?? 0) > 0 ? "drafts ready" : undefined;
    return { ...n, pip: pip || undefined, hint, locked: !allowed(n.id, n.perm) || planLocked(n.id) };
  }), [m, me, has("analyser"), has("finance")]); // eslint-disable-line react-hooks/exhaustive-deps
  const def = NAV_BASE.find((n) => n.id === route);

  const page = (() => {
    if (!KNOWN_ROUTES.has(route)) return <NotFound route={route} />;
    if (roleList && !roleList.includes(route)) return <NotFound route={route} role={ROLE_LABEL[me?.user.role ?? "website_owner"]} />;
    if (def && !allowed(def.id, def.perm)) return <Forbidden section={def.label} />;
    if (route === "analyser" && planLocked("analyser")) return <Locked feature="Codebase analyser" plan="Ruby" />;
    if (route === "finance" && planLocked("finance")) return <Locked feature="Finance and liquidity" plan="Ruby" />;
    switch (route) {
      case "pro": return <ProPage />;
      case "events": return <EventsPage />;
      case "chunks": return <ChunksPage />;
      case "rag": case "governance": return <ChunksPage />;
      case "finance": return <FinancePage />;
      case "actions": return <ActionsPage />;
      case "analyser": return <AnalyserPage />;
      case "emails": return <EmailsPage />;
      case "sites": return <SitesPage />;
      case "docs": return <DocsPage />;
      case "support": return <SupportPage />;
      case "logs": return scoped ? <SiteOwnLogs /> : <LogsPage />;
      default: return <OverviewPage metrics={metrics} />;
    }
  })();

  // A short skeleton on every section change, so opening a page always looks like the loading state the data will fill.
  const [settled, setSettled] = useState(true);
  useEffect(() => { setSettled(false); const t = setTimeout(() => setSettled(true), 260); return () => clearTimeout(t); }, [route]);
  if (!me) return null;
  return <Shell route={route} nav={nav}><DocsUpdateNotifier /><PingNotifier /><ErrorBoundary resetKey={`${route}|${view.host ?? ""}`}><div key={view.host ?? "all"} style={{ display: "contents" }}>{settled ? page : <PageSkeleton />}</div></ErrorBoundary></Shell>;
}

/** `#/access?code=…` is the single-use sign-in link a site owner receives from the extension. */
function useAccessLink(onStart: () => void, onFail: () => void) {
  const { loginWithToken } = useAuth();
  const [state, setState] = useState<"idle" | "working" | "error">(() => (/^#\/access\?/.test(location.hash) ? "working" : "idle"));
  const [message, setMessage] = useState("");
  useEffect(() => {
    const m = /^#\/access\?(?:.*&)?code=([^&]+)/.exec(location.hash);
    if (!m) return;
    const code = decodeURIComponent(m[1]);
    history.replaceState(null, "", location.pathname + location.search + "#/overview"); // the code never stays in the address bar or history
    onStart();
    api.redeemSiteAccess(code).then((r) => loginWithToken(r.token)).then(() => setState("idle"))
      .catch((e: Error) => { onFail(); setMessage(e.message); setState("error"); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return { state, message, dismiss: () => setState("idle") };
}

function AppInner() {
  useRipple();
  const { me, loading } = useAuth();
  const [boot, setBoot] = useState(false);
  const start = useCallback(() => setBoot(true), []);
  const fail = useCallback(() => setBoot(false), []);
  const done = useCallback(() => setBoot(false), []);
  const access = useAccessLink(start, fail);
  if (loading) return <div className="login"><div className="card" style={{ width: 320 }}><Skeleton rows={3} /></div></div>;
  if (access.state === "working" && !me) return <div className="login"><div className="card" style={{ width: 340 }}><h3>Signing you in…</h3><Skeleton rows={2} /></div></div>;
  if (access.state === "error" && !me) return <div className="login"><div className="card" style={{ width: 380 }}><h3>Access link problem</h3><div className="banner" role="alert">{access.message}</div><p className="hint">Ask the person who runs the extension to enable access again. Links work once and expire after 24 hours.</p><Button variant="clay" onClick={access.dismiss}>Go to sign in</Button></div></div>;
  if (me && boot) return <Boot onDone={done} />;
  return me ? <Authed /> : <Login onStart={start} onFail={fail} />;
}


export function App() { return <SystemProvider><AppInner /></SystemProvider>; }
