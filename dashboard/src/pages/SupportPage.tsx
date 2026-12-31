import { useState, type FormEvent } from "react";
import { useAuth } from "../hooks/useAuth";
import { useToast } from "../hooks/useToast";
import { Card, PageHead, Button } from "../components/ui";
import { IconSupport, IconWhatsapp, IconMail, IconCoffee, IconShieldCheck, IconFile, IconDocs, IconLaunch, IconPlayCircle, IconWarn, IconCheck, IconCaretDown } from "../components/icons";

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
/** Contact points. Set VITE_SUPPORT_WHATSAPP (digits with country code), VITE_SUPPORT_EMAIL and VITE_COFFEE_URL in the dashboard's .env to point them at your own accounts. */
const WHATSAPP = (env.VITE_SUPPORT_WHATSAPP ?? "254700000000").replace(/\D/g, "");
const EMAIL = env.VITE_SUPPORT_EMAIL ?? "support@churnce.app";
const COFFEE = env.VITE_COFFEE_URL ?? "https://www.buymeacoffee.com/";

/** Self-service diagnostics: each one is a short decision path a person can walk before raising an issue. */
const HEURISTICS: { id: string; title: string; symptom: string; steps: string[] }[] = [
  { id: "noevents", title: "No events are arriving", symptom: "The dashboard is empty although the website is live.", steps: [
    "Open the extension and confirm monitoring is switched on and the site status is Active.",
    "Check that the consent scopes were granted in step 2 of the extension settings.",
    "Press Ping in the extension: the dashboard should show “ping received”. If not, the website ID or ingest key is wrong.",
    "Make sure the power button in the top bar is not pausing your extension." ] },
  { id: "locked", title: "A page says Pro or Restricted", symptom: "Finance or the codebase analyser is locked.", steps: [
    "Open Pro features. If the free trial is available, press Start free trial; the countdown starts then.",
    "If the plan ended, choose Ruby or Gold. Only the Website Owner can subscribe.",
    "Backend logs are not available to Website Owner logins by design." ] },
  { id: "emails", title: "Emails will not send", symptom: "Drafts stay blocked or simulated.", steps: [
    "A customer must have opted in. Change consent in Customer emails, then send.",
    "Suppressed customers are never emailed.",
    "The extension can only pull addresses when the “contacts” consent was granted." ] },
  { id: "chunks", title: "Chunk countdown looks frozen", symptom: "A reported chunk shows a held timer.", steps: [
    "Countdowns begin when someone opens Chunk lab & RAG. Open it and the timers start.",
    "Check that Hold all is not active in Queue scheduling." ] },
  { id: "login", title: "Cannot sign in", symptom: "Website ID or password refused.", steps: [
    "A website can hold each role once. Reuse the saved credentials, or create a login for a different role.",
    "Passwords are shown once in the extension. Regenerate them from the extension settings.",
    "If your dashboard is paused with the power button, press Resume." ] },
];

