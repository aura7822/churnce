# churnce-engine

Rust compute core for the Churnce API. Standard library only (no crates), so it builds offline.

| Op | What it does | Python reference |
|---|---|---|
| `queue.rank` | Orders the review queue (FCFS, EDF, risk priority, fair share, HRRN), honours manual pins, splits active and waiting chunks by slots, estimates waits | `app/chunk_queue.py` |
| `privacy.redact` | Redacts credentials, tokens, emails, IDs, IBANs, cards (Luhn) and phones; flags prompt-injection text | `app/privacy.py` |
| `llm.generate` | Calls Gemini or NVIDIA. The provider keys live only in the engine's environment | `app/llm/service.py` |
| `llm.status` | Reports which provider keys and `curl` are present | |

Parity with the Python modules is enforced by `backend/tests/test_rust_core.py` (random queues for every algorithm, redaction samples) and by `cargo test`.

## API key

Every request must carry the engine key. The engine keeps only its SHA-256 and compares in constant time.

```
cargo build --release --manifest-path backend/engine-rs/Cargo.toml
backend/engine-rs/target/release/churnce-engine keygen
```

Put the printed `CHURNCE_ENGINE_KEY=...` in the API's `.env` (the backend passes it to the engine on every call). To keep the plain key off the engine host, give the engine only `CHURNCE_ENGINE_KEY_SHA256`. Keys shorter than 24 characters are refused.

* `llm.generate` and `--serve` refuse to run without a configured key.
* Without a key the backend skips the engine and uses the Python implementations, so nothing breaks.
* Provider keys: `GEMINI_API_KEY`, `NVIDIA_API_KEY` (the backend forwards them from its settings). They are sent to `curl` on stdin, never on a command line.
* Plain HTTP provider URLs are refused (loopback is allowed for tests).

## Running

```
churnce-engine run < request.json          # one request on stdin; exit 0 ok, 2 bad request/provider error, 3 key rejected
churnce-engine --serve 127.0.0.1:7979      # HTTP: GET /health, POST /v1/<op> with header X-Churnce-Key
```

`app/rust_core.py` is the bridge. Binary lookup: `$CHURNCE_ENGINE_BIN`, `engine-rs/target/release/churnce-engine`, then `PATH`. Set `ENGINE_ENABLED=false` to bypass it.
