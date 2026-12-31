import { useEffect, useState } from "react";
import { useLiveMessages } from "../hooks/useLive";
import { api } from "../services/api";
import { useAuth } from "../hooks/useAuth";
import { useEntitlements } from "../hooks/useEntitlements";
import { useToast } from "../hooks/useToast";
import { Badge, Banner, Button, Card, Modal, PageHead, Skeleton } from "../components/ui";
import { IconCheck, IconSpark, IconStar, IconPlay } from "../components/icons";
import { useTick } from "../hooks/useTick";
import type { PlanDef, PlanEditor, PlanOption } from "../types";

const PERIOD: Record<string, string> = { trial: "Free trial", month: "Monthly", half: "6 months", year: "12 months" };
const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;
function clockLeft(sec: number): string {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60), x = sec % 60;
  return `${d ? `${d}d ` : ""}${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}`;
}
function left(sec: number | null): string {
  if (sec === null) return "";
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600);
  return d ? `${d} day${d === 1 ? "" : "s"} ${h} h left` : `${h} h ${Math.floor((sec % 3600) / 60)} min left`;
}

/** Administrator-only: edits the price table once; the backend stores it globally and every website's catalogue changes at once. */
function PlanPriceEditor({ onSaved }: { onSaved: () => void }) {
  const toast = useToast();
  const [ed, setEd] = useState<PlanEditor | null>(null);
  const [draft, setDraft] = useState<Record<string, Record<string, number>>>({});
  const [list, setList] = useState<Record<string, number>>({});
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const load = () => api.planEditor().then((r) => { setEd(r); setDraft(r.editable.prices); setList(r.editable.list_monthly); setDays(r.free_days); }).catch((e: Error) => toast.err(e.message));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ed) return <Card title="Edit price plans" sub="Administrator"><Skeleton rows={2} h={48} /></Card>;
  const set = (pid: string, period: string, v: number) => setDraft((d) => ({ ...d, [pid]: { ...d[pid], [period]: v } }));
  async function save() {
    setBusy(true);
    try { const r = await api.savePlans({ prices: draft, list_monthly: list, free_days: days }); setEd(r); toast.ok("Prices saved. Every website now sees them."); onSaved(); window.dispatchEvent(new CustomEvent("churnce:plan")); }
    catch (e) { toast.err((e as Error).message); } finally { setBusy(false); }
  }
  const PER: Record<string, string> = { month: "1 month", half: "6 months", year: "12 months" };
  return (
    <Card title="Edit price plans" sub="Administrator · KES · applies to every website at once">
      <div className="plan-editor">
        {Object.keys(draft).filter((pid) => pid !== "free").map((pid) => (
          <fieldset key={pid} className="pe-group"><legend>{pid === "ruby" ? "Ruby" : "Gold"}</legend>
            {Object.keys(draft[pid]).map((period) => (
              <label key={period} className="pe-field"><span>{PER[period] ?? period}</span>
                <input className="input mono" type="number" min={1} value={draft[pid][period]} onChange={(e) => set(pid, period, Number(e.target.value))} /></label>
            ))}
            <label className="pe-field"><span>Monthly list price</span>
              <input className="input mono" type="number" min={1} value={list[pid] ?? 0} onChange={(e) => setList((l) => ({ ...l, [pid]: Number(e.target.value) }))} /></label>
          </fieldset>
        ))}
        <fieldset className="pe-group"><legend>Free trial</legend>
          <label className="pe-field"><span>Trial length (days)</span><input className="input mono" type="number" min={1} max={365} value={days} onChange={(e) => setDays(Number(e.target.value))} /></label>
        </fieldset>
      </div>
      <div className="row" style={{ justifyContent: "flex-end", gap: 10, marginTop: 12 }}>
        <Button variant="ghost" onClick={() => void load()}>Reset</Button>
        <Button variant="clay" busy={busy} onClick={() => void save()}>Save prices</Button>
      </div>
    </Card>
  );
}

