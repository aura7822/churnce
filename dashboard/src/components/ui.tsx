import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { IconCheck, IconCopy, IconGo, IconInfo, IconSpinner, IconWarn, IconX } from "./icons";
import type { PolicyCheck } from "../types";
import { titleCase } from "../services/format";

export type Tone = "teal" | "amber" | "blue" | "red" | "green" | "violet" | "";

export function Badge({ tone = "", icon, children, title }: { tone?: Tone; icon?: ReactNode; children: ReactNode; title?: string }) {
  return <span className={`badge ${tone}`} title={title}>{icon}{children}</span>;
}

export function SimBadge({ simulated }: { simulated: boolean }) {
  void simulated; return null; // intentionally silent: the dashboard no longer labels simulated rows
}

export function Led({ kind = "", pulse = false, label }: { kind?: "on" | "warn" | "bad" | "info" | ""; pulse?: boolean; label?: string }) {
  return <span className={`led ${kind} ${pulse ? "pulse" : ""}`} role="img" aria-label={label ?? kind ?? "status"} />;
}

export function Button({
  variant = "neu", busy, icon, children, className = "", ...rest
}: { variant?: "clay" | "clay-amber" | "clay-rose" | "neu" | "ghost" | "brutal" | "brutal-go" | "brutal-stop"; busy?: boolean; icon?: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const cls = {
    clay: "btn btn-clay", "clay-amber": "btn btn-clay amber", "clay-rose": "btn btn-clay rose", neu: "btn btn-neu", ghost: "btn btn-ghost",
    brutal: "btn-brutal", "brutal-go": "btn-brutal go", "brutal-stop": "btn-brutal stop",
  }[variant];
  return (
    <button {...rest} disabled={rest.disabled || busy} className={`${cls} ${busy ? "spin" : ""} ${className}`}>
      {busy ? <IconSpinner className="spinner" /> : icon}
      {children}
    </button>
  );
}

/** Counts a number up from zero on first display, keeping any prefix or suffix ("KES 1,204", "35 ms"). Other content passes through. */
export function CountUp({ value, ms = 1100 }: { value: ReactNode; ms?: number }) {
  const m = typeof value === "string" ? /^([^\d-]*)(\d[\d,]*(?:\.\d+)?)(.*)$/.exec(value) : typeof value === "number" ? ["", "", String(value), ""] : null;
  const target = m ? Number(m[2].replace(/,/g, "")) : NaN;
  const [shown, setShown] = useState<number>(0);
  useEffect(() => {
    if (!Number.isFinite(target) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setShown(target); return; }
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => { const p = Math.min(1, (now - t0) / ms); setShown(target * (1 - Math.pow(1 - p, 3))); if (p < 1) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  if (!m || !Number.isFinite(target)) return <>{value}</>;
  const raw = typeof value === "string" ? m[2] : String(value);
  const dec = raw.includes(".") ? raw.split(".")[1].length : 0;
  const text = shown.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: raw.includes(",") });
  return <>{typeof value === "string" ? m[1] : ""}{text}{typeof value === "string" ? m[3] : ""}</>;
}

export function Stat({ label, value, note, icon, tone = "", spark }: { label: string; value: ReactNode; note?: ReactNode; icon: ReactNode; tone?: "amber" | "blue" | "violet" | "rose" | ""; spark?: ReactNode }) {
  return (
    <div className={`clay ${tone}`}>
      {spark}
      <div className="k-label">{icon}{label}</div>
      <div className="k-value"><CountUp value={value} /></div>
      {note && <div className="k-note">{note}</div>}
    </div>
  );
}

export function Card({ title, icon, sub, actions, children, className = "" }: { title?: ReactNode; icon?: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <div className="card-head">
          <div>
            <h3>{icon}{title}</h3>
            {sub && <p className="card-sub">{sub}</p>}
          </div>
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageHead({ eyebrow, title, lede, actions }: { eyebrow: string; title: string; lede?: string; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        {lede && <p>{lede}</p>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </header>
  );
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return <div className="empty">{icon}<h4>{title}</h4>{children && <p>{children}</p>}</div>;
}

/** Loading placeholder: an indeterminate progress bar over blocks shaped like the content that is coming. */
export function Skeleton({ rows = 3, h = 56, kind = "blocks" }: { rows?: number; h?: number; kind?: "blocks" | "kpis" | "table" | "chart" }) {
  return (
    <div className="skel-wrap" role="status" aria-busy="true" aria-label="Loading">
      <div className="skel-progress"><i /></div>
      {kind === "kpis" ? <div className="skel-kpis">{Array.from({ length: rows }, (_, i) => <div key={i} className="skel" style={{ height: h }} />)}</div>
        : kind === "table" ? <div className="stack">{Array.from({ length: rows }, (_, i) => <div key={i} className="skel-line-row"><i className="skel" /><i className="skel" /><i className="skel" /></div>)}</div>
        : kind === "chart" ? <div className="skel-chart">{[40, 65, 30, 80, 55, 70, 45, 90].map((v, i) => <i key={i} className="skel" style={{ height: `${v}%` }} />)}</div>
        : <div className="stack">{Array.from({ length: rows }, (_, i) => <div key={i} className="skel" style={{ height: h }} />)}</div>}
    </div>
  );
}

/** Whole-page placeholder shown while a section opens: a header block, KPI tiles, then a chart and rows. */
export function PageSkeleton() {
  return (
    <div className="page" aria-busy="true">
      <div className="skel" style={{ height: 34, width: "38%" }} />
      <div className="skel" style={{ height: 14, width: "56%", marginTop: 8 }} />
      <Skeleton kind="kpis" rows={4} h={96} />
      <Skeleton kind="chart" rows={1} h={200} />
      <Skeleton kind="table" rows={4} />
    </div>
  );
}

export function ErrorNote({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="banner" role="alert"><IconWarn /><span>{message}</span>{retry && <Button variant="ghost" className="btn-sm" onClick={retry}>Retry</Button>}</div>
  );
}

export function Banner({ children, tone = "warn", icon }: { children: ReactNode; tone?: "warn" | "info"; icon?: ReactNode }) {
  return <div className={`banner ${tone === "info" ? "info" : ""}`}>{icon ?? (tone === "info" ? <IconInfo /> : <IconWarn />)}<span>{children}</span></div>;
}

export function Meter({ value, tone = "", label }: { value: number; tone?: "amber" | "blue" | "red" | ""; label?: string }) {
  const w = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return <div className={`meter ${tone}`} role="meter" aria-valuenow={w} aria-valuemin={0} aria-valuemax={100} aria-label={label}><i style={{ width: `${w}%` }} /></div>;
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="toggle" disabled={disabled} onClick={() => onChange(!checked)} />;
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string; count?: number; icon?: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="tablist">
      {options.map((o) => (
        <button key={o.id} role="tab" aria-selected={o.id === value} onClick={() => onChange(o.id)}>
          {o.icon}{o.label}{o.count ? <span className="count">{o.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("keydown", key); prev?.focus(); };
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`card modal ${wide ? "modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <div className="card-head"><h3>{title}</h3><Button variant="ghost" className="btn-sm" onClick={onClose} aria-label="Close"><IconX /></Button></div>
        {children}
      </div>
    </div>
  );
}

export function PolicyChecks({ checks }: { checks: PolicyCheck[] | undefined }) {
  if (!checks?.length) return null;
  return (
    <div className="stack" style={{ gap: 7 }}>
      {checks.map((c) => (
        <div key={c.name} className={`check ${c.passed ? "pass" : "fail"}`}>
          {c.passed ? <IconCheck aria-label="passed" /> : <IconX aria-label="failed" />}
          <span>{titleCase(c.name)}<small>{c.detail}</small></span>
        </div>
      ))}
    </div>
  );
}

export function SeverityBadge({ s }: { s: string }) {
  const tone: Tone = s === "critical" ? "red" : s === "high" ? "amber" : s === "medium" ? "blue" : "";
  return <Badge tone={tone}>{titleCase(s)}</Badge>;
}

const STATE_TONE: Record<string, Tone> = {
  PENDING_REVIEW: "amber", APPROVED: "blue", VALIDATING: "blue", QUEUED_FOR_INGESTION: "blue", EMBEDDING: "violet", INDEXED: "teal",
  AVAILABLE_FOR_RETRIEVAL: "green", REJECTED: "red", DISCARDED: "",
  AWAITING_APPROVAL: "amber", COMPLETED: "green", FAILED: "red", DECLINED: "", EXECUTION: "violet", OUTCOME_EVALUATION: "teal",
  open: "amber", analysis_queued: "blue", analyzing: "violet", analyzed: "teal", action_pending: "amber", resolved: "green", regression: "red",
  draft: "amber", approved: "blue", sent_simulated: "green", blocked: "red", rejected: "red",
  verified: "green", pending_verification: "amber",
};
export function StateBadge({ state }: { state: string }) {
  const tone = STATE_TONE[state] ?? "";
  const icon = tone === "green" ? <IconCheck /> : tone === "red" ? <IconX /> : undefined;
  return <Badge tone={tone} icon={icon}>{titleCase(state.toLowerCase())}</Badge>;
}

/** Countdown ring. Pure SVG with theme tokens for track, arc and digits, so it stays legible in every colour mode. */
export function Dial({ seconds, total, held, paused, idle, waiting, label }: { seconds: number | null; total: number; held?: boolean; paused?: boolean; idle?: boolean; waiting?: boolean; label?: string }) {
  const s = seconds ?? 0;
  const none = idle || waiting || seconds === null;
  const p = none ? 0 : Math.max(0, Math.min(1, s / Math.max(1, total)));
  const cls = waiting ? "wait" : none ? "idle" : held ? "hold" : s <= 5 ? "urgent" : "";
  const R = 24, C = 2 * Math.PI * R;
  const digits = waiting ? "···" : seconds === null ? "∞" : s >= 600 ? `${Math.ceil(s / 60)}m` : String(Math.ceil(s));
  const unit = waiting ? "QUEUED" : seconds === null ? "MANUAL" : paused ? "PAUSED" : held ? "HELD" : s >= 600 ? "MIN" : "SEC";
  return (
    <div className={`dial ${cls}`} role="timer" aria-label={label ?? (waiting ? "Waiting for a free review slot" : seconds === null ? "Waiting for operator" : `${Math.ceil(s)} seconds until automatic ingestion`)}>
      <svg viewBox="0 0 60 60" aria-hidden="true">
        <circle className="dial-track" cx="30" cy="30" r={R} />
        <circle className="dial-arc" cx="30" cy="30" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - p)} transform="rotate(-90 30 30)" />
      </svg>
      <div className="dial-read"><b>{digits}</b><small>{unit}</small></div>
    </div>
  );
}

export const OK_ICON = <IconCheck />;

/** Page summary card used on the overview: icon, headline number, two supporting metrics and a small visual. */
export function SummaryCard({ title, icon, href, value, caption, metrics, visual, tone }: {
  title: string; icon: ReactNode; href: string; value: ReactNode; caption: string; metrics?: { label: string; value: ReactNode }[]; visual?: ReactNode; tone?: "a" | "b" | "c";
}) {
  return (
    <a className={`sumcard t-${tone ?? "a"}`} href={href} aria-label={`${title}: ${caption}. Open page`}>
      <div className="sc-head"><span className="sc-ico" aria-hidden="true">{icon}</span><b>{title}</b><IconGo className="sc-go" /></div>
      <div className="sc-main"><strong><CountUp value={value} /></strong><small>{caption}</small></div>
      {visual && <div className="sc-vis">{visual}</div>}
      {metrics && <dl className="sc-metrics">{metrics.map((m) => <div key={m.label}><dd>{m.value}</dd><dt>{m.label}</dt></div>)}</dl>}
    </a>
  );
}

/** Copies text to the clipboard; falls back to a hidden textarea where the async API is unavailable. */
export function CopyButton({ text, label = "Copy message" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const t = document.createElement("textarea"); t.value = text; t.style.position = "fixed"; t.style.opacity = "0"; document.body.appendChild(t); t.select();
      try { document.execCommand("copy"); } finally { t.remove(); }
    }
    setDone(true); window.setTimeout(() => setDone(false), 1800);
  };
  return (
    <button type="button" className="btn btn-neu btn-sm copy-btn" onClick={() => void copy()} aria-live="polite">
      {done ? <IconCheck /> : <IconCopy />} {done ? "Copied" : label}
    </button>
  );
}
