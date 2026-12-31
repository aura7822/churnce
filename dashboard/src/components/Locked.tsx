import { IconLock, IconSpark, IconWarn } from "./icons";

/** A Pro feature the current plan does not include. It never shows data; it sends the person to the plans. */
export function Locked({ feature, plan }: { feature: string; plan: "Ruby" | "Gold" }) {
  return (
    <div className="forbidden" role="status">
      <div className="forbidden-orb" aria-hidden="true"><IconLock /></div>
      <div className="eyebrow">{plan} plan</div>
      <h1>{feature}</h1>
      <p className="forbidden-lede"><b>{feature}</b> is part of the <b>{plan}</b> plan. Your current plan does not include it.</p>
      <div className="row" style={{ justifyContent: "center", gap: 10 }}><a className="btn clay" href="#/pro"><IconSpark /> See plans or start the free trial</a><a className="btn ghost" href="#/overview">Back to overview</a></div>
    </div>
  );
}

/** Custom 404: shown for pages that do not exist and for pages that have nothing to do with the signed-in role. Animated, with the deprecation notice. */
export function NotFound({ route, role }: { route: string; role?: string }) {
  return (
    <div className="nf" role="alert">
      <div className="nf-stage" aria-hidden="true">
        <span className="nf-ring r1" /><span className="nf-ring r2" /><span className="nf-ring r3" />
        <span className="nf-dot d1" /><span className="nf-dot d2" /><span className="nf-dot d3" />
        <div className="nf-num"><b>4</b><b className="nf-zero"><i /></b><b>4</b></div>
        <div className="nf-scan" />
      </div>
      <div className="eyebrow">Error 404 · page not found</div>
      <h1>This page is not here</h1>
      <p className="nf-lede"><span className="chip-address">#/{route}</span> {role ? <>is not a page for the <b>{role}</b> role, or it no longer exists.</> : <>does not exist.</>}</p>
      <div className="nf-notice" role="note">
        <IconWarn />
        <div><b>Deprecation notice</b><p>Older addresses are retired when a section is merged or renamed. The same content now lives under the menu on the left, and each section opens its own tabs from there. Bookmarks to retired pages stop working without a redirect.</p></div>
      </div>
      <div className="row" style={{ justifyContent: "center", gap: 10, flexWrap: "wrap" }}><a className="btn clay" href="#/overview">Go to overview</a><a className="btn ghost" href="#/support">Support center</a><a className="btn ghost" href="#/docs">Documentation</a></div>
    </div>
  );
}
