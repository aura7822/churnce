"""Website lifecycle for the self-serve extension flow: enrolment, per-role credentials, plans and entitlements, the heartbeat/ping
round trip, the system kill switch and the administrator's site controls.

Plans are per website:  free (30 days) -> ruby (code analyser + finance & liquidity, except Competitive Intelligence and Forecast)
                                       -> gold (everything).  Billing is not integrated: subscribing records the plan and its end date."""
from __future__ import annotations

import re
import secrets
from datetime import datetime, timedelta
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from .audit import audit
from .config import get_settings
from .database import get_db, notify
from .models import ConnectedSite, Event, FinanceTxn, MonitoringConfig, PingRecord, SessionRec, SiteCredential, SiteIdentity, SystemFlag, User
from .security import PERMISSIONS, ROLE_LABELS, SITE_LOGIN_ROLES, Principal, current_principal, hash_password, ingest_config, limiter, require_unscoped
from .utils import iso, utcnow
from .workspace import ONLINE_SECONDS, _clean_host, _site, feed, ident_for

router = APIRouter()
settings = get_settings()

SITE_TYPES: dict[str, str] = {
    "commercial": "Commercial / e-commerce", "educational": "Educational", "government": "Government / public sector", "nonprofit": "Non-profit / NGO",
    "news_media": "News and media", "healthcare": "Healthcare", "finance": "Banking and finance", "technology": "Technology / SaaS",
    "community": "Social / community", "entertainment": "Entertainment and gaming", "travel": "Travel and hospitality", "personal": "Personal / portfolio", "other": "Other",
}
FREE_DAYS = 30
PLANS: dict[str, dict[str, Any]] = {
    "free": {"name": "Free", "tagline": "Everything you need to start, for 30 days", "prices": {"trial": 0}, "features": ["Overview, events and chunk lab", "Win-back emails and actions", "Documentation"]},
    "ruby": {"name": "Ruby", "tagline": "Code analyser and the finance and liquidity suite", "prices": {"month": 1700, "half": 9000, "year": 16000},
             "features": ["Everything in Free", "Codebase analyser", "Finance and liquidity: positions, working capital, pooling, compliance, Cents AI, weekly report", "Not included: Competitive Intelligence, Forecast"]},
    "gold": {"name": "Gold", "tagline": "Every tab, including Competitive Intelligence and Forecast", "prices": {"half": 8000, "year": 14000},
             "features": ["Everything in Ruby", "Competitive Intelligence", "Multi-horizon Forecast"]},
}
# Discounts are quoted against each plan's monthly list price. Ruby's list price is 1,700; Gold's list price is 2,500 a month (an assumption: edit here).
LIST_MONTHLY = {"ruby": 1700, "gold": 2500}
PERIOD_MONTHS = {"month": 1, "half": 6, "year": 12}
PERIOD_DAYS = {"month": 30, "half": 182, "year": 365}
RANK = {"free": 0, "ruby": 1, "gold": 2}
FEATURE_NEEDS = {"analyser": "ruby", "finance": "ruby", "competitive": "gold", "forecast": "gold"}
PAGE_FEATURE = {"analyser": "analyser", "finance": "finance"}


def plan_config(db: Session | None) -> dict[str, Any]:
    """Built-in prices merged with the administrator's global overrides (stored once, applied to every website)."""
    prices = {k: dict(v["prices"]) for k, v in PLANS.items()}
    listm, days = dict(LIST_MONTHLY), FREE_DAYS
    row = db.get(SystemFlag, "plans") if db is not None else None
    if row and isinstance(row.value, dict):
        for pid, per in (row.value.get("prices") or {}).items():
            if pid in prices and isinstance(per, dict):
                prices[pid].update({k: int(v) for k, v in per.items() if k in prices[pid] and isinstance(v, (int, float))})
        listm.update({k: int(v) for k, v in (row.value.get("list_monthly") or {}).items() if k in listm and isinstance(v, (int, float))})
        days = int(row.value.get("free_days") or days)
    return {"prices": prices, "list_monthly": listm, "free_days": days}


def catalogue(db: Session | None = None) -> list[dict[str, Any]]:
    cfg = plan_config(db)
    out = []
    for pid, p in PLANS.items():
        opts = []
        for period, price in cfg["prices"][pid].items():
            months = PERIOD_MONTHS.get(period)
            list_total = cfg["list_monthly"].get(pid, 0) * months if months else 0
            opts.append({"period": period, "months": months, "price_kes": price, "list_price_kes": list_total or None,
                         "discount_pct": round((1 - price / list_total) * 100) if list_total and price < list_total else 0,
                         "per_month_kes": round(price / months) if months else 0})
        out.append({"id": pid, "name": p["name"], "tagline": p["tagline"] if pid != "free" else f"Try the Ruby features free for {cfg['free_days']} days", "features": p["features"], "options": opts})
    return out


