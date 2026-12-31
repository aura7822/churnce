"""Chunk lifecycle: review gate, validation, embedding and indexing.

Every transition is a conditional UPDATE (claim), so concurrent workers or retried requests
can never double-process a chunk. The database *is* the durable work queue.
"""

from __future__ import annotations

import logging
from datetime import timedelta
from typing import Iterable

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from . import chunk_queue as cq
from . import rust_core
from .audit import audit
from .config import get_settings
from .database import notify
from .enums import STAGE_OF_STATE, ChunkState
from .models import Chunk, MonitoringConfig
from .privacy import redact, scan
from .rag.embeddings import get_embedder
from .rag.store import upsert_chunk_evidence
from .utils import iso, utcnow

log = logging.getLogger("churnce.pipeline")
settings = get_settings()

HOLD_SECONDS = 15
EXTEND_SECONDS = 30
MAX_DEADLINE_AHEAD_SECONDS = 600  # a countdown can never be pushed more than 10 minutes into the future
MAX_INGEST_ATTEMPTS = 3
MAX_SUMMARY_CHARS = 600


class PipelineError(Exception):
    def __init__(self, message: str, status_code: int = 409) -> None:
        super().__init__(message)
        self.status_code = status_code


def claim(db: Session, chunk_id: str, from_states: Iterable[str], to_state: str, actor: str = "system", **extra) -> Chunk | None:
    """Atomically move a chunk between states. Returns the refreshed chunk, or None if lost the race."""
    now = utcnow()
    prev = db.scalar(select(Chunk.state).where(Chunk.id == chunk_id))
    res = db.execute(
        update(Chunk)
        .where(Chunk.id == chunk_id, Chunk.state.in_(list(from_states)))
        .values(state=to_state, updated_at=now, **extra)
        .execution_options(synchronize_session=False)
    )
    if res.rowcount != 1:
        return None
    chunk = db.get(Chunk, chunk_id)
    db.refresh(chunk)
    audit(db, chunk.org_id, actor, "chunk_state", "chunk", chunk.id, prev, to_state)
    notify(
        db,
        chunk.org_id,
        {
            "type": "pipeline_stage_changed",
            "chunk_id": chunk.id,
            "previous_stage": STAGE_OF_STATE.get(prev or "", "created"),
            "current_stage": STAGE_OF_STATE[to_state],
            "state": to_state,
            "version": chunk.version,
            "timestamp": iso(now),
        },
    )
    return chunk


def _get(db: Session, chunk_id: str, org_id: str) -> Chunk:
    chunk = db.get(Chunk, chunk_id)
    if not chunk or chunk.org_id != org_id:
        raise PipelineError("Chunk not found", 404)
    return chunk


# ── Operator actions ───────────────────────────────────────────────────────────
def hold(db: Session, org_id: str, chunk_id: str) -> Chunk:
    """Heartbeat from the dashboard while an operator is editing: pauses the countdown."""
    chunk = _get(db, chunk_id, org_id)
    if chunk.state != ChunkState.PENDING_REVIEW:
        raise PipelineError(f"Chunk is {chunk.state}; nothing to hold")
    chunk.hold_until = utcnow() + timedelta(seconds=HOLD_SECONDS)
    return chunk