/** Plans. Opened from the menu: Free for 30 days, Ruby, and Gold. Payment is not connected, so a subscription records the plan and its end date. */
export function ProPage() {
  const { me } = useAuth();
  const { ent, reload } = useEntitlements();
  const toast = useToast();
  const [pick, setPick] = useState<{ plan: PlanDef; opt: PlanOption } | null>(null);
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  useLiveMessages((m) => { if (m.type === "plans_updated") reload(); });
  useTick(1000);
  if (!ent) return <div className="page"><Skeleton rows={3} h={160} /></div>;
  const canBuy = ent.scope === "site" && (me?.user.role === "website_owner" || me?.user.role === "administrator");
  const current = ent.plan;
  const admin = !!me && !me.scope && me.permissions.includes("*");
  async function startTrial() {
    setStarting(true);
    try { const r = await api.startTrial(); toast.ok(r.note || "Free trial started. Pro sections are open."); reload(); window.dispatchEvent(new CustomEvent("churnce:plan")); }
    catch (e) { toast.err((e as Error).message); } finally { setStarting(false); }
  }
  const trialSec = ent.trial === "running" && ent.ends_at ? Math.max(0, Math.floor((new Date(ent.ends_at).getTime() - Date.now()) / 1000)) : null;
  async function buy() {
    if (!pick || pick.plan.id === "free") return;
    setBusy(true);
    try {
      const r = await api.subscribePlan(pick.plan.id, pick.opt.period as "month" | "half" | "year");
      toast.ok(`${pick.plan.name} recorded. ${r.note}`);
      setPick(null); reload(); window.dispatchEvent(new CustomEvent("churnce:plan"));
    } catch (e) { toast.err((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <div className="page">
      <PageHead eyebrow="Pro features" title="Plans" lede="Every website starts with 30 free days. Ruby adds the codebase analyser and the finance and liquidity suite. Gold also opens Competitive Intelligence and Forecast." />
      {ent.scope === "site" && <Banner tone="info" icon={<IconStar />}>
        Your website is on <b>{current === "free" ? "Free" : current[0].toUpperCase() + current.slice(1)}</b>
        {ent.trial === "running" ? ` · free trial running` : ent.active ? ` · ${left(ent.seconds_left)}` : " · this plan has ended"}. {!canBuy && "Only the Website Owner can change the plan."}
      </Banner>}
      {ent.scope === "site" && ent.trial === "available" && (
        <div className="trial-card" role="region" aria-label="Free trial">
          <div><div className="eyebrow">Free trial</div><h3>Open the Pro sections for {ent.free_days ?? 30} days</h3><p className="hint">Finance and liquidity and the codebase analyser unlock when you start. The countdown begins when you press the button, not before.</p></div>
          <Button variant="clay" icon={<IconPlay />} busy={starting} onClick={() => void startTrial()}>Start free trial</Button>
        </div>
      )}
      {ent.scope === "site" && ent.trial === "running" && trialSec !== null && (
        <div className="trial-card running" role="timer" aria-label="Free trial countdown"><div><div className="eyebrow">Free trial running</div><h3 className="mono">{clockLeft(trialSec)}</h3><p className="hint">Pro sections stay open until the countdown ends.</p></div></div>
      )}
      {ent.scope === "site" && ent.trial === "ended" && current === "free" && <Banner tone="info">Your free trial has ended. Choose Ruby or Gold below to reopen the Pro sections.</Banner>}
      {ent.scope === "organisation" && <Banner tone="info">Plans belong to a website. Choose a website to view, or sign in with a website ID, to subscribe.</Banner>}
      {admin && <PlanPriceEditor onSaved={reload} />}
      <div className="plan-grid">
        {ent.plans.map((p) => (
          <section key={p.id} className={`plan-card ${p.id} ${current === p.id && ent.active ? "current" : ""}`} aria-label={`${p.name} plan`}>
            <header><h3>{p.name}</h3>{current === p.id && ent.active ? <Badge tone="green" icon={<IconCheck />}>Current</Badge> : p.id === "gold" ? <Badge tone="amber" icon={<IconSpark />}>Best value</Badge> : null}</header>
            <p className="hint">{p.tagline}</p>
            <ul className="plan-feats">{p.features.map((f) => <li key={f}><IconCheck />{f}</li>)}</ul>
            <div className="plan-opts">
              {p.options.map((o) => (
                <div key={o.period} className="plan-opt">
                  <div><b>{PERIOD[o.period]}</b>{o.discount_pct > 0 && <span className="save">Save {o.discount_pct}%</span>}<small>{o.months ? `≈ ${kes(o.per_month_kes)} / month` : "no card needed"}</small></div>
                  <div className="plan-price"><strong>{o.price_kes === 0 ? "Free" : kes(o.price_kes)}</strong>{o.list_price_kes && o.discount_pct > 0 && <s>{kes(o.list_price_kes)}</s>}</div>
                  {p.id !== "free" && <Button variant="clay" disabled={!canBuy} onClick={() => setPick({ plan: p, opt: o })}>Choose</Button>}
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
      <p className="hint">Discounts compare each period with paying the plan's monthly list price every month. Payment is not connected yet: choosing a plan records it and its end date without charging.</p>
      {pick && <Modal title={`${pick.plan.name} · ${PERIOD[pick.opt.period]}`} onClose={() => setPick(null)}>
        <div className="stack">
          <p>You are choosing <b>{pick.plan.name}</b> for <b>{PERIOD[pick.opt.period].toLowerCase()}</b> at <b>{kes(pick.opt.price_kes)}</b>{pick.opt.discount_pct ? ` (${pick.opt.discount_pct}% off the monthly price)` : ""}. If your plan is still running, this time is added to the end.</p>
          <div className="row" style={{ justifyContent: "flex-end", gap: 10 }}><Button variant="ghost" onClick={() => setPick(null)}>Cancel</Button><Button variant="clay" busy={busy} onClick={() => void buy()}>Confirm</Button></div>
        </div>
      </Modal>}
      <Card title="What each plan opens" sub="Pages and tabs">
        <table className="doc-table"><thead><tr><th>Feature</th><th>Free</th><th>Ruby</th><th>Gold</th></tr></thead><tbody>
          <tr><td>Overview, events, chunk lab, emails, actions</td><td>✓</td><td>✓</td><td>✓</td></tr>
          <tr><td>Codebase analyser</td><td>–</td><td>✓</td><td>✓</td></tr>
          <tr><td>Finance and liquidity (all tabs except the two below)</td><td>–</td><td>✓</td><td>✓</td></tr>
          <tr><td>Competitive Intelligence</td><td>–</td><td>–</td><td>✓</td></tr>
          <tr><td>Forecast</td><td>–</td><td>–</td><td>✓</td></tr>
        </tbody></table>
      </Card>
    </div>
  );
}
