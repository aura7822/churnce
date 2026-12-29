import { useCallback, useEffect, useState } from "react";
import { api } from "../services/api";
import { useAuth } from "./useAuth";
import type { Entitlements, FeatureKey } from "../types";

/** What the signed-in session may open, from the backend (the backend enforces it too; this only decides what to show). Re-read after a subscription. */
export function useEntitlements() {
  const { me } = useAuth();
  const [ent, setEnt] = useState<Entitlements | null>(null);
  const load = useCallback(() => { if (me) api.entitlements().then(setEnt).catch(() => undefined); }, [me]);
  useEffect(() => { load(); const id = setInterval(load, 60000); window.addEventListener("churnce:plan", load); return () => { clearInterval(id); window.removeEventListener("churnce:plan", load); }; }, [load]);
  return { ent, reload: load, has: (f: FeatureKey) => (ent ? ent.features[f] : true) }; // until it loads nothing is hidden; the API still refuses what is not allowed
}
