//! Hosted-LLM gateway. The provider keys (GEMINI_API_KEY, NVIDIA_API_KEY) live only in this process's environment.
//! The Rust standard library has no TLS, so requests go through the system `curl`; the key is handed to curl on stdin
//! (a `--config -` stream), never on the command line, so it cannot show up in `ps` output or logs.
use crate::json::{self, n, obj, s, J};
use std::io::Write;
use std::process::{Command, Stdio};

pub struct Reply { pub status: u16, pub body: String }

fn cfg_quote(v: &str) -> String { format!("\"{}\"", v.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', " ")) }

fn post(url: &str, headers: &[(String, String)], body: &str, timeout: u64) -> Result<Reply, String> {
    if !url.starts_with("https://") && !url.starts_with("http://127.0.0.1") && !url.starts_with("http://localhost") { return Err("refusing a non-HTTPS provider URL".into()); }
    let tmp = std::env::temp_dir().join(format!("ce-{}-{}.json", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
    {
        #[cfg(unix)] use std::os::unix::fs::OpenOptionsExt;
        let mut o = std::fs::OpenOptions::new(); o.write(true).create_new(true);
        #[cfg(unix)] o.mode(0o600);
        o.open(&tmp).and_then(|mut f| f.write_all(body.as_bytes())).map_err(|e| format!("cannot stage request: {}", e))?;
    }
    let mut cfg = format!("url = {}\nrequest = \"POST\"\nmax-time = {}\nsilent\nshow-error\nwrite-out = \"\\n%{{http_code}}\"\ndata-binary = {}\n", cfg_quote(url), timeout, cfg_quote(&format!("@{}", tmp.display())));
    for (k, v) in headers { cfg.push_str(&format!("header = {}\n", cfg_quote(&format!("{}: {}", k, v)))); }
    let res = (|| -> Result<Reply, String> {
        let mut child = Command::new("curl").args(["--config", "-"]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("curl is required for hosted LLM calls: {}", e))?;
        child.stdin.take().ok_or("no stdin")?.write_all(cfg.as_bytes()).map_err(|e| e.to_string())?;
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        if !out.status.success() { return Err(format!("transport error: {}", String::from_utf8_lossy(&out.stderr).trim().chars().take(200).collect::<String>())); }
        let text = String::from_utf8_lossy(&out.stdout).to_string();
        let (b, code) = text.rsplit_once('\n').ok_or("malformed transport output")?;
        Ok(Reply { status: code.trim().parse().unwrap_or(0), body: b.to_string() })
    })();
    let _ = std::fs::remove_file(&tmp);
    res
}

fn post_retry(url: &str, headers: &[(String, String)], body: &str, timeout: u64, retries: u32) -> Result<Reply, String> {
    let mut r = post(url, headers, body, timeout)?;
    for attempt in 0..retries {
        if ![429, 500, 502, 503, 504].contains(&r.status) { break; }
        std::thread::sleep(std::time::Duration::from_secs((1u64 << attempt).min(6)));
        r = post(url, headers, body, timeout)?;
    }
    Ok(r)
}

fn text_part(t: &str) -> J { obj(vec![("text", s(t))]) }

pub fn gemini_body(system: &str, prompt: &str, model: &str, thinking: &str, rich: bool) -> J {
    let gen = vec![("temperature", n(0.2)), ("maxOutputTokens", n(2400.0))];
    if rich {
        let mut g = gen;
        if model.starts_with("gemma-4") { g.push(("thinkingConfig", obj(vec![("thinkingLevel", s(thinking))]))); }
        obj(vec![
            ("contents", J::Arr(vec![obj(vec![("role", s("user")), ("parts", J::Arr(vec![text_part(prompt)]))])])),
            ("systemInstruction", obj(vec![("parts", J::Arr(vec![text_part(system)]))])),
            ("generationConfig", obj(g)),
        ])
    } else {
        obj(vec![("contents", J::Arr(vec![obj(vec![("role", s("user")), ("parts", J::Arr(vec![text_part(&format!("{}\n\n{}", system, prompt))]))])])), ("generationConfig", obj(gen))])
    }
}

pub fn gemini_text(body: &str) -> Result<String, String> {
    let v = json::parse(body)?;
    let cands = v.get("candidates").map(|c| c.as_arr()).unwrap_or(&[]);
    let first = cands.first().ok_or_else(|| format!("Gemini API returned no candidates: {}", body.chars().take(200).collect::<String>()))?;
    let parts = first.get("content").and_then(|c| c.get("parts")).map(|p| p.as_arr()).unwrap_or(&[]);
    Ok(parts.iter().filter(|p| !matches!(p.get("thought"), Some(J::Bool(true)))).map(|p| p.str_of("text")).collect())
}

pub fn nvidia_text(body: &str) -> Result<String, String> {
    let v = json::parse(body)?;
    v.get("choices").and_then(|c| c.as_arr().first()).and_then(|c| c.get("message")).map(|m| m.str_of("content")).ok_or_else(|| "NVIDIA response had no choices".to_string())
}

fn env_key(name: &str) -> Result<String, String> {
    match std::env::var(name) { Ok(k) if !k.trim().is_empty() => Ok(k.trim().to_string()), _ => Err(format!("{} is not set for the engine", name)) }
}

pub fn generate(req: &J) -> Result<J, String> {
    let provider = req.str_of("provider");
    let (system, prompt) = (req.str_of("system"), req.str_of("prompt"));
    if prompt.is_empty() { return Err("prompt is required".into()); }
    let timeout = match req.get("timeout_seconds") { Some(J::Num(x)) if *x > 0.0 => (*x as u64).min(300), _ => 45 };
    let retries = match req.get("max_retries") { Some(J::Num(x)) => (*x as u32).min(5), _ => 2 };
    let started = std::time::Instant::now();
    let (text, label) = match provider.as_str() {
        "gemini" => {
            let key = env_key("GEMINI_API_KEY")?;
            let model = if req.str_of("model").is_empty() { "gemma-4-26b-a4b-it".to_string() } else { req.str_of("model") };
            let base = if req.str_of("base_url").is_empty() { "https://generativelanguage.googleapis.com/v1beta".to_string() } else { req.str_of("base_url") };
            let url = format!("{}/models/{}:generateContent", base.trim_end_matches('/'), model);
            let hdr = vec![("x-goog-api-key".to_string(), key), ("Content-Type".to_string(), "application/json".to_string())];
            let thinking = if req.str_of("thinking_level").is_empty() { "minimal".to_string() } else { req.str_of("thinking_level") };
            let mut r = post_retry(&url, &hdr, &json::to_string(&gemini_body(&system, &prompt, &model, &thinking, true)), timeout, retries)?;
            if r.status == 400 { r = post_retry(&url, &hdr, &json::to_string(&gemini_body(&system, &prompt, &model, &thinking, false)), timeout, retries)?; }
            if r.status >= 400 || r.status == 0 { return Err(format!("Gemini API HTTP {} for {}: {}", r.status, model, r.body.chars().take(300).collect::<String>())); }
            (gemini_text(&r.body)?, format!("{} (Gemini API)", model))
        }
        "nvidia" => {
            let key = env_key("NVIDIA_API_KEY")?;
            let model = if req.str_of("model").is_empty() { "google/gemma-2-27b-it".to_string() } else { req.str_of("model") };
            let base = if req.str_of("base_url").is_empty() { "https://integrate.api.nvidia.com/v1".to_string() } else { req.str_of("base_url") };
            let url = format!("{}/chat/completions", base.trim_end_matches('/'));
            let body = obj(vec![("model", s(&model)), ("messages", J::Arr(vec![obj(vec![("role", s("user")), ("content", s(&format!("{}\n\n{}", system, prompt)))])])), ("temperature", n(0.2)), ("max_tokens", n(1800.0))]);
            let r = post_retry(&url, &[("Authorization".to_string(), format!("Bearer {}", key)), ("Content-Type".to_string(), "application/json".to_string())], &json::to_string(&body), timeout, retries)?;
            if r.status >= 400 || r.status == 0 { return Err(format!("NVIDIA API HTTP {} for {}: {}", r.status, model, r.body.chars().take(300).collect::<String>())); }
            (nvidia_text(&r.body)?, format!("{} (NVIDIA)", model))
        }
        other => return Err(format!("unknown provider '{}'", other)),
    };
    Ok(obj(vec![("text", s(&text)), ("label", s(&label)), ("latency_ms", n(started.elapsed().as_millis() as f64))]))
}

pub fn status() -> J {
    let ok = |n: &str| std::env::var(n).map(|v| !v.trim().is_empty()).unwrap_or(false);
    obj(vec![("gemini_key", J::Bool(ok("GEMINI_API_KEY"))), ("nvidia_key", J::Bool(ok("NVIDIA_API_KEY"))), ("curl", J::Bool(Command::new("curl").arg("--version").stdout(Stdio::null()).stderr(Stdio::null()).status().map(|s| s.success()).unwrap_or(false)))])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn request_shapes() {
        let rich = json::to_string(&gemini_body("sys", "hi", "gemma-4-x", "minimal", true));
        assert!(rich.contains("systemInstruction") && rich.contains("thinkingConfig"));
        let plain = json::to_string(&gemini_body("sys", "hi", "gemma-2", "minimal", false));
        assert!(!plain.contains("systemInstruction") && plain.contains("sys\\n\\nhi"));
    }
    #[test]
    fn response_parsing_skips_thoughts() {
        let body = r#"{"candidates":[{"content":{"parts":[{"text":"plan","thought":true},{"text":"{\"a\":1}"}]}}]}"#;
        assert_eq!(gemini_text(body).unwrap(), "{\"a\":1}");
        assert!(gemini_text("{\"candidates\":[]}").is_err());
        assert_eq!(nvidia_text(r#"{"choices":[{"message":{"content":"ok"}}]}"#).unwrap(), "ok");
    }
    #[test]
    fn refuses_plain_http_and_missing_keys() {
        assert!(post("http://evil.example/x", &[], "{}", 1).is_err());
        std::env::remove_var("GEMINI_API_KEY");
        assert!(generate(&obj(vec![("provider", s("gemini")), ("prompt", s("x"))])).unwrap_err().contains("GEMINI_API_KEY"));
    }
}