def extend(db: Session, org_id: str, chunk_id: str, actor: str, seconds: int = EXTEND_SECONDS) -> Chunk:
    """Push the backend countdown out by `seconds`. The deadline stays a database column, so the
    extension is honoured even if every dashboard is closed. Manual-review chunks have no timer."""
    chunk = _get(db, chunk_id, org_id)
    if chunk.state != ChunkState.PENDING_REVIEW:
        raise PipelineError(f"Chunk is {chunk.state}; only chunks pending review can be extended")
    if chunk.waiting:
        raise PipelineError("This chunk is waiting for a free review slot; its countdown has not started")
    if chunk.review_mode == "manual" or chunk.review_deadline is None:
        raise PipelineError("This chunk is in manual review and has no countdown to extend")
    now = chunk.paused_at or utcnow()  # while paused, time is frozen at the pause instant
    base = max(chunk.review_deadline, now)  # extending an already-lapsed deadline restarts from now
    new_deadline = min(base + timedelta(seconds=seconds), now + timedelta(seconds=MAX_DEADLINE_AHEAD_SECONDS))
    res = db.execute(
        update(Chunk)
        .where(Chunk.id == chunk.id, Chunk.state == ChunkState.PENDING_REVIEW)
        .values(review_deadline=new_deadline, updated_at=now)
        .execution_options(synchronize_session=False)
    )
    if res.rowcount != 1:  # the timer or another operator moved the chunk first
        raise PipelineError("Chunk changed state before the extension applied")
    db.refresh(chunk)
    audit(db, org_id, actor, "chunk_extended", "chunk", chunk.id, chunk.state, chunk.state, {"seconds": seconds, "deadline": iso(new_deadline)})
    notify(
        db,
        org_id,
        {
            "type": "pipeline_stage_changed",
            "chunk_id": chunk.id,
            "previous_stage": "review",
            "current_stage": "review",
            "state": chunk.state,
            "version": chunk.version,
            "timestamp": iso(now),
        },
    )
    return chunk


def edit(db: Session, org_id: str, chunk_id: str, actor: str, version: int, summary: str | None, events: list[str] | None) -> Chunk:
    chunk = _get(db, chunk_id, org_id)
    if chunk.version != version:
        raise PipelineError(f"Stale edit: chunk is at version {chunk.version}, request was for {version}")
    if chunk.state not in (ChunkState.PENDING_REVIEW, ChunkState.REJECTED):
        raise PipelineError(f"Chunk is {chunk.state} and can no longer be edited")
    prev = chunk.state

    new_summary, s_found = redact((summary if summary is not None else chunk.summary).strip()[:MAX_SUMMARY_CHARS])
    if not new_summary:
        raise PipelineError("Summary cannot be empty", 422)
    new_events = list(chunk.events)
    e_found: dict[str, int] = {}
    if events is not None:
        new_events = []
        for line in events[:40]:
            clean, found = redact(line.strip()[:240])
            for k, v in found.items():
                e_found[k] = e_found.get(k, 0) + v
            if clean:
                new_events.append(clean)
    changed = new_summary != chunk.summary or new_events != chunk.events
    if not changed:
        return chunk

    # Compare-and-swap on version: a concurrent edit or auto-approval wins, we fail cleanly.
    res = db.execute(
        update(Chunk)
        .where(Chunk.id == chunk.id, Chunk.version == version, Chunk.state.in_([ChunkState.PENDING_REVIEW, ChunkState.REJECTED]))
        .values(
            summary=new_summary,
            events=new_events,
            version=version + 1,
            state=ChunkState.PENDING_REVIEW,
            sensitivity_status="filtered" if (s_found or e_found or chunk.sensitivity_status != "clean") else "clean",
            validation_errors=[],
            edited_by=actor,
            hold_until=utcnow() + timedelta(seconds=HOLD_SECONDS),
            review_deadline=None
            if chunk.review_mode == "manual"
            else utcnow() + timedelta(seconds=_review_seconds(db, org_id)),
            updated_at=utcnow(),
        )
        .execution_options(synchronize_session=False)
    )
    if res.rowcount != 1:
        raise PipelineError("Chunk changed while you were editing; reload and retry")
    db.refresh(chunk)
    audit(db, org_id, actor, "chunk_edited", "chunk", chunk.id, prev, ChunkState.PENDING_REVIEW, {"version": chunk.version})
    notify(
        db,
        org_id,
        {
            "type": "pipeline_stage_changed",
            "chunk_id": chunk.id,
            "previous_stage": STAGE_OF_STATE[prev],
            "current_stage": "review",
            "state": ChunkState.PENDING_REVIEW,
            "version": chunk.version,
            "timestamp": iso(utcnow()),
        },
    )
    return chunk


