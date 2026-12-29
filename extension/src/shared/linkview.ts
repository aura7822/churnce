import type { Link } from "../background/index";
export type { Link };
const NONE: Link = { connected: false, killed: false, suspended: false, rtt_ms: null, last_beat: null, error: null };
export async function readLink(): Promise<Link> { return { ...NONE, ...(((await chrome.storage.local.get("link")).link) as Partial<Link> | undefined) }; }
/** Plain-language state for every status light in the extension. Fresh means a heartbeat landed in the last 75 s (the dashboard's own rule). */
export function describeLink(l: Link, now = Date.now()): { tone: "on" | "bad" | ""; text: string; detail: string } {
  const age = l.last_beat ? (now - Date.parse(l.last_beat)) / 1000 : Infinity;
  const detail = l.last_beat ? `Last contact ${age < 5 ? "just now" : age < 90 ? `${Math.round(age)} s ago` : new Date(l.last_beat).toLocaleTimeString()}` : "No contact yet";
  if (l.killed) return { tone: "bad", text: "Paused by administrator", detail: "All activity is stopped until the dashboard is restored." };
  if (l.suspended) return { tone: "bad", text: "Website stopped", detail: "An administrator stopped this website's activity." };
  if (l.connected && age <= 75) return { tone: "on", text: "Connected to dashboard", detail };
  if (l.error) return { tone: "bad", text: "Not connected", detail: l.error };
  return { tone: "", text: l.last_beat ? "Connection idle" : "Not connected yet", detail };
}
export function paintLink(l: Link, ids: { led: string; text: string; rtt?: string; detail?: string }): void {
  const d = describeLink(l);
  const g = (id: string) => document.getElementById(id);
  const led = g(ids.led); if (led) led.className = `led ${d.tone}`;
  const t = g(ids.text); if (t) t.textContent = d.text;
  const r = ids.rtt && g(ids.rtt); if (r) r.textContent = l.rtt_ms ? `${l.rtt_ms} ms` : "– ms";
  const dt = ids.detail && g(ids.detail); if (dt) dt.textContent = d.detail;
}
