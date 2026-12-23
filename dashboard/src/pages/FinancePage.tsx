import { useMemo, useState, type FormEvent } from "react";
import { api } from "../services/api";
import { useResource, useServerNow } from "../hooks/useLive";
import { useAuth } from "../hooks/useAuth";
import { useToast } from "../hooks/useToast";
import { ringCaptureBell, unlockBell } from "../hooks/useBell";
import type { FinanceSummary, FinTxn, PlanAccess } from "../types";
import { Badge, Banner, Button, Card, Empty, ErrorNote, Meter, Modal, PageHead, Segmented, Skeleton, Stat } from "../components/ui";
import { ChartCard, HBar, TimeChart } from "../components/charts";
import { IconActions, IconBank, IconChart, IconCoins, IconDonut, IconGlobe, IconHeart, IconSparkle, IconTimer, IconTrendUp, IconWallet, IconWarn, IconTerminal } from "../components/icons";
import { ago, kes, num, titleCase } from "../services/format";
import { Upsell } from "./finance/Upsell";
import { PingBar, CaptureControls, SyncPanel, LogTerminal } from "./finance/Capture";
import { hms } from "./finance/common";
import { useCapture } from "./finance/useCapture";
import { Positions } from "./finance/Positions";
import { Forecast, Stress } from "./finance/Forecast";
import { Working } from "./finance/Working";
import { Pooling } from "./finance/Pooling";
import { Compliance } from "./finance/Compliance";
import { Analyst, CentsChip } from "./finance/Analyst";
import { Weekly } from "./finance/Weekly";

