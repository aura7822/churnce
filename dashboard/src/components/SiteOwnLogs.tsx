import { useEffect, useRef, useState } from "react";
import { api } from "../services/api";
import { usePoll } from "../hooks/usePoll";
import { Card, ErrorNote, PageHead } from "./ui";
import { IconTerminal } from "./icons";
import { ExtensionLive } from "./AdminSites";

type Row = { id: number; ts: string; kind: string; level: string; message: string };
/** Backend logs for a website-ID developer: this website's own log and extension-activity feed. Server-wide logs stay administrator-only. */
export function SiteOwnLogs() {
  const [rows, setRows] = useState<Row[]>([]);
  const [host, setHost] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const last = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const pull = () => api.mySiteLogs(last.current).then((r) => { setErr(null); setHost(r.host); if (r.rows.length) { last.current = r.rows[r.rows.length - 1].id; setRows((x) => [...x, ...r.rows].slice(-600)); } }).catch((e: Error) => setErr(e.message));
  useEffect(() => { void pull(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  usePoll(() => void pull(), 2000);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [rows]);
  return (
    <div className="page">
      <PageHead eyebrow="Engineering" title="Backend logs" lede={`Log lines and extension activity for ${host || "your website"}, newest last.`} />
      {err && <ErrorNote message={err} retry={() => void pull()} />}
      <Card title="Live feed" icon={<IconTerminal />}>
        <ExtensionLive />
        <div className="logview" ref={box} role="log" aria-live="off" tabIndex={0} aria-label="Website logs">
          {rows.length === 0 ? <div className="logline"><span className="ts" /><span className="lv">—</span><span className="lg" /><span>Waiting for lines from the extension…</span></div>
            : rows.map((r) => <div key={r.id} className={`logline ${r.level}`}><span className="ts">{new Date(r.ts).toLocaleTimeString([], { hour12: false })}</span><span className="lv">{r.level}</span><span className="lg">{r.kind}</span><span>{r.message}</span></div>)}
        </div>
      </Card>
    </div>
  );
}
