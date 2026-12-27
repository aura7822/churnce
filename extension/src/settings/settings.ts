import { loadSettings, normalizeOrigin, saveSettings } from "../shared/config";
import { monitoringAllowed } from "../shared/consent";
import { authoriseSite } from "./authorise";
import { initIdentity, renderIdentity } from "./identity";
import { renderConsent } from "./sites";
import { $, ask, locked, siteIds } from "./ui";

const say = (t: string) => { $("msg").textContent = t; };
type State = { premium: { active: boolean }; capture: { state: string }; rtt_ms: number | null };

function flow(done: Record<string, boolean>): void {
  const order = ["connect", "consent", "authorise", "creds", "signin", "plan"];
  const first = order.find((k) => !done[k]);
  const cards: Record<string, string> = { connect: "conn", consent: "consent", authorise: "auth", creds: "credsCard", signin: "siteLogin", plan: "plans" };
  document.querySelectorAll<HTMLElement>("#flow li").forEach((li) => {
    const k = li.dataset.step!;
    li.className = done[k] ? "done" : k === first ? "now" : "";
    li.tabIndex = 0;
    li.setAttribute("role", "button");
    li.setAttribute("aria-label", `Go to setup step ${order.indexOf(k) + 1}`);
    li.onclick = () => document.getElementById(cards[k])?.scrollIntoView({ behavior: "smooth", block: "center" });
    li.onkeydown = (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); li.click(); } };
  });
}

async function render(): Promise<void> {
  const s = await loadSettings();
  const consented = monitoringAllowed(s.consent);
  const { status, siteState } = await chrome.storage.local.get(["status", "siteState"]);
  const states = (siteState ?? {}) as Record<string, State>;
  const ids = await siteIds();
  const signed = !!(await chrome.storage.session.get("signedIn")).signedIn;

  $<HTMLInputElement>("backend").value = s.backendUrl;
  $<HTMLInputElement>("dashUrl").value = s.dashboardUrl;
  $<HTMLInputElement>("key").placeholder = s.ingestKey ? "Saved (hidden). Enter a new key to replace it." : "chn_live_…";
  await renderConsent();
  locked($("auth"), !consented); // owner consent comes before site authorisation
  locked($("credsCard"), !s.origins.length || !consented);

  const ready = !!s.ingestKey && s.origins.length > 0 && consented;
  const first = s.origins.map((o) => states[o]).find(Boolean);
  $("led").className = `led ${s.monitoring && ready ? (status?.ok === false ? "bad" : "on") : ""}`;
  $("stateText").textContent = s.monitoring && ready ? "Monitoring live" : s.ingestKey ? "Connected, monitoring off" : "Not connected";
  $("rttChip").textContent = first?.rtt_ms ? `ping ${first.rtt_ms} ms` : "ping – ms";
  $("statusLine").textContent = status ? `${status.message} (${new Date(status.at).toLocaleTimeString()})` : "Nothing sent yet.";
  const tog = $<HTMLInputElement>("monitorToggle");
  tog.checked = s.monitoring; tog.disabled = !ready && !s.monitoring;

  await renderIdentity();
  document.body.classList.remove("loading");
  $("plans").hidden = !signed; // plans only appear once the user has signed in with a website ID
  $("planStep").hidden = !signed;
  flow({ connect: !!s.ingestKey, consent: consented, authorise: s.origins.length > 0, creds: Object.values(ids).some((i) => i.website_id), signin: signed, plan: Object.values(states).some((x) => x.premium.active) });
}

$("conn").addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = normalizeOrigin($<HTMLInputElement>("backend").value);
  if (!url) return say("Enter a valid http(s) backend URL.");
  const granted = await chrome.permissions.request({ origins: [`${url}/*`] }); // lets the worker POST to the backend
  if (!granted) return say("Permission to reach the backend was declined.");
  const key = $<HTMLInputElement>("key").value.trim();
  const dash = normalizeOrigin($<HTMLInputElement>("dashUrl").value);
  await saveSettings({ backendUrl: url, ...(key ? { ingestKey: key } : {}), ...(dash ? { dashboardUrl: dash } : {}) });
  $<HTMLInputElement>("key").value = "";
  say("Connection saved.");
  await ask({ kind: "site:heartbeat" });
  await render();
});

$("monitorToggle").addEventListener("change", async () => {
  await saveSettings({ monitoring: $<HTMLInputElement>("monitorToggle").checked });
  await ask({ kind: "sync" });
  await ask({ kind: "site:heartbeat" });
  await render();
});

$("auth").addEventListener("submit", async (e) => {
  e.preventDefault();
  const ok = await authoriseSite();
  if (ok) $("credsCard").scrollIntoView({ behavior: "smooth", block: "center" });
  await render();
});

chrome.storage.onChanged.addListener((c) => { if (c.siteState || c.status || c.siteIds || c.settings) void render(); });
window.addEventListener("churnce:render", () => void render());
/** The popup sends "?connect=<origin>" so the website being visited is pre-filled and the right card is brought into view. */
async function applyDeepLink(): Promise<void> {
  const want = new URLSearchParams(location.search).get("connect");
  const origin = want ? normalizeOrigin(want) : null;
  if (!origin) return;
  $<HTMLInputElement>("origin").value = origin;
  const s = await loadSettings();
  const target = !s.ingestKey ? "conn" : !monitoringAllowed(s.consent) ? "consent" : "auth";
  const card = document.getElementById(target);
  card?.classList.add("flash");
  card?.scrollIntoView({ behavior: "smooth", block: "center" });
  say(target === "conn" ? `Step 1: save the backend URL and ingest key, then connect ${origin}.` : target === "consent" ? `Step 2: grant owner consent, then authorise ${origin}.` : `Ready to authorise ${origin}. Add the website and owner name, then press Authorise site.`);
}
void initIdentity(() => void render()).then(render).then(applyDeepLink);
