//! churnce-engine: compute core behind the Churnce API.
//!   churnce-engine keygen                  print a new engine key and the SHA-256 to configure
//!   churnce-engine run                     one JSON request on stdin, one JSON reply on stdout
//!   churnce-engine --serve ADDR            HTTP: GET /health, POST /v1/<op> with header X-Churnce-Key
//! Ops: queue.rank, privacy.redact, llm.generate, llm.status.  The key gate is configured with CHURNCE_ENGINE_KEY or
//! CHURNCE_ENGINE_KEY_SHA256; llm.generate and --serve refuse to work without one.
mod auth;
mod json;
mod llm;
mod privacy;
mod queue;

use json::{obj, s, J};
use std::io::{Read, Write};

fn dispatch(op: &str, req: &J, gate: &auth::Gate, presented: &str) -> Result<J, (u16, String)> {
    if op == "health" { return Ok(obj(vec![("ok", J::Bool(true)), ("engine", s("rust")), ("auth", J::Bool(gate.configured()))])); }
    if !gate.allows(presented) { return Err((401, "invalid or missing engine key".into())); }
    let bad = |e: String| (400u16, e);
    match op {
        "queue.rank" => queue::op(req).map_err(bad),
        "privacy.redact" => privacy::op_redact(req).map_err(bad),
        "llm.status" => Ok(llm::status()),
        "llm.generate" => {
            if !gate.configured() { return Err((403, "llm.generate needs CHURNCE_ENGINE_KEY to be configured".into())); }
            llm::generate(req).map_err(|e| (502, e))
        }
        _ => Err((404, format!("unknown op '{}'", op))),
    }
}

fn run_once(input: &str, gate: &auth::Gate) -> (i32, String) {
    let req = match json::parse(input) { Ok(v) => v, Err(e) => return (2, json::to_string(&obj(vec![("error", s(&e))]))) };
    match dispatch(&req.str_of("op"), &req, gate, &req.str_of("engine_key")) {
        Ok(v) => (0, json::to_string(&v)),
        Err((c, e)) => (if c == 401 || c == 403 { 3 } else { 2 }, json::to_string(&obj(vec![("error", s(&e)), ("status", J::Num(c as f64))]))),
    }
}

fn handle(mut st: std::net::TcpStream, gate: &auth::Gate) {
    let _ = st.set_read_timeout(Some(std::time::Duration::from_secs(10)));
    let mut buf: Vec<u8> = Vec::new();
    let mut tmp = [0u8; 16384];
    let (mut head_end, mut need) = (None, 0usize);
    loop {
        let Ok(k) = st.read(&mut tmp) else { break };
        if k == 0 { break; }
        buf.extend_from_slice(&tmp[..k]);
        if head_end.is_none() {
            if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                head_end = Some(p + 4);
                let head = String::from_utf8_lossy(&buf[..p]).to_lowercase();
                need = head.lines().find_map(|l| l.strip_prefix("content-length:").map(|v| v.trim().parse().unwrap_or(0))).unwrap_or(0);
                if need > 16 * 1024 * 1024 { break; }
            }
        }
        if let Some(h) = head_end { if buf.len() >= h + need { break; } }
    }
    let he = head_end.unwrap_or(buf.len());
    let head = String::from_utf8_lossy(&buf[..he.min(buf.len())]).to_string();
    let first = head.lines().next().unwrap_or("").to_string();
    let key = head.lines().find_map(|l| { let (k, v) = l.split_once(':')?; if k.trim().eq_ignore_ascii_case("x-churnce-key") { Some(v.trim().to_string()) } else { None } }).unwrap_or_default();
    let (status, body) = if first.starts_with("GET /health") {
        (200, json::to_string(&dispatch("health", &J::Null, gate, "").unwrap()))
    } else if let Some(op) = first.strip_prefix("POST /v1/").and_then(|r| r.split_whitespace().next()) {
        let payload = String::from_utf8_lossy(&buf[he.min(buf.len())..]).to_string();
        match json::parse(&payload) {
            Err(e) => (400, json::to_string(&obj(vec![("error", s(&e))]))),
            Ok(req) => match dispatch(op, &req, gate, &key) { Ok(v) => (200, json::to_string(&v)), Err((c, e)) => (c, json::to_string(&obj(vec![("error", s(&e))]))) },
        }
    } else { (404, json::to_string(&obj(vec![("error", s("not found"))]))) };
    let reason = match status { 200 => "OK", 400 => "Bad Request", 401 => "Unauthorized", 403 => "Forbidden", 404 => "Not Found", _ => "Bad Gateway" };
    let _ = write!(st, "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", status, reason, body.len(), body);
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("keygen") => match auth::generate_key() {
            Ok(k) => { println!("CHURNCE_ENGINE_KEY={}\nCHURNCE_ENGINE_KEY_SHA256={}", k, auth::hex(&auth::sha256(k.as_bytes()))); }
            Err(e) => { eprintln!("{}", e); std::process::exit(1); }
        },
        Some("--serve") => {
            let gate = match auth::Gate::from_env() { Ok(g) => g, Err(e) => { eprintln!("{}", e); std::process::exit(1); } };
            if !gate.configured() { eprintln!("refusing to serve without CHURNCE_ENGINE_KEY (run `churnce-engine keygen`)"); std::process::exit(1); }
            let addr = args.get(2).map(String::as_str).unwrap_or("127.0.0.1:7979");
            let listener = match std::net::TcpListener::bind(addr) { Ok(l) => l, Err(e) => { eprintln!("{}", e); std::process::exit(1); } };
            eprintln!("churnce-engine listening on {}", addr);
            let gate = std::sync::Arc::new(gate);
            for st in listener.incoming().flatten() { let g = gate.clone(); std::thread::spawn(move || handle(st, &g)); }
        }
        _ => {
            let gate = match auth::Gate::from_env() { Ok(g) => g, Err(e) => { eprintln!("{}", e); std::process::exit(1); } };
            let mut input = String::new();
            if let Err(e) = std::io::stdin().read_to_string(&mut input) { eprintln!("read error: {}", e); std::process::exit(2); }
            let (code, out) = run_once(&input, &gate);
            println!("{}", out);
            std::process::exit(code);
        }
    }
}
