import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type Mode = "light" | "dark" | "neutral" | "lofi";
const KEY = "churnce.theme";

interface Ctx { mode: Mode; flip: () => void }
const ThemeCtx = createContext<Ctx>({ mode: "light", flip: () => undefined });

function initial(): Mode {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === "dark" || saved === "neutral" || saved === "lofi" || saved === "light" ? saved : "light";
  } catch { return "light"; }
}

/** The theme only changes when the person presses the toggle. The choice is remembered per browser. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>(initial);
  useEffect(() => {
    document.documentElement.dataset.theme = mode;
    const themeColor = mode === "lofi" ? "#4A1622" : mode === "neutral" ? "#0B0C0E" : mode === "dark" ? "#0B0C0E" : "#385144";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", themeColor);
    try { localStorage.setItem(KEY, mode); } catch { /* storage can be blocked */ }
  }, [mode]);
  const flip = useCallback(() => setMode((m) => (m === "light" ? "dark" : m === "dark" ? "neutral" : m === "neutral" ? "lofi" : "light")), []);
  const value = useMemo(() => ({ mode, flip }), [mode, flip]);
  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>;
}

export const useTheme = () => useContext(ThemeCtx);