export function SupportPage() {
  const { me } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState<string | null>("noevents");
  const [cat, setCat] = useState("Data not arriving");
  const [sev, setSev] = useState("Normal");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [pitch, setPitch] = useState(false);
  const who = me ? `${me.user.name} (${me.user.role}${me.scope ? `, ${me.scope.website_id} @ ${me.scope.site_host}` : ""})` : "";
  const text = () => `[Churnce support] ${cat} · ${sev}\nSubject: ${subject}\nFrom: ${who}\n\n${body}`;
  const valid = subject.trim().length >= 3 && body.trim().length >= 10;
  function send(via: "whatsapp" | "email", e?: FormEvent) {
    e?.preventDefault();
    if (!valid) { toast.err("Add a subject and describe the issue in a sentence or two."); return; }
    if (via === "whatsapp") window.open(`https://wa.me/${WHATSAPP}?text=${encodeURIComponent(text())}`, "_blank", "noopener");
    else window.location.href = `mailto:${EMAIL}?subject=${encodeURIComponent(`[Churnce] ${subject}`)}&body=${encodeURIComponent(text())}`;
    toast.ok(via === "whatsapp" ? "Opening WhatsApp with your issue" : "Opening your email app with your issue");
  }
  return (
    <div className="page support-page">
      <PageHead eyebrow="Support center" title="How can we help?" lede="Walk through the quick diagnostics first. If the issue is still there, send it to us over WhatsApp or email with the details already filled in." />
      <div className="support-grid">
        <Card title="Heuristic diagnostics" icon={<IconSupport />} sub="Decision paths for the most common problems">
          <div className="heur">
            {HEURISTICS.map((h) => (
              <div key={h.id} className={`heur-item ${open === h.id ? "open" : ""}`}>
                <button type="button" aria-expanded={open === h.id} onClick={() => setOpen(open === h.id ? null : h.id)}><span><b>{h.title}</b><em>{h.symptom}</em></span><IconCaretDown /></button>
                {open === h.id && <ol>{h.steps.map((s) => <li key={s}><IconCheck />{s}</li>)}</ol>}
              </div>
            ))}
          </div>
        </Card>
        <Card title="Submit an issue" icon={<IconWarn />} sub="Choose where it goes">
          <form className="stack" onSubmit={(e) => send("email", e)}>
            <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
              <div className="field" style={{ flex: 1, minWidth: 160 }}><label htmlFor="sp-cat">Category</label>
                <select id="sp-cat" className="input" value={cat} onChange={(e) => setCat(e.target.value)}>{["Data not arriving", "Plans and billing", "Emails", "Extension", "Dashboard bug", "Other"].map((c) => <option key={c}>{c}</option>)}</select></div>
              <div className="field" style={{ width: 140 }}><label htmlFor="sp-sev">Priority</label>
                <select id="sp-sev" className="input" value={sev} onChange={(e) => setSev(e.target.value)}>{["Low", "Normal", "High", "Blocking"].map((c) => <option key={c}>{c}</option>)}</select></div>
            </div>
            <div className="field"><label htmlFor="sp-sub">Subject</label><input id="sp-sub" className="input" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="What went wrong?" /></div>
            <div className="field"><label htmlFor="sp-body">Details</label><textarea id="sp-body" className="input" rows={5} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What you did, what you expected, what happened." /></div>
            <p className="hint">Your name, role and website ID are added automatically. No customer data is attached.</p>
            <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
              <Button variant="clay" type="button" icon={<IconWhatsapp />} onClick={() => send("whatsapp")}>Send via WhatsApp</Button>
              <Button variant="neu" type="submit" icon={<IconMail />}>Send via email</Button>
            </div>
          </form>
        </Card>
      </div>
      <div className="support-links">
        <a className="sl" href="#/docs/privacy"><IconShieldCheck /><b>Privacy policy</b><span>How data is handled</span></a>
        <a className="sl" href="#/docs/eula"><IconFile /><b>License agreement</b><span>EULA and terms of use</span></a>
        <a className="sl" href="#/docs/guide"><IconLaunch /><b>Getting started with Churnce</b><span>Open the documentation</span></a>
        <a className="sl coffee" href={COFFEE} target="_blank" rel="noopener noreferrer"><IconCoffee /><b>Buy me a coffee</b><span>Support the project</span></a>
        <button type="button" className="sl" onClick={() => setPitch((v) => !v)} aria-expanded={pitch}><IconPlayCircle /><b>Preview video pitch</b><span>{pitch ? "Hide the pitch" : "Watch the 2-minute pitch"}</span></button>
        <a className="sl" href="#/docs"><IconDocs /><b>Documentation</b><span>Guides and FAQs</span></a>
      </div>
      {pitch && <Card title="Churnce video pitch" icon={<IconPlayCircle />}>
        <video className="pitch-video" src="/churnce-film.mp4" poster="/churnce-poster.jpg" controls playsInline preload="metadata" aria-label="Churnce video pitch" />
      </Card>}
    </div>
  );
}
