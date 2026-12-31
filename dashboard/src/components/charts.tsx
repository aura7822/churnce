import { useId, useState } from "react";
import type { ReactNode } from "react";

/** Small dependency-free SVG charts. Every chart has direct value labels, a legend where it has >1 series,
 *  and a collapsible data table so no information is colour-only. */
export interface Datum { label: string; value: number; color?: string }
export const SERIES = ["var(--w3-a)", "var(--w3-b)", "var(--w3-c)", "var(--c4)", "var(--c5)", "var(--c6)"];

/** Smooth curve through the points; control points are clamped so a spike never dips below its neighbours. */
export function curve(pts: [number, number][]): string {
  if (pts.length === 0) return "";
  const f = (v: number) => v.toFixed(1);
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    const lo = Math.min(p1[1], p2[1]), hi = Math.max(p1[1], p2[1]);
    const c1y = Math.max(lo, Math.min(hi, p1[1] + (p2[1] - p0[1]) / 6)), c2y = Math.max(lo, Math.min(hi, p2[1] - (p3[1] - p1[1]) / 6));
    d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(c1y)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(c2y)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
}

/** Vertical fade used under lines and inside bars. */
function Grad({ id, color, from = 0.42, to = 0, dir = "v" }: { id: string; color: string; from?: number; to?: number; dir?: "v" | "h" }) {
  return (
    <linearGradient id={id} x1="0" y1="0" x2={dir === "h" ? "1" : "0"} y2={dir === "h" ? "0" : "1"}>
      <stop offset="0%" stopColor={color} stopOpacity={from} /><stop offset="100%" stopColor={color} stopOpacity={to} />
    </linearGradient>
  );
}

function DataTable({ data }: { data: Datum[] }) {
  return (
    <details><summary>Data table</summary>
      <table><thead><tr><th>Item</th><th>Value</th></tr></thead><tbody>{data.map((d) => <tr key={d.label}><td>{d.label}</td><td>{d.value}</td></tr>)}</tbody></table>
    </details>
  );
}

export function ChartCard({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return <div className="chart card"><h4>{icon}{title}</h4>{children}</div>;
}

/** Single-series magnitude: one colour, bars anchored to the baseline. */
export function BarChart({ data, label }: { data: Datum[]; label: string }) {
  const uid = useId().replace(/:/g, ""), W = 320, H = 132, pad = 24, max = Math.max(1, ...data.map((d) => d.value));
  const bw = (W - pad) / data.length;
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        <defs><Grad id={`${uid}b`} color="var(--w3-a)" from={0.95} to={0.35} /></defs>
        <line className="grid-line" x1={pad} x2={W} y1={20} y2={20} />
        <line className="axis" x1={pad} x2={W} y1={H - 28} y2={H - 28} />
        {data.map((d, i) => {
          const h = (d.value / max) * (H - 28 - 22), x = pad + i * bw + bw * 0.16, w = bw * 0.68;
          return (
            <g key={d.label}>
              <rect className="bar" x={x} y={H - 28 - h} width={w} height={Math.max(h, 1)} fill={`url(#${uid}b)`} style={{ animationDelay: `${i * 70}ms` }}><title>{`${d.label}: ${d.value}`}</title></rect>
              <text className="val" x={x + w / 2} y={H - 32 - h} textAnchor="middle">{d.value}</text>
              <text x={x + w / 2} y={H - 12} textAnchor="middle">{d.label}</text>
            </g>
          );
        })}
      </svg>
      <DataTable data={data} />
    </>
  );
}

