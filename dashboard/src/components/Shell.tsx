import { IconCode, IconX } from "./icons";
import { CookieNotice } from "./CookieNotice";
import { DocsNudge } from "./DocsNudge";
import { TopProgress } from "./TopProgress";
import { useSiteView } from "../services/siteView";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAuth } from "../hooks/useAuth";
import { useTheme } from "../hooks/useTheme";
import {
  IconActions, IconChunks, IconEvents, IconMail, IconMoon, IconSun, IconPalette, IconLogout, IconMore, IconOverview, IconTerminal, IconUser, IconGlobe, IconDocs, IconCoins, IconLock, IconSpark,
  IconSearch, IconSupport, IconArrowUp, IconCaretDown,
} from "./icons";
import { roleLabel } from "../services/format";
import { HaltVeil, KillSwitchButton } from "./Halt";
import { useSystem } from "../hooks/useSystem";

export interface NavKid { sub: string; label: string }
export interface NavDef { id: string; label: string; short: string; icon: ReactNode; pip?: number; perm?: string; premium?: boolean; lockable?: boolean; locked?: boolean; kids?: NavKid[]; hint?: string }

export const NAV_BASE: Omit<NavDef, "pip">[] = [
  { id: "overview", label: "System overview", short: "Overview", icon: <IconOverview /> },
  { id: "events", label: "Live event stream", short: "Events", icon: <IconEvents /> },
  { id: "chunks", label: "Chunk lab & RAG", short: "Chunks", icon: <IconChunks />, kids: [{ sub: "pending", label: "Pending review" }, { sub: "all", label: "All chunks" }, { sub: "indexed", label: "Indexed" }, { sub: "closed", label: "Discarded / rejected" }] },
  { id: "finance", label: "Finance & liquidity", short: "Finance", icon: <IconCoins />, premium: true, kids: [{ sub: "weekly", label: "Weekly report" }, { sub: "cashflow", label: "Cashflow" }, { sub: "positions", label: "Cash positions" }, { sub: "forecast", label: "Forecast" }, { sub: "stress", label: "Stress tests" }, { sub: "working", label: "Working capital" }, { sub: "pooling", label: "Pooling & sweeps" }, { sub: "compliance", label: "Compliance" }, { sub: "competitive", label: "Competitive intelligence" }] },
  { id: "actions", label: "Action center", short: "Actions", icon: <IconActions />, kids: [{ sub: "actions", label: "Approvals" }, { sub: "emails", label: "Email drafts" }] },
  { id: "analyser", label: "Codebase analyser", short: "Code", icon: <IconCode />, premium: true },
  { id: "emails", label: "Customer emails", short: "Emails", icon: <IconMail />, perm: "emails:approve", lockable: true },
  { id: "sites", label: "Sites & roles", short: "Sites", icon: <IconGlobe />, perm: "users:manage", lockable: true },
  { id: "logs", label: "Backend logs", short: "Logs", icon: <IconTerminal />, perm: "logs:read", lockable: true },
  { id: "pro", label: "Pro features", short: "Pro", icon: <IconSpark /> },
];