# ───────────────────────── system kill switch ─────────────────────────
_flag_cache: dict[str, Any] = {"at": 0.0, "value": {"killed": False}}


def system_state(db: Session) -> dict[str, Any]:
    import time
    if time.monotonic() - _flag_cache["at"] < 2:
        return _flag_cache["value"]
    row = db.get(SystemFlag, "kill")
    val = {"killed": bool((row.value or {}).get("killed")) if row else False, "since": (row.value or {}).get("since") if row else None, "by": (row.value or {}).get("by") if row else None}
    _flag_cache.update(at=time.monotonic(), value=val)
    return val


def _set_kill(db: Session, killed: bool, actor: str) -> dict[str, Any]:
    row = db.get(SystemFlag, "kill") or SystemFlag(key="kill", value={})
    row.value = {"killed": killed, "since": iso(utcnow()) if killed else None, "by": actor, "changed_at": iso(utcnow())}
    row.updated_at = utcnow()
    db.merge(row)
    db.commit()
    _flag_cache["at"] = 0.0
    return system_state(db)


@router.get("/system/state")
def get_system_state(db: Session = Depends(get_db)):
    """Public on purpose: the dimmed dashboard, the login page and the extension all need to learn that the system is halted or restored."""
    return {**system_state(db), "server_time": iso(utcnow())}


@router.post("/system/kill")
def kill(p: Principal = Depends(require_unscoped("*")), db: Session = Depends(get_db)):
    st = _set_kill(db, True, p.actor)
    audit(db, p.org_id, p.actor, "kill_switch_engaged", "system", "kill", None, None, {})
    db.commit()
    notify(db, p.org_id, {"type": "system_state", "killed": True})
    return st


@router.post("/system/restore")
def restore(p: Principal = Depends(require_unscoped("*")), db: Session = Depends(get_db)):
    st = _set_kill(db, False, p.actor)
    audit(db, p.org_id, p.actor, "kill_switch_released", "system", "kill", None, None, {})
    db.commit()
    notify(db, p.org_id, {"type": "system_state", "killed": False})
    return st


# ───────────────────────── plans and entitlements ─────────────────────────
def site_plan(site: ConnectedSite, now: datetime | None = None, free_days: int = FREE_DAYS) -> dict[str, Any]:
    """`effective` is the plan whose features apply right now. The free trial is started manually (Ruby features while it runs); a paid plan runs until its end date."""
    now = now or utcnow()
    if site.plan in ("ruby", "gold"):
        live = bool(site.plan_ends_at and site.plan_ends_at > now)
        return {"plan": site.plan, "period": site.plan_period, "active": live, "effective": site.plan if live else "free", "trial": "none", "ends_at": iso(site.plan_ends_at),
                "seconds_left": int((site.plan_ends_at - now).total_seconds()) if live else 0, "expired": not live}
    if site.plan_period == "trial" and site.plan_started_at and site.plan_ends_at:
        left = int((site.plan_ends_at - now).total_seconds())
        return {"plan": "free", "period": "trial", "active": left > 0, "effective": "ruby" if left > 0 else "free", "trial": "running" if left > 0 else "ended",
                "ends_at": iso(site.plan_ends_at), "seconds_left": max(0, left), "expired": left <= 0}
    return {"plan": "free", "period": "trial", "active": False, "effective": "free", "trial": "available", "ends_at": None, "seconds_left": free_days * 86400, "expired": False}


def entitlements(db: Session, p: Principal) -> dict[str, Any]:
    """What this session may open. Administrators (and administrators viewing one site) have every feature; a website-ID session gets its site's plan."""
    full = {k: True for k in FEATURE_NEEDS}
    if not p.scoped or p.viewing:
        return {"plan": "admin", "active": True, "expired": False, "seconds_left": None, "ends_at": None, "features": full, "scope": "organisation"}
    site = db.scalar(select(ConnectedSite).where(ConnectedSite.org_id == p.org_id, ConnectedSite.host == p.site_host))
    if not site:
        return {"plan": "free", "active": False, "expired": True, "seconds_left": 0, "ends_at": None, "features": {k: False for k in FEATURE_NEEDS}, "scope": "site"}
    sp = site_plan(site)
    return {**sp, "features": {k: RANK[sp["effective"]] >= RANK[need] for k, need in FEATURE_NEEDS.items()}, "site_status": site.status, "scope": "site"}