# ── Review queue: scheduling, slots, timers ───────────────────────────────────
MIN_TIMER_SECONDS = 5


def _cfg(db: Session, org_id: str) -> MonitoringConfig | None:
    return db.scalar(select(MonitoringConfig).where(MonitoringConfig.org_id == org_id))


def queue_settings(db: Session, org_id: str) -> dict:
    cfg = _cfg(db, org_id)
    return {
        "algorithm": cq.normalise_algorithm(getattr(cfg, "scheduler", None)),
        "slots": max(cq.MIN_SLOTS, min(cq.MAX_SLOTS, int(getattr(cfg, "queue_slots", None) or cq.DEFAULT_SLOTS))),
        "review_seconds": (cfg.review_seconds if cfg else None) or settings.review_seconds,
        "paused": bool(getattr(cfg, "queue_paused", False)),
    }


def _qitem(c: Chunk) -> cq.QItem:
    rejected = c.state == ChunkState.REJECTED  # failed validation: needs a human, never has a clock
    return cq.QItem(
        id=c.id, session_id=c.session_id, created_at=c.created_at, deadline=c.review_deadline,
        flagged=c.sensitivity_status == "flagged" or rejected, manual_review=c.review_mode == "manual" or rejected,
        signal=c.signal or "", events=len(c.events or []) or 1, manual_rank=c.manual_rank,
    )


def pending_rows(db: Session, org_id: str, site_session_ids: Iterable[str] | None = None) -> list[Chunk]:
    q = select(Chunk).where(Chunk.org_id == org_id, Chunk.state.in_([ChunkState.PENDING_REVIEW, ChunkState.REJECTED]))
    if site_session_ids is not None:
        q = q.where(Chunk.session_id.in_(list(site_session_ids)))
    return list(db.scalars(q.limit(500)).all())


def _plan(items: list[cq.QItem], st: dict, now) -> tuple[list[cq.QItem], list[str], list[str], dict[str, int]]:
    """Order, active/waiting split and ETAs. The Rust engine does this when it is available; Python is the fallback and the reference."""
    got = rust_core.plan_queue(items, st["algorithm"], st["slots"], st["review_seconds"], now)
    if got:
        by_id = {i.id: i for i in items}
        if set(got["order"]) == set(by_id) and len(got["order"]) == len(by_id):
            return [by_id[i] for i in got["order"]], got["active"], got["waiting"], {k: int(v) for k, v in got["eta"].items()}
    ranked = cq.rank(items, st["algorithm"], now)
    active, waiting = cq.split_active(ranked, st["slots"])
    return ranked, active, waiting, cq.eta_seconds(ranked, st["slots"], st["review_seconds"])


def ranked_queue(db: Session, org_id: str, rows: list[Chunk] | None = None) -> tuple[list[Chunk], dict]:
    """Queue order for the pending chunks plus the settings and per-chunk extras the dashboard shows."""
    st = queue_settings(db, org_id)
    rows = pending_rows(db, org_id) if rows is None else rows
    now = utcnow()
    ranked, _, _, eta = _plan([_qitem(c) for c in rows], st, now)
    by_id = {c.id: c for c in rows}
    st = {**st, "eta": eta, "manual": any(c.manual_rank is not None for c in rows)}
    return [by_id[i.id] for i in ranked], st


def rebalance(db: Session, org_id: str) -> None:
    """Keep exactly ``slots`` countdowns running. Chunks beyond the slots wait with no deadline; a chunk promoted
    out of the waiting line gets a fresh full countdown, so the timer an operator sees is always one that is really running."""
    rows = pending_rows(db, org_id)
    if not rows:
        return
    st = queue_settings(db, org_id)
    now = utcnow()
    _, _, waiting, _ = _plan([_qitem(c) for c in rows], st, now)
    wait_ids = set(waiting)
    for c in rows:
        if c.id in wait_ids:
            if not c.waiting or c.review_deadline is not None:
                c.waiting, c.review_deadline = True, None
        elif c.waiting:
            c.waiting, c.hold_until = False, None
            c.review_deadline = now + timedelta(seconds=st["review_seconds"])
            if not c.armed and c.paused_at is None:
                c.paused_at = now  # nobody has opened the page yet: promoted chunks stay frozen too
        if st["paused"] and c.id not in wait_ids and c.review_mode == "auto" and c.review_deadline is not None and c.paused_at is None:
            c.paused_at = now  # new chunks join a paused queue frozen


