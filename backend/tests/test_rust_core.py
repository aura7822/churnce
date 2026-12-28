"""Rust engine parity and API-key gate. Skipped when the binary has not been built (cargo build --release in engine-rs)."""
import json
import os
import random
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

BIN = os.environ.get("CHURNCE_ENGINE_BIN") or str(Path(__file__).resolve().parent.parent / "engine-rs" / "target" / "release" / "churnce-engine")
pytestmark = pytest.mark.skipif(not (os.path.isfile(BIN) and os.access(BIN, os.X_OK)), reason="engine binary not built")
KEY = "ce_test_key_0123456789abcdef0123"


def run(payload, key=KEY, env_key=KEY):
    env = {**os.environ, "CHURNCE_ENGINE_KEY": env_key}
    r = subprocess.run([BIN], input=json.dumps({**payload, "engine_key": key}).encode(), capture_output=True, env=env)
    return r.returncode, json.loads(r.stdout or b"{}")


def test_wrong_or_missing_key_is_rejected():
    assert run({"op": "queue.rank", "now": 1, "items": []}, key="nope")[0] == 3
    assert run({"op": "queue.rank", "now": 1, "items": []}, key="")[0] == 3
    assert run({"op": "queue.rank", "now": 1, "items": []})[0] == 0


def test_llm_requires_a_configured_key_and_provider_key():
    code, out = run({"op": "llm.generate", "provider": "gemini", "prompt": "x"}, key="", env_key="")
    assert code == 3 and "needs CHURNCE_ENGINE_KEY" in out["error"]
    env = {k: v for k, v in os.environ.items() if k != "GEMINI_API_KEY"}
    env["CHURNCE_ENGINE_KEY"] = KEY
    r = subprocess.run([BIN], input=json.dumps({"op": "llm.generate", "provider": "gemini", "prompt": "x", "engine_key": KEY}).encode(), capture_output=True, env=env)
    assert "GEMINI_API_KEY" in json.loads(r.stdout)["error"] and KEY not in r.stdout.decode()


def test_keygen_produces_a_matching_digest():
    import hashlib
    out = subprocess.run([BIN, "keygen"], capture_output=True, text=True).stdout.split()
    key = out[0].split("=", 1)[1]
    assert key.startswith("ce_") and len(key) > 40 and out[1].split("=", 1)[1] == hashlib.sha256(key.encode()).hexdigest()


def test_queue_matches_python_reference_for_every_algorithm():
    from app import chunk_queue as cq
    rnd = random.Random(11)
    base = datetime(2026, 12, 1, tzinfo=timezone.utc)
    signals = ["", "timeout", "error", "slow", "abandoned", "no_results", "unresponsive", "validation_failure"]
    for algo in cq.ALGORITHM_IDS:
        for trial in range(25):
            items = [cq.QItem(id=f"c{i:02d}", session_id=f"s{rnd.randint(0, 4)}", created_at=base + timedelta(seconds=rnd.randint(0, 500)),
                              deadline=None if rnd.random() < .25 else base + timedelta(seconds=rnd.randint(500, 900)), flagged=rnd.random() < .15,
                              manual_review=rnd.random() < .15, signal=rnd.choice(signals), events=rnd.randint(1, 15),
                              manual_rank=float(rnd.randint(1, 5)) if rnd.random() < .2 else None) for i in range(rnd.randint(0, 14))]
            now = base + timedelta(seconds=1000)
            slots = rnd.randint(1, 6)
            want = cq.rank(items, algo, now)
            wa, ww = cq.split_active(want, slots)
            rows = [{"id": i.id, "session_id": i.session_id, "created_at": i.created_at.timestamp(), "deadline": i.deadline.timestamp() if i.deadline else None, "flagged": i.flagged,
                     "manual_review": i.manual_review, "signal": i.signal, "events": i.events, "manual_rank": i.manual_rank} for i in items]
            code, got = run({"op": "queue.rank", "algorithm": algo, "slots": slots, "review_seconds": 60, "now": now.timestamp(), "items": rows})
            assert code == 0
            assert got["order"] == [i.id for i in want], (algo, trial)
            assert (got["active"], got["waiting"]) == (wa, ww)
            assert got["eta"] == {k: v for k, v in cq.eta_seconds(want, slots, 60).items()}


def test_redaction_matches_python_reference():
    from app import privacy
    samples = ["mail jo.e@example.co.ke now", "password: hunter2 ok", "my ssn 123-45-6789.", "card 4242 4242 4242 4242 end", "call +254 712 345 678 please",
               "KRA A123456789B ok", "iban GB82WEST12345698765432 ok", "Authorization: Bearer abcdefghijklmnopqrst", "National ID: 12345678", "plain text", ""]
    for t in samples:
        code, got = run({"op": "privacy.redact", "text": t})
        text, found = privacy.redact(t)
        assert code == 0 and got["text"] == text and got["found"] == found and got["injection"] == privacy.injection_suspected(t)
