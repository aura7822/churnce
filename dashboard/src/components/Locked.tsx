import { IconLock, IconSpark } from "./icons";

/** A Pro feature the current plan does not include. It never shows data; it sends the person to the plans. */
export function Locked({ feature, plan }: { feature: string; plan: "Ruby" | "Gold" }) {
  return (
    <div className="forbidden" role="status">
      <div className="forbidden-orb" aria-hidden="true"><IconLock /></div>
      <div className="eyebrow">{plan} plan</div>
      <h1>{feature}</h1>
      <p className="forbidden-lede"><b>{feature}</b> is part of the <b>{plan}</b> plan. Your current plan does not include it.</p>
      <div className="row" style={{ justifyContent: "center", gap: 10 }}><a className="btn clay" href="#/pro"><IconSpark /> See plans</a><a className="btn ghost" href="#/overview">Back to overview</a></div>
    </div>
  );
}

/** Custom 404: shown for pages that do not exist and for pages that have nothing to do with the signed-in role. */
export function NotFound({ route, role }: { route: string; role?: string }) {
  return (
    <div className="forbidden" role="alert">
      <div className="forbidden-orb" aria-hidden="true"><b style={{ font: "800 34px var(--mono, monospace)" }}>?</b></div>
      <div className="eyebrow">Error 404</div>
      <h1>Page not found</h1>
      <p className="forbidden-lede"><span className="chip-address">#/{route}</span> {role ? <>is not a page for the <b>{role}</b> role, or it does not exist.</> : <>does not exist.</>} The sections that match your work are in the menu.</p>
      <div className="row" style={{ justifyContent: "center", gap: 10 }}><a className="btn clay" href="#/overview">Go to overview</a></div>
    </div>
  );
}