/** Part-to-whole with ≤4 slices, each slice labelled in the legend with its value. */
export function Donut({ data, label }: { data: Datum[]; label: string }) {
  const total = data.reduce((a, d) => a + d.value, 0);
  const R = 54, C = 2 * Math.PI * R;
  let off = 0;
  return (
    <>
      <div className="donut-wrap">
        <svg viewBox="0 0 140 140" role="img" aria-label={label}>
          <circle cx="70" cy="70" r={R} fill="none" stroke="var(--bg-2)" strokeWidth="13" />
          {total > 0 && data.map((d, i) => {
            const len = (d.value / total) * C, el = (
              <circle key={d.label} cx="70" cy="70" r={R} fill="none" stroke={d.color ?? SERIES[i % SERIES.length]} strokeWidth="13" strokeLinecap="round" strokeDasharray={`${Math.max(len - 6, 0)} ${C}`} strokeDashoffset={-off} transform="rotate(-90 70 70)"><title>{`${d.label}: ${d.value}`}</title></circle>
            );
            off += len; return el;
          })}
          <text className="val" x="70" y="75" textAnchor="middle" style={{ fontSize: 20 }}>{total}</text>
        </svg>
        <div className="chart-legend" style={{ flexDirection: "column" }}>
          {data.map((d, i) => <span key={d.label}><i style={{ background: d.color ?? SERIES[i % SERIES.length] }} />{d.label} · <b>{d.value}</b></span>)}
        </div>
      </div>
      <DataTable data={data} />
    </>
  );
}

/** Ranked horizontal bars with the value written at the bar end. */
export function HBar({ data, label }: { data: Datum[]; label: string }) {
  const uid = useId().replace(/:/g, ""), max = Math.max(1, ...data.map((d) => d.value)), rowH = 22, W = 320, lw = 96;
  return (
    <>
      <svg viewBox={`0 0 ${W} ${data.length * rowH + 4}`} role="img" aria-label={label}>
        <defs><Grad id={`${uid}h`} color="var(--w3-a)" from={0.55} to={1} dir="h" /></defs>
        {data.map((d, i) => {
          const w = (d.value / max) * (W - lw - 40);
          return (
            <g key={d.label} transform={`translate(0 ${i * rowH})`}>
              <text x={0} y={14}>{d.label}</text>
              <rect x={lw} y={5} width={W - lw - 40} height={9} fill="var(--bg-2)" opacity=".7" />
              <rect className="hbar" x={lw} y={5} width={Math.max(w, 2)} height={9} fill={`url(#${uid}h)`} style={{ animationDelay: `${i * 70}ms` }}><title>{`${d.label}: ${d.value}`}</title></rect>
              <text className="val" x={W - 34} y={14}>{d.value}</text>
            </g>
          );
        })}
      </svg>
      <DataTable data={data} />
    </>
  );
}

// ───────────────────────── time-series ─────────────────────────
export interface LineSeries { name: string; values: (number | null)[]; color?: string; muted?: boolean; dashed?: boolean }
export interface Band { name: string; lo: (number | null)[]; hi: (number | null)[]; color?: string }

function niceMax(v: number): number {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v)), f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

/** Multi-series line/area chart with a crosshair tooltip, a legend that doubles as a series filter, direct end labels
 *  (≤4 series) and a data table, so identity is never colour-only. Series colours follow the series, not its rank. */