def require_feature(db: Session, p: Principal, feature: str) -> None:
    ent = entitlements(db, p)
    if not ent["features"].get(feature):
        need = FEATURE_NEEDS[feature]
        raise HTTPException(402, f"{feature.replace('_', ' ').title()} is part of the {PLANS[need]['name']} plan. Open Pro features to subscribe.")


def enforce_site_state(db: Session, p: Principal, path: str) -> None:
    """Called for every authenticated request: the kill switch, suspended or blacklisted sites and an ended free period stop the session."""
    st = system_state(db)
    is_admin = "*" in PERMISSIONS.get(p.role, set())
    if path != "/me" and not path.startswith(("/me/halt", "/me/resume", "/auth", "/system")) and user_halt(db, p)["dashboard"]:
        raise HTTPException(423, "Your dashboard is paused. Press the power button to resume.")
    if st["killed"] and not is_admin:
        raise HTTPException(423, "The system has been halted by an administrator. It will reload when it is restored.")
    if p.scoped and not p.viewing:
        site = db.scalar(select(ConnectedSite).where(ConnectedSite.org_id == p.org_id, ConnectedSite.host == p.site_host))
        if site and site.status != "active":
            raise HTTPException(423, f"This website is {site.status}. Contact the administrator.")


@router.get("/plans")
def list_plans(db: Session = Depends(get_db)):
    return {"plans": catalogue(db), "currency": "KES", "free_days": plan_config(db)["free_days"], "billing": "Payment processing is not connected yet: subscribing records the plan and its end date."}


@router.get("/me/entitlements")
def my_entitlements(p: Principal = Depends(current_principal), db: Session = Depends(get_db)):
    return {**entitlements(db, p), "role": p.role, "plans": catalogue(db), "free_days": plan_config(db)["free_days"]}


class SubscribeIn(BaseModel):
    plan: Literal["ruby", "gold"]
    period: Literal["month", "half", "year"]


@router.post("/plans/subscribe")
def subscribe(body: SubscribeIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)):
    prices = plan_config(db)["prices"][body.plan]
    if body.period not in prices:
        raise HTTPException(422, f"{PLANS[body.plan]['name']} is not sold {body.period}ly")
    if not p.scoped:
        raise HTTPException(422, "Plans belong to a website. Sign in with a website ID, or choose a website to view first.")
    if p.role != "website_owner" and p.role != "administrator":
        raise HTTPException(403, "Only the Website Owner can change the plan")
    site = db.scalar(select(ConnectedSite).where(ConnectedSite.org_id == p.org_id, ConnectedSite.host == p.site_host))
    if not site:
        raise HTTPException(404, "Site not found")
    now = utcnow()
    cur = site_plan(site, now)
    base = site.plan_ends_at if cur["active"] and site.plan in ("ruby", "gold") and site.plan_ends_at else now  # renewing extends the running period
    site.plan, site.plan_period, site.plan_started_at = body.plan, body.period, now
    site.plan_ends_at = base + timedelta(days=PERIOD_DAYS[body.period])
    audit(db, p.org_id, p.actor, "plan_subscribed", "site", site.id, cur["plan"], body.plan, {"period": body.period, "price_kes": prices[body.period]})
    feed.add(p.org_id, site.host, "log", "INFO", f"Plan {PLANS[body.plan]['name']} ({body.period}) recorded")
    db.commit()
    return {"ok": True, "entitlements": entitlements(db, p), "price_kes": prices[body.period], "note": "Payment is not connected yet; the plan was recorded without charging."}


# ───────────────────────── extension: enrol, credentials, ping ─────────────────────────
def _authorise_host(cfg: MonitoringConfig, host: str) -> None:
    domains = [d.lower() for d in (cfg.authorized_domains or [])]
    if any(host == d or (d.startswith("*.") and host.endswith(d[1:])) for d in domains):
        return
    if not settings.open_enrolment:
        raise HTTPException(403, "That domain is not authorised for this tenant")
    cfg.authorized_domains = [*domains, host]


def _check_site_usable(site: ConnectedSite) -> None:
    if site.status in ("blacklisted", "clobbered"):
        raise HTTPException(403, "This website has been blocked by an administrator")
    if site.status == "suspended":
        raise HTTPException(423, "This website's activity is stopped by an administrator")


class EnrolIn(BaseModel):
    site_host: str = Field(max_length=200)
    site_type: str = Field(default="other", max_length=30)
    title: str = Field(default="", max_length=160)


