# churnce-analyser (Rust)

Native engine behind the codebase analyser: import graph, bug locator, blast radius, static issue scan and the health insights the dashboard draws. Standard library only (no crates), so it builds offline.

```bash
cd backend/analyser-rs
cargo test            # unit tests
cargo build --release # -> target/release/churnce-analyser
```

The API finds the binary through `CHURNCE_ANALYSER_BIN`, then `analyser-rs/target/release/churnce-analyser`, then `PATH`. If it is missing or fails, the API falls back to the pure-Python analyser (`app/codeanalyser.py`) and the report says `"engine": "python"`.

Usage: `echo '{"files":{"src/a.ts":"..."},"bug":{"title":"..."}}' | churnce-analyser` or `churnce-analyser --serve 127.0.0.1:7878` (`POST /analyse`, `GET /health`).
