import { useEffect, useRef, useState } from "react";
import { api } from "../services/api";
import { useResource } from "../hooks/useLive";
import { usePoll } from "../hooks/usePoll";
import { useToast } from "../hooks/useToast";
import { useSiteView } from "../services/siteView";
import { Badge, Button, Card, Empty, ErrorNote, Led, Modal, Skeleton } from "./ui";
import { IconChart, IconGlobe, IconPause, IconPlay, IconStop, IconTrash, IconBroadcast, IconFlag } from "./icons";
import { ago, num, ROLE_LABEL } from "../services/format";
import type { AdminSite } from "../types";

type Act = "stop" | "resume" | "blacklist" | "clobber";
const STATUS_TONE = { active: "green", suspended: "amber", blacklisted: "red", clobbered: "red" } as const;
const PLAN_TONE = { free: "blue", ruby: "violet", gold: "amber" } as const;
const WORDS: Record<Act, { title: string; body: string; btn: string }> = {
  stop: { title: "Stop this website's activity?", body: "The extension stops sending, ingest is refused and website-ID logins are paused. You can resume it later.", btn: "Stop activity" },
  resume: { title: "Resume this website?", body: "Ingest and website-ID logins start working again.", btn: "Resume" },
  blacklist: { title: "Blacklist this website?", body: "It is stopped and its host can never enrol again. Existing data stays until you clobber it.", btn: "Blacklist" },
  clobber: { title: "Clobber this website?", body: "This permanently erases its captured events, sessions, finance rows and logins, and blocks the site. It cannot be undone.", btn: "Erase and block" },
};