@router.post("/sites/enrol")
def enrol(body: EnrolIn, cfg: MonitoringConfig = Depends(ingest_config), db: Session = Depends(get_db)):
    """Extension: connect a website (idempotent) and record the type the extension detected or the owner chose. The free trial is started manually from the dashboard."""
    limiter.check(f"enrol:{cfg.id}", 40)
    st = system_state(db)
    if st["killed"]:
        raise HTTPException(423, "The system is halted by an administrator")
    host = _clean_host(body.site_host.split(":")[0]) if ":" not in body.site_host.split("//")[-1].split("/")[0] else _clean_host(body.site_host)
    host = host.split("/")[0]
    if not host or "." not in host and host != "localhost":
        raise HTTPException(422, "Enter a valid website address")
    site = db.scalar(select(ConnectedSite).where(ConnectedSite.org_id == cfg.org_id, ConnectedSite.host == host))
    if site:
        _check_site_usable(site)
    _authorise_host(cfg, host)
    site = site or _site(db, cfg.org_id, host)
    if not site.plan:
        site.plan, site.plan_period = "free", "trial"  # the free trial is started by the owner from Pro features, not at enrolment
    site.site_type = body.site_type if body.site_type in SITE_TYPES else site.site_type or "other"
    site.last_seen = utcnow()
    db.commit()
    return {"ok": True, "site_id": site.id, "host": host, "site_type": site.site_type, "site_types": SITE_TYPES, "plan": site_plan(site), "roles": {r: ROLE_LABELS[r] for r in SITE_LOGIN_ROLES},
            "registered_roles": [c.role for c in db.scalars(select(SiteCredential).where(SiteCredential.site_id == site.id)).all()]}


ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


def _new_code(db: Session) -> str:
    for _ in range(30):
        code = "WS-" + "".join(secrets.choice(ALPHABET) for _ in range(6))
        if not db.scalar(select(SiteCredential.id).where(SiteCredential.website_code == code)) and not db.scalar(select(SiteIdentity.id).where(SiteIdentity.website_code == code)):
            return code
    raise HTTPException(500, "Could not allocate a website id")


def _new_password() -> str:
    return "-".join("".join(secrets.choice(ALPHABET) for _ in range(4)) for _ in range(3))


