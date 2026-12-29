import { useState } from "react";
import { useAuth } from "../hooks/useAuth";
import { useSystem } from "../hooks/useSystem";
import { useToast } from "../hooks/useToast";
import { api } from "../services/api";
import { Button, Modal } from "./ui";
import { IconStop, IconPlay, IconWarn } from "./icons";
import { ago } from "../services/format";

/** Shown over a dimmed dashboard while the kill switch is on. The administrator can restore from here; everybody else can only sign out. */
export function HaltVeil() {
  const { killed, since, by, lighting, refresh } = useSystem();
  const { me, logout } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!killed && !lighting) return null;
  const admin = !!me && !me.scope && me.permissions.includes("*");
  async function restore() {
    setBusy(true);
    try { await api.restoreSystem(); refresh(); } catch (e) { toast.err((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <div className={`halt-veil ${lighting ? "lighting" : ""}`} role="alertdialog" aria-live="assertive" aria-label="System halted">
      <div className="halt-card">
        <IconWarn />
        <div className="eyebrow">{lighting ? "Restoring" : "Kill switch engaged"}</div>
        <h2>{lighting ? "System restored. Reloading…" : "All activity is stopped"}</h2>
        {!lighting && <p>Dashboard pages, data collection and every connected extension are paused{since ? ` since ${ago(since)}` : ""}{by ? ` by ${by}` : ""}. This page lights up and reloads when an administrator restores the system.</p>}
        {!lighting && <div className="row" style={{ justifyContent: "center", gap: 10 }}>
          {admin && <Button variant="brutal-go" icon={<IconPlay />} busy={busy} onClick={() => void restore()}>Restore system</Button>}
          <Button variant="ghost" onClick={logout}>Sign out</Button>
        </div>}
      </div>
    </div>
  );
}

/** Administrator-only control in the top bar. Engaging it asks for confirmation because it stops every site at once. */
export function KillSwitchButton() {
  const { me } = useAuth();
  const { killed, refresh } = useSystem();
  const toast = useToast();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!me || me.scope || !me.permissions.includes("*")) return null;
  async function engage() {
    setBusy(true);
    try { await api.killSystem(); setAsk(false); refresh(); } catch (e) { toast.err((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <>
      <button type="button" className={`kill-btn ${killed ? "on" : ""}`} onClick={() => setAsk(true)} disabled={killed} title="Stop all dashboard pages and extension activity" aria-label="Kill switch">
        <IconStop /><span>{killed ? "Halted" : "Kill switch"}</span>
      </button>
      {ask && <Modal title="Stop everything?" onClose={() => setAsk(false)}>
        <div className="stack">
          <p>This halts every dashboard page and all extension activity for every website. The dashboard is dimmed until you restore it, and then the whole system lights up and reloads.</p>
          <div className="row" style={{ justifyContent: "flex-end", gap: 10 }}>
            <Button variant="ghost" onClick={() => setAsk(false)}>Cancel</Button>
            <Button variant="brutal-stop" icon={<IconStop />} busy={busy} onClick={() => void engage()}>Engage kill switch</Button>
          </div>
        </div>
      </Modal>}
    </>
  );
}
