import { useEffect, useRef, useState } from "react";
import { useAuth } from "../hooks/useAuth";
import { useSystem } from "../hooks/useSystem";
import { useToast } from "../hooks/useToast";
import { api } from "../services/api";
import { Button, Modal } from "./ui";
import { IconPower, IconPlay, IconStop } from "./icons";

/** While the person's own pause (or the legacy global switch) is on, every part of the dashboard is greyed and frozen except the power button.
 *  There is no blocking pop-up: pressing anywhere on the frozen screen shows an arrow that points at the switch, which is the only way back. */
export function HaltVeil() {
  const { me } = useAuth();
  const { killed, mine, lighting } = useSystem();
  const isAdmin = !!me && !me.scope && me.permissions.includes("*");
  const frozen = (killed && !isAdmin) || mine.dashboard;
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!frozen) { setPos(null); return; }
    const inSwitch = (t: EventTarget | null) => t instanceof Element && !!t.closest(".power-btn, .halt-dialog, .modal-back");
    const block = (e: Event) => {
      if (inSwitch(e.target)) return;
      if (e.type === "keydown") { const k = (e as KeyboardEvent).key; if (k !== "Enter" && k !== " ") return; }
      e.preventDefault(); e.stopPropagation();
      if (e.type === "click" || e.type === "keydown") {
        const b = document.querySelector<HTMLElement>(".power-btn")?.getBoundingClientRect();
        if (b) setPos({ x: b.left + b.width / 2, y: b.top + b.height / 2 });
        window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setPos(null), 3200);
      }
    };
    const evs = ["click", "dblclick", "mousedown", "pointerdown", "touchstart", "keydown", "submit", "contextmenu"];
    evs.forEach((n) => document.addEventListener(n, block, true));
    return () => { evs.forEach((n) => document.removeEventListener(n, block, true)); window.clearTimeout(timer.current); };
  }, [frozen]);

  if (!frozen && !lighting) return null;
  return (
    <>
      {frozen && <div className="freeze-sheet" aria-hidden="true" />}
      {frozen && pos && (
        <div className="freeze-hint" role="status" style={{ left: Math.max(12, Math.min(pos.x, window.innerWidth - 12)), top: pos.y + 26 }}>
          <svg className="freeze-arrow" viewBox="0 0 48 64" aria-hidden="true"><path d="M24 62V10M8 26 24 8l16 18" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span>Paused. Use this switch to resume.</span>
        </div>
      )}
      {lighting && <div className="freeze-lighting" aria-hidden="true" />}
    </>
  );
}

type Scope = "dashboard" | "extension" | "both";

/** One power icon, styled like the light/dark toggle. It opens a choice: stop this dashboard, this website's extension, or both. It only affects the signed-in person. */
export function KillSwitchButton() {
  const { me } = useAuth();
  const { mine, pause, resume, killed, refresh } = useSystem();
  const toast = useToast();
  const [ask, setAsk] = useState(false);
  const [scope, setScope] = useState<Scope>("dashboard");
  const [busy, setBusy] = useState(false);
  if (!me) return null;
  const canExt = mine.can_stop_extension;
  const on = mine.dashboard || mine.extension || killed;
  const admin = !me.scope && me.permissions.includes("*");
  async function engage() {
    setBusy(true);
    try { await pause(scope !== "extension", scope !== "dashboard"); setAsk(false); toast.ok(scope === "both" ? "Dashboard and extension paused" : scope === "dashboard" ? "Dashboard paused" : "Extension paused"); }
    catch (e) { toast.err((e as Error).message); } finally { setBusy(false); }
  }
  async function back() { setBusy(true); try { if (!mine.dashboard && !mine.extension && killed) { await api.restoreSystem(); refresh(); } else await resume(); setAsk(false); toast.ok("Resumed"); } catch (e) { toast.err((e as Error).message); } finally { setBusy(false); } }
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
        <div className="stack halt-dialog">
          {on ? (
            <>
              <p>{killed && !mine.dashboard ? "An administrator paused the whole system. " : ""}{mine.dashboard ? "Your dashboard is paused. " : ""}{mine.extension ? `The extension of ${mine.host} is paused. ` : ""}Only your own activity is affected.</p>
              <div className="row" style={{ justifyContent: "flex-end", gap: 10 }}><Button variant="ghost" onClick={() => setAsk(false)}>Close</Button>{(mine.dashboard || mine.extension || admin) ? <Button variant="brutal-go" icon={<IconPlay />} busy={busy} onClick={() => void back()}>Resume</Button> : null}</div>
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
