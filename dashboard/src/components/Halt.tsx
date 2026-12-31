import { useState } from "react";
import { useAuth } from "../hooks/useAuth";
import { useSystem } from "../hooks/useSystem";
import { useToast } from "../hooks/useToast";
import { api } from "../services/api";
import { Button, Modal } from "./ui";
import { IconPower, IconPlay, IconWarn, IconStop } from "./icons";
import { ago } from "../services/format";

/** Dims the dashboard while the signed-in person's own pause is on (or the legacy global switch). Only that person is affected. */
export function HaltVeil() {
  const { killed, since, by, lighting, refresh, mine, resume } = useSystem();
  const { me, logout } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const own = mine.dashboard;
  if (!killed && !own && !lighting) return null;
  const admin = !!me && !me.scope && me.permissions.includes("*");
  async function restore() {
    setBusy(true);
    try { if (own) await resume(); else await api.restoreSystem(); refresh(); } catch (e) { toast.err((e as Error).message); } finally { setBusy(false); }
  }
  const canRestore = own || admin;
  return (
    <div className={`halt-veil ${lighting ? "lighting" : ""}`} role="alertdialog" aria-live="assertive" aria-label="Dashboard paused">
      <div className="halt-card">
        <IconWarn />
        <div className="eyebrow">{lighting ? "Resuming" : own ? "Your dashboard is paused" : "Kill switch engaged"}</div>
        <h2>{lighting ? "Resumed. Reloading…" : own ? "Dashboard activity is stopped for you" : "All activity is stopped"}</h2>
        {!lighting && <p>{own
          ? <>You paused your own dashboard{mine.since ? ` ${ago(mine.since)}` : ""}{mine.extension ? ", and the extension of your website is paused too" : ""}. Nobody else is affected. Press Resume to continue.</>
          : <>Dashboard pages and data collection are paused{since ? ` since ${ago(since)}` : ""}{by ? ` by ${by}` : ""}.</>}</p>}
        {!lighting && <div className="row" style={{ justifyContent: "center", gap: 10 }}>
          {canRestore && <Button variant="brutal-go" icon={<IconPlay />} busy={busy} onClick={() => void restore()}>Resume</Button>}
          <Button variant="ghost" onClick={logout}>Sign out</Button>
        </div>}
      </div>
    </div>
  );
}

type Scope = "dashboard" | "extension" | "both";

/** One power icon, styled like the light/dark toggle. It opens a choice: stop this dashboard, this website's extension, or both. It only affects the signed-in person. */
export function KillSwitchButton() {
  const { me } = useAuth();
  const { mine, pause, resume } = useSystem();
  const toast = useToast();
  const [ask, setAsk] = useState(false);
  const [scope, setScope] = useState<Scope>("dashboard");
  const [busy, setBusy] = useState(false);
  if (!me) return null;
  const canExt = mine.can_stop_extension;
  const on = mine.dashboard || mine.extension;
  async function engage() {
    setBusy(true);
    try { await pause(scope !== "extension", scope !== "dashboard"); setAsk(false); toast.ok(scope === "both" ? "Dashboard and extension paused" : scope === "dashboard" ? "Dashboard paused" : "Extension paused"); }
    catch (e) { toast.err((e as Error).message); } finally { setBusy(false); }
  }
  async function back() { setBusy(true); try { await resume(); setAsk(false); toast.ok("Resumed"); } catch (e) { toast.err((e as Error).message); } finally { setBusy(false); } }
  const opts: { id: Scope; title: string; text: string; off?: boolean }[] = [
    { id: "dashboard", title: "Dashboard only", text: "Stops your dashboard pages. Your extension keeps collecting." },
    { id: "extension", title: "Extension only", text: canExt ? `Stops data collection for ${mine.host}. Your dashboard stays open.` : "Choose a website first: an extension belongs to one website.", off: !canExt },
    { id: "both", title: "Both", text: "Stops your dashboard and the extension of your website.", off: !canExt },
  ];
  return (
    <>
      <button type="button" className={`theme-btn power-btn ${on ? "on" : ""}`} onClick={() => { setScope(canExt ? "both" : "dashboard"); setAsk(true); }} title={on ? "Paused: open to resume" : "Pause (kill switch)"} aria-label="Kill switch" aria-pressed={on}>
        <IconPower />
      </button>
      {ask && <Modal title={on ? "Paused" : "What should stop?"} onClose={() => setAsk(false)}>
        <div className="stack">
          {on ? (
            <>
              <p>{mine.dashboard ? "Your dashboard is paused. " : ""}{mine.extension ? `The extension of ${mine.host} is paused. ` : ""}Only your own activity is affected.</p>
              <div className="row" style={{ justifyContent: "flex-end", gap: 10 }}><Button variant="ghost" onClick={() => setAsk(false)}>Close</Button><Button variant="brutal-go" icon={<IconPlay />} busy={busy} onClick={() => void back()}>Resume</Button></div>
            </>
          ) : (
            <>
              <p className="hint">This only stops activity for you. Nobody else on the system is affected.</p>
              <div className="halt-opts" role="radiogroup" aria-label="What to stop">
                {opts.map((o) => (
                  <button key={o.id} type="button" role="radio" aria-checked={scope === o.id} disabled={o.off} className={`halt-opt ${scope === o.id ? "on" : ""}`} onClick={() => setScope(o.id)}>
                    <b>{o.title}</b><span>{o.text}</span>
                  </button>
                ))}
              </div>
              <div className="row" style={{ justifyContent: "flex-end", gap: 10 }}>
                <Button variant="ghost" onClick={() => setAsk(false)}>Cancel</Button>
                <Button variant="brutal-stop" icon={<IconStop />} busy={busy} onClick={() => void engage()}>Pause</Button>
              </div>
            </>
          )}
        </div>
      </Modal>}
    </>
  );
}