def _name(v: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[\x00-\x1f\x7f<>]", "", v or "")).strip()[:120]


class CredIn(BaseModel):
    site_host: str = Field(max_length=200)
    role: Literal["data_analyst", "developer", "website_owner"]
    name: str = Field(min_length=1, max_length=120)
    owner_name: str = Field(min_length=1, max_length=120)
    agreed: bool = False


@router.post("/sites/credentials")
def create_credentials(body: CredIn, cfg: MonitoringConfig = Depends(ingest_config), db: Session = Depends(get_db)):
    """Extension: finish authorising a website. Returns the role's website id and a random password, once. A website holds each role only once."""
    limiter.check(f"cred:{cfg.id}", 20)
    if not body.agreed:
        raise HTTPException(422, "Accept the terms of service and data collection consent first")
    host = _clean_host(body.site_host).split("/")[0]
    site = db.scalar(select(ConnectedSite).where(ConnectedSite.org_id == cfg.org_id, ConnectedSite.host == host))
    if not site:
        raise HTTPException(404, "Connect the website first")
    _check_site_usable(site)
    if db.scalar(select(SiteCredential.id).where(SiteCredential.site_id == site.id, SiteCredential.role == body.role)):
        raise HTTPException(409, f"{host} already has a {ROLE_LABELS[body.role]} login. Each website can hold a role only once. Change the role to create a different login, or use the saved credentials.")
    name, owner = _name(body.name), _name(body.owner_name)
    code, password = _new_code(db), _new_password()
    db.add(SiteCredential(site_id=site.id, org_id=cfg.org_id, role=body.role, website_code=code, password_hash=hash_password(password)))
    ident = ident_for(db, site.id)
    if ident is None:
        db.add(SiteIdentity(site_id=site.id, org_id=cfg.org_id, website_code=code, name=name, owner_name=owner))
    else:
        ident.name, ident.owner_name, ident.updated_at = name, owner, utcnow()
    site.access_enabled = True
    audit(db, cfg.org_id, f"extension:{host}", "site_credentials_created", "site", site.id, None, body.role, {"website_id": code})
    feed.add(cfg.org_id, host, "log", "INFO", f"{ROLE_LABELS[body.role]} credentials created for {name} (owner {owner})")
    notify(db, cfg.org_id, {"type": "site_activity", "sites": [host], "accepted": 0})
    db.commit()
    return {"website_id": code, "password": password, "role": body.role, "role_label": ROLE_LABELS[body.role], "name": name, "owner_name": owner, "host": host,
            "note": "Store these securely. The password is shown once and only its hash is kept."}


# Heartbeat/ping: the extension heartbeat is POST /sites/heartbeat (workspace.py). It now also returns system state and any pending dashboard ping.
class PingOut(BaseModel):
    site_host: str = Field(max_length=200)


@router.post("/sites/ping")
def extension_ping(body: PingOut, cfg: MonitoringConfig = Depends(ingest_config), db: Session = Depends(get_db)):
    """Extension -> dashboard ping: answers immediately with the server clock so the extension can show the round trip."""
    limiter.check(f"png:{cfg.id}", 120)
    host = _clean_host(body.site_host).split("/")[0]
    site = db.scalar(select(ConnectedSite).where(ConnectedSite.org_id == cfg.org_id, ConnectedSite.host == host))
    if site:
        site.last_seen = utcnow()
        db.commit()
        ident = ident_for(db, site.id)
        notify(db, cfg.org_id, {"type": "extension_ping", "host": host, "name": (getattr(ident, "name", "") or host)})
    return {"pong": True, "server_time": iso(utcnow()), "killed": system_state(db)["killed"], "site_known": bool(site)}


@router.post("/sites/ping/{ping_id}/answer")
def answer_ping(ping_id: str, cfg: MonitoringConfig = Depends(ingest_config), db: Session = Depends(get_db)):
    rec = db.get(PingRecord, ping_id)
    if not rec or rec.org_id != cfg.org_id:
        raise HTTPException(404, "Ping not found")
    rec.answered_at = rec.answered_at or utcnow()
    db.commit()
    site = db.get(ConnectedSite, rec.site_id)
    notify(db, cfg.org_id, {"type": "extension_pong", "host": site.host if site else "", "ping_id": ping_id})
    return {"ok": True}


def pending_ping(db: Session, site: ConnectedSite) -> str | None:
    rec = db.scalar(select(PingRecord).where(PingRecord.site_id == site.id, PingRecord.answered_at.is_(None), PingRecord.created_at > utcnow() - timedelta(seconds=120)).order_by(PingRecord.created_at.desc()))
    return rec.id if rec else None


@router.post("/admin/sites/{site_id}/ping")
def dashboard_ping(site_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)):
    """Dashboard -> extension ping. The extension answers on its next heartbeat (a few seconds while a tab is open)."""
    site = db.get(ConnectedSite, site_id)
    if not site or site.org_id != p.org_id or (p.scoped and not p.viewing and site.host != p.site_host):
        raise HTTPException(404, "Site not found")
    limiter.check(f"dping:{p.id}", 30)
    rec = PingRecord(org_id=p.org_id, site_id=site.id)
    db.add(rec)
    db.commit()
    return {"ping_id": rec.id, "sent_at": iso(rec.created_at)}


@router.get("/admin/pings/{ping_id}")
def ping_result(ping_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)):
    rec = db.get(PingRecord, ping_id)
    if not rec or rec.org_id != p.org_id:
        raise HTTPException(404, "Ping not found")
    ms = int((rec.answered_at - rec.created_at).total_seconds() * 1000) if rec.answered_at else None
    waiting = int((utcnow() - rec.created_at).total_seconds())
    return {"answered": rec.answered_at is not None, "rtt_ms": ms, "waiting_seconds": waiting, "timed_out": rec.answered_at is None and waiting > 60}


def extension_state(db: Session, p: Principal) -> dict[str, Any]:
    """Live extension status for the dashboard: active when a heartbeat arrived in the last 75 seconds."""
    q = select(ConnectedSite).where(ConnectedSite.org_id == p.org_id)
    if p.scoped:
        q = q.where(ConnectedSite.host == p.site_host)
    rows = db.scalars(q).all()
    now = utcnow()
    sites = [{"id": s.id, "host": s.host, "active": bool(s.last_seen and (now - s.last_seen).total_seconds() <= 75), "last_seen": iso(s.last_seen), "monitoring": s.monitoring} for s in rows]
    return {"active": any(x["active"] for x in sites), "active_count": sum(x["active"] for x in sites), "total": len(sites), "sites": sites[:50], "server_time": iso(now)}


@router.get("/extension/status")
def extension_status(p: Principal = Depends(current_principal), db: Session = Depends(get_db)):
    return extension_state(db, p)


# ───────────────────────── administrator: sites and roles ─────────────────────────
def _fmt_left(sec: int | None) -> str | None:
    if sec is None:
        return None
    d, r = divmod(sec, 86400)
    h = r // 3600
    return f"{d}d {h}h" if d else f"{h}h {(r % 3600) // 60}m"