export function TimeChart({ labels, series, band, area = false, label, height = 168, live = false, fmtX = (s: string) => s, fmtY = (v: number) => String(v), unit = "" }: {
  labels: string[]; series: LineSeries[]; band?: Band; area?: boolean; label: string; height?: number; live?: boolean; fmtX?: (s: string) => string; fmtY?: (v: number) => string; unit?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  const uid = useId().replace(/:/g, "");
  const W = 640, H = height, L = 46, R = series.length <= 4 ? 118 : 14, T = 14, B = 26;
  const n = labels.length;
  const shown = series.filter((s) => !off.has(s.name));
  const nums = (a: (number | null)[]) => a.filter((v): v is number => v !== null);
  const max = niceMax(Math.max(1, ...shown.flatMap((s) => nums(s.values)), ...(band ? nums(band.hi) : [])));
  const lastIdx = (v: (number | null)[]) => { for (let i = v.length - 1; i >= 0; i--) if (v[i] !== null) return i; return -1; };
  const x = (i: number) => L + (n <= 1 ? 0 : (i / (n - 1)) * (W - L - R));
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const color = (s: LineSeries, i: number) => s.color ?? SERIES[i % SERIES.length];
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * max));
  const xt = n > 1 ? [0, Math.floor(n / 4), Math.floor(n / 2), Math.floor((3 * n) / 4), n - 1] : [0];
  const path = (v: (number | null)[]) => { const segs: [number, number][][] = [[]]; v.forEach((q, i) => { if (q === null) { if (segs[segs.length - 1].length) segs.push([]); return; } segs[segs.length - 1].push([x(i), y(q)]); }); return segs.filter((g) => g.length).map(curve).join(" "); };
  const bandPath = (b: Band) => { const ix = b.hi.map((_, i) => i).filter((i) => b.hi[i] !== null && b.lo[i] !== null); if (ix.length < 2) return ""; return `${ix.map((i, k) => `${k ? "L" : "M"}${x(i).toFixed(1)} ${y(b.hi[i] as number).toFixed(1)}`).join(" ")} ${[...ix].reverse().map((i) => `L${x(i).toFixed(1)} ${y(b.lo[i] as number).toFixed(1)}`).join(" ")} Z`; };
  // End labels are dodged vertically so flat/overlapping lines never stack their names; a short arrow leads from each line end to its label.
  const labelY = (() => {
    const m = new Map<string, number>();
    if (series.length > 4) return m;
    const ends = shown.map((s) => ({ name: s.name, y: lastIdx(s.values) >= 0 ? y(s.values[lastIdx(s.values)] ?? 0) : -1 })).filter((e) => e.y >= 0).sort((a, b) => a.y - b.y);
    let prev = -Infinity;
    for (const e of ends) { const ly = Math.max(e.y, prev + 13); m.set(e.name, ly); prev = ly; }
    return m;
  })();
  const toggle = (name: string) => setOff((o) => { const nx = new Set(o); nx.has(name) ? nx.delete(name) : nx.add(name); return nx; });

  function move(e: React.PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(n - 1, Math.round(((px - L) / (W - L - R)) * (n - 1)))));
  }

  return (
    <div className="tchart">
      <div className="chart-legend" role="group" aria-label="Series">
        {series.map((s, i) => (
          <button type="button" key={s.name} className={`lg ${off.has(s.name) ? "off" : ""}`} aria-pressed={!off.has(s.name)} onClick={() => toggle(s.name)}>
            <i style={{ background: color(s, i) }} />{s.name}
          </button>
        ))}
      </div>
      <div className="tchart-box">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} onPointerMove={move} onPointerLeave={() => setHover(null)}>
          {ticks.map((t) => <g key={t}><line className="grid-line" x1={L} x2={W - R} y1={y(t)} y2={y(t)} /><text x={L - 6} y={y(t) + 4} textAnchor="end">{fmtY(t)}</text></g>)}
          {xt.map((i) => <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}>{fmtX(labels[i] ?? "")}</text>)}
          <defs>{series.map((sr, i) => <Grad key={sr.name} id={`${uid}g${i}`} color={color(sr, i)} from={shown.length <= 2 ? 0.34 : 0.16} />)}</defs>
          {band && <path d={bandPath(band)} fill={band.color ?? "var(--c4)"} opacity=".16"><title>{band.name}</title></path>}
          {series.map((s, i) => off.has(s.name) ? null : (
            <g key={s.name} className="tline" style={{ opacity: s.muted ? 0.5 : 1 }}>
              {(area || shown.length <= 2) && !s.values.includes(null) && <path d={`${path(s.values)} L${x(n - 1)} ${y(0)} L${x(0)} ${y(0)} Z`} fill={`url(#${uid}g${i})`} />}
              <path className="glow-line draw" pathLength={1} d={path(s.values)} fill="none" stroke={color(s, i)} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dashed ? "6 5" : undefined} />
              {live && lastIdx(s.values) >= 0 && <circle cx={x(lastIdx(s.values))} cy={y(s.values[lastIdx(s.values)] ?? 0)} r="4" fill={color(s, i)} stroke="var(--surface)" strokeWidth="2"><animate attributeName="r" values="4;7;4" dur="1.6s" repeatCount="indefinite" /></circle>}
              {series.length <= 4 && lastIdx(s.values) >= 0 && (() => {
                const ex = x(lastIdx(s.values)), ey = y(s.values[lastIdx(s.values)] ?? 0), ly = labelY.get(s.name) ?? ey;
                return <g className="end-arrow"><path d={`M${ex + 7} ${ey} L${ex + 15} ${ly} `} stroke={color(s, i)} strokeWidth="1.4" fill="none" /><path d={`M${ex + 15} ${ly - 3.5} L${ex + 21} ${ly} L${ex + 15} ${ly + 3.5} Z`} fill={color(s, i)} /><text className="end-label" x={ex + 24} y={ly + 4} fill={color(s, i)}>{s.name.length > 12 ? `${s.name.slice(0, 11)}…` : s.name}</text></g>;
              })()}
            </g>
          ))}
          {hover !== null && (
            <g pointerEvents="none">
              <line className="crosshair" x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} />
              {shown.filter((s) => s.values[hover] !== null && s.values[hover] !== undefined).map((s) => <circle key={s.name} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r="4.5" fill={color(s, series.indexOf(s))} stroke="var(--surface)" strokeWidth="2" />)}
            </g>
          )}
        </svg>
        {hover !== null && (
          <div className="tip" style={{ left: `${Math.min(78, Math.max(2, (x(hover) / W) * 100))}%` }}>
            <b>{fmtX(labels[hover] ?? "")}</b>
            {shown.filter((s) => s.values[hover] !== null && s.values[hover] !== undefined).map((s) => <span key={s.name}><i style={{ background: color(s, series.indexOf(s)) }} />{s.name}<em>{fmtY(s.values[hover] ?? 0)}{unit}</em></span>)}
          </div>
        )}
      </div>
      <details open><summary>Data table</summary>
        <div className="table-scroll"><table><thead><tr><th>Time</th>{series.map((s) => <th key={s.name}>{s.name}</th>)}</tr></thead>
          <tbody>{labels.map((l, i) => i % Math.max(1, Math.floor(n / 24)) === 0 && <tr key={l}><td>{fmtX(l)}</td>{series.map((s) => <td key={s.name}>{s.values[i] ?? "–"}</td>)}</tr>)}</tbody></table></div>
      </details>
    </div>
  );
}