/** Administrator table of every connected website: name, owner, plan, time left on the free plan, status, and the stop / blacklist / clobber controls. */
export function AdminSites() {
  const toast = useToast();
  const view = useSiteView();
  const r = useResource(api.adminSites, ["sites"]);
  usePoll(r.reload, 10000);
  const [confirm, setConfirm] = useState<{ s: AdminSite; act: Act } | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const d = r.data;
  const rows = (d?.sites ?? []).filter((s) => !q || `${s.name} ${s.host} ${s.owner_name}`.toLowerCase().includes(q.toLowerCase()));

  async function run() {
    if (!confirm) return;
    setBusy(true);
    try {
      await api.adminSiteAction(confirm.s.id, confirm.act);
      if (confirm.act !== "resume" && view.host === confirm.s.host) view.set(null);
      toast.ok(`${confirm.s.name || confirm.s.host}: ${confirm.act === "stop" ? "stopped" : confirm.act === "resume" ? "resumed" : confirm.act === "blacklist" ? "blacklisted" : "clobbered"}.`);
      setConfirm(null); r.reload();
    } catch (e) { toast.err((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <Card title="All connected websites" icon={<IconGlobe />} sub="Names, owners, plans and controls. Pick one to see the whole dashboard as that website, or show global metrics for all of them."
      actions={<div className="row" style={{ gap: 8 }}><input className="input" placeholder="Search websites" aria-label="Search websites" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 200 }} />
        <Button variant={view.host ? "neu" : "clay"} icon={<IconChart />} onClick={() => view.set(null)} aria-pressed={!view.host}>Global metrics</Button></div>}>
      {r.error && <ErrorNote message={r.error} retry={r.reload} />}
      {!d ? <Skeleton rows={3} h={44} /> : (
        <>
          <div className="admin-tiles">
            <div><b>{d.summary.total}</b><span>websites</span></div><div><b>{d.summary.online}</b><span>live now</span></div>
            <div><b>{num(d.summary.events)}</b><span>events captured</span></div>
            <div><b>{d.summary.by_plan.free ?? 0} / {d.summary.by_plan.ruby ?? 0} / {d.summary.by_plan.gold ?? 0}</b><span>Free / Ruby / Gold</span></div>
            <div><b>{d.summary.blocked}</b><span>stopped or blocked</span></div>
          </div>
          {rows.length === 0 ? <Empty icon={<IconGlobe />} title="No websites match">Websites appear here after the extension enrols them.</Empty> : (
            <div className="table-wrap"><table className="admin-table">
              <thead><tr><th>Website</th><th>Owner</th><th>Type</th><th>Roles</th><th>Plan</th><th>Time left</th><th>Status</th><th>Events</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{rows.map((s) => (
                <tr key={s.id} className={s.status !== "active" ? "blocked" : ""}>
                  <td><div className="row" style={{ gap: 8 }}><Led kind={s.online ? "on" : ""} pulse={s.online} label={s.online ? "online" : "offline"} /><div><b>{s.name || s.host}</b>{s.name && <div className="hint mono">{s.host}</div>}</div></div></td>
                  <td>{s.owner_name || <span className="hint">not set</span>}</td>
                  <td>{s.site_type_label}</td>
                  <td>{s.roles.length ? s.roles.map((x) => ROLE_LABEL[x]).join(", ") : <span className="hint">none</span>}</td>
                  <td><Badge tone={PLAN_TONE[s.plan]}>{s.plan[0].toUpperCase() + s.plan.slice(1)}</Badge>{!s.plan_active && <Badge tone="red">ended</Badge>}</td>
                  <td>{s.time_left ?? (s.plan_ends_at ? <span className="hint">until {new Date(s.plan_ends_at).toLocaleDateString()}</span> : "–")}</td>
                  <td><Badge tone={STATUS_TONE[s.status]}>{s.status}</Badge></td>
                  <td>{num(s.events)}<div className="hint">{s.last_seen ? ago(s.last_seen) : "never"}</div></td>
                  <td><div className="row" style={{ gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                    <Button variant={view.host === s.host ? "clay" : "neu"} className="btn-sm" icon={<IconChart />} disabled={s.status === "clobbered"} onClick={() => view.set(view.host === s.host ? null : s.host)}>{view.host === s.host ? "Viewing" : "View"}</Button>
                    {s.status === "suspended" ? <Button variant="neu" className="btn-sm" icon={<IconPlay />} onClick={() => setConfirm({ s, act: "resume" })}>Resume</Button>
                      : s.status === "active" ? <Button variant="neu" className="btn-sm" icon={<IconPause />} onClick={() => setConfirm({ s, act: "stop" })}>Stop</Button> : null}
                    {s.status !== "blacklisted" && s.status !== "clobbered" && <Button variant="neu" className="btn-sm" icon={<IconFlag />} onClick={() => setConfirm({ s, act: "blacklist" })}>Blacklist</Button>}
                    {s.status !== "clobbered" && <Button variant="clay-rose" className="btn-sm" icon={<IconTrash />} onClick={() => setConfirm({ s, act: "clobber" })}>Clobber</Button>}
                  </div></td>
                </tr>))}</tbody>
            </table></div>
          )}
        </>
      )}
      {confirm && <Modal title={WORDS[confirm.act].title} onClose={() => setConfirm(null)}>
        <div className="stack">
          <p><b>{confirm.s.name || confirm.s.host}</b> ({confirm.s.host}). {WORDS[confirm.act].body}</p>
          <div className="row" style={{ justifyContent: "flex-end", gap: 10 }}><Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
            <Button variant={confirm.act === "resume" ? "brutal-go" : "brutal-stop"} icon={confirm.act === "resume" ? <IconPlay /> : <IconStop />} busy={busy} onClick={() => void run()}>{WORDS[confirm.act].btn}</Button></div>
        </div>
      </Modal>}
    </Card>
  );
}

/** Is the extension alive? Active when a heartbeat arrived in the last 75 s. The ping button asks the extension to answer and measures the round trip. */
export function ExtensionLive({ siteId }: { siteId?: string }) {
  const r = useResource(api.extensionStatus, ["sites"]);
  usePoll(r.reload, 5000);
  const toast = useToast();
  const [out, setOut] = useState<string>("");
  const [pinging, setPinging] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);
  const d = r.data;
  const target = siteId ?? d?.sites.find((s) => s.active)?.id ?? d?.sites[0]?.id;

  async function ping() {
    if (!target) return;
    setPinging(true); setOut("Waiting for the extension…");
    try {
      const { ping_id } = await api.pingExtension(target);
      const t0 = Date.now();
      timer.current = setInterval(async () => {
        try {
          const p = await api.pingResult(ping_id);
          if (p.answered) { if (timer.current) clearInterval(timer.current); setOut(`Reply in ${p.rtt_ms} ms`); setPinging(false); }
          else if (p.timed_out || Date.now() - t0 > 65000) { if (timer.current) clearInterval(timer.current); setOut("No reply. The extension may be closed or offline."); setPinging(false); }
        } catch (e) { if (timer.current) clearInterval(timer.current); setOut((e as Error).message); setPinging(false); }
      }, 1000);
    } catch (e) { toast.err((e as Error).message); setPinging(false); setOut(""); }
  }
  return (
    <div className="ext-live" role="status" aria-live="polite">
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        <Led kind={d?.active ? "on" : "bad"} pulse={!!d?.active} label={d?.active ? "extension active" : "extension inactive"} />
        <b>{!d ? "Checking the extension…" : d.active ? `Extension active${d.total > 1 ? ` on ${d.active_count} of ${d.total} websites` : ""}` : d.total ? "Extension inactive" : "No extension connected yet"}</b>
        <span className="hint">{d?.active ? "A heartbeat arrived in the last 75 seconds." : "No heartbeat in the last 75 seconds."}</span>
        <span style={{ flex: 1 }} />
        <Button variant="neu" icon={<IconBroadcast />} busy={pinging} disabled={!target} onClick={() => void ping()}>Send ping</Button>
        {out && <span className="mono hint">{out}</span>}
      </div>
    </div>
  );
}