def _require_adjustable(chunk: Chunk) -> None:
    if chunk.state != ChunkState.PENDING_REVIEW:
        raise PipelineError(f"Chunk is {chunk.state}; only chunks pending review have a countdown")
    if chunk.review_mode == "manual":
        raise PipelineError("This chunk is in manual review and has no countdown")
    if chunk.waiting:
        raise PipelineError("This chunk is waiting for a free review slot; its countdown has not started")


def set_timer(db: Session, org_id: str, chunk_id: str, actor: str, seconds: int) -> Chunk:
    """Set one chunk's countdown to exactly ``seconds`` from now (5 s to 10 min)."""
    seconds = int(seconds)
    if not MIN_TIMER_SECONDS <= seconds <= MAX_DEADLINE_AHEAD_SECONDS:
        raise PipelineError(f"Choose between {MIN_TIMER_SECONDS} and {MAX_DEADLINE_AHEAD_SECONDS} seconds", 422)
    chunk = _get(db, chunk_id, org_id)
    _require_adjustable(chunk)
    now = chunk.paused_at or utcnow()
    chunk.review_deadline, chunk.hold_until, chunk.updated_at = now + timedelta(seconds=seconds), None, utcnow()
    audit(db, org_id, actor, "chunk_timer_set", "chunk", chunk.id, chunk.state, chunk.state, {"seconds": seconds})
    return chunk


def bulk_timer(db: Session, org_id: str, actor: str, seconds: int, mode: str = "set", ids: list[str] | None = None) -> int:
    """Adjust the countdowns of every running chunk in one step (or just ``ids``). ``set`` makes them all read
    ``seconds`` from now; ``add`` pushes each one out by ``seconds`` (capped at 10 minutes ahead)."""
    seconds = int(seconds)
    if mode not in ("set", "add", "sub"):
        raise PipelineError("mode must be 'set', 'add' or 'sub'", 422)
    if not (MIN_TIMER_SECONDS if mode == "set" else 1) <= seconds <= MAX_DEADLINE_AHEAD_SECONDS:
        raise PipelineError(f"Choose between {MIN_TIMER_SECONDS if mode == 'set' else 1} and {MAX_DEADLINE_AHEAD_SECONDS} seconds", 422)
    real_now = utcnow()
    cap = real_now + timedelta(seconds=MAX_DEADLINE_AHEAD_SECONDS)
    n = 0
    for c in pending_rows(db, org_id):
        if ids is not None and c.id not in ids:
            continue
        if c.state != ChunkState.PENDING_REVIEW or c.review_mode == "manual" or c.waiting or c.review_deadline is None:
            continue
        now = c.paused_at or real_now
        base = max(c.review_deadline, now)
        if mode == "set":
            c.review_deadline = now + timedelta(seconds=seconds)
        elif mode == "add":
            c.review_deadline = min(base + timedelta(seconds=seconds), cap)
        else:  # subtract, but never below 1 s of remaining time so nothing auto-approves by surprise
            c.review_deadline = max(c.review_deadline - timedelta(seconds=seconds), now + timedelta(seconds=1))
        c.hold_until, c.updated_at = None, real_now
        n += 1
    if n:
        audit(db, org_id, actor, "chunk_timers_bulk", "chunk", "*", None, None, {"seconds": seconds, "mode": mode, "chunks": n})
    return n


