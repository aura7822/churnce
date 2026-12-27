"""The Rust analyser must agree with the Python reference on what it locates. Skipped when the binary has not been built."""
import pytest

from app import codeanalyser as ca
from app import rust_engine

pytestmark = pytest.mark.skipif(not rust_engine.available(), reason="build it first: cargo build --release in backend/analyser-rs")

FILES = {
    "src/pages/Checkout.tsx": "import { pay } from '../lib/pay';\nexport const Checkout = () => <button onClick={() => pay()}>Pay now</button>;\n",
    "src/lib/pay.ts": "export async function pay(){ return fetch('/api/pay', {method:'POST'}); }\n",
    "tests/pay.test.ts": "import { pay } from '../src/lib/pay';\n",
}
BUG = {"title": "Pay button clicked repeatedly at checkout", "signal": "rage_click", "routes": ["/checkout"], "facts": ["Customer clicked 'Pay now' 6 times"], "hypotheses": []}


def test_rust_matches_python_candidates_and_blast_radius():
    py, rs = ca.analyse(FILES, BUG), rust_engine.analyse(FILES, BUG)
    assert rs and rs["engine"] == "rust"
    assert [c["path"] for c in rs["candidates"]] == [c["path"] for c in py["candidates"]]
    assert [c["blast"]["affected"] for c in rs["candidates"]] == [c["blast"]["affected"] for c in py["candidates"]]
    assert rs["stats"]["files"] == py["stats"]["files"] and "health_score" in rs["insights"]
