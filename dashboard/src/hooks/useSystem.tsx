import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../services/api";
import { useLiveMessages } from "./useLive";
import { useAuth } from "./useAuth";
import type { MyHalt, SystemState } from "../types";

const NO_HALT: MyHalt = { dashboard: false, extension: false, since: null, host: null, can_stop_extension: false };
interface SysCtx {
  killed: boolean; since: string | null; by: string | null; lighting: boolean; refresh: () => void;
  /** The pause the signed-in person chose with the power button: their dashboard, their website's extension, or both. */
  mine: MyHalt; pause: (dashboard: boolean, extension: boolean) => Promise<void>; resume: () => Promise<void>;
}
const Ctx = createContext<SysCtx>({ killed: false, since: null, by: null, lighting: false, refresh: () => undefined, mine: NO_HALT, pause: async () => undefined, resume: async () => undefined });

/** Follows the platform kill switch. It polls the public state endpoint (it works on the login page too) and reacts instantly to the live
 *  `system_state` push. When the system comes back the page lights up and then reloads, so every view starts from a clean state. */
export function SystemProvider({ children }: { children: ReactNode }) {
  const [st, setSt] = useState<SystemState>({ killed: false, since: null, by: null });
  const [lighting, setLighting] = useState(false);
  const was = useRef(false);
  const { me } = useAuth();
  const [mine, setMine] = useState<MyHalt>(NO_HALT);
  const wasMine = useRef(false);
  const apply = useCallback((s: SystemState) => {
    setSt(s);
    if (was.current && !s.killed) { setLighting(true); window.setTimeout(() => location.reload(), 1200); }
    was.current = s.killed;
  }, []);
  const refresh = useCallback(() => {
    api.systemState().then(apply).catch(() => undefined);
    if (me) api.myHalt().then((h) => {
      setMine(h);
      if (wasMine.current && !h.dashboard) { setLighting(true); window.setTimeout(() => location.reload(), 1200); } // resumed from another tab: light up and reload
      wasMine.current = h.dashboard;
    }).catch(() => undefined);
  }, [apply, me]);
  const pause = useCallback(async (dashboard: boolean, extension: boolean) => { const h = await api.haltMe(dashboard, extension); wasMine.current = h.dashboard; setMine(h); }, []);
  const resume = useCallback(async () => { await api.resumeMe(); setMine(NO_HALT); if (wasMine.current) { setLighting(true); window.setTimeout(() => location.reload(), 1200); } wasMine.current = false; }, []);
  useEffect(() => { refresh(); const id = setInterval(refresh, 5000); window.addEventListener("churnce:halt", refresh); return () => { clearInterval(id); window.removeEventListener("churnce:halt", refresh); }; }, [refresh]);
  useLiveMessages((m) => { if (m.type === "system_state") refresh(); });
  const value = useMemo(() => ({ killed: st.killed, since: st.since, by: st.by, lighting, refresh, mine, pause, resume }), [st, lighting, refresh, mine, pause, resume]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useSystem = () => useContext(Ctx);