/** Tiny gradient trend line for KPI tiles; decorative (the tile already states the number). */
export function Spark({ values, tone = "var(--w3-a)" }: { values: number[]; tone?: string }) {
  const uid = useId().replace(/:/g, "");
  if (values.length < 2) return null;
  const W = 100, H = 28, max = Math.max(1, ...values);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * W, H - 3 - (v / max) * (H - 7)] as [number, number]);
  const d = curve(pts);
  return (
    <svg className="spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <defs><Grad id={`${uid}s`} color={tone} from={0.4} /></defs>
      <path d={`${d} L${W} ${H} L0 ${H} Z`} fill={`url(#${uid}s)`} />
      <path className="draw" pathLength={1} d={d} fill="none" stroke={tone} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Compact histogram: equal-width gradient columns, the peak bin is highlighted. Labels are optional and shown at the ends. */
export function Histogram({ values, labels, height = 64, label, unit = "" }: { values: number[]; labels?: string[]; height?: number; label: string; unit?: string }) {
  const uid = useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...values), W = 240, pad = 2, bw = (W - pad * (values.length - 1)) / Math.max(1, values.length);
  const peak = values.indexOf(Math.max(...values));
  return (
    <div className="histo">
      <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" role="img" aria-label={label} onPointerLeave={() => setHover(null)}>
        <defs><Grad id={`${uid}a`} color="var(--w3-a)" from={0.9} to={0.25} /><Grad id={`${uid}p`} color="var(--w3-b)" from={1} to={0.4} /></defs>
        {values.map((v, i) => {
          const h = Math.max(2, (v / max) * (height - 4));
          return <rect key={i} x={i * (bw + pad)} y={height - h} width={bw} height={h} fill={`url(#${uid}${i === peak && v > 0 ? "p" : "a"})`} opacity={hover === null || hover === i ? 1 : 0.5} onPointerEnter={() => setHover(i)}><title>{`${labels?.[i] ?? i + 1}: ${v}${unit}`}</title></rect>;
        })}
      </svg>
      {labels && labels.length > 1 && <div className="histo-ends"><span>{labels[0]}</span><span>{hover !== null ? <b>{labels[hover]} · {values[hover]}{unit}</b> : ""}</span><span>{labels[labels.length - 1]}</span></div>}
    </div>
  );
}

