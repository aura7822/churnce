"""Review-queue scheduling for chunks waiting at the review gate.

Pure functions (no database access) so every algorithm is unit-testable. The pipeline glue lives in
``chunk_pipeline.py``: it loads pending chunks, calls :func:`rank`, then applies :func:`split_active`.

Five algorithms are offered. Each one answers "which chunk should the operator (and the clock) deal with next?".

  fcfs      First come, first served. Oldest chunk first. Predictable and starvation-free.
  edf       Earliest deadline first. The chunk closest to auto-ingestion goes first, so nothing expires unseen.
  priority  Risk priority. Flagged and high-friction chunks (timeouts, errors, unresponsive UI) jump the queue.
  fair      Fair share (round robin). Takes one chunk per customer session in turn, so one noisy session cannot flood the queue.
  hrrn      Highest response ratio next. Balances waiting time against how much evidence a chunk carries; old chunks age upward.

A manual drag-and-drop order (``manual_rank``) always wins: ranked chunks first, in the order the operator set,
then everything else by the chosen algorithm.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Callable, Iterable, Sequence

ALGORITHMS: list[dict[str, str]] = [
    {"id": "fcfs", "name": "First come, first served", "short": "FCFS",
     "how": "Oldest chunk first. Predictable, and nothing waits forever."},
    {"id": "edf", "name": "Earliest deadline first", "short": "EDF",
     "how": "The chunk closest to automatic ingestion goes first, so nothing expires before someone has seen it."},
    {"id": "priority", "name": "Risk priority", "short": "Priority",
     "how": "Flagged chunks and high-friction signals (timeouts, errors, unresponsive UI) jump the queue."},
    {"id": "fair", "name": "Fair share (round robin)", "short": "Fair",
     "how": "One chunk per customer session in turn, so a single noisy session cannot flood the queue."},
    {"id": "hrrn", "name": "Highest response ratio next", "short": "HRRN",
     "how": "Balances waiting time against how much evidence a chunk carries. Older chunks age upward, so none starve."},
]
ALGORITHM_IDS = [a["id"] for a in ALGORITHMS]
DEFAULT_ALGORITHM = "fcfs"
MIN_SLOTS, MAX_SLOTS, DEFAULT_SLOTS = 1, 20, 5

SIGNAL_WEIGHT = {"timeout": 5, "error": 5, "unresponsive": 4, "validation_failure": 3, "slow": 3, "abandoned": 3, "no_results": 2}
SECONDS_PER_EVIDENCE_LINE = 5.0  # HRRN "service time" estimate: reading effort grows with the number of events in the chunk


@dataclass(frozen=True)
class QItem:
    id: str
    session_id: str
    created_at: datetime
    deadline: datetime | None = None  # None = manual review (no clock) or a waiting chunk
    flagged: bool = False
    manual_review: bool = False
    signal: str = ""
    events: int = 1
    manual_rank: float | None = None


def _age(it: QItem, now: datetime) -> float:
    return max(0.0, (now - it.created_at).total_seconds())


def _fcfs(items: Sequence[QItem], now: datetime) -> list[QItem]:
    return sorted(items, key=lambda i: (i.created_at, i.id))


def _edf(items: Sequence[QItem], now: datetime) -> list[QItem]:
    far = datetime.max.replace(tzinfo=items[0].created_at.tzinfo) if items else None
    return sorted(items, key=lambda i: (i.deadline or far, i.created_at, i.id))


def priority_score(i: QItem) -> float:
    return (100.0 if i.flagged else 0.0) + SIGNAL_WEIGHT.get(i.signal, 1) * 10 + min(max(i.events, 1), 12)


def _priority(items: Sequence[QItem], now: datetime) -> list[QItem]:
    return sorted(items, key=lambda i: (-priority_score(i), i.created_at, i.id))


def _fair(items: Sequence[QItem], now: datetime) -> list[QItem]:
    groups: dict[str, list[QItem]] = {}
    for it in _fcfs(items, now):
        groups.setdefault(it.session_id, []).append(it)
    order = sorted(groups.values(), key=lambda g: (g[0].created_at, g[0].id))
    out: list[QItem] = []
    depth = 0
    while len(out) < len(items):
        for g in order:
            if depth < len(g):
                out.append(g[depth])
        depth += 1
    return out


def response_ratio(i: QItem, now: datetime) -> float:
    service = max(1, i.events) * SECONDS_PER_EVIDENCE_LINE
    return (_age(i, now) + service) / service


def _hrrn(items: Sequence[QItem], now: datetime) -> list[QItem]:
    return sorted(items, key=lambda i: (-response_ratio(i, now), i.created_at, i.id))


_ALGOS: dict[str, Callable[[Sequence[QItem], datetime], list[QItem]]] = {
    "fcfs": _fcfs, "edf": _edf, "priority": _priority, "fair": _fair, "hrrn": _hrrn,
}


def normalise_algorithm(name: str | None) -> str:
    return name if name in _ALGOS else DEFAULT_ALGORITHM


def rank(items: Iterable[QItem], algorithm: str | None, now: datetime) -> list[QItem]:
    """Full queue order: manually ordered chunks first (by manual_rank), the rest by the chosen algorithm."""
    items = list(items)
    pinned = sorted((i for i in items if i.manual_rank is not None), key=lambda i: (i.manual_rank, i.created_at, i.id))
    rest = [i for i in items if i.manual_rank is None]
    return pinned + (_ALGOS[normalise_algorithm(algorithm)](rest, now) if rest else [])


def clock_runs(i: QItem) -> bool:
    """True for chunks whose countdown can consume a slot: auto-review and not flagged."""
    return not i.flagged and not i.manual_review


def split_active(ranked: Sequence[QItem], slots: int) -> tuple[list[str], list[str]]:
    """First ``slots`` clock-running chunks are active; the rest wait with a frozen timer.
    Flagged and manual-review chunks have no clock to run, so they never occupy a slot and are always 'active'."""
    slots = max(MIN_SLOTS, min(MAX_SLOTS, int(slots)))
    active: list[str] = []
    waiting: list[str] = []
    used = 0
    for it in ranked:
        if not clock_runs(it):
            active.append(it.id)
        elif used < slots:
            active.append(it.id)
            used += 1
        else:
            waiting.append(it.id)
    return active, waiting


def eta_seconds(ranked: Sequence[QItem], slots: int, review_seconds: int) -> dict[str, int]:
    """Rough wait before each waiting chunk's own countdown starts (one 'wave' of ``review_seconds`` per ``slots`` chunks)."""
    slots = max(MIN_SLOTS, min(MAX_SLOTS, int(slots)))
    out: dict[str, int] = {}
    n = 0
    for it in ranked:
        if not clock_runs(it):
            continue
        out[it.id] = (n // slots) * review_seconds
        n += 1
    return out
