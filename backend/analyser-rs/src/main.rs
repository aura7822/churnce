//! churnce-analyser: reads `{"files": {path: text}, "bug": {...}}` as JSON on stdin and writes the analysis report as JSON on stdout.
//!   churnce-analyser                 one-shot (what the API uses)
//!   churnce-analyser --serve ADDR    tiny HTTP server: POST /analyse, GET /health
mod analysis;
mod json;

use json::{obj, s, J};
use std::io::{Read, Write};

fn run(body: &str) -> Result<String, String> {
    let v = json::parse(body)?;
    let files: Vec<analysis::File> = match v.get("files") {
        Some(J::Obj(o)) => o.iter().filter_map(|(k, x)| x.as_str().map(|t| analysis::File { path: k.clone(), text: t.to_string() })).collect(),
        _ => return Err("expected {\"files\": {path: text}}".into()),
    };
    let empty = J::Obj(vec![]);
    let out = analysis::analyse(&files, v.get("bug").unwrap_or(&empty));
    Ok(json::to_string(&out))
}

fn serve(addr: &str) -> std::io::Result<()> {
    let listener = std::net::TcpListener::bind(addr)?;
    eprintln!("churnce-analyser listening on {}", addr);
    for stream in listener.incoming() {
        let Ok(mut st) = stream else { continue };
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
                    if need > 64 * 1024 * 1024 { break; }
                }
            }
            if let Some(h) = head_end { if buf.len() >= h + need { break; } }
        }
        let head = String::from_utf8_lossy(&buf[..head_end.unwrap_or(buf.len()).min(buf.len())]).to_string();
        let first = head.lines().next().unwrap_or("");
        let (status, body) = if first.starts_with("GET /health") { ("200 OK", json::to_string(&obj(vec![("ok", J::Bool(true)), ("engine", s("rust"))]))) }
            else if first.starts_with("POST /analyse") {
                let payload = String::from_utf8_lossy(&buf[head_end.unwrap_or(0)..]).to_string();
                match run(&payload) { Ok(o) => ("200 OK", o), Err(e) => ("400 Bad Request", json::to_string(&obj(vec![("error", s(&e))]))) }
            } else { ("404 Not Found", json::to_string(&obj(vec![("error", s("not found"))]))) };
        let _ = write!(st, "HTTP/1.1 {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", status, body.len(), body);
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some("--serve") {
        if let Err(e) = serve(args.get(2).map(String::as_str).unwrap_or("127.0.0.1:7878")) { eprintln!("{}", e); std::process::exit(1); }
        return;
    }
    let mut input = String::new();
    if let Err(e) = std::io::stdin().read_to_string(&mut input) { eprintln!("read error: {}", e); std::process::exit(2); }
    match run(&input) {
        Ok(out) => { println!("{}", out); }
        Err(e) => { eprintln!("{}", e); std::process::exit(2); }
    }
}