/** Semicircular gauge 0-100 with a gradient arc and the value in the middle. */
export function Gauge({ value, label, caption, tone }: { value: number; label: string; caption?: string; tone?: "good" | "warn" | "bad" }) {
  const uid = useId().replace(/:/g, "");
  const v = Math.max(0, Math.min(100, value)), R = 40, C = Math.PI * R;
  const t = tone ?? (v >= 75 ? "good" : v >= 45 ? "warn" : "bad");
  const col = t === "good" ? "var(--w3-a)" : t === "warn" ? "var(--w3-b)" : "var(--w3-c)";
  return (
    <div className={`gauge ${t}`} role="img" aria-label={`${label}: ${Math.round(v)} out of 100`}>
      <svg viewBox="0 0 100 58">
        <defs><linearGradient id={`${uid}g`} x1="0" x2="1"><stop offset="0%" stopColor={col} stopOpacity=".55" /><stop offset="100%" stopColor={col} /></linearGradient></defs>
        <path d="M10 50 A40 40 0 0 1 90 50" className="gauge-track" />
        <path d="M10 50 A40 40 0 0 1 90 50" className="gauge-arc" style={{ ["--full" as string]: C }} stroke={`url(#${uid}g)`} strokeDasharray={C} strokeDashoffset={C * (1 - v / 100)} />
      </svg>
      <div className="gauge-read"><b>{Math.round(v)}</b><small>{caption ?? label}</small></div>
    </div>
  );
}

export interface StripItem { label: string; value: number; delta?: number | null; sub?: string }

/** Analyst strip: one cell per period with its value and change, a continuous gradient area (or columns) behind, and a raised tile for the
 *  selected period. Hover, focus or arrow keys move the selection; click pins it. */
