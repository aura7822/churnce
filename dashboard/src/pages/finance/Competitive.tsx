import { useMemo, useState } from "react";
import { api } from "../../services/api";
import { useResource } from "../../hooks/useLive";
import { useToast } from "../../hooks/useToast";
import type { FinanceSummary } from "../../types";
import { Badge, Banner, Button, Card, ErrorNote, Segmented, Skeleton } from "../../components/ui";
import { Gauge, HBar, Histogram, Spark, TimeChart } from "../../components/charts";
import { IconSave, IconTrendUp } from "../../components/icons";
import { num, titleCase } from "../../services/format";
import { adjustmentForFailure, day, pc } from "./common";

/** Competitive intelligence as a business-intelligence workflow:
 *  1 Scope → 2 Scorecard → 3 Diagnose → 4 Benchmark → 5 Recommend → 6 Report.
 *  It only uses this account's captured payments. External competitor data is never invented: a peer benchmark is entered and sourced by the user. */
type Method = FinanceSummary["methods"][number];
const attempts = (m: Method) => m.succeeded + m.failed;
const STEPS = ["Scope", "Scorecard", "Diagnose", "Benchmark", "Recommend", "Report"];

const readBench = (): { peer: string; source: string; goal: string } => {
  try { return { peer: "", source: "", goal: "95", ...(JSON.parse(localStorage.getItem("churnce.bench") ?? "{}") as object) }; } catch { return { peer: "", source: "", goal: "95" }; }
};

function download(name: string, text: string, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}
const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

function Delta({ v, unit = "%", invert }: { v: number | null | undefined; unit?: string; invert?: boolean }) {
  if (v === null || v === undefined) return <small className="muted">no prior period</small>;
  const good = invert ? v <= 0 : v >= 0;
  return <small className={`bi-delta ${good ? "up" : "down"}`}>{v >= 0 ? "▲" : "▼"} {Math.abs(v)}{unit} vs previous</small>;
}