def arm_chunks(db: Session, org_id: str) -> int:
    """A person has opened the Chunks page: start the countdown of every chunk reported since they last looked.
    A chunk that is also under a global hold stays frozen until that hold is released."""
    st = queue_settings(db, org_id)
    now = utcnow()
    n = 0
    for c in pending_rows(db, org_id):
        if c.armed:
            continue
        c.armed = True
        if c.paused_at is not None and not st["paused"]:
            if c.review_deadline is not None:
                c.review_deadline = now + (c.review_deadline - c.paused_at)  # exactly the time it had left when frozen
            c.paused_at = None
        n += 1
    if n:
        notify(db, org_id, {"type": "pipeline_stage_changed", "armed": n})
    return n


def pause_all(db: Session, org_id: str, actor: str) -> int:
    """Global hold: freeze every running countdown. The setting persists, so chunks that arrive or are promoted later are frozen too."""
    cfg = _cfg(db, org_id)
    if cfg is None:
        raise PipelineError("Monitoring is not configured for this organisation", 409)
    cfg.queue_paused = True
    now = utcnow()
    n = 0
    for c in pending_rows(db, org_id):
        if c.state == ChunkState.PENDING_REVIEW and c.review_mode == "auto" and not c.waiting and c.review_deadline is not None and c.paused_at is None:
            c.paused_at = now
            n += 1
    audit(db, org_id, actor, "chunk_queue_paused", "monitoring_config", cfg.id, None, None, {"chunks": n})
    return n


def resume_all(db: Session, org_id: str, actor: str) -> int:
    """Release the global hold. Every frozen countdown continues with exactly the time it had left."""
    cfg = _cfg(db, org_id)
    if cfg is None:
        raise PipelineError("Monitoring is not configured for this organisation", 409)
    cfg.queue_paused = False
    now = utcnow()
    n = 0
    for c in pending_rows(db, org_id):
        if c.paused_at is not None and c.armed:
            if c.review_deadline is not None:
                c.review_deadline = c.review_deadline + (now - c.paused_at)
            c.paused_at = None
            n += 1
    audit(db, org_id, actor, "chunk_queue_resumed", "monitoring_config", cfg.id, None, None, {"chunks": n})
    return n


def set_queue(db: Session, org_id: str, actor: str, algorithm: str | None = None, slots: int | None = None, review_seconds: int | None = None) -> dict:
    cfg = _cfg(db, org_id)
    if cfg is None:
        raise PipelineError("Monitoring is not configured for this organisation", 409)
    changed: dict = {}
    if algorithm is not None:
        if algorithm not in cq.ALGORITHM_IDS:
            raise PipelineError(f"Unknown algorithm. Choose one of: {', '.join(cq.ALGORITHM_IDS)}", 422)
        cfg.scheduler = algorithm
        for c in pending_rows(db, org_id):  # picking an algorithm hands the order back to it
            c.manual_rank = None
        changed["algorithm"] = algorithm
    if slots is not None:
        if not cq.MIN_SLOTS <= int(slots) <= cq.MAX_SLOTS:
            raise PipelineError(f"Slots must be {cq.MIN_SLOTS} to {cq.MAX_SLOTS}", 422)
        cfg.queue_slots = int(slots)
        changed["slots"] = int(slots)
    if review_seconds is not None:
        if not MIN_TIMER_SECONDS <= int(review_seconds) <= 300:
            raise PipelineError(f"Default timer must be {MIN_TIMER_SECONDS} to 300 seconds", 422)
        cfg.review_seconds = int(review_seconds)
        changed["review_seconds"] = int(review_seconds)
    cfg.updated_at = utcnow()
    db.flush()
    rebalance(db, org_id)
    if changed:
        audit(db, org_id, actor, "chunk_queue_settings", "monitoring_config", cfg.id, None, None, changed)
    return queue_settings(db, org_id)


