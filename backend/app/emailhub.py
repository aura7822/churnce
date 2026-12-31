"""Dashboard email hub for website-ID sessions: how many emails were sent and to whom, plus the auto-send switch.

Settings live in `OrgPlan.finance["email_auto"]` keyed by website host ("*" for the whole organisation), so a website owner's choice never
changes another website's behaviour. Sending reuses `outreach._send_one`, which re-checks consent, suppression, contact frequency and
resolved-issue policy at send time and claims the row so no email can go out twice."""
from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import mailer, scope as scp
from .audit import audit
from .database import get_db, notify
from .models import Communication, ConnectedSite, Customer, Incident, MonitoringConfig, OrgPlan, SessionRec
from .plans import doc, get_plan, save_finance
from .security import Principal, ingest_config, limiter, require
from .utils import iso, utcnow

log = logging.getLogger("churnce.emailhub")
router = APIRouter()
MAX_PER_RUN = 25


def _key(p: Principal) -> str:
    return p.site_host or "*"


def _mask(email: str | None) -> str:
    if not email or "@" not in email:
        return email or ""
    u, _, h = email.partition("@")
    return f"{u[:1]}***@{h}"


def _auto(row: OrgPlan, key: str) -> dict[str, Any]:
    a = (doc(row).get("email_auto") or {}).get(key) or {}
    return {"enabled": bool(a.get("enabled", False)), "delay_minutes": int(a.get("delay_minutes", 15)), "smtp_configured": mailer.configured()}


def _base(p: Principal, db: Session):
    q = select(Communication).where(Communication.org_id == p.org_id)
    if p.scoped:
        q = q.where(Communication.customer_id.in_(scp.customer_ids(db, p) or {"-"}))
    return q


@router.get("/emails/summary")
def emails_summary(p: Principal = Depends(require("read")), db: Session = Depends(get_db)):
    base = _base(p, db).subquery()
    counts = dict(db.execute(select(base.c.status, func.count()).group_by(base.c.status)).all())
    sent = db.scalars(_base(p, db).where(Communication.status.in_(["sent", "sent_simulated"])).order_by(Communication.sent_at.desc()).limit(100)).all()
    custs = {c.id: c for c in db.scalars(select(Customer).where(Customer.id.in_({s.customer_id for s in sent}))).all()} if sent else {}
    incs = {i.id: i for i in db.scalars(select(Incident).where(Incident.id.in_({s.incident_id for s in sent}))).all()} if sent else {}
    full = p.can("emails:approve")
    recipients = [{"id": s.id, "customer_ref": custs[s.customer_id].ref if s.customer_id in custs else "", "email_masked": _mask(custs[s.customer_id].email) if s.customer_id in custs else "",
                   "email": (custs[s.customer_id].email if full and s.customer_id in custs else None), "subject": s.subject, "sent_at": iso(s.sent_at),
                   "delivery": "smtp" if s.status == "sent" else "simulated", "issue": incs[s.incident_id].title if s.incident_id in incs else ""} for s in sent]
    row = get_plan(db, p.org_id)
    db.commit()
    return {"sent_count": counts.get("sent", 0) + counts.get("sent_simulated", 0), "simulated_count": counts.get("sent_simulated", 0), "draft_count": counts.get("draft", 0) + counts.get("approved", 0),
            "blocked_count": counts.get("blocked", 0), "auto_send": _auto(row, _key(p)), "recipients": recipients, "server_time": iso(utcnow())}


class AutoIn(BaseModel):
    enabled: bool
    delay_minutes: int = Field(default=15, ge=0, le=1440)


@router.put("/emails/auto-send")
def set_auto_send(body: AutoIn, p: Principal = Depends(require("emails:approve")), db: Session = Depends(get_db)):
    row = get_plan(db, p.org_id)
    allm = dict(doc(row).get("email_auto") or {})
    allm[_key(p)] = {"enabled": body.enabled, "delay_minutes": body.delay_minutes}
    save_finance(row, email_auto=allm)
    audit(db, p.org_id, p.actor, "email_auto_send_changed", "plan", p.org_id, None, None, {"scope": _key(p), "enabled": body.enabled, "delay_minutes": body.delay_minutes})
    db.commit()
    return _auto(row, _key(p))


def auto_send_all(db: Session) -> int:
    """Scheduler step: send drafts that are older than the configured delay for every scope with auto-send switched on."""
    from .outreach import _send_one

    sent = 0
    for row in db.scalars(select(OrgPlan)).all():
        rules = {k: v for k, v in (doc(row).get("email_auto") or {}).items() if v.get("enabled")}
        if not rules:
            continue
        cfg = db.scalar(select(MonitoringConfig).where(MonitoringConfig.org_id == row.org_id))
        if not cfg:
            continue
        for key, rule in rules.items():
            cutoff = utcnow() - timedelta(minutes=int(rule.get("delay_minutes", 15)))
            q = select(Communication).where(Communication.org_id == row.org_id, Communication.status.in_(["draft", "approved"]), Communication.holdout.is_(False), Communication.created_at <= cutoff)
            if key != "*":
                cids = {c for c in db.scalars(select(SessionRec.customer_id).where(SessionRec.org_id == row.org_id, SessionRec.site_host == key, SessionRec.customer_id.is_not(None))).all() if c}
                q = q.where(Communication.customer_id.in_(cids or {"-"}))
            for c in db.scalars(q.order_by(Communication.created_at).limit(MAX_PER_RUN)).all():
                try:
                    if _send_one(db, cfg, c, "auto-send") in ("sent", "simulated"):
                        sent += 1
                except Exception:  # noqa: BLE001 - one bad recipient must not stop the batch
                    log.exception("auto-send failed for %s", c.id)
                    db.rollback()
                db.commit()
    return sent



