import { useEffect, useState } from "react";

const TOTAL_MS = 3200;

/** Shown after sign-in: a skeleton of the dashboard itself (sidebar, header, KPI tiles, charts) under a top progress bar.
 *  The bar advances on a fixed schedule; the real data is fetched by the pages once they mount. */
export function Boot({ onDone }: { onDone: () => void }) {
  const [pct, setPct] = useState(4);
  useEffect(() => {
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / TOTAL_MS);
      setPct(Math.round(4 + (1 - Math.pow(1 - p, 2.2)) * 96));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const done = setTimeout(onDone, TOTAL_MS + 150);
    return () => { cancelAnimationFrame(raf); clearTimeout(done); };
  }, [onDone]);
  const bars = [38, 62, 45, 80, 52, 70, 34, 88, 58, 74, 48, 66];
  return (
    <div className="boot-skel" role="status" aria-live="polite" aria-label={`Loading dashboard, ${pct}%`}>
      <div className="top-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><i style={{ width: `${pct}%` }} /></div>
      <aside className="bs-side" aria-hidden="true">
        <i className="skel bs-logo" />
        {Array.from({ length: 8 }, (_, i) => <i key={i} className="skel bs-nav" style={{ width: `${70 + ((i * 13) % 24)}%` }} />)}
      </aside>
      <div className="bs-main" aria-hidden="true">
        <div className="bs-head"><i className="skel" style={{ width: 220, height: 28 }} /><i className="skel" style={{ width: 120, height: 28, marginLeft: "auto" }} /></div>
        <div className="bs-kpis">{Array.from({ length: 6 }, (_, i) => <div key={i} className="skel bs-kpi"><i /><b /></div>)}</div>
        <div className="bs-band"><div className="skel bs-chart"><div className="bs-cols">{bars.map((h, i) => <i key={i} style={{ height: `${h}%`, animationDelay: `${i * 70}ms` }} />)}</div></div><div className="skel bs-chart"><span className="bs-ring" /></div></div>
        <div className="bs-cards">{Array.from({ length: 4 }, (_, i) => <div key={i} className="skel bs-card" />)}</div>
      </div>
    </div>
  );
}