@router.get("/admin/sites")
def admin_sites(p: Principal = Depends(require_unscoped("users:manage")), db: Session = Depends(get_db)):
    now = utcnow()
    sites = db.scalars(select(ConnectedSite).where(ConnectedSite.org_id == p.org_id).order_by(ConnectedSite.last_seen.desc())).all()
    idents = {i.site_id: i for i in db.scalars(select(SiteIdentity).where(SiteIdentity.org_id == p.org_id)).all()}
    creds: dict[str, list[str]] = {}
    for c in db.scalars(select(SiteCredential).where(SiteCredential.org_id == p.org_id)).all():
        creds.setdefault(c.site_id, []).append(c.role)
    rows = []
    for s in sites:
        sp, ident = site_plan(s, now), idents.get(s.id)
        rows.append({"id": s.id, "host": s.host, "name": ident.name if ident else "", "owner_name": ident.owner_name if ident else "", "site_type": s.site_type, "site_type_label": SITE_TYPES.get(s.site_type, "Other"),
                     "roles": creds.get(s.id, []), "plan": sp["plan"], "plan_active": sp["active"], "plan_ends_at": sp["ends_at"], "seconds_left": sp["seconds_left"], "time_left": _fmt_left(sp["seconds_left"]) if sp["plan"] == "free" else None,
                     "status": s.status, "status_note": s.status_note, "online": bool(s.last_seen and (now - s.last_seen).total_seconds() <= ONLINE_SECONDS), "events": s.event_count, "last_seen": iso(s.last_seen), "first_seen": iso(s.first_seen)})
    by_plan = {k: sum(1 for r in rows if r["plan"] == k) for k in PLANS}
    return {"sites": rows, "summary": {"total": len(rows), "online": sum(r["online"] for r in rows), "events": sum(r["events"] for r in rows), "by_plan": by_plan,
                                       "blocked": sum(1 for r in rows if r["status"] != "active")}, "site_types": SITE_TYPES, "server_time": iso(now)}


class SiteAction(BaseModel):
    action: Literal["stop", "resume", "blacklist", "clobber"]
    note: str = Field(default="", max_length=200)


@router.post("/admin/sites/{site_id}/action")
def admin_site_action(site_id: str, body: SiteAction, p: Principal = Depends(require_unscoped("users:manage")), db: Session = Depends(get_db)):
    """stop: freeze ingest and sign-ins.  resume: undo a stop.  blacklist: stop it and refuse the host from enrolling again.
    clobber: stop it and erase its captured events, sessions, finance rows and logins (the site row stays as a tombstone so it cannot silently return)."""
    s = db.get(ConnectedSite, site_id)
    if not s or s.org_id != p.org_id:
        raise HTTPException(404, "Site not found")
    erased: dict[str, int] = {}
    if body.action == "resume":
        if s.status == "clobbered":
            raise HTTPException(409, "A clobbered site cannot be resumed")
        s.status, s.status_note = "active", ""
    elif body.action == "stop":
        s.status, s.status_note = "suspended", body.note
    elif body.action == "blacklist":
        s.status, s.status_note = "blacklisted", body.note
    else:
        s.status, s.status_note = "clobbered", body.note
        sess_ids = list(db.scalars(select(SessionRec.id).where(SessionRec.org_id == p.org_id, SessionRec.site_host == s.host)).all())
        if sess_ids:
            erased["events"] = db.execute(delete(Event).where(Event.org_id == p.org_id, Event.session_id.in_(sess_ids))).rowcount or 0
            erased["sessions"] = db.execute(delete(SessionRec).where(SessionRec.id.in_(sess_ids))).rowcount or 0
        erased["finance_rows"] = db.execute(delete(FinanceTxn).where(FinanceTxn.org_id == p.org_id, FinanceTxn.site_host == s.host)).rowcount or 0
        erased["credentials"] = db.execute(delete(SiteCredential).where(SiteCredential.site_id == s.id)).rowcount or 0
        s.event_count, s.access_enabled, s.monitoring = 0, False, False
    if body.action != "resume":
        s.access_enabled = False if body.action in ("blacklist", "clobber") else s.access_enabled
        from .workspace import _end_site_logins
        _end_site_logins(db, s)
    audit(db, p.org_id, p.actor, f"site_{body.action}", "site", s.id, None, s.status, {"host": s.host, "note": body.note, **erased})
    feed.add(p.org_id, s.host, "log", "WARNING", f"Site {body.action} by {p.name}")
    db.commit()
    notify(db, p.org_id, {"type": "site_activity", "sites": [s.host], "accepted": 0})
    return {"ok": True, "status": s.status, "erased": erased}


