import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../services/api";
import { useLiveMessages } from "./useLive";
import type { SystemState } from "../types";

interface SysCtx { killed: boolean; since: string | null; by: string | null; lighting: boolean; refresh: () => void }
const Ctx = createContext<SysCtx>({ killed: false, since: null, by: null, lighting: false, refresh: () => undefined });

/** Follows the platform kill switch. It polls the public state endpoint (it works on the login page too) and reacts instantly to the live
 *  `system_state` push. When the system comes back the page lights up and then reloads, so every view starts from a clean state. */
export function SystemProvider({ children }: { children: ReactNode }) {
  const [st, setSt] = useState<SystemState>({ killed: false, since: null, by: null });
  const [lighting, setLighting] = useState(false);
  const was = useRef(false);
  const apply = useCallback((s: SystemState) => {
    setSt(s);
    if (was.current && !s.killed) { setLighting(true); window.setTimeout(() => location.reload(), 1200); }
    was.current = s.killed;
  }, []);
  const refresh = useCallback(() => { api.systemState().then(apply).catch(() => undefined); }, [apply]);
  useEffect(() => { refresh(); const id = setInterval(refresh, 4000); window.addEventListener("churnce:halt", refresh); return () => { clearInterval(id); window.removeEventListener("churnce:halt", refresh); }; }, [refresh]);
  useLiveMessages((m) => { if (m.type === "system_state") refresh(); });
  const value = useMemo(() => ({ killed: st.killed, since: st.since, by: st.by, lighting, refresh }), [st, lighting, refresh]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useSystem = () => useContext(Ctx);