export function StripChart({ items, variant = "area", height = 120, fmt = (v: number) => String(Math.round(v)), label, color = "var(--w3-a)", goodWhenUp = true }: {
  items: StripItem[]; variant?: "area" | "bars"; height?: number; fmt?: (v: number) => string; label: string; color?: string; goodWhenUp?: boolean;
}) {
  const uid = useId().replace(/:/g, "");
  const [sel, setSel] = useState(items.length - 1);
  const [pinned, setPinned] = useState(false);
  if (items.length === 0) return null;
  const n = items.length, max = Math.max(1, ...items.map((i) => i.value)), W = 100 * n, H = 100;
  const act = Math.min(sel, n - 1);
  const pts = items.map((it, i) => [(i + 0.5) * 100, H - 8 - (it.value / max) * (H - 24)] as [number, number]);
  const d = curve([[0, pts[0][1]], ...pts, [W, pts[n - 1][1]]]);
  const delta = (i: number) => items[i].delta !== undefined ? items[i].delta : i > 0 && items[i - 1].value ? Math.round(((items[i].value - items[i - 1].value) / items[i - 1].value) * 1000) / 10 : null;
  return (
    <div className={`strip ${variant}`} role="group" aria-label={label} style={{ height, gridTemplateColumns: `repeat(${n}, 1fr)` }}
      onPointerLeave={() => { if (!pinned) setSel(n - 1); }}>
      <svg className="strip-art" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs><Grad id={`${uid}s`} color={color} from={0.55} to={0.08} /></defs>
        {variant === "area" ? <>
          <path d={`${d} L${W} ${H} L0 ${H} Z`} fill={`url(#${uid}s)`} className="strip-fill" />
          <path d={d} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" className="glow-line draw" pathLength={1} />
        </> : items.map((it, i) => <rect key={i} className="bar" x={i * 100 + 14} width="72" y={H - (it.value / max) * (H - 20)} height={(it.value / max) * (H - 20)} fill={`url(#${uid}s)`} stroke={color} strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
      </svg>
      {items.map((it, i) => {
        const dl = delta(i);
        const good = dl === null ? null : goodWhenUp ? dl >= 0 : dl <= 0;
        return (
          <button key={i} type="button" className={`strip-cell ${i === act ? "on" : ""}`} aria-pressed={i === act && pinned} aria-label={`${it.label}: ${fmt(it.value)}${dl === null ? "" : `, ${dl >= 0 ? "up" : "down"} ${Math.abs(dl)} percent`}`}
            onPointerEnter={() => { if (!pinned) setSel(i); }} onFocus={() => { if (!pinned) setSel(i); }} onClick={() => { setSel(i); setPinned((p) => (p && i === act ? false : true)); }}>
            <small>{it.label}</small>
            <b>{fmt(it.value)}</b>
            {dl !== null && <em className={good ? "up" : "down"}>{dl >= 0 ? "▲" : "▼"} {Math.abs(dl)}%</em>}
            {i === act && it.sub && <span className="strip-sub">{it.sub}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Bullet bar: a value against its target and an optional ceiling, with the gap spelled out. */
export function Bullet({ label, value, target, max = 100, unit = "%", note }: { label: string; value: number; target?: number; max?: number; unit?: string; note?: string }) {
  const pct = (v: number) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`;
  const met = target === undefined || value >= target;
  return (
    <div className="bullet" role="img" aria-label={`${label}: ${value}${unit}${target === undefined ? "" : `, target ${target}${unit}`}`}>
      <div className="bullet-top"><span>{label}</span><b className={met ? "up" : "down"}>{value}{unit}</b></div>
      <div className="bullet-track"><i className="bullet-bar" style={{ width: pct(value) }} />{target !== undefined && <u className="bullet-target" style={{ left: pct(target) }} title={`Target ${target}${unit}`} />}</div>
      {(note || target !== undefined) && <small>{note ?? (met ? `Meets the ${target}${unit} target` : `${(target! - value).toFixed(1)}${unit === "%" ? " pts" : unit} below the ${target}${unit} target`)}</small>}
    </div>
  );
}

/** Slanted columns: each bar leans like a parallelogram with a lit side face. Hover, focus or arrow keys read a column; click pins it. */
export function SlantBars({ data, label, height = 170 }: { data: Datum[]; label: string; height?: number }) {
  const [sel, setSel] = useState<number | null>(null);
  const [pin, setPin] = useState<number | null>(null);
  if (data.length === 0) return null;
  const n = data.length, max = Math.max(1, ...data.map((d) => d.value)), total = data.reduce((a, d) => a + d.value, 0) || 1;
  const slot = 56, w = 30, lean = 12, top = 18, base = height - 26, W = n * slot + lean + 8;
  const act = pin ?? sel ?? 0, cur = data[Math.min(act, n - 1)];
  return (
    <div className="slant" role="group" aria-label={label}>
      <div className="slant-read"><b>{cur.value.toLocaleString()}</b><span>{cur.label}</span><em>{Math.round((cur.value / total) * 100)}% of all events</em></div>
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={label} onMouseLeave={() => setSel(null)}>
        {[0.25, 0.5, 0.75, 1].map((g) => <line key={g} className="slant-grid" x1={0} x2={W} y1={base - g * (base - top)} y2={base - g * (base - top)} />)}
        {data.map((d, i) => {
          const h = Math.max(3, (d.value / max) * (base - top)), x = 4 + i * slot, y = base - h, c = d.color ?? SERIES[i % SERIES.length], on = i === act;
          return (
            <g key={d.label} className={`slant-bar ${on ? "on" : ""}`} tabIndex={0} role="button" aria-label={`${d.label}: ${d.value}`}
              style={{ ["--i" as string]: i }} onMouseEnter={() => setSel(i)} onFocus={() => setSel(i)} onClick={() => setPin(pin === i ? null : i)}
              onKeyDown={(e) => { if (e.key === "ArrowRight") setSel(Math.min(n - 1, i + 1)); else if (e.key === "ArrowLeft") setSel(Math.max(0, i - 1)); else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setPin(pin === i ? null : i); } }}>
              <polygon className="face" points={`${x},${base} ${x + w},${base} ${x + w + lean},${base - h} ${x + lean},${base - h}`} fill={c} />
              <polygon className="side" points={`${x + w},${base} ${x + w + 6},${base - 3} ${x + w + lean + 6},${base - h - 3} ${x + w + lean},${base - h}`} fill={c} />
              <polygon className="cap" points={`${x + lean},${y} ${x + w + lean},${y} ${x + w + lean + 6},${y - 3} ${x + lean + 6},${y - 3}`} fill={c} />
              <text className="slant-v" x={x + (w + lean) / 2} y={y - 7} textAnchor="middle">{d.value}</text>
              <text className="slant-l" x={x + (w + lean) / 2} y={height - 8} textAnchor="middle">{d.label.length > 9 ? d.label.slice(0, 8) + "…" : d.label}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Concentric radial bars: one ring per stage, arc length is its share of the whole. Hover a ring or its row to read it in the centre. */
export function StageRings({ data, label }: { data: Datum[]; label: string }) {
  const [sel, setSel] = useState<number | null>(null);
  const total = data.reduce((a, d) => a + d.value, 0);
  const act = sel ?? data.reduce((b, d, i, a) => (d.value > a[b].value ? i : b), 0);
  const cur = data[act];
  return (
    <div className="rings" role="group" aria-label={label}>
      <svg viewBox="0 0 160 160" role="img" aria-label={label} onMouseLeave={() => setSel(null)}>
        {data.map((d, i) => {
          const r = 68 - i * 13, pct = total ? (d.value / total) * 100 : 0, c = d.color ?? SERIES[i % SERIES.length];
          return (
            <g key={d.label} className={`ring ${i === act ? "on" : ""}`} onMouseEnter={() => setSel(i)} onFocus={() => setSel(i)} tabIndex={0} aria-label={`${d.label}: ${d.value}`}>
              <circle className="ring-track" cx="80" cy="80" r={r} />
              <circle className="ring-arc" cx="80" cy="80" r={r} stroke={c} pathLength={100} strokeDasharray={`${Math.max(pct, d.value ? 1.5 : 0)} 100`} transform="rotate(-90 80 80)" style={{ animationDelay: `${i * 120}ms` }} />
            </g>
          );
        })}
        <text className="ring-v" x="80" y="82" textAnchor="middle">{cur?.value ?? 0}</text>
        <text className="ring-l" x="80" y="96" textAnchor="middle">{cur?.label}</text>
      </svg>
      <ul className="ring-legend">
        {data.map((d, i) => (
          <li key={d.label} className={i === act ? "on" : ""} onMouseEnter={() => setSel(i)} onFocus={() => setSel(i)} tabIndex={0}>
            <i style={{ background: d.color ?? SERIES[i % SERIES.length] }} /><span>{d.label}</span><b>{d.value}</b><small>{total ? Math.round((d.value / total) * 100) : 0}%</small>
          </li>
        ))}
      </ul>
    </div>
  );
}