const money = (v: number | null | undefined, _cur?: string, compact = false) => kes(v, compact);
const pc = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${v}%`);
const delta = (v: number | null | undefined) => (v === null || v === undefined ? null : <span className={v >= 0 ? "delta up" : "delta down"}>{v >= 0 ? "▲" : "▼"} {Math.abs(v)}%</span>);
const day = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString([], { day: "numeric", month: "short" });
const TONE: Record<string, "green" | "amber" | "red" | "blue"> = { good: "green", warn: "amber", bad: "red", info: "blue" };

function SettingsModal({ s, onClose, onSaved }: { s: FinanceSummary; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ currency: "KES", opening_balance: String(s.settings.opening_balance), monthly_obligations: String(s.settings.monthly_obligations) });
  async function save(e: FormEvent) {
    e.preventDefault();
    try { await api.financeSettings({ currency: "KES", opening_balance: Number(f.opening_balance) || 0, monthly_obligations: Number(f.monthly_obligations) || 0 }); toast.ok("Finance settings saved."); onSaved(); onClose(); }
    catch (err) { toast.err((err as Error).message); }
  }
  return (
    <Modal title="Finance engine settings" onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <p className="hint">All values are shown in Kenyan shillings (KES). Other currencies are converted at indicative rates.</p>
        <label className="field"><span className="label">Opening balance</span><input className="input" type="number" step="0.01" value={f.opening_balance} onChange={(e) => setF({ ...f, opening_balance: e.target.value })} /><span className="hint">Cash held before the first captured transaction.</span></label>
        <label className="field"><span className="label">Monthly obligations</span><input className="input" type="number" step="0.01" min="0" value={f.monthly_obligations} onChange={(e) => setF({ ...f, monthly_obligations: e.target.value })} /><span className="hint">Costs not captured as events (payroll, hosting, rent). Drives runway and coverage.</span></label>
        <Button variant="clay" type="submit">Save settings</Button>
      </form>
    </Modal>
  );
}

function Ledger({ site, cur }: { site: string | null; cur: string }) {
  const [tab, setTab] = useState<"all" | "failed" | "success" | "pending">("all");
  const r = useResource(() => api.financeTxns(tab, site), ["finance"], [tab, site]);
  const rows: FinTxn[] = r.data?.transactions ?? [];
  return (
    <Card title="Captured transactions" icon={<IconWallet />} sub="Newest first. Only type, status, amount, method category and failure reason are stored: never card numbers or payer identity."
      actions={<Segmented value={tab} onChange={setTab} options={[{ id: "all", label: "All" }, { id: "failed", label: "Failed" }, { id: "success", label: "Succeeded" }, { id: "pending", label: "Pending" }]} />}>
      {r.error && <ErrorNote message={r.error} retry={r.reload} />}
      {!r.data ? <Skeleton rows={4} h={34} /> : rows.length === 0 ? <Empty icon={<IconWallet />} title="No transactions in this view">Events appear here the moment the extension reports them.</Empty> : (
        <div className="table-scroll ledger">
          <table><thead><tr><th>When</th><th>Website</th><th>Type</th><th>Status</th><th>Method</th><th>Reason</th><th style={{ textAlign: "right" }}>Amount</th></tr></thead>
            <tbody>{rows.map((t) => (
              <tr key={t.id} className={t.status === "failed" ? "bad" : ""}>
                <td title={t.ts}>{ago(t.ts)}</td><td>{t.site_host}</td><td>{titleCase(t.txn_type)}</td>
                <td><Badge tone={t.status === "success" ? "green" : t.status === "failed" ? "red" : "amber"}>{t.status}</Badge>{t.simulated && <Badge tone="violet">sample</Badge>}</td>
                <td>{titleCase(t.method ?? "other")}</td>
                <td>{t.reason ? <>{titleCase(t.reason)}{t.retryable && <Badge tone="blue">retryable</Badge>}</> : "–"}</td>
                <td style={{ textAlign: "right", fontFamily: "var(--font-mono)" }}>{["refund", "chargeback", "fee", "payout"].includes(t.txn_type) ? "−" : ""}{money(t.amount, t.currency || cur)}</td>
              </tr>))}</tbody></table>
        </div>
      )}
    </Card>
  );
}

function Cashflow({ site, setSite, isAdmin }: { site: string | null; setSite: (s: string | null) => void; isAdmin: boolean }) {
  const [days, setDays] = useState<"7" | "30" | "90">("30");
  const [edit, setEdit] = useState(false);
  const r = useResource(() => api.financeSummary(Number(days), site), ["finance"], [days, site]);
  const s = r.data;

  const fc = s?.forecast;
  const chart = useMemo(() => {
    if (!s) return null;
    const hist = s.series.dates.slice(-21), n = hist.length;
    const inflow = s.series.inflow.slice(-21);
    const fdays = fc?.ready ? fc.days : [];
    const labels = [...hist, ...fdays.map((d) => d.date)];
    const none = (k: number) => Array<number | null>(Math.max(0, k)).fill(null);
    const actual: (number | null)[] = [...inflow, ...none(fdays.length)];
    const fcast: (number | null)[] = [...none(n - 1), inflow[n - 1] ?? 0, ...fdays.map((d) => d.value)];
    return {
      cash: { labels: s.series.dates, series: [{ name: "Inflow", values: s.series.inflow }, { name: "Outflow", values: s.series.outflow }, { name: "Net", values: s.series.net }] },
      fc: {
        labels,
        series: [{ name: "Actual income", values: actual }, ...(fdays.length ? [{ name: "Forecast", values: fcast, dashed: true }] : [])],
        band: fdays.length ? { name: "80% interval", lo: [...none(n), ...fdays.map((d) => d.low)], hi: [...none(n), ...fdays.map((d) => d.high)] } : undefined,
      },
    };
  }, [s, fc]);

  const cur = "KES";
  const liq = s?.liquidity;

  return (
    <div className="page">
      <PageHead eyebrow="Cashflow" title="Cashflow and payments" lede="Revenue, failed payments and income forecast, built from the transactions the extension captures on each connected website."
        actions={<div className="row" style={{ flexWrap: "wrap" }}>
          <Segmented value={days} onChange={setDays} options={[{ id: "7", label: "7d" }, { id: "30", label: "30d" }, { id: "90", label: "90d" }]} />
          {s && s.sites_available.length > 0 && <select className="input" style={{ width: "auto" }} value={site ?? ""} onChange={(e) => setSite(e.target.value || null)} aria-label="Website"><option value="">All websites</option>{s.sites_available.map((h) => <option key={h} value={h}>{h}</option>)}</select>}
          {isAdmin && s && <Button variant="ghost" className="btn-sm" onClick={() => setEdit(true)}>Settings</Button>}
        </div>} />
      {r.error && <ErrorNote message={r.error} retry={r.reload} />}
      {!s ? <Skeleton rows={3} h={110} /> : (
        <>
          {s.simulated && <Banner tone="info">This view includes flagged sample transactions. They are never produced by real sites.</Banner>}
          {s.captured === 0 && (
            <Card><Empty icon={<IconCoins />} title="No financial events captured yet">
              Turn on the finance permission in the extension and emit transaction events from the site (see Documentation).
            </Empty></Card>
          )}

          <section className="fin-hero" aria-label="Liquidity summary">
            <div className="fin-cash"><span className="eyebrow">Cash position</span><div className="fin-big">{money(liq!.cash_position, cur, true)}</div>
              <span className="hint">{liq!.self_funding ? "Self-funding at the current pace" : `${liq!.runway_days ?? 0} days of runway`}{liq!.settled_to_owner ? ` · ${money(liq!.settled_to_owner, cur, true)} settled out` : ""}</span></div>
            <div className="fin-gauge"><span className="eyebrow">Cash health</span><div className="fin-score" data-band={liq!.health.band}>{liq!.health.score}<small>/100</small></div>
              <Meter value={liq!.health.score / 100} tone={liq!.health.band === "healthy" ? "" : liq!.health.band === "watch" ? "amber" : "red"} label="Cash health score" /><span className="hint">{titleCase(liq!.health.band)}</span></div>
            <div className="fin-mini"><span>Coverage ratio</span><b>{liq!.coverage_ratio === null ? "–" : `${liq!.coverage_ratio}×`}</b></div>
            <div className="fin-mini"><span>Avg daily net</span><b>{money(liq!.avg_daily_net, cur, true)}</b></div>
            <div className="fin-mini"><span>Next 7 days (forecast)</span><b>{money(fc?.next_7_days_income, cur, true)}</b></div>
            <div className="fin-mini"><span>Success rate</span><b>{pc(s.kpis.success_rate)}</b></div>
          </section>

          <div className="kpi-grid">
            <Stat label="Gross revenue" value={money(s.kpis.gross_revenue, cur, true)} note={<>{delta(s.deltas.gross_revenue)} vs previous {s.days}d</>} icon={<IconCoins />} tone="blue" />
            <Stat label="Net cashflow" value={money(s.kpis.net_cashflow, cur, true)} note={<>{delta(s.deltas.net_cashflow)} · refunds {money(s.kpis.refunds, cur, true)}</>} icon={<IconTrendUp />} tone="blue" />
            <Stat label="Failed payments" value={num(s.kpis.payments_failed)} note={<>{money(s.kpis.failed_value, cur, true)} at risk · {delta(s.deltas.failed)}</>} icon={<IconWarn />} tone="blue" />
            <Stat label="Avg order value" value={money(s.kpis.avg_order_value, cur)} note={`${num(s.kpis.payments_succeeded)} successful payments`} icon={<IconWallet />} tone="blue" />
            <Stat label="Pending" value={money(s.kpis.pending_value, cur, true)} note={`${num(s.kpis.payments_pending)} awaiting confirmation`} icon={<IconTimer />} tone="blue" />
            <Stat label="Chargeback rate" value={pc(s.kpis.chargeback_rate)} note={`Refund rate ${pc(s.kpis.refund_rate)} · fees ${money(s.kpis.fees, cur, true)}`} icon={<IconBank />} tone="blue" />
          </div>

          {s.insights.length > 0 && (
            <Card title="Insights" icon={<IconSparkle />} sub="Plain-language reading of the figures above. Generated from rules over your data, not guesses.">
              <ul className="insights">{s.insights.map((i, k) => <li key={k}><Badge tone={TONE[i.tone]}>{i.tone === "bad" ? "risk" : i.tone === "warn" ? "watch" : i.tone === "good" ? "good" : "note"}</Badge><span>{i.text}</span></li>)}</ul>
              {s.anomalies.length > 0 && <p className="hint">Anomalies: {s.anomalies.map((a) => `${day(a.date)} ${titleCase(a.kind)}`).join(" · ")}</p>}
            </Card>
          )}

          {chart && (
            <div className="charts charts-2">
              <ChartCard title="Cashflow" icon={<IconChart />}>
                <TimeChart label={`Inflow, outflow and net cashflow per day over ${s.days} days`} labels={chart.cash.labels} series={chart.cash.series} fmtX={day} fmtY={(v) => money(v, cur, true)} area={false} />
              </ChartCard>
              <ChartCard title="Income forecast" icon={<IconTrendUp />}>
                {fc?.ready ? <TimeChart label="Recent income and the next 14 days forecast with an 80 percent band" labels={chart.fc.labels} series={chart.fc.series} band={chart.fc.band} fmtX={day} fmtY={(v) => money(v, cur, true)} />
                  : <Empty icon={<IconTrendUp />} title="Forecast needs more history">{fc?.reason}</Empty>}
              </ChartCard>
              <ChartCard title="Why payments fail" icon={<IconWarn />}>
                {s.failure_reasons.length ? <HBar label="Failed payments by reason" data={s.failure_reasons.slice(0, 6).map((x) => ({ label: titleCase(x.reason).slice(0, 14), value: x.count }))} /> : <Empty icon={<IconWarn />} title="No failures in this period" />}
              </ChartCard>
              <ChartCard title="Payment methods" icon={<IconDonut />}>
                {s.methods.length ? <div className="method-rows">{s.methods.map((m) => (
                  <div key={m.method} className="method-row"><b>{titleCase(m.method)}</b><Meter value={(m.success_rate ?? 0) / 100} tone={(m.success_rate ?? 0) >= 90 ? "" : (m.success_rate ?? 0) >= 75 ? "amber" : "red"} label={`${m.method} success rate`} />
                    <span>{pc(m.success_rate)}</span><small>{money(m.value, cur, true)} · {m.failed} failed</small></div>))}</div> : <Empty icon={<IconDonut />} title="No payment methods yet" />}
              </ChartCard>
            </div>
          )}

          <Card title="By website" icon={<IconGlobe />} sub="Revenue, refunds and payment health for each connected website.">
            {s.sites.length === 0 ? <Empty icon={<IconGlobe />} title="No website has reported finance events" /> : (
              <div className="table-scroll"><table><thead><tr><th>Website</th><th style={{ textAlign: "right" }}>Gross</th><th style={{ textAlign: "right" }}>Refunds</th><th style={{ textAlign: "right" }}>Net</th><th style={{ textAlign: "right" }}>Failed</th><th style={{ textAlign: "right" }}>At risk</th><th style={{ textAlign: "right" }}>Success</th></tr></thead>
                <tbody>{s.sites.map((x) => <tr key={x.host}><td><button type="button" className="linkish" onClick={() => setSite(x.host)}>{x.host}</button></td><td style={{ textAlign: "right" }}>{money(x.gross, cur)}</td><td style={{ textAlign: "right" }}>{money(x.refunds, cur)}</td><td style={{ textAlign: "right" }}>{money(x.net, cur)}</td><td style={{ textAlign: "right" }}>{x.failed}</td><td style={{ textAlign: "right" }}>{money(x.failed_value, cur)}</td><td style={{ textAlign: "right" }}>{pc(x.success_rate)}</td></tr>)}</tbody></table></div>
            )}
          </Card>

          <Ledger site={site} cur={cur} />
          {s.excluded_other_currency > 0 && <p className="hint"><IconHeart /> {s.excluded_other_currency} transaction(s) in other currencies were excluded from these figures.</p>}
          <p className="hint">Operational estimates from captured events, not accounting statements. <IconActions /> Runway = cash ÷ daily net burn; coverage = (cash + forecast 30-day inflow) ÷ (obligations + forecast 30-day outflow).</p>
        </>
      )}
      {edit && s && <SettingsModal s={s} onClose={() => setEdit(false)} onSaved={r.reload} />}
    </div>
  );
}



type Tab = "weekly" | "cashflow" | "positions" | "forecast" | "stress" | "working" | "pooling" | "compliance" | "competitive";
const TABS: { id: Tab; label: string }[] = [
  { id: "weekly", label: "Weekly report" }, { id: "cashflow", label: "Cashflow" }, { id: "positions", label: "Cash positions" }, { id: "forecast", label: "Forecast" }, { id: "stress", label: "Stress tests" },
  { id: "working", label: "Working capital" }, { id: "pooling", label: "Pooling & sweeps" }, { id: "compliance", label: "Compliance" }, { id: "competitive", label: "Competitive intelligence" },
];

function adjustmentForFailure(reason: string): string {
  const key = reason.toLowerCase().replace(/[_-]+/g, " ");
  if (/insufficient|funds|balance/.test(key)) return "Offer an alternative payment method and review retry timing; avoid repeated retries that cannot change the available balance.";
  if (/timeout|network|unavailable|gateway/.test(key)) return "Check provider uptime and response latency, then test a fallback route and idempotent retry handling.";
  if (/auth|3ds|verification|challenge/.test(key)) return "Review authentication handoff and challenge completion on mobile; reduce avoidable steps without weakening required security.";
  if (/expired|invalid|card/.test(key)) return "Check payment-detail validation and card-update flows; verify the processor's decline code before changing routing.";
  if (/declin|issuer|do not honor/.test(key)) return "Segment issuer declines by method and provider, then test a targeted retry or alternative method against a control group.";
  return "Break this reason down by provider, payment method, and retryability; verify the underlying processor code before changing checkout or routing.";
}

function CompetitiveIntelligence({ site }: { site: string | null }) {
  const report = useResource(() => api.financeSummary(30, site), ["finance"], [site]);
  const s = report.data;
  const successRate = s?.kpis.success_rate;
  const successDelta = s?.deltas.success_rate_pts;
  const grossDelta = s?.deltas.gross_revenue;
  const attempts = (method: FinanceSummary["methods"][number]) => method.succeeded + method.failed;
  const weakestMethod = s?.methods
    .filter((method) => attempts(method) >= 5 && method.success_rate !== null)
    .sort((a, b) => (a.success_rate ?? 100) - (b.success_rate ?? 100))[0];
  const methodGap = weakestMethod && successRate !== null && successRate !== undefined
    ? successRate - (weakestMethod.success_rate ?? successRate)
    : 0;
  const projectionDays = successRate !== null && successRate !== undefined && successRate < 95 && successDelta !== null && successDelta !== undefined && successDelta > 0 && s
    ? Math.ceil(((95 - successRate) / successDelta) * s.days)
    : null;
  return <Card title="Competitive intelligence" icon={<IconTrendUp />} sub="Payment performance, internal bottlenecks, and an evidence-limited outlook.">
    {report.error && <ErrorNote message={report.error} retry={report.reload} />}
    {!s ? <Skeleton rows={4} h={50} /> : <div className="ci-content">
      <Banner tone="info">No verified industry or competitor cohort is connected. This report uses only this account’s captured payments; connected sites are internal comparisons, not competitor data. Add a sourced, like-for-like benchmark before treating any result as a market ranking.</Banner>
      {s.simulated && <Banner tone="warn">Sample transactions are included. Treat these results as illustrative, not observed business performance.</Banner>}

      <section className="ci-section">
        <h3>Performance summary · {s.days} days</h3>
        <p>
          {s.kpis.payments_succeeded + s.kpis.payments_failed} completed payment attempts produced a success rate of <b>{pc(successRate)}</b>.
          {successDelta == null ? " There is not enough prior-period data for a trend." : ` That is ${Math.abs(successDelta)} percentage points ${successDelta > 0 ? "higher" : successDelta < 0 ? "lower" : "unchanged"} versus the previous ${s.days}-day period.`}
          {grossDelta == null ? " Revenue trend is unavailable." : ` Gross revenue is ${Math.abs(grossDelta)}% ${grossDelta > 0 ? "up" : grossDelta < 0 ? "down" : "unchanged"} versus the previous period.`}
        </p>
        <div className="ci-metrics">
          <div className="ci-metric"><span>Payment success</span><b>{pc(successRate)}</b><small>{num(s.kpis.payments_succeeded)} succeeded</small></div>
          <div className="ci-metric"><span>Failed payments</span><b>{num(s.kpis.payments_failed)}</b><small>{s.currency} {num(s.kpis.failed_value)} at risk</small></div>
          <div className="ci-metric"><span>Chargeback rate</span><b>{pc(s.kpis.chargeback_rate)}</b><small>{num(s.kpis.chargebacks)} chargebacks</small></div>
        </div>
      </section>

      <section className="ci-section">
        <h3>Observed bottlenecks</h3>
        {s.failure_reasons.length ? <ul className="ci-list">{s.failure_reasons.slice(0, 5).map((x) => <li key={x.reason}>
          <div><b>{titleCase(x.reason)}</b><small>{num(x.count)} failures{x.share === null ? "" : ` · ${pc(x.share)} of recorded failures`} · {s.currency} {num(x.value)}</small></div>
          <p>{adjustmentForFailure(x.reason)}</p>
        </li>)}</ul> : <p>No payment failures were recorded in this period, so there is no failure-reason bottleneck to diagnose.</p>}
        {weakestMethod && methodGap >= 3 && <Banner tone="warn">{titleCase(weakestMethod.method)} is {methodGap.toFixed(1)} points below the overall success rate across {attempts(weakestMethod)} attempts. Verify provider/issuer codes and test one routing or checkout change at a time.</Banner>}
        {s.sites.length > 1 && <div className="ci-internal-sites"><b>Internal site comparison</b><small>Same-account sites, same reporting window; this is not an external peer benchmark.</small>
          {s.sites.slice().sort((a, b) => (a.success_rate ?? 101) - (b.success_rate ?? 101)).map((row) => <div key={row.host}><span>{row.host}</span><b>{pc(row.success_rate)}</b><small>{num(row.failed)} failed · {s.currency} {num(row.failed_value)} at risk</small></div>)}
        </div>}
      </section>

      <section className="ci-outlook">
        <div><h3>Outlook: time to outperform competitors</h3><p>{successRate !== null && successRate !== undefined && successRate >= 95
          ? "The illustrative 95% payment-success goal is already reached. Competitor outperformance still cannot be verified without a peer baseline."
          : projectionDays !== null
            ? `At the same rate of improvement as the last ${s.days}-day period, reaching an illustrative 95% payment-success goal would take about ${projectionDays} days. This straight-line estimate is not a forecast of competitor performance.`
            : "Not estimable yet: the data has no verified competitor target and no positive recent success-rate trend to extrapolate. Connect a sourced peer cohort and collect several comparable periods for a meaningful timeline."}</p></div>
        <Badge tone={projectionDays !== null ? "blue" : "amber"}>{projectionDays !== null ? `~${projectionDays} days to internal goal` : "Competitor timeline unavailable"}</Badge>
      </section>
    </div>}
  </Card>;
}

function Trial({ access }: { access: PlanAccess | null }) {
  const now = useServerNow(1000);
  if (!access || access.source !== "trial" || !access.trial.ends_at) return null;
  const left = Math.max(0, Math.floor((Date.parse(access.trial.ends_at) - now) / 1000));
  return <div className="trial-bar" role="status"><IconTimer /><b>Free trial</b><span>Premium for {access.trial.website_id} ends in</span><code>{hms(left)}</code></div>;
}

export function FinancePage() {
  const [centsOpen, setCentsOpen] = useState(false);
  const { me, can } = useAuth();
  const toast = useToast();
  const scoped = !!me?.scope;
  const isAdmin = can("users:manage");
  const canControl = can("finance:control");
  const [tab, setTab] = useState<Tab>("cashflow");
  const [site, setSite] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const access = useResource(api.planAccess, ["finance"]);
  const active = access.data?.active ?? true; // until the answer arrives, ask the finance endpoints themselves
  const cap = useCapture(active);
  const suite = useResource(() => api.liquiditySuite(site), ["finance"], [site, active]);
  const premiumRequired = (!!access.data && !access.data.active) || !!(suite.error && /premium|trial/i.test(suite.error) && !suite.data);
  const s = suite.data;

  async function activate() {
    setBusy(true);
    try { await api.setPlan("premium"); toast.ok("Premium activated."); access.reload(); suite.reload(); } catch (e) { toast.err((e as Error).message); } finally { setBusy(false); }
  }
  async function act(a: "start" | "pause" | "restart" | "stop") {
    if (a === "start" || a === "restart" || a === "stop") unlockBell();
    try {
      await cap.act(a);
      if (a === "start" || a === "restart") ringCaptureBell("start");
      if (a === "stop") ringCaptureBell("stop");
      toast.ok({ start: "Capture started: syncing website data.", pause: "Capture paused.", restart: "Capture restarted: re-syncing.", stop: "Capture stopped." }[a]);
      if (a === "start" || a === "restart") window.setTimeout(suite.reload, 7000);
    } catch (e) { toast.err((e as Error).message); }
  }

  async function subscribe() {
    setBusy(true);
    try { await api.subscribePro(); toast.ok("Pro activated for this website. Access is back."); access.reload(); suite.reload(); } catch (e) { toast.err((e as Error).message); } finally { setBusy(false); }
  }

  if (premiumRequired) return <Upsell isAdmin={isAdmin} scoped={scoped} access={access.data} onActivate={activate} onSubscribe={subscribe} busy={busy} />;
  const st = cap.status;
  const showSync = !!st && (cap.syncing || st.state === "running");
  const centsPanel = <>
    <div className="fin-cents-launcher"><CentsChip open={centsOpen} onToggle={() => setCentsOpen((o) => !o)} /></div>
    <Analyst ready={!!s && (s.transactions ?? 0) > 0} open={centsOpen} onClose={() => setCentsOpen(false)} />
  </>;

  return (
    <div className="page fin-page">
      <PageHead eyebrow="" title="Finance liquidity Engine"
        lede="＄₱€￥₣"
        actions={<Trial access={access.data} />} />
      <PingBar status={st} />
      <div className="fin-top">
        <CaptureControls status={st} busy={cap.busy} canControl={canControl} error={cap.error} onAct={(a) => void act(a)} />
        {st ? showSync ? <SyncPanel status={st} active={cap.syncing} beforeLogs={centsPanel} /> : <Card title="Capture logs" icon={<IconTerminal />}>
          {centsPanel}
          <LogTerminal logs={st.logs} open />
        </Card> : null}
      </div>
      {suite.error && !s && <ErrorNote message={suite.error} retry={suite.reload} />}
      {s?.simulated && <Banner tone="info">This view includes flagged sample transactions. They are never produced by real sites.</Banner>}
      <div className="fin-layout">
        <div className="fin-main">
          <div className="fin-tabs" role="tablist" aria-label="Finance sections">
            {TABS.map((t) => <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? "on" : ""} onClick={() => setTab(t.id)}>{t.label}</button>)}
          </div>
          {tab === "weekly" ? <Weekly /> : tab === "cashflow" ? <Cashflow site={site} setSite={setSite} isAdmin={isAdmin} /> : !s ? <Skeleton rows={4} h={90} /> : (
            tab === "positions" ? <Positions s={s} /> : tab === "forecast" ? <Forecast s={s} /> : tab === "stress" ? <Stress s={s} /> : tab === "working" ? <Working s={s} /> :
              tab === "pooling" ? <Pooling s={s} canControl={canControl} scoped={scoped} reload={suite.reload} /> : tab === "compliance" ? <Compliance s={s} /> : <CompetitiveIntelligence site={site} />
          )}
        </div>
      </div>
    </div>
  );
}