# ───────────────────────── contacts pulled by the extension, and targeted sending ─────────────────────────
class ContactIn(BaseModel):
    site_host: str = Field(max_length=200)
    session_ref: str = Field(max_length=80)
    email: str = Field(max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    source: str = Field(default="page", max_length=30)


@router.post("/contacts/ingest")
def ingest_contact(body: ContactIn, cfg: MonitoringConfig = Depends(ingest_config), db: Session = Depends(get_db)):
    """Extension: an email address the website itself exposes (account element, declared meta tag or mailto link). Stored only for websites whose
    owner accepted the `contacts` consent. Sending still needs the customer's opt-in; the address alone never makes someone contactable."""
    limiter.check(f"contacts:{cfg.id}", 600)
    host = body.site_host.lower().split(":")[0]
    site = db.scalar(select(ConnectedSite).where(ConnectedSite.org_id == cfg.org_id, ConnectedSite.host == host))
    if not site or "contacts" not in (site.consent or {}).get("scopes", []):
        raise HTTPException(403, "This website has not agreed to contact collection")
    cust = db.scalar(select(Customer).where(Customer.org_id == cfg.org_id, Customer.ref == body.session_ref))
    if not cust:
        cust = Customer(org_id=cfg.org_id, ref=body.session_ref)
        db.add(cust)
        db.flush()
    if cust.email != body.email.lower():
        cust.email = body.email.lower()
    sess = db.scalar(select(SessionRec).where(SessionRec.org_id == cfg.org_id, SessionRec.external_id == body.session_ref))
    if sess and not sess.customer_id:
        sess.customer_id, sess.customer_ref = cust.id, cust.ref
    db.commit()
    notify(db, cfg.org_id, {"type": "communication_updated"})
    return {"ok": True}


@router.get("/emails/customers")
def email_customers(p: Principal = Depends(require("read")), db: Session = Depends(get_db)):
    """Everyone who can be emailed from this view, with their waiting drafts, so the operator can pick recipients."""
    q = select(Customer).where(Customer.org_id == p.org_id, Customer.email.is_not(None))
    if p.scoped:
        q = q.where(Customer.id.in_(scp.customer_ids(db, p) or {"-"}))
    custs = db.scalars(q.order_by(Customer.created_at.desc()).limit(500)).all()
    drafts: dict[str, list[str]] = {}
    for c in db.scalars(select(Communication).where(Communication.org_id == p.org_id, Communication.status.in_(["draft", "approved"]), Communication.customer_id.in_({c.id for c in custs} or {"-"}))).all():
        drafts.setdefault(c.customer_id, []).append(c.id)
    full = p.can("emails:approve")
    return {"customers": [{"id": c.id, "ref": c.ref, "email": c.email if full else _mask(c.email), "consent": c.consent, "suppressed": c.suppressed,
                           "last_contacted_at": iso(c.last_contacted_at), "drafts": drafts.get(c.id, [])} for c in custs], "can_send": p.can("emails:approve")}


class BatchIn(BaseModel):
    customer_ids: list[str] = Field(default_factory=list, max_length=500)
    all: bool = False


@router.post("/emails/send-batch")
def send_batch(body: BatchIn, p: Principal = Depends(require("emails:approve")), db: Session = Depends(get_db)):
    """Send the waiting drafts to the chosen customers, or to everyone with a draft. Policy is checked again for every message."""
    from .outreach import _send_one

    cfg = db.scalar(select(MonitoringConfig).where(MonitoringConfig.org_id == p.org_id))
    if not cfg:
        raise HTTPException(404, "No monitoring configuration")
    allowed = scp.customer_ids(db, p) if p.scoped else None
    q = select(Communication).where(Communication.org_id == p.org_id, Communication.status.in_(["draft", "approved"]), Communication.holdout.is_(False))
    if not body.all:
        if not body.customer_ids:
            raise HTTPException(422, "Choose at least one customer, or send to all")
        q = q.where(Communication.customer_id.in_(body.customer_ids))
    if allowed is not None:
        q = q.where(Communication.customer_id.in_(allowed or {"-"}))
    tally = {"sent": 0, "simulated": 0, "blocked": 0, "failed": 0, "remaining": 0}
    for i, c in enumerate(db.scalars(q.order_by(Communication.created_at).limit(200)).all()):
        if i >= 100:
            tally["remaining"] += 1
            continue
        try:
            tally[_send_one(db, cfg, c, p.actor)] += 1
        except Exception:  # noqa: BLE001 - one bad recipient must not stop the batch
            log.exception("batch send failed for %s", c.id)
            db.rollback()
            tally["failed"] += 1
        db.commit()
    return tally