def reorder(db: Session, org_id: str, actor: str, ids: list[str]) -> int:
    """Pin the queue to the order the operator dragged it into. Unlisted chunks keep following the algorithm, behind the pinned ones."""
    if len(set(ids)) != len(ids):
        raise PipelineError("Duplicate chunk in the order", 422)
    rows = {c.id: c for c in pending_rows(db, org_id)}
    unknown = [i for i in ids if i not in rows]
    if unknown:
        raise PipelineError("Some chunks are no longer in the review queue; reload and try again", 409)
    for c in rows.values():
        c.manual_rank = None
    for pos, cid in enumerate(ids):
        rows[cid].manual_rank = float(pos)
    db.flush()
    rebalance(db, org_id)
    audit(db, org_id, actor, "chunk_queue_reordered", "chunk", "*", None, None, {"chunks": len(ids)})
    return len(ids)


def release_manual_order(db: Session, org_id: str, actor: str) -> None:
    for c in pending_rows(db, org_id):
        c.manual_rank = None
    db.flush()
    rebalance(db, org_id)
    audit(db, org_id, actor, "chunk_queue_order_cleared", "chunk", "*", None, None, {})


def _review_seconds(db: Session, org_id: str) -> int:
    cfg = db.scalar(select(MonitoringConfig).where(MonitoringConfig.org_id == org_id))
    return (cfg.review_seconds if cfg else None) or settings.review_seconds


def approve(db: Session, org_id: str, chunk_id: str, actor: str, version: int | None = None) -> Chunk:
    chunk = _get(db, chunk_id, org_id)
    if version is not None and chunk.version != version:
        raise PipelineError(f"Stale approval: chunk is at version {chunk.version}")
    got = claim(
        db,
        chunk_id,
        [ChunkState.PENDING_REVIEW, ChunkState.REJECTED],
        ChunkState.APPROVED,
        actor,
        approved_at=utcnow(),
        approved_by=actor,
        hold_until=None,
    )
    if got is None:
        raise PipelineError(f"Chunk is {chunk.state} and cannot be approved")
    validate(db, got)
    return got


def discard(db: Session, org_id: str, chunk_id: str, actor: str) -> Chunk:
    chunk = _get(db, chunk_id, org_id)
    got = claim(db, chunk_id, [ChunkState.PENDING_REVIEW, ChunkState.REJECTED], ChunkState.DISCARDED, actor)
    if got is None:
        raise PipelineError(f"Chunk is {chunk.state} and cannot be discarded")
    return got


# ── Validation ─────────────────────────────────────────────────────────────────
def validate(db: Session, chunk: Chunk) -> Chunk:
    """Schema, privacy and access checks. Failing chunks never reach the vector index."""
    got = claim(db, chunk.id, [ChunkState.APPROVED], ChunkState.VALIDATING)
    if got is None:
        return chunk
    errors: list[str] = []
    if not got.summary.strip():
        errors.append("schema: summary is empty")
    if not isinstance(got.events, list) or not got.events or not all(isinstance(x, str) for x in got.events):
        errors.append("schema: events must be a non-empty list of strings")
    if not got.source_event_ids:
        errors.append("provenance: chunk has no source events")
    found = scan(got.summary + "\n" + "\n".join(got.events))
    if found:
        errors.append("privacy: sensitive content detected (" + ", ".join(sorted(found)) + ")")
    if errors:
        got = claim(db, got.id, [ChunkState.VALIDATING], ChunkState.REJECTED, "validator", validation_errors=errors, sensitivity_status="flagged" if found else got.sensitivity_status)
        return got
    return claim(db, got.id, [ChunkState.VALIDATING], ChunkState.QUEUED, "validator", validation_errors=[]) or got


# ── Indexing ───────────────────────────────────────────────────────────────────
def chunk_text(chunk: Chunk) -> str:
    obs = chunk.observations or {}
    facts = ", ".join(f"{k.replace('_', ' ')}: {v}" for k, v in obs.items() if v not in (None, "", False) or k.startswith("workflow"))
    return f"{chunk.summary}\nJourney stage: {chunk.journey_stage}. Signal: {chunk.signal or 'none'}.\n" + "\n".join(
        f"- {line}" for line in chunk.events
    ) + f"\nObservations: {facts}"