@router.get("/admin/overview")
def admin_overview(p: Principal = Depends(require_unscoped("users:manage")), db: Session = Depends(get_db)):
    """Global metrics across every connected site (the dashboard shows these when no single site is selected)."""
    since = utcnow() - timedelta(hours=24)
    per = db.execute(select(SessionRec.site_host, func.count(Event.id)).join(Event, Event.session_id == SessionRec.id).where(Event.org_id == p.org_id, Event.event_timestamp >= since).group_by(SessionRec.site_host)).all()
    return {"events_24h_by_site": {(h or "unknown"): int(c) for h, c in per}, "sites": db.scalar(select(func.count(ConnectedSite.id)).where(ConnectedSite.org_id == p.org_id)) or 0}


def guard_ingest(db: Session, cfg: MonitoringConfig, host: str) -> None:
    """Event and finance ingest stops while the system is halted or the website is suspended, blacklisted or clobbered."""
    if system_state(db)["killed"]:
        raise HTTPException(423, "The system is halted by an administrator")
    h = _clean_host((host or "").split(":")[0])
    if extension_halted(db, cfg.org_id, h):
        raise HTTPException(423, "The extension for this website was paused from the dashboard")
    site = db.scalar(select(ConnectedSite).where(ConnectedSite.org_id == cfg.org_id, ConnectedSite.host == h))
    if site:
        _check_site_usable(site)


def site_feature_active(db: Session, org_id: str, host: str | None, feature: str) -> bool:
    site = db.scalar(select(ConnectedSite).where(ConnectedSite.org_id == org_id, ConnectedSite.host == host)) if host else None
    if not site or site.status != "active":
        return False
    sp = site_plan(site)
    return RANK[sp["effective"]] >= RANK[FEATURE_NEEDS[feature]]


# ───────────────────────── developer (website-ID session): this site's own logs ─────────────────────────
@router.get("/me/site-logs")
def my_site_logs(after: int = Query(0, ge=0), kind: Literal["log", "activity"] | None = None, limit: int = Query(300, ge=1, le=500),
                 p: Principal = Depends(current_principal), db: Session = Depends(get_db)):
    """A website-ID developer reads only their own site's log and extension-activity feed, never the server-wide backend logs."""
    if not p.scoped:
        raise HTTPException(422, "Choose a website first, or open the server logs.")
    if not p.can("logs:read"):
        raise HTTPException(403, f"Your role ({p.role}) cannot read logs")
    return {"host": p.site_host, "rows": feed.since(p.org_id, p.site_host or "", after, kind, limit), "server_time": iso(utcnow())}


# ───────────────────────── free trial (manual) and the administrator's plan editor ─────────────────────────
@router.post("/plans/start-trial")
def start_trial(p: Principal = Depends(current_principal), db: Session = Depends(get_db)):
    """Any website-ID session may start the website's free trial once. The countdown starts now and the Ruby features open until it ends."""
    if not p.scoped:
        raise HTTPException(422, "Free trials belong to a website. Sign in with a website ID first.")
    site = db.scalar(select(ConnectedSite).where(ConnectedSite.org_id == p.org_id, ConnectedSite.host == p.site_host))
    if not site:
        raise HTTPException(404, "Site not found")
    cur = site_plan(site)
    if cur["trial"] == "running":
        return {"ok": True, "entitlements": entitlements(db, p), "note": "The trial is already running."}
    if cur["trial"] == "ended" or site.plan in ("ruby", "gold"):
        raise HTTPException(409, "This website has already used its free trial.")
    days = plan_config(db)["free_days"]
    now = utcnow()
    site.plan, site.plan_period, site.plan_started_at, site.plan_ends_at = "free", "trial", now, now + timedelta(days=days)
    audit(db, p.org_id, p.actor, "trial_started", "site", site.id, None, "free_trial", {"days": days})
    feed.add(p.org_id, site.host, "log", "INFO", f"Free trial started ({days} days)")
    db.commit()
    return {"ok": True, "entitlements": entitlements(db, p), "note": f"Your {days}-day free trial has started."}


class PlanEditIn(BaseModel):
    prices: dict[str, dict[str, int]] = Field(default_factory=dict)
    list_monthly: dict[str, int] = Field(default_factory=dict)
    free_days: int | None = Field(default=None, ge=1, le=365)


