from __future__ import annotations

import logging
import time
from contextlib import contextmanager
from typing import Any, Iterator

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import get_settings

settings = get_settings()


class Base(DeclarativeBase):
    pass


log = logging.getLogger("churnce.db")


def _make_engine(url: str):
    """Build an engine tuned for the target: SQLite (dev/tests), self-hosted PostgreSQL, or Neon.

    Neon specifics: TLS is mandatory; idle connections are dropped when the compute suspends, so connections
    are pre-pinged and recycled early; the pooled endpoint (PgBouncer, transaction mode) cannot keep
    server-side prepared statements, so psycopg's automatic preparing is switched off; and the pooler rejects
    the "options" start-up parameter, so no per-connection settings are sent there.
    """
    kwargs: dict[str, Any] = {"pool_pre_ping": True}
    if url.startswith("sqlite"):
        kwargs["connect_args"] = {"check_same_thread": False, "timeout": 30}
    else:
        connect_args: dict[str, Any] = {
            "connect_timeout": settings.db_connect_timeout_seconds,
            "keepalives": 1, "keepalives_idle": 30, "keepalives_interval": 10, "keepalives_count": 5,
        }
        if settings.uses_pooler:
            connect_args["prepare_threshold"] = None
        kwargs.update(
            pool_size=settings.db_pool_size, max_overflow=settings.db_max_overflow,
            pool_recycle=settings.db_pool_recycle_seconds, pool_timeout=settings.db_pool_timeout_seconds,
            connect_args=connect_args,
        )
    eng = create_engine(url, **kwargs)
    if url.startswith("sqlite"):

        @event.listens_for(eng, "connect")
        def _pragmas(dbapi_conn, _record):  # noqa: ANN001
            cur = dbapi_conn.cursor()
            cur.execute("PRAGMA journal_mode=WAL")
            cur.execute("PRAGMA foreign_keys=ON")
            cur.execute("PRAGMA busy_timeout=30000")
            cur.close()

    return eng


engine = _make_engine(settings.sqlalchemy_url)
# DDL engine: the direct (non-pooled) endpoint when one is configured, otherwise the normal engine.
admin_engine = _make_engine(settings.sqlalchemy_url_direct) if settings.database_url_direct and not settings.is_sqlite else engine


def wait_until_ready(eng=None, attempts: int | None = None) -> None:
    """Block until the database answers. A scaled-to-zero Neon compute takes a few seconds to wake."""
    eng = eng or admin_engine
    attempts = attempts or settings.db_startup_attempts
    for n in range(1, attempts + 1):
        try:
            with eng.connect() as conn:
                conn.execute(text("SELECT 1"))
            return
        except Exception as exc:  # noqa: BLE001
            if n == attempts:
                raise
            delay = min(2 ** (n - 1), 8)
            log.warning("database not ready (attempt %d/%d): %s; retrying in %ds", n, attempts, str(exc).splitlines()[0][:160], delay)
            time.sleep(delay)


def ping() -> dict[str, Any]:
    """Round-trip latency of SELECT 1 on a pooled connection, plus pool occupancy. Never raises."""
    started = time.perf_counter()
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        ok, error = True, None
    except Exception as exc:  # noqa: BLE001
        ok, error = False, str(exc).splitlines()[0][:200]
    latency = round((time.perf_counter() - started) * 1000, 1)
    pool: dict[str, Any] = {}
    try:
        p = engine.pool
        pool = {"size": p.size(), "in_use": p.checkedout(), "overflow": p.overflow()}  # type: ignore[attr-defined]
    except Exception:  # noqa: BLE001  (SQLite's pool has no such counters)
        pass
    return {"ok": ok, "latency_ms": latency, "error": error, "pool": pool}


SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


@contextmanager
def session_scope() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


# ── Transactional outbox for realtime messages ─────────────────────────────────
# Messages are queued on the session and only published once the transaction has
# committed, so the dashboard never refetches state that is not yet visible.
def notify(db: Session, org_id: str, payload: dict[str, Any]) -> None:
    db.info.setdefault("outbox", []).append((org_id, payload))


@event.listens_for(Session, "after_commit")
def _flush_outbox(session: Session) -> None:
    messages = session.info.pop("outbox", None)
    if not messages:
        return
    from .realtime import hub

    for org_id, payload in messages:
        hub.publish(org_id, payload)


@event.listens_for(Session, "after_rollback")
def _drop_outbox(session: Session) -> None:
    session.info.pop("outbox", None)


# Columns added after first release. `create_all` never alters an existing table, so a database created earlier (for example on Neon)
# gets them here. Purely additive and idempotent: nothing is dropped or rewritten.
ADDED_COLUMNS: list[tuple[str, str, str]] = [
    ("connected_sites", "site_type", "VARCHAR(30) DEFAULT 'other'"),
    ("connected_sites", "plan", "VARCHAR(10) DEFAULT 'free'"),
    ("connected_sites", "plan_period", "VARCHAR(10) DEFAULT 'trial'"),
    ("connected_sites", "plan_started_at", "TIMESTAMP NULL"),
    ("connected_sites", "plan_ends_at", "TIMESTAMP NULL"),
    ("connected_sites", "status", "VARCHAR(12) DEFAULT 'active'"),
    ("connected_sites", "status_note", "VARCHAR(200) DEFAULT ''"),
    ("finance_txns", "bank", "VARCHAR(40) DEFAULT ''"),
    ("finance_txns", "due_at", "TIMESTAMP NULL"),
    ("chunks", "manual_rank", "DOUBLE PRECISION NULL"),
    ("chunks", "paused_at", "TIMESTAMP NULL"),
    ("monitoring_configs", "queue_paused", "BOOLEAN DEFAULT FALSE"),
    ("chunks", "waiting", "BOOLEAN DEFAULT FALSE"),
    ("chunks", "armed", "BOOLEAN DEFAULT TRUE"),
    ("monitoring_configs", "scheduler", "VARCHAR(20) DEFAULT 'fcfs'"),
    ("monitoring_configs", "queue_slots", "INTEGER DEFAULT 5"),
]


def add_missing_columns() -> None:
    from sqlalchemy import inspect

    insp = inspect(admin_engine)
    for table, column, ddl in ADDED_COLUMNS:
        try:
            if table not in insp.get_table_names() or column in {c["name"] for c in insp.get_columns(table)}:
                continue
            with admin_engine.begin() as conn:
                conn.execute(text(f'ALTER TABLE {table} ADD COLUMN {column} {ddl}'))
            log.info("schema: added %s.%s", table, column)
        except Exception as exc:  # noqa: BLE001
            log.warning("schema: could not add %s.%s (%s)", table, column, str(exc).splitlines()[0][:160])
