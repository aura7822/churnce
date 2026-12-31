import { useCallback, useEffect, useState } from "react";

/** A page's tab kept in the address (`#/finance/forecast`), so the navigation menu can open a tab directly and a refresh keeps it. */
export function useSubTab<T extends string>(page: string, valid: readonly T[], fallback: T): [T, (t: T) => void] {
  const read = useCallback((): T => {
    const [base, sub] = location.hash.replace(/^#\/?/, "").split("?")[0].split("/");
    return base === page && (valid as readonly string[]).includes(sub) ? (sub as T) : fallback;
  }, [page, valid, fallback]);
  const [tab, setTab] = useState<T>(read);
  useEffect(() => { const on = () => setTab(read()); window.addEventListener("hashchange", on); return () => window.removeEventListener("hashchange", on); }, [read]);
  const set = useCallback((t: T) => { setTab(t); history.replaceState(null, "", `#/${page}/${t}`); window.dispatchEvent(new HashChangeEvent("hashchange")); }, [page]);
  return [tab, set];
}