@router.put("/admin/plans")
def edit_plans(body: PlanEditIn, p: Principal = Depends(require_unscoped("*")), db: Session = Depends(get_db)):
    """Administrators edit the price plans once and every website sees the new prices immediately."""
    cfg = plan_config(db)
    for pid, per in body.prices.items():
        if pid not in cfg["prices"] or pid == "free":
            raise HTTPException(422, f"Unknown plan {pid}")
        for period, v in per.items():
            if period not in cfg["prices"][pid] or not 0 < v <= 10_000_000:
                raise HTTPException(422, f"Invalid price for {pid} {period}")
            cfg["prices"][pid][period] = v
    for pid, v in body.list_monthly.items():
        if pid not in cfg["list_monthly"] or not 0 < v <= 10_000_000:
            raise HTTPException(422, f"Invalid list price for {pid}")
        cfg["list_monthly"][pid] = v
    if body.free_days:
        cfg["free_days"] = body.free_days
    row = db.get(SystemFlag, "plans") or SystemFlag(key="plans", value={})
    row.value, row.updated_at = cfg, utcnow()
    db.merge(row)
    audit(db, p.org_id, p.actor, "plans_edited", "system", "plans", None, None, cfg)
    db.commit()
    notify(db, p.org_id, {"type": "plans_updated"})
    return {"plans": catalogue(db), "free_days": cfg["free_days"], "editable": {"prices": cfg["prices"], "list_monthly": cfg["list_monthly"]}}


@router.get("/admin/plans")
def get_plan_editor(p: Principal = Depends(require_unscoped("*")), db: Session = Depends(get_db)):
    cfg = plan_config(db)
    return {"plans": catalogue(db), "free_days": cfg["free_days"], "editable": {"prices": cfg["prices"], "list_monthly": cfg["list_monthly"]}}


# ───────────────────────── per-user pause: dashboard, extension or both ─────────────────────────
class HaltIn(BaseModel):
    dashboard: bool = False
    extension: bool = False


def user_halt(db: Session, p: Principal) -> dict[str, Any]:
    row = db.get(SystemFlag, f"uhalt:{p.id}")
    v = (row.value or {}) if row else {}
    return {"dashboard": bool(v.get("dashboard")), "extension": bool(v.get("extension")), "since": v.get("since"), "host": v.get("host")}


def extension_halted(db: Session, org_id: str, host: str | None) -> bool:
    if not host:
        return False
    row = db.get(SystemFlag, f"xhalt:{org_id}:{host}")
    return bool(row and (row.value or {}).get("on"))


def _site_host_for(p: Principal) -> str | None:
    return p.site_host  # a website-ID session, or an administrator viewing one website


@router.get("/me/halt")
def my_halt(p: Principal = Depends(current_principal), db: Session = Depends(get_db)):
    return {**user_halt(db, p), "can_stop_extension": bool(_site_host_for(p)), "host": _site_host_for(p)}


@router.post("/me/halt")
def halt_me(body: HaltIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)):
    """Pause only what belongs to the person who pressed it: their dashboard session, the extension of their website, or both."""
    if not (body.dashboard or body.extension):
        raise HTTPException(422, "Choose the dashboard, the extension, or both")
    host = _site_host_for(p)
    if body.extension and not host:
        raise HTTPException(422, "Choose a website to view first. The extension belongs to a website.")
    now = iso(utcnow())
    db.merge(SystemFlag(key=f"uhalt:{p.id}", value={"dashboard": body.dashboard, "extension": body.extension, "since": now, "host": host}, updated_at=utcnow()))
    if body.extension and host:
        db.merge(SystemFlag(key=f"xhalt:{p.org_id}:{host}", value={"on": True, "by": p.actor, "since": now}, updated_at=utcnow()))
    audit(db, p.org_id, p.actor, "user_halt", "user", p.id, None, None, {"dashboard": body.dashboard, "extension": body.extension, "host": host})
    db.commit()
    return {**user_halt(db, p), "can_stop_extension": bool(host), "host": host}


@router.post("/me/resume")
def resume_me(p: Principal = Depends(current_principal), db: Session = Depends(get_db)):
    cur = user_halt(db, p)
    db.merge(SystemFlag(key=f"uhalt:{p.id}", value={"dashboard": False, "extension": False, "since": None}, updated_at=utcnow()))
    if cur.get("extension") and cur.get("host"):
        db.merge(SystemFlag(key=f"xhalt:{p.org_id}:{cur['host']}", value={"on": False}, updated_at=utcnow()))
    audit(db, p.org_id, p.actor, "user_resume", "user", p.id, None, None, {})
    db.commit()
    return {"dashboard": False, "extension": False, "since": None, "host": cur.get("host")}