/** Sub-page the address bar is on (`#/finance/forecast` → "forecast"). Re-reads on every hash change. */
function useSubPath(): string {
  const read = () => location.hash.replace(/^#\/?/, "").split("?")[0].split("/")[1] ?? "";
  const [v, setV] = useState(read);
  useEffect(() => { const f = () => setV(read()); window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);
  return v;
}

/** Keyword search over every page, tab and documentation topic. Enter opens the first match. */
const EXTRA: { href: string; label: string; words: string }[] = [
  { href: "#/docs", label: "Documentation", words: "docs guide manual help getting started privacy eula licence license consent" },
  { href: "#/support", label: "Support center", words: "help issue ticket whatsapp email contact privacy policy license coffee pitch video" },
  { href: "#/pro", label: "Plans and free trial", words: "pricing price subscribe ruby gold trial upgrade billing" },
];
function SearchButton({ nav }: { nav: NavDef[] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const inp = useRef<HTMLInputElement>(null);
  const items = useMemo(() => [
    ...nav.flatMap((n) => [{ href: `#/${n.id}`, label: n.label, words: `${n.short} ${n.id}` }, ...(n.kids ?? []).map((k) => ({ href: `#/${n.id}/${k.sub}`, label: `${n.short} · ${k.label}`, words: `${n.label} ${k.sub}` }))]),
    ...EXTRA,
  ], [nav]);
  const hits = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((i) => terms.every((t) => `${i.label} ${i.words}`.toLowerCase().includes(t))).slice(0, 12);
  }, [items, q]);
  useEffect(() => { setSel(0); }, [q]);
  useEffect(() => { if (open) window.setTimeout(() => inp.current?.focus(), 30); else setQ(""); }, [open]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((o) => !o); } };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, []);
  const go = (href: string) => { location.hash = href; setOpen(false); };
  return (
    <>
      <button type="button" className="theme-btn search-btn" onClick={() => setOpen(true)} aria-label="Search (Ctrl K)" title="Search by keyword (Ctrl K)"><IconSearch /></button>
      {open && (
        <div className="modal-back search-back" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className="card modal search-modal" role="dialog" aria-label="Search">
            <div className="search-field"><IconSearch />
              <input ref={inp} className="input" placeholder="Search pages, tabs and topics: try “forecast”, “emails”, “privacy”…" value={q} onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setSel((x) => Math.min(hits.length - 1, x + 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setSel((x) => Math.max(0, x - 1)); } else if (e.key === "Enter" && hits[sel]) go(hits[sel].href); else if (e.key === "Escape") setOpen(false); }} /></div>
            <ul className="search-list" role="listbox">
              {hits.map((h, i) => <li key={h.href} role="option" aria-selected={i === sel}><a href={h.href} className={i === sel ? "on" : ""} onClick={() => setOpen(false)}>{h.label}</a></li>)}
              {hits.length === 0 && <li className="hint" style={{ padding: 10 }}>No match for “{q}”.</li>}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

function ThemeButton() {
  const { mode, flip } = useTheme();
  const next = mode === "light" ? "dark" : mode === "dark" ? "lofi" : "light";
  return (
    <button type="button" className="theme-btn" onClick={flip} aria-label={`Switch to ${next} mode`} title={`Switch to ${next} mode`}>
      {mode === "light" ? <IconMoon /> : mode === "dark" ? <IconSun /> : <IconPalette />}
    </button>
  );
}

/** One nav entry. Sections with tabs open into a drop-down of those tabs; the open state follows the current page. */
function NavGroup({ n, route, sub }: { n: NavDef; route: string; sub: string }) {
  const active = route === n.id;
  const [open, setOpen] = useState(active);
  useEffect(() => { if (active) setOpen(true); }, [active]);
  const link = (
    <a href={`#/${n.id}${n.kids && active && sub ? `/${sub}` : ""}`} className="nav-item" aria-current={active ? "page" : undefined}>
      {n.icon}<span>{n.label}</span>{n.premium ? <span className="tag-premium">PRO</span> : null}{n.locked ? <IconLock className="nav-lock" aria-label="Restricted" /> : null}
      {n.hint && !active ? <span className="nav-hint" title={n.hint}>{n.hint}</span> : null}{n.pip ? <span className="pip">{n.pip}</span> : null}
    </a>
  );
  if (!n.kids) return link;
  return (
    <div className={`nav-group ${open ? "open" : ""}`}>
      <div className="nav-group-row">
        {link}
        <button type="button" className="nav-twist" aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${n.label}`} onClick={() => setOpen((o) => !o)}><IconCaretDown /></button>
      </div>
      {open && <div className="nav-kids" role="group" aria-label={`${n.label} tabs`}>
        {n.kids.map((k) => <a key={k.sub} href={`#/${n.id}/${k.sub}`} className="nav-kid" aria-current={active && sub === k.sub ? "true" : undefined}>{k.label}</a>)}
      </div>}
    </div>
  );
}

export function Shell({ route, nav, children }: { route: string; nav: NavDef[]; children: ReactNode }) {
  const { me, logout } = useAuth();
  const view = useSiteView();
  const { killed, mine } = useSystem();
  const sub = useSubPath();
  const [more, setMore] = useState(false);
  const [showTop, setShowTop] = useState(false);
  useEffect(() => setMore(false), [route]);
  useEffect(() => { const f = () => setShowTop(window.scrollY > 480); f(); window.addEventListener("scroll", f, { passive: true }); return () => window.removeEventListener("scroll", f); }, []);
  const primary = nav.slice(0, 4), rest = nav.slice(4);
  const current = route === "docs" ? { label: "Documentation" } : route === "support" ? { label: "Support center" } : nav.find((n) => n.id === route);
  const toTop = () => window.scrollTo({ top: 0, behavior: "smooth" });
  const scoped = !!me?.scope;
  const halted = killed || mine.dashboard;

  return (
    <div className={`app ${halted ? "halted" : ""}`}>
      <aside className="sidebar" aria-label="Primary">
        <div className="brand">
          <div><div className="brand-name">Churnce®</div><div className="brand-sub">Control room</div></div>
        </div>
        <nav className="nav">
          {nav.map((n) => <NavGroup key={n.id} n={n} route={route} sub={sub} />)}
        </nav>
        <div className="sidebar-foot">
          <div className={`sidebar-user ${scoped ? "compact" : ""}`} title={`${me?.user.name ?? ""} · ${roleLabel(me?.user.role ?? "")}`}>
            <IconUser />
            <div style={{ minWidth: 0 }}>
              <div className="su-name">{me?.user.name}</div>
              <div className="su-role">{roleLabel(me?.user.role ?? "")}</div>
            </div>
          </div>
          <a href="#/support" className="nav-item" aria-current={route === "support" ? "page" : undefined}><IconSupport /><span>Support center</span></a>
          <button className="nav-item" onClick={logout}><IconLogout /><span>Sign out</span></button>
        </div>
      </aside>

      <div className="main">
        <div className="topbar">
          <span className="script-title">Lifecycle Marketing Agent</span>
          <span className="topbar-title">{current?.label}</span>
          <span className="spacer" />
          {view.host && !me?.scope ? <span className="chip-address view-chip" title="Every page shows only this website's captured data"><i className="dot" />Viewing<b>{view.host}</b><button type="button" className="chip-x" aria-label="Show all websites" onClick={() => view.set(null)}><IconX /></button></span> : null}
          {me?.scope ? <span className="chip-address" title={`Website-ID session: ${roleLabel(me.user.role)} access, limited to ${me.scope.site_host}`}><i className="dot" />{me.scope.website_id}<b>{me.scope.name || me.scope.site_host}</b><span className="chip-role">{roleLabel(me.user.role)}</span></span> : null}
          <SearchButton nav={nav} />
          <KillSwitchButton />
          <ThemeButton />
          <a href="#/docs" className="docs-btn" aria-current={route === "docs" ? "page" : undefined}><IconDocs /><span>View documentation</span></a>
          <DocsNudge route={route} always={scoped} />
        </div>
        <TopProgress />
        <main id="content">{children}</main>
        <div className="to-top-row"><button type="button" className="to-top" onClick={toTop} aria-label="Back to top"><IconArrowUp /><span>Back to top</span></button></div>
      </div>
      {showTop && <button type="button" className="to-top-float" onClick={toTop} aria-label="Back to top"><IconArrowUp /></button>}

      <HaltVeil />
      <CookieNotice />
      <nav className="bottom-nav" aria-label="Primary">
        {primary.map((n) => (
          <a key={n.id} href={`#/${n.id}`} aria-current={route === n.id ? "page" : undefined}>{n.icon}<span>{n.short}</span>{n.pip ? <span className="pip">{n.pip}</span> : null}</a>
        ))}
        <button onClick={() => setMore(true)} aria-label="More sections"><IconMore /><span>More</span></button>
      </nav>
      {more && (
        <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && setMore(false)}>
          <div className="card modal" role="dialog" aria-label="More sections">
            <div className="stack">
              {rest.map((n) => <a key={n.id} href={`#/${n.id}`} className="nav-item" aria-current={route === n.id ? "page" : undefined}>{n.icon}<span>{n.label}</span>{n.pip ? <span className="pip">{n.pip}</span> : null}</a>)}
              <a href="#/support" className="nav-item"><IconSupport /><span>Support center</span></a>
              <button className="nav-item" onClick={logout}><IconLogout /><span>Sign out</span></button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