export function CompetitiveIntelligence({ site }: { site: string | null }) {
  const toast = useToast();
  const [days, setDays] = useState<"7" | "30" | "90">("30");
  const report = useResource(() => api.financeSummary(Number(days), site), ["finance"], [site, days]);
  const [bench, setBench] = useState(readBench);
  const setB = (patch: Partial<typeof bench>) => setBench((b) => { const n = { ...b, ...patch }; try { localStorage.setItem("churnce.bench", JSON.stringify(n)); } catch { /* storage unavailable */ } return n; });
  const s = report.data;

  const a = useMemo(() => {
    if (!s) return null;
    const rate = s.kpis.success_rate, trend = s.deltas.success_rate_pts;
    const goal = Math.min(100, Math.max(1, Number(bench.goal) || 95));
    const peer = bench.peer.trim() === "" ? null : Number(bench.peer);
    const weakest = s.methods.filter((m) => attempts(m) >= 5 && m.success_rate !== null).sort((x, y) => (x.success_rate ?? 100) - (y.success_rate ?? 100))[0];
    const weakSite = s.sites.filter((x) => x.success_rate !== null && x.succeeded + x.failed >= 5).sort((x, y) => (x.success_rate ?? 100) - (y.success_rate ?? 100))[0];
    const eta = (target: number) => rate === null || rate >= target ? 0 : trend && trend > 0 ? Math.ceil(((target - rate) / trend) * s.days) : null;
    const dailyRate = s.series.dates.map((_, i) => { const tot = s.series.count[i]; return tot ? Math.round((100 * (tot - s.series.failed_count[i])) / tot) : 0; });
    return { rate, trend, goal, peer: peer !== null && Number.isFinite(peer) ? peer : null, weakest, weakSite, eta, dailyRate };
  }, [s, bench]);

  const actions = useMemo(() => {
    if (!s || !a) return [];
    const out: { priority: number; title: string; value: number; why: string; do: string }[] = [];
    s.failure_reasons.slice(0, 4).forEach((r) => out.push({ priority: r.value, title: `Reduce “${titleCase(r.reason)}” failures`, value: r.value, why: `${num(r.count)} failures${r.share != null ? ` · ${pc(r.share)} of all recorded failures` : ""}`, do: adjustmentForFailure(r.reason) }));
    if (a.weakest && a.rate != null && a.rate - (a.weakest.success_rate ?? a.rate) >= 3) out.push({ priority: a.weakest.value * 0.1, title: `Fix ${titleCase(a.weakest.method)} performance`, value: a.weakest.value, why: `${(a.rate - (a.weakest.success_rate ?? 0)).toFixed(1)} points below the overall rate over ${attempts(a.weakest)} attempts`, do: "Compare provider and issuer response codes for this method, then test one routing or checkout change against a control group." });
    if (a.weakSite && s.sites.length > 1) out.push({ priority: a.weakSite.failed_value * 0.5, title: `Investigate ${a.weakSite.host}`, value: a.weakSite.failed_value, why: `Lowest success rate among your sites (${pc(a.weakSite.success_rate)})`, do: "Compare its checkout flow and payment configuration with your best-performing site." });
    if ((s.kpis.chargeback_rate ?? 0) > 1) out.push({ priority: s.kpis.chargebacks * 1000, title: "Reduce chargebacks", value: 0, why: `Chargeback rate is ${pc(s.kpis.chargeback_rate)} (${num(s.kpis.chargebacks)} cases)`, do: "Review descriptors, delivery confirmation and dispute evidence; a rate above 1% usually triggers provider scrutiny." });
    return out.sort((x, y) => y.priority - x.priority).slice(0, 6);
  }, [s, a]);

  const summary = useMemo(() => {
    if (!s || !a) return "";
    const lines = [
      `Payment performance, last ${s.days} days${site ? ` (${site})` : ""}.`,
      `${num(s.kpis.payments_succeeded + s.kpis.payments_failed)} payment attempts; success rate ${pc(a.rate)}${a.trend == null ? "" : ` (${a.trend >= 0 ? "+" : ""}${a.trend} pts versus the previous period)`}.`,
      `${s.currency} ${num(s.kpis.gross_revenue)} gross revenue; ${s.currency} ${num(s.kpis.failed_value)} lost to failed payments.`,
    ];
    if (s.failure_reasons[0]) lines.push(`Largest bottleneck: ${titleCase(s.failure_reasons[0].reason)} (${num(s.failure_reasons[0].count)} failures, ${s.currency} ${num(s.failure_reasons[0].value)}).`);
    lines.push(a.peer !== null ? `Against the supplied peer benchmark of ${a.peer}%${bench.source ? ` (${bench.source})` : ""}: ${a.rate == null ? "not comparable" : a.rate >= a.peer ? `ahead by ${(a.rate - a.peer).toFixed(1)} points` : `behind by ${(a.peer - a.rate).toFixed(1)} points`}.` : "No peer benchmark has been supplied, so no competitor comparison is made.");
    if (actions[0]) lines.push(`Recommended first action: ${actions[0].title}.`);
    return lines.join("\n");
  }, [s, a, actions, bench.source, site]);

  function exportCsv() {
    if (!s) return;
    const rows: unknown[][] = [["Churnce competitive intelligence report"], ["Period (days)", s.days], ["Currency", s.currency], [], ["KPI", "Value"],
      ["Payment success rate %", s.kpis.success_rate], ["Payments succeeded", s.kpis.payments_succeeded], ["Payments failed", s.kpis.payments_failed], ["Gross revenue", s.kpis.gross_revenue], ["Failed value", s.kpis.failed_value], ["Chargeback rate %", s.kpis.chargeback_rate], [],
      ["Failure reason", "Count", "Value", "Share %"], ...s.failure_reasons.map((r) => [r.reason, r.count, r.value, r.share]), [],
      ["Method", "Succeeded", "Failed", "Success rate %", "Value"], ...s.methods.map((m) => [m.method, m.succeeded, m.failed, m.success_rate, m.value]), [],
      ["Site", "Gross", "Net", "Succeeded", "Failed", "Failed value", "Success rate %"], ...s.sites.map((x) => [x.host, x.gross, x.net, x.succeeded, x.failed, x.failed_value, x.success_rate]), [],
      ["Date", "Inflow", "Failed value", "Failed count", "Payments"], ...s.series.dates.map((d, i) => [d, s.series.inflow[i], s.series.failed_value[i], s.series.failed_count[i], s.series.count[i]])];
    download(`churnce-competitive-intelligence-${s.days}d.csv`, rows.map((r) => r.map(csvCell).join(",")).join("\n"));
    toast.ok("Report exported as CSV.");
  }

  return (
    <Card className="bi" title="Competitive intelligence" icon={<IconTrendUp />} sub="A business-intelligence workflow over your own payments: scope, measure, diagnose, benchmark, act, report.">
      <ol className="bi-steps" aria-label="Workflow">{STEPS.map((t, i) => <li key={t}><i>{i + 1}</i>{t}</li>)}</ol>
      {report.error && <ErrorNote message={report.error} retry={report.reload} />}

      <div className="bi-toolbar" role="group" aria-label="Scope">
        <Segmented value={days} onChange={setDays} options={[{ id: "7", label: "7 days" }, { id: "30", label: "30 days" }, { id: "90", label: "90 days" }]} />
        <span className="hint">{site ? `Site: ${site}` : "All connected sites"}</span>
        <span className="bi-spacer" />
        <Button variant="neu" className="btn-sm" icon={<IconSave />} onClick={exportCsv} disabled={!s}>Export CSV</Button>
        <Button variant="neu" className="btn-sm" onClick={() => window.print()} disabled={!s}>Print / save PDF</Button>
      </div>

      {!s || !a ? <Skeleton rows={4} h={60} /> : <div className="bi-body">
        <Banner tone="info">No competitor data is connected. Everything below comes from this account’s captured payments. Enter a sourced peer benchmark in step 4 to compare against the market.</Banner>
        {s.simulated && <Banner tone="warn">Sample transactions are included. Treat these results as illustrative.</Banner>}

        <section aria-label="Scorecard" className="bi-sec">
          <h3><i>2</i> Scorecard</h3>
          <div className="bi-score">
            <div className="bi-gauge"><Gauge value={a.rate ?? 0} label="Payment success rate" caption="success rate" /><Delta v={a.trend} unit=" pts" /></div>
            <div className="bi-kpi"><span>Gross revenue</span><b>{s.currency} {num(s.kpis.gross_revenue)}</b><Delta v={s.deltas.gross_revenue} /><Spark values={s.series.inflow.slice(-30)} /></div>
            <div className="bi-kpi"><span>Lost to failures</span><b>{s.currency} {num(s.kpis.failed_value)}</b><Delta v={s.deltas.failed} invert /><Spark values={s.series.failed_value.slice(-30)} tone="var(--w3-c)" /></div>
            <div className="bi-kpi"><span>Chargeback rate</span><b>{pc(s.kpis.chargeback_rate)}</b><small className="muted">{num(s.kpis.chargebacks)} cases</small></div>
          </div>
          <div className="bi-trend">
            <div><h4>Daily success rate</h4><TimeChart area height={130} label="Daily payment success rate" labels={s.series.dates} fmtX={day} unit="%" series={[{ name: "Success rate", values: a.dailyRate }]} /></div>
            <div><h4>Payments per day</h4><Histogram values={s.series.count} labels={s.series.dates.map(day)} label="Payments per day" height={92} /></div>
          </div>
        </section>

        <section aria-label="Diagnose" className="bi-sec">
          <h3><i>3</i> Diagnose</h3>
          <div className="bi-diag">
            <div>
              <h4>Where failures come from (by value)</h4>
              {s.failure_reasons.length ? <HBar label="Failure reasons by value" data={s.failure_reasons.slice(0, 6).map((r) => ({ label: titleCase(r.reason).slice(0, 16), value: Math.round(r.value) }))} /> : <p className="hint">No failures recorded in this period.</p>}
            </div>
            <div>
              <h4>Success rate by payment method</h4>
              {s.methods.length ? <ul className="bi-bars">{s.methods.slice().sort((x, y) => (x.success_rate ?? 0) - (y.success_rate ?? 0)).map((m) => <li key={m.method}><span>{titleCase(m.method)}</span><i><b style={{ width: `${m.success_rate ?? 0}%` }} /></i><em>{pc(m.success_rate)}</em><small>{attempts(m)} attempts</small></li>)}</ul> : <p className="hint">No method data yet.</p>}
            </div>
            {s.sites.length > 1 && <div>
              <h4>Internal site comparison</h4>
              <ul className="bi-bars">{s.sites.slice().sort((x, y) => (x.success_rate ?? 101) - (y.success_rate ?? 101)).map((x) => <li key={x.host}><span>{x.host}</span><i><b style={{ width: `${x.success_rate ?? 0}%` }} /></i><em>{pc(x.success_rate)}</em><small>{s.currency} {num(x.failed_value)} at risk</small></li>)}</ul>
              <p className="hint">Same account, same window: not an external benchmark.</p>
            </div>}
          </div>
        </section>

        <section aria-label="Benchmark" className="bi-sec">
          <h3><i>4</i> Benchmark and goal</h3>
          <div className="bi-bench">
            <label>Internal goal (success rate %)<input type="number" min={1} max={100} value={bench.goal} onChange={(e) => setB({ goal: e.target.value })} /></label>
            <label>Peer benchmark % (optional)<input type="number" min={0} max={100} placeholder="e.g. 94.5" value={bench.peer} onChange={(e) => setB({ peer: e.target.value })} /></label>
            <label>Benchmark source<input maxLength={120} placeholder="Who published it, and when" value={bench.source} onChange={(e) => setB({ source: e.target.value })} /></label>
          </div>
          <div className="bi-verdicts">
            <div className="bi-verdict"><span>Versus your goal</span><b>{a.rate == null ? "–" : a.rate >= a.goal ? "Goal met" : `${(a.goal - a.rate).toFixed(1)} pts to go`}</b><small>{a.eta(a.goal) === 0 ? "No gap to close" : a.eta(a.goal) === null ? "No positive trend to project" : `≈ ${a.eta(a.goal)} days at the recent rate of improvement`}</small></div>
            <div className="bi-verdict"><span>Versus peer</span><b>{a.peer === null ? "No benchmark" : a.rate == null ? "–" : a.rate >= a.peer ? `Ahead by ${(a.rate - a.peer).toFixed(1)} pts` : `Behind by ${(a.peer - a.rate).toFixed(1)} pts`}</b><small>{a.peer === null ? "Add a sourced figure to enable the comparison." : a.rate != null && a.rate < a.peer ? (a.eta(a.peer) === null ? "Timeline not estimable without an improving trend." : `≈ ${a.eta(a.peer)} days to match at the recent pace (straight-line, not a forecast)`) : bench.source || "Source not stated"}</small></div>
          </div>
        </section>

        <section aria-label="Recommendations" className="bi-sec">
          <h3><i>5</i> Recommended actions <Badge>{actions.length}</Badge></h3>
          {actions.length === 0 ? <p className="hint">Nothing stands out in this period. Keep monitoring.</p> : <ol className="bi-actions">{actions.map((x, i) => <li key={x.title}><span className="rank">{i + 1}</span><div><b>{x.title}</b><small>{x.why}{x.value ? ` · ${s.currency} ${num(x.value)} at risk` : ""}</small><p>{x.do}</p></div></li>)}</ol>}
        </section>

        <section aria-label="Report" className="bi-sec">
          <h3><i>6</i> Executive summary</h3>
          <pre className="bi-report">{summary}</pre>
          <div className="row"><Button variant="neu" className="btn-sm" onClick={() => { void navigator.clipboard?.writeText(summary).then(() => toast.ok("Summary copied.")).catch(() => toast.err("Copy was blocked by the browser.")); }}>Copy summary</Button></div>
        </section>
      </div>}
    </Card>
  );
}