def index_chunk(db: Session, chunk_id: str) -> Chunk | None:
    got = claim(db, chunk_id, [ChunkState.QUEUED], ChunkState.EMBEDDING)
    if got is None:
        return None
    embedder = get_embedder()
    try:
        text = chunk_text(got)
        if scan(text):  # defence in depth: never embed something the scanner would flag
            raise ValueError("privacy scan failed at indexing time")
        vec = embedder.embed_passages([text])[0]
        upsert_chunk_evidence(db, got, text, vec, embedder.name)
    except Exception as exc:
        attempts = got.ingest_attempts + 1
        log.warning("indexing %s failed (attempt %s): %s", got.id, attempts, exc)
        if attempts >= MAX_INGEST_ATTEMPTS:
            return claim(
                db, got.id, [ChunkState.EMBEDDING], ChunkState.REJECTED, "indexer",
                ingest_attempts=attempts, validation_errors=[f"indexing: {str(exc)[:200]}"],
            )
        return claim(
            db, got.id, [ChunkState.EMBEDDING], ChunkState.QUEUED, "indexer",
            ingest_attempts=attempts, next_attempt_at=utcnow() + timedelta(seconds=2**attempts),
        )
    got = claim(db, got.id, [ChunkState.EMBEDDING], ChunkState.INDEXED, "indexer", indexed_at=utcnow())
    got = claim(db, got.id, [ChunkState.INDEXED], ChunkState.AVAILABLE, "indexer") or got
    from .intelligence import attach_chunk

    attach_chunk(db, got)
    return got


# ── Scheduler sweeps ───────────────────────────────────────────────────────────
def sweep_review_gate(db: Session) -> int:
    """Auto-approve privacy-filtered chunks whose backend countdown has elapsed, in review-queue order.

    The timer lives here, not in the browser: closing the dashboard never stalls the pipeline.
    Flagged chunks, manual-review chunks and chunks still waiting for a slot are never approved by the clock.
    """
    now = utcnow()
    for org_id in db.scalars(select(Chunk.org_id).where(Chunk.state == ChunkState.PENDING_REVIEW).distinct()).all():
        rebalance(db, org_id)
    db.flush()
    rows = db.scalars(
        select(Chunk)
        .where(
            Chunk.state == ChunkState.PENDING_REVIEW,
            Chunk.review_mode == "auto",
            Chunk.waiting.is_(False),
            Chunk.paused_at.is_(None),
            Chunk.review_deadline.is_not(None),
            Chunk.review_deadline <= now,
            Chunk.sensitivity_status != "flagged",
        )
        .limit(100)
    ).all()
    order: dict[str, int] = {}
    for org_id in {c.org_id for c in rows}:
        ranked, _ = ranked_queue(db, org_id)
        order.update({c.id: i for i, c in enumerate(ranked)})
    rows.sort(key=lambda c: order.get(c.id, 10**6))
    n = 0
    for c in rows:
        if c.hold_until and c.hold_until > now:
            continue  # operator is mid-edit
        try:
            got = claim(
                db, c.id, [ChunkState.PENDING_REVIEW], ChunkState.APPROVED, "auto-policy",
                approved_at=now, approved_by="auto-policy",
            )
            if got:
                validate(db, got)
                n += 1
        except Exception:  # one bad chunk must not stall the sweep
            log.exception("auto-approval failed for %s", c.id)
    return n


def sweep_indexing(db: Session, limit: int = 20) -> int:
    now = utcnow()
    ids = list(
        db.scalars(
            select(Chunk.id)
            .where(Chunk.state == ChunkState.QUEUED, (Chunk.next_attempt_at.is_(None)) | (Chunk.next_attempt_at <= now))
            .order_by(Chunk.updated_at)
            .limit(limit)
        )
    )
    n = 0
    for cid in ids:
        try:
            if index_chunk(db, cid):
                n += 1
            db.commit()
        except Exception:
            db.rollback()
            log.exception("indexing crashed for %s", cid)
    return n
