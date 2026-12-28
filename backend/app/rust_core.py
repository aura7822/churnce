"""Bridge to the Rust compute engine (backend/engine-rs, binary ``churnce-engine``).

The engine owns review-queue scheduling, PII redaction and the hosted-LLM calls. Every request carries the engine API key
(``CHURNCE_ENGINE_KEY``); the Gemini and NVIDIA provider keys are passed to the engine's environment only, never on a command line.
Each function returns ``None`` when the engine is unavailable (disabled, binary missing, key not configured, spawn failure) so the
caller can run its Python implementation; real provider errors raise ``EngineError`` instead of being hidden.

Binary resolution: $CHURNCE_ENGINE_BIN, engine-rs/target/release/churnce-engine, then PATH."""
from __future__ import annotations

import json
import logging
import os
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

from .config import get_settings

log = logging.getLogger("churnce.engine")
_ROOT = Path(__file__).resolve().parent.parent / "engine-rs"
_warned: set[str] = set()


class EngineError(RuntimeError):
    """The engine ran and reported a failure (for example a provider rejected the request)."""


def binary() -> str | None:
    for cand in (os.environ.get("CHURNCE_ENGINE_BIN"), str(_ROOT / "target" / "release" / "churnce-engine"), shutil.which("churnce-engine")):
        if cand and os.path.isfile(cand) and os.access(cand, os.X_OK):
            return cand
    return None


def _warn_once(key: str, msg: str) -> None:
    if key not in _warned:
        _warned.add(key)
        log.warning(msg)


def ready() -> bool:
    s = get_settings()
    if not s.engine_enabled or binary() is None:
        return False
    if not s.churnce_engine_key:
        _warn_once("nokey", "Rust engine found but CHURNCE_ENGINE_KEY is not set; using the Python implementations. Generate one with: churnce-engine keygen")
        return False
    return True


def _call(op: str, payload: dict[str, Any], *, timeout: float | None = None) -> dict[str, Any] | None:
    if not ready():
        return None
    s = get_settings()
    env = {k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "TMPDIR", "SSL_CERT_FILE", "CURL_CA_BUNDLE", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY")}
    env["CHURNCE_ENGINE_KEY"] = s.churnce_engine_key
    if s.gemini_api_key:
        env["GEMINI_API_KEY"] = s.gemini_api_key
    if s.nvidia_api_key:
        env["NVIDIA_API_KEY"] = s.nvidia_api_key
    body = json.dumps({"op": op, "engine_key": s.churnce_engine_key, **payload}).encode()
    try:
        r = subprocess.run([binary() or "churnce-engine"], input=body, capture_output=True, env=env, timeout=timeout or s.engine_timeout_seconds, check=False)
    except (OSError, subprocess.SubprocessError) as exc:
        _warn_once("spawn", f"Rust engine could not run: {exc}")
        return None
    try:
        out = json.loads(r.stdout or b"{}")
    except ValueError:
        _warn_once("garbled", "Rust engine returned unreadable output")
        return None
    if r.returncode == 3:
        _warn_once("auth", "Rust engine rejected the key: CHURNCE_ENGINE_KEY does not match the engine's configured key")
        return None
    if r.returncode != 0:
        raise EngineError(str(out.get("error", f"engine exited with {r.returncode}"))[:400])
    return out


def _ts(d: datetime | None) -> float | None:
    if d is None:
        return None
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).timestamp()


def plan_queue(items: Iterable[Any], algorithm: str | None, slots: int, review_seconds: int, now: datetime) -> dict[str, Any] | None:
    """Rank, split active/waiting and estimate waits in one engine call. ``items`` are chunk_queue.QItem objects.
    Returns {"order": [ids], "active": [ids], "waiting": [ids], "eta": {id: seconds}} or None when the engine is unavailable."""
    rows = [
        {"id": i.id, "session_id": i.session_id, "created_at": _ts(i.created_at), "deadline": _ts(i.deadline), "flagged": i.flagged,
         "manual_review": i.manual_review, "signal": i.signal, "events": i.events, "manual_rank": i.manual_rank}
        for i in items
    ]
    try:
        return _call("queue.rank", {"items": rows, "algorithm": algorithm or "fcfs", "slots": slots, "review_seconds": review_seconds, "now": _ts(now)})
    except EngineError as exc:
        _warn_once("queue", f"Rust queue planner failed ({exc}); using Python")
        return None


def redact(text: str) -> tuple[str, dict[str, int], bool] | None:
    out = _call("privacy.redact", {"text": text})
    return None if out is None else (out["text"], out["found"], bool(out["injection"]))


def generate(provider: str, system: str, prompt: str, *, model: str = "", base_url: str = "", thinking_level: str = "") -> tuple[str, str] | None:
    """Hosted-LLM call made by the engine. Returns (text, label), or None if the engine cannot take the call."""
    s = get_settings()
    if provider == "gemini" and not s.gemini_api_key or provider == "nvidia" and not s.nvidia_api_key:
        return None
    out = _call("llm.generate", {"provider": provider, "system": system, "prompt": prompt, "model": model, "base_url": base_url, "thinking_level": thinking_level,
                                  "timeout_seconds": s.llm_timeout_seconds, "max_retries": s.llm_max_retries}, timeout=s.llm_timeout_seconds * (s.llm_max_retries + 2) + 10)
    return None if out is None else (out["text"], out["label"])


def status() -> dict[str, Any]:
    s = get_settings()
    info: dict[str, Any] = {"binary": binary() is not None, "enabled": s.engine_enabled, "key_configured": bool(s.churnce_engine_key), "ready": ready()}
    if info["ready"]:
        try:
            info["engine"] = _call("llm.status", {}, timeout=10)
        except EngineError:
            info["engine"] = None
    return info
