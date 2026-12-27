"""Bridge to the Rust analyser (backend/analyser-rs). The binary does the heavy static analysis; this module only hands it the
project files and the bug description over stdin and reads the JSON report back.

Resolution order for the binary: $CHURNCE_ANALYSER_BIN, analyser-rs/target/release/churnce-analyser, then PATH.
If it is missing or fails, callers fall back to the pure-Python analyser, so the feature never goes down with the binary."""
from __future__ import annotations

import json
import logging
import os
import shutil
import subprocess
from pathlib import Path
from typing import Any

log = logging.getLogger("churnce.rust")
TIMEOUT_SECONDS = 60
_ROOT = Path(__file__).resolve().parent.parent / "analyser-rs"


def binary() -> str | None:
    for cand in (os.environ.get("CHURNCE_ANALYSER_BIN"), str(_ROOT / "target" / "release" / "churnce-analyser"), shutil.which("churnce-analyser")):
        if cand and os.path.isfile(cand) and os.access(cand, os.X_OK):
            return cand
    return None


def available() -> bool:
    return binary() is not None


def analyse(files: dict[str, str], bug: dict[str, Any]) -> dict[str, Any] | None:
    """Returns the Rust report, or None when the engine is unavailable or failed (the caller then uses Python)."""
    exe = binary()
    if not exe:
        return None
    try:
        r = subprocess.run([exe], input=json.dumps({"files": files, "bug": bug}).encode(), capture_output=True, timeout=TIMEOUT_SECONDS, check=False)
    except (OSError, subprocess.SubprocessError) as exc:
        log.warning("Rust analyser could not run: %s", exc)
        return None
    if r.returncode != 0:
        log.warning("Rust analyser failed (%s): %s", r.returncode, r.stderr.decode("utf-8", "replace")[:200])
        return None
    try:
        return json.loads(r.stdout)
    except ValueError:
        log.warning("Rust analyser returned unreadable output")
        return None
