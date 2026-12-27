//! Static analysis over `{path: text}`: import graph, issue scan, bug locator, blast radius and report insights.
//! Never executes the analysed code. Standard library only.
use crate::json::{n, obj, s, strs, J};
use std::collections::{HashMap, HashSet, VecDeque};

const JS_EXT: [&str; 8] = [".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".vue", ".svelte"];
const STOP: &str = "the a an and or of to in on at for with from this that is are was were be been it its as by not no yes click clicked button page user users error issue problem when after before again repeated repeatedly times time same site website customer session event events signal incident observed fact facts unable cannot cant unknown unclassified";

pub struct File { pub path: String, pub text: String }

pub struct Node { pub path: String, pub lang: String, pub lines: usize, pub deps: Vec<String>, pub dependents: Vec<String>, pub symbols: Vec<String>, pub handlers: usize, pub apis: Vec<String> }

pub struct Issue { pub path: String, pub line: usize, pub rule: &'static str, pub sev: &'static str, pub msg: String }

pub fn lang_of(path: &str) -> String {
    if JS_EXT.iter().any(|e| path.ends_with(e)) { "js".into() }
    else if path.ends_with(".py") { "py".into() }
    else if let Some((_, e)) = path.rsplit_once('.') { e.to_string() }
    else { "txt".into() }
}

fn is_ident(c: char) -> bool { c.is_alphanumeric() || c == '_' || c == '$' }
fn is_word_byte(b: u8) -> bool { b.is_ascii_alphanumeric() || b == b'_' || b == b'$' }

/// Byte offsets of `word` at a word boundary on the left.
fn find_words<'a>(text: &'a str, word: &'a str) -> impl Iterator<Item = usize> + 'a {
    let tb = text.as_bytes();
    text.match_indices(word).filter(move |(i, _)| *i == 0 || !is_word_byte(tb[*i - 1])).map(|(i, _)| i)
}

fn skip_ws(t: &str, mut i: usize) -> usize {
    let b = t.as_bytes();
    while i < b.len() && (b[i] as char).is_ascii_whitespace() { i += 1; }
    i
}

fn quoted_at(t: &str, i: usize) -> Option<&str> {
    let b = t.as_bytes();
    let q = *b.get(i)?;
    if q != b'\'' && q != b'"' { return None; }
    let rest = &t[i + 1..];
    let end = rest.find(|c| c == '\'' || c == '"' || c == '\n')?;
    if rest.as_bytes()[end] == b'\n' || rest.as_bytes()[end] != q { return None; }
    Some(&rest[..end])
}

fn first_quote_from(t: &str, i: usize) -> Option<usize> { t[i..].find(|c| c == '\'' || c == '"').map(|k| i + k) }

pub fn js_imports(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for kw in ["import", "export"] {
        for at in find_words(text, kw) {
            let after = at + kw.len();
            let j = skip_ws(text, after);
            if kw == "import" && text[after..].starts_with('(') { // dynamic import
                if let Some(sp) = quoted_at(text, skip_ws(text, after + 1)) { out.push(sp.to_string()); }
                continue;
            }
            if j == after && !text[after..].starts_with('(') { continue; } // `import` must be followed by whitespace
            if kw == "import" { if let Some(sp) = quoted_at(text, j) { out.push(sp.to_string()); continue; } }
            if let Some(q) = first_quote_from(text, j) {
                let between = &text[j..q];
                let tb = between.trim_end();
                if tb.ends_with("from") && tb.len() < 600 && between.len() > tb.len() && (tb.len() == 4 || !is_ident(tb[..tb.len() - 4].chars().last().unwrap_or(' '))) {
                    if let Some(sp) = quoted_at(text, q) { out.push(sp.to_string()); }
                }
            }
        }
    }
    for at in text.match_indices("require(").map(|(i, _)| i) {
        if at > 0 && is_word_byte(text.as_bytes()[at - 1]) { continue; }
        if let Some(sp) = quoted_at(text, skip_ws(text, at + 8)) { out.push(sp.to_string()); }
    }
    out
}

fn is_dotted(c: char) -> bool { c.is_alphanumeric() || c == '_' || c == '.' }

/// Returns `(from_module, imported_names, plain_modules)` for each Python import line.
pub fn py_imports(text: &str) -> Vec<(String, String, Vec<String>)> {
    let mut out = Vec::new();
    for line in text.lines() {
        let l = line.trim_start();
        if let Some(rest) = l.strip_prefix("from ") {
            let rest = rest.trim_start();
            let end = rest.find(|c: char| !is_dotted(c)).unwrap_or(rest.len());
            let module = &rest[..end];
            let tail = rest[end..].trim_start();
            if !module.is_empty() {
                if let Some(names) = tail.strip_prefix("import ") {
                    let names: String = names.trim_start().trim_start_matches('(').chars().take_while(|c| c.is_alphanumeric() || matches!(c, '_' | ',' | ' ' | '*')).collect();
                    out.push((module.to_string(), names, vec![]));
                }
            }
        } else if let Some(rest) = l.strip_prefix("import ") {
            let mods: Vec<String> = rest.split('#').next().unwrap_or("").split(',').map(|m| m.trim().split(" as ").next().unwrap_or("").trim().to_string()).filter(|m| !m.is_empty() && m.chars().all(is_dotted)).collect();
            if !mods.is_empty() { out.push((String::new(), String::new(), mods)); }
        }
    }
    out
}

pub fn normpath(p: &str) -> String {
    let mut parts: Vec<&str> = Vec::new();
    for seg in p.split('/') {
        match seg {
            "" | "." => {}
            ".." => { if matches!(parts.last(), Some(x) if *x != "..") { parts.pop(); } else if !p.starts_with('/') { parts.push(".."); } }
            x => parts.push(x),
        }
    }
    parts.join("/")
}

fn dirname(p: &str) -> &str { p.rsplit_once('/').map(|(d, _)| d).unwrap_or("") }

fn resolve_js(src: &str, spec: &str, known: &HashSet<&str>) -> Option<String> {
    let base = if let Some(r) = spec.strip_prefix("@/") { format!("src/{}", r) }
        else if spec.starts_with('.') { normpath(&format!("{}/{}", dirname(src), spec)) }
        else { return None };
    let mut cands = vec![base.clone()];
    for e in [".ts", ".tsx", ".js", ".jsx", ".vue", ".svelte", ".mjs"] { cands.push(format!("{}{}", base, e)); }
    for e in [".ts", ".tsx", ".js", ".jsx"] { cands.push(format!("{}/index{}", base, e)); }
    cands.into_iter().find(|c| known.contains(c.as_str()))
}

fn resolve_py(src: &str, module: &str, known: &HashSet<&str>) -> Option<String> {
    let stem: String;
    if module.starts_with('.') {
        let dots = module.len() - module.trim_start_matches('.').len();
        let mut base = dirname(src).to_string();
        for _ in 1..dots { base = dirname(&base).to_string(); }
        let rel = module.trim_start_matches('.').replace('.', "/");
        stem = if rel.is_empty() { base } else if base.is_empty() { rel } else { format!("{}/{}", base, rel) };
    } else { stem = module.replace('.', "/"); }
    for c in [format!("{}.py", stem), format!("{}/__init__.py", stem)] { if known.contains(c.as_str()) { return Some(c); } }
    if !module.starts_with('.') {
        let tail = format!("/{}.py", stem);
        let mut ks: Vec<&&str> = known.iter().filter(|k| k.ends_with(&tail)).collect();
        ks.sort();
        if let Some(k) = ks.first() { return Some((**k).to_string()); }
    }
    None
}

fn ident_after(t: &str) -> Option<&str> {
    let t = t.trim_start();
    let end = t.find(|c: char| !is_ident(c)).unwrap_or(t.len());
    if end == 0 || t.chars().next().map_or(true, |c| c.is_ascii_digit()) { None } else { Some(&t[..end]) }
}

fn symbols_of(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut push = |x: &str| { if !out.iter().any(|y| y == x) && out.len() < 40 { out.push(x.to_string()); } };
    for line in text.lines() {
        for kw in ["function ", "class ", "def "] {
            for at in find_words(line, kw) { if let Some(id) = ident_after(&line[at + kw.len()..]) { push(id); } }
        }
        for kw in ["const ", "let ", "var "] {
            for at in find_words(line, kw) {
                let rest = &line[at + kw.len()..];
                if let Some(id) = ident_after(rest) {
                    let after = rest.trim_start()[id.len()..].trim_start();
                    if after.starts_with('=') && after.contains("=>") { push(id); }
                }
            }
        }
    }
    out
}

fn count_handlers(text: &str) -> usize {
    let mut c = 0;
    let b = text.as_bytes();
    for (i, _) in text.match_indices("on") {
        if i > 0 && is_word_byte(b[i - 1]) { continue; }
        if !b.get(i + 2).map_or(false, |x| x.is_ascii_uppercase()) { continue; }
        let mut j = i + 2;
        while j < b.len() && is_word_byte(b[j]) { j += 1; }
        j = skip_ws(text, j);
        if b.get(j) != Some(&b'=') { continue; }
        j = skip_ws(text, j + 1);
        if b.get(j) == Some(&b'{') { c += 1; }
    }
    for p in ["@click", "v-on:click"] { c += text.matches(p).count(); }
    for ev in ["click", "submit", "dblclick"] {
        for q in ['\'', '"'] { c += text.matches(&format!("addEventListener({}{}{}", q, ev, q)).count(); }
    }
    for q in ['\'', '"'] { c += text.matches(&format!(".on({}click{}", q, q)).count(); }
    c += find_words(text, "onclick").filter(|&i| text[i + 7..].trim_start().starts_with('=')).count();
    c
}

fn apis_of(text: &str) -> Vec<String> {
    let mut set: Vec<String> = Vec::new();
    let mut grab = |t: &str, i: usize| {
        let i = skip_ws(t, i);
        if let Some(q) = t[i..].chars().next() { if q == '`' || q == '\'' || q == '"' {
            let rest = &t[i + q.len_utf8()..];
            let end = rest.find(|c| c == '`' || c == '\'' || c == '"').unwrap_or(0);
            if end > 0 { let v = rest[..end].to_string(); if !set.contains(&v) { set.push(v); } }
        } }
    };
    for p in ["fetch(", "$.ajax(", "$.get(", "$.post("] { for (i, _) in text.match_indices(p) { grab(text, i + p.len()); } }
    for p in ["axios.", "requests.", "httpx."] {
        for (i, _) in text.match_indices(p) {
            let rest = &text[i + p.len()..];
            let w = rest.find(|c: char| !(c.is_alphanumeric() || c == '_')).unwrap_or(rest.len());
            if w > 0 && rest[w..].starts_with('(') { grab(text, i + p.len() + w + 1); }
        }
    }
    set.sort();
    set.truncate(12);
    set
}

pub fn build_index(files: &[File]) -> Vec<Node> {
    let known: HashSet<&str> = files.iter().map(|f| f.path.as_str()).collect();
    let mut nodes: Vec<Node> = Vec::with_capacity(files.len());
    let mut rev: HashMap<String, Vec<String>> = HashMap::new();
    for f in files {
        let lang = lang_of(&f.path);
        let mut deps: HashSet<String> = HashSet::new();
        if lang == "js" {
            for spec in js_imports(&f.text) { if let Some(r) = resolve_js(&f.path, &spec, &known) { if r != f.path { deps.insert(r); } } }
        } else if lang == "py" {
            for (frm, names, plain) in py_imports(&f.text) {
                let mods: Vec<String> = if !frm.is_empty() { vec![frm.clone()] } else { plain };
                for m in &mods { if let Some(r) = resolve_py(&f.path, m, &known) { if r != f.path { deps.insert(r); } } }
                if !frm.is_empty() { for nm in names.split(',') { let nm = nm.trim(); if nm.is_empty() || nm == "*" { continue; } if let Some(r) = resolve_py(&f.path, &format!("{}.{}", frm, nm), &known) { if r != f.path { deps.insert(r); } } } }
            }
        }
        let mut deps: Vec<String> = deps.into_iter().collect();
        deps.sort();
        for d in &deps { rev.entry(d.clone()).or_default().push(f.path.clone()); }
        nodes.push(Node { path: f.path.clone(), lang, lines: f.text.matches('\n').count() + 1, deps, dependents: vec![], symbols: symbols_of(&f.text), handlers: count_handlers(&f.text), apis: apis_of(&f.text) });
    }
    for nd in nodes.iter_mut() { if let Some(mut v) = rev.remove(&nd.path) { v.sort(); nd.dependents = v; } }
    nodes
}

// ───────────────────────── issues ─────────────────────────
fn has_guard(text: &str) -> bool {
    ["isSubmitting", "isLoading", "loading", "pending", "debounce", "throttle", "inFlight", "busy"].iter().any(|k| text.contains(k))
        || text.contains("disabled=") || text.contains("disabled =") || find_words(text, "once").next().is_some()
}

fn empty_catch(line: &str) -> bool {
    for (i, _) in line.match_indices("catch") {
        let mut rest = line[i + 5..].trim_start();
        if rest.starts_with('(') { if let Some(c) = rest.find(')') { rest = rest[c + 1..].trim_start(); } else { continue; } }
        if let Some(r) = rest.strip_prefix('{') { if r.trim_start().starts_with('}') { return true; } }
    }
    false
}

fn has_todo(line: &str) -> bool { ["TODO", "FIXME", "HACK", "XXX"].iter().any(|k| find_words(line, k).any(|i| !line.as_bytes().get(i + k.len()).map_or(false, |b| is_word_byte(*b)))) }

pub fn scan_issues(files: &[File], limit: usize) -> Vec<Issue> {
    let mut out: Vec<Issue> = Vec::new();
    for f in files {
        let lang = lang_of(&f.path);
        let lines: Vec<&str> = f.text.split('\n').collect();
        let guard = has_guard(&f.text);
        let clears = f.text.contains("clearInterval");
        for (k, ln) in lines.iter().enumerate() {
            if out.len() >= limit { return out; }
            let nline = k + 1;
            let mut add = |rule: &'static str, sev: &'static str, msg: &str| out.push(Issue { path: f.path.clone(), line: nline, rule, sev, msg: msg.to_string() });
            if lang == "js" {
                if !guard && count_handlers(ln) > 0 { add("click-without-guard", "high", "Click or submit handler with no in-flight guard (disabled, loading, debounce): repeated clicks will repeat the action."); }
                if ln.contains("fetch(") {
                    let window = lines[k..(k + 5).min(lines.len())].join(" ");
                    if !["catch", "try", "await", ".then"].iter().any(|w| window.contains(w)) { add("unhandled-request", "medium", "Request without error handling: a failure leaves the user with no feedback."); }
                }
                if empty_catch(ln) { add("swallowed-error", "medium", "Empty catch block hides failures."); }
                if ln.contains(".innerHTML") && ln.split(".innerHTML").nth(1).map_or(false, |r| r.trim_start().starts_with('=') && !r.trim_start().starts_with("==")) { add("inner-html", "medium", "innerHTML assignment: injection and re-render risk."); }
                if ln.contains("setInterval(") && !clears { add("interval-leak", "low", "Interval is never cleared."); }
            } else if lang == "py" {
                let t = ln.trim();
                if t == "except:" || t == "except Exception:" || t == "except Exception: pass" { add("broad-except", "medium", "Broad except hides the real failure."); }
            }
            if has_todo(ln) { let m: String = ln.trim().chars().take(100).collect(); add("todo", "low", &m); }
        }
    }
    out
}

// ───────────────────────── bug signals ─────────────────────────
pub fn tokens_of(text: &str) -> Vec<String> {
    let stop: HashSet<&str> = STOP.split(' ').collect();
    let chars: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        if chars[i].is_ascii_alphabetic() {
            let st = i;
            while i < chars.len() && (chars[i].is_ascii_alphanumeric() || chars[i] == '_' || chars[i] == '-') { i += 1; }
            let w = &chars[st..i];
            if w.len() >= 3 {
                let mut cur = String::new();
                let mut flush = |cur: &mut String| { let l = cur.to_lowercase(); if l.len() >= 3 && !stop.contains(l.as_str()) { out.push(l); } cur.clear(); };
                for (j, &c) in w.iter().enumerate() {
                    if c == '_' || c == '-' { flush(&mut cur); continue; }
                    if j > 0 && c.is_ascii_uppercase() && w[j - 1].is_ascii_lowercase() { flush(&mut cur); }
                    cur.push(c);
                }
                flush(&mut cur);
            }
        } else { i += 1; }
    }
    out
}

fn is_quote(c: char) -> bool { matches!(c, '"' | '\'' | '`' | '“' | '”' | '‘' | '’') }

fn quoted_phrases(blob: &str) -> Vec<String> {
    let cs: Vec<char> = blob.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < cs.len() {
        if is_quote(cs[i]) {
            let mut j = i + 1;
            while j < cs.len() && !is_quote(cs[j]) { j += 1; }
            if j < cs.len() && (3..=60).contains(&(j - i - 1)) {
                let p: String = cs[i + 1..j].iter().collect();
                out.push(p.trim().to_string());
                i = j + 1;
                continue;
            }
        }
        i += 1;
    }
    out.truncate(8);
    out
}

pub struct Signals { pub tokens: Vec<String>, pub weights: HashMap<String, usize>, pub phrases: Vec<String>, pub routes: Vec<String>, pub kind: &'static str }

pub fn signals_from_bug(bug: &J) -> Signals {
    let routes = bug.str_list("routes");
    let mut parts = vec![bug.str_of("title"), bug.str_of("text")];
    for k in ["facts", "hypotheses", "elements", "routes"] { parts.extend(bug.str_list(k)); }
    let blob = parts.join(" ");
    let phrases = quoted_phrases(&blob);
    let mut order: Vec<String> = Vec::new();
    let mut count: HashMap<String, usize> = HashMap::new();
    let mut bump = |w: String, by: usize, order: &mut Vec<String>| { let e = count.entry(w.clone()).or_insert(0); if *e == 0 { order.push(w); } *e += by; };
    for t in tokens_of(&blob) { bump(t, 1, &mut order); }
    for r in &routes { for w in tokens_of(&r.replace('/', " ")) { bump(w, 3, &mut order); } }
    let mut ranked: Vec<(String, usize)> = order.iter().map(|w| (w.clone(), count[w])).collect();
    ranked.sort_by(|a, b| b.1.cmp(&a.1)); // stable: ties keep first-seen order, like Counter.most_common
    let low_all = format!("{} {}", bug.str_of("signal"), blob).to_lowercase();
    let low_blob = blob.to_lowercase();
    let kind = if ["rage", "repeat", "double", "click"].iter().any(|k| low_all.contains(k)) { "click" }
        else if ["error", "fail", "timeout", "exception", "500", "crash", "declin"].iter().any(|k| low_blob.contains(k)) { "error" } else { "generic" };
    Signals { tokens: ranked.iter().take(24).map(|(w, _)| w.clone()).collect(), weights: count, phrases, routes: routes.into_iter().take(6).collect(), kind }
}

pub struct Candidate { pub path: String, pub confidence: i64, pub score: f64, pub reasons: Vec<String>, pub matches: Vec<(usize, String)> }

pub fn locate(files: &[File], index: &HashMap<&str, &Node>, sig: &Signals, top: usize) -> Vec<Candidate> {
    let mut scored: Vec<(f64, String, Vec<(usize, String)>, Vec<String>)> = Vec::new();
    let phrases_low: Vec<String> = sig.phrases.iter().map(|p| p.to_lowercase()).collect();
    for f in files {
        let low_path = f.path.to_lowercase();
        let low = f.text.to_lowercase();
        let (mut score, mut why): (f64, Vec<String>) = (0.0, vec![]);
        for t in &sig.tokens {
            let w = (*sig.weights.get(t).unwrap_or(&1)).min(3) as f64;
            if low_path.contains(t.as_str()) { score += 5.0 * w; why.push(format!("path contains “{}”", t)); }
            let c = low.matches(t.as_str()).count();
            if c > 0 { score += c.min(6) as f64 * w * 0.6; }
        }
        for (ph, pl) in sig.phrases.iter().zip(&phrases_low) { if low.contains(pl.as_str()) { score += 9.0; why.push(format!("contains “{}”", ph)); } }
        for r in &sig.routes {
            let seg = r.trim_matches('/').split('/').next().unwrap_or("").to_lowercase();
            if !seg.is_empty() && (low_path.contains(&seg) || low.contains(&format!("'/{}", seg)) || low.contains(&format!("\"/{}", seg))) { score += 6.0; why.push(format!("handles route /{}", seg)); }
        }
        if let Some(node) = index.get(f.path.as_str()) {
            if sig.kind == "click" && node.handlers > 0 { score += 4.0 + node.handlers.min(4) as f64; why.push(format!("{} click or submit handler(s)", node.handlers)); }
            if sig.kind == "error" && (!node.apis.is_empty() || low.contains("catch")) { score += 3.0; why.push("makes requests / handles errors".into()); }
        }
        if score <= 0.0 { continue; }
        let mut hits = Vec::new();
        for (k, ln) in f.text.split('\n').enumerate() {
            let l2 = ln.to_lowercase();
            if sig.tokens.iter().take(12).any(|t| l2.contains(t.as_str())) || phrases_low.iter().any(|p| l2.contains(p.as_str())) {
                hits.push((k + 1, ln.trim().chars().take(160).collect::<String>()));
                if hits.len() >= 4 { break; }
            }
        }
        let mut seen = HashSet::new();
        why.retain(|w| seen.insert(w.clone()));
        why.truncate(4);
        scored.push((score, f.path.clone(), hits, why));
    }
    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let best = scored.first().map_or(1.0, |x| x.0);
    scored.into_iter().take(top).map(|(s, p, h, w)| Candidate { path: p, confidence: (100.0 * s / best).round() as i64, score: (s * 10.0).round() / 10.0, reasons: w, matches: h }).collect()
}

// ───────────────────────── blast radius ─────────────────────────
pub struct Blast { pub path: String, pub affected: usize, pub pct: f64, pub risk: &'static str, pub layers: Vec<(usize, Vec<String>)>, pub entries: Vec<String>, pub tests: Vec<String>, pub depends_on: Vec<String> }

fn dir_in(path: &str, names: &[&str]) -> bool { let segs: Vec<&str> = path.split('/').collect(); segs[..segs.len() - 1].iter().any(|s| names.contains(s)) }
fn is_test(p: &str) -> bool { dir_in(p, &["test", "tests", "__tests__", "spec"]) || p.contains(".test.") || p.contains(".spec.") }

pub fn blast_radius(index: &HashMap<&str, &Node>, total: usize, path: &str, max_depth: usize) -> Blast {
    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut order: Vec<String> = vec![path.to_string()];
    seen.insert(path.to_string(), 0);
    let mut q: VecDeque<String> = VecDeque::from([path.to_string()]);
    while let Some(cur) = q.pop_front() {
        let d0 = seen[&cur];
        if d0 >= max_depth { continue; }
        if let Some(nd) = index.get(cur.as_str()) { for d in &nd.dependents { if !seen.contains_key(d) { seen.insert(d.clone(), d0 + 1); order.push(d.clone()); q.push_back(d.clone()); } } }
    }
    let mut layers: Vec<(usize, Vec<String>)> = Vec::new();
    for p in order.iter().skip(1) { let d = seen[p]; match layers.iter_mut().find(|l| l.0 == d) { Some(l) => l.1.push(p.clone()), None => layers.push((d, vec![p.clone()])) } }
    layers.sort_by_key(|l| l.0);
    for l in layers.iter_mut() { l.1.sort(); }
    let affected: Vec<&String> = order.iter().skip(1).collect();
    let pct = ((100.0 * affected.len() as f64 / total.max(1) as f64) * 10.0).round() / 10.0;
    let entry_dirs = ["page", "pages", "route", "routes", "view", "views", "screen", "screens", "app", "template", "templates"];
    let mut entries: Vec<String> = affected.iter().filter(|p| dir_in(p, &entry_dirs) || index.get(p.as_str()).map_or(true, |n| n.dependents.is_empty())).map(|p| (*p).clone()).collect();
    entries.sort();
    let mut tests: Vec<String> = affected.iter().filter(|p| is_test(p)).map(|p| (*p).clone()).collect();
    tests.sort();
    let risk = if pct >= 15.0 || affected.len() >= 12 { "high" } else if pct >= 5.0 || affected.len() >= 4 { "medium" } else { "low" };
    Blast { path: path.to_string(), affected: affected.len(), pct, risk, layers, entries: entries.into_iter().take(10).collect(), tests: tests.into_iter().take(10).collect(), depends_on: index.get(path).map(|n| n.deps.iter().take(12).cloned().collect()).unwrap_or_default() }
}

fn blast_json(b: &Blast) -> J {
    obj(vec![
        ("path", s(&b.path)), ("affected", n(b.affected as f64)), ("percent_of_codebase", n(b.pct)), ("risk", s(b.risk)),
        ("layers", J::Arr(b.layers.iter().map(|(d, f)| obj(vec![("depth", n(*d as f64)), ("files", strs(&f.iter().take(15).collect::<Vec<_>>())), ("count", n(f.len() as f64))])).collect())),
        ("entry_points", strs(&b.entries)), ("tests", strs(&b.tests)), ("depends_on", strs(&b.depends_on)),
    ])
}

// ───────────────────────── report ─────────────────────────
pub fn analyse(files: &[File], bug: &J) -> J {
    let t0 = std::time::Instant::now();
    let nodes = build_index(files);
    let index: HashMap<&str, &Node> = nodes.iter().map(|x| (x.path.as_str(), x)).collect();
    let has_bug = !bug.str_of("title").is_empty() || !bug.str_of("text").is_empty();
    let sig = signals_from_bug(bug);
    let cands = if has_bug { locate(files, &index, &sig, 5) } else { vec![] };
    let blasts: Vec<Blast> = cands.iter().map(|c| blast_radius(&index, nodes.len(), &c.path, 4)).collect();
    let issues = scan_issues(files, 2000);
    let near: HashSet<&str> = cands.iter().take(3).map(|c| c.path.as_str()).collect();
    let related: Vec<J> = issues.iter().filter(|i| near.contains(i.path.as_str()) && i.sev != "low").take(12).map(issue_json).collect();

    let mut what_if: Vec<J> = Vec::new();
    if let (Some(top), Some(b)) = (cands.first(), blasts.first()) {
        let eff = format!("Reaches {} file(s), {}% of the codebase ({} risk){}", b.affected, b.pct, b.risk, if b.entries.is_empty() { String::new() } else { format!("; entry points touched: {}", b.entries.iter().take(3).cloned().collect::<Vec<_>>().join(", ")) });
        what_if.push(obj(vec![("scenario", s(&format!("Change {}", top.path))), ("effect", s(&eff)), ("advice", s(if b.tests.is_empty() { "No test imports this file: add a regression test for the reported behaviour first." } else { "Add or run the tests that import it before shipping." }))]));
        let narrow = cands.iter().zip(&blasts).skip(1).filter(|(c, bl)| c.confidence >= 55 && bl.affected < b.affected).min_by_key(|(_, bl)| bl.affected);
        if let (Some((c, bl)), true) = (narrow, b.affected >= 4) {
            what_if.push(obj(vec![("scenario", s(&format!("Fix in {} instead", c.path))), ("effect", s(&format!("Narrower: reaches {} file(s) ({} risk) with {}% confidence it is involved.", bl.affected, bl.risk, c.confidence))), ("advice", s("Prefer this when the top candidate is a shared module."))]));
        }
        if sig.kind == "click" { what_if.push(obj(vec![("scenario", s("Guard the action against repeat clicks")), ("effect", s("Disable the control while the request is in flight, or debounce it. Local change, no new dependents.")), ("advice", s("Then confirm the server also ignores duplicate submissions (idempotency key)."))])); }
        if sig.kind == "error" { what_if.push(obj(vec![("scenario", s("Handle and report the failure")), ("effect", s("Catch the failed request, show a recoverable message and log the reason so the dashboard can group it.")), ("advice", s("Keep the retry behind a guard so it cannot loop."))])); }
    }

    let cand_json: Vec<J> = cands.iter().zip(&blasts).map(|(c, b)| obj(vec![
        ("path", s(&c.path)), ("confidence", n(c.confidence as f64)), ("score", n(c.score)), ("reasons", strs(&c.reasons)),
        ("matches", J::Arr(c.matches.iter().map(|(l, t)| obj(vec![("line", n(*l as f64)), ("text", s(t))])).collect())), ("blast", blast_json(b)),
    ])).collect();

    // language mix
    let mut langs: Vec<(String, usize, usize)> = Vec::new();
    for nd in &nodes { match langs.iter_mut().find(|l| l.0 == nd.lang) { Some(l) => { l.1 += 1; l.2 += nd.lines; } None => langs.push((nd.lang.clone(), 1, nd.lines)) } }
    langs.sort_by(|a, b| b.1.cmp(&a.1));
    let total_lines: usize = nodes.iter().map(|x| x.lines).sum();
    let (hi, me, lo) = (issues.iter().filter(|i| i.sev == "high").count(), issues.iter().filter(|i| i.sev == "medium").count(), issues.iter().filter(|i| i.sev == "low").count());

    // hotspots: big, widely imported, and flagged files
    let mut per_file: HashMap<&str, (usize, usize)> = HashMap::new();
    for i in &issues { let e = per_file.entry(i.path.as_str()).or_default(); e.0 += 1; if i.sev == "high" { e.1 += 1; } }
    let mut hot: Vec<(f64, &Node, usize, usize)> = nodes.iter().map(|nd| { let (c, h) = per_file.get(nd.path.as_str()).copied().unwrap_or((0, 0)); (nd.lines as f64 / 60.0 + nd.dependents.len() as f64 * 3.0 + c as f64 * 1.5 + h as f64 * 4.0, nd, c, h) }).filter(|x| x.0 > 0.0).collect();
    hot.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let top_score = hot.first().map_or(1.0, |x| x.0);
    let hotspots: Vec<J> = hot.iter().take(8).map(|(sc, nd, c, h)| obj(vec![("path", s(&nd.path)), ("lines", n(nd.lines as f64)), ("symbols", n(nd.symbols.len() as f64)), ("dependents", n(nd.dependents.len() as f64)), ("issues", n(*c as f64)), ("high_issues", n(*h as f64)), ("heat", n((100.0 * sc / top_score).round()))])).collect();

    let mut rules: Vec<(&str, &str, usize)> = Vec::new();
    for i in &issues { match rules.iter_mut().find(|r| r.0 == i.rule) { Some(r) => r.2 += 1, None => rules.push((i.rule, i.sev, 1)) } }
    rules.sort_by(|a, b| b.2.cmp(&a.2));
    let kloc = (total_lines as f64 / 1000.0).max(0.5);
    let density = (3.0 * hi as f64 + me as f64 + 0.2 * lo as f64) / kloc;
    let health = (100.0 - density * 6.0).clamp(0.0, 100.0).round();

    // neighbourhood graph around the top candidate
    let graph = match cands.first().and_then(|c| index.get(c.path.as_str())) {
        Some(top) => {
            let mut gn: Vec<(String, &str)> = vec![(top.path.clone(), "target")];
            let mut ge: Vec<(String, String)> = Vec::new();
            for d in top.deps.iter().take(6) { gn.push((d.clone(), "depends_on")); ge.push((top.path.clone(), d.clone())); }
            let mut l1: Vec<String> = Vec::new();
            for d in top.dependents.iter().take(10) { gn.push((d.clone(), "impacted")); ge.push((d.clone(), top.path.clone())); l1.push(d.clone()); }
            let mut seen: HashSet<String> = gn.iter().map(|x| x.0.clone()).collect();
            'outer: for p in &l1 { if let Some(nd) = index.get(p.as_str()) { for d in nd.dependents.iter().take(3) { if seen.insert(d.clone()) { gn.push((d.clone(), "downstream")); ge.push((d.clone(), p.clone())); if gn.len() >= 26 { break 'outer; } } } } }
            obj(vec![("nodes", J::Arr(gn.iter().map(|(p, r)| obj(vec![("id", s(p)), ("role", s(r)), ("lines", n(index.get(p.as_str()).map_or(0, |x| x.lines) as f64))])).collect())), ("edges", J::Arr(ge.iter().map(|(a, b)| J::Arr(vec![s(a), s(b)])).collect()))])
        }
        None => obj(vec![("nodes", J::Arr(vec![])), ("edges", J::Arr(vec![]))]),
    };

    let orphans = nodes.iter().filter(|x| x.dependents.is_empty() && x.deps.is_empty()).count();
    let edges: usize = nodes.iter().map(|x| x.deps.len()).sum();
    let insights = obj(vec![
        ("health_score", n(health)), ("density_per_kloc", n((density * 10.0).round() / 10.0)),
        ("severity", obj(vec![("high", n(hi as f64)), ("medium", n(me as f64)), ("low", n(lo as f64))])),
        ("rules", J::Arr(rules.iter().map(|(r, sv, c)| obj(vec![("rule", s(r)), ("severity", s(sv)), ("count", n(*c as f64))])).collect())),
        ("languages", J::Arr(langs.iter().take(8).map(|(l, f, ln)| obj(vec![("lang", s(l)), ("files", n(*f as f64)), ("lines", n(*ln as f64))])).collect())),
        ("hotspots", J::Arr(hotspots)), ("graph", graph),
        ("modules", obj(vec![("edges", n(edges as f64)), ("isolated", n(orphans as f64))])),
    ]);

    let lang_map = J::Obj(langs.iter().take(6).map(|(l, f, _)| (l.clone(), n(*f as f64))).collect());
    obj(vec![
        ("engine", s("rust")), ("engine_version", s(env!("CARGO_PKG_VERSION"))),
        ("signals", obj(vec![("kind", s(sig.kind)), ("tokens", strs(&sig.tokens.iter().take(12).collect::<Vec<_>>())), ("phrases", strs(&sig.phrases)), ("routes", strs(&sig.routes))])),
        ("candidates", J::Arr(cand_json)), ("what_if", J::Arr(what_if)), ("related_issues", J::Arr(related)),
        ("stats", obj(vec![("files", n(nodes.len() as f64)), ("lines", n(total_lines as f64)), ("languages", lang_map), ("issues", n(issues.len().min(120) as f64)), ("high_issues", n(hi as f64))])),
        ("insights", insights), ("elapsed_ms", n(t0.elapsed().as_secs_f64() * 1000.0)),
    ])
}

fn issue_json(i: &Issue) -> J { obj(vec![("path", s(&i.path)), ("line", n(i.line as f64)), ("rule", s(i.rule)), ("severity", s(i.sev)), ("message", s(&i.msg))]) }

#[cfg(test)]
mod tests {
    use super::*;
    use crate::json::parse;

    fn f(p: &str, t: &str) -> File { File { path: p.into(), text: t.into() } }
    fn repo() -> Vec<File> {
        vec![
            f("src/pages/Checkout.tsx", "import { pay } from '../lib/pay';\nimport Btn from \"@/components/Btn\";\nexport const Checkout = () => <Btn onClick={() => pay()}>Pay now</Btn>;\n"),
            f("src/components/Btn.tsx", "export function Btn(p){ return <button onClick={p.onClick}>{p.children}</button>; }\n"),
            f("src/lib/pay.ts", "export async function pay(){ const r = fetch('/api/pay', {method:'POST'}); return r; }\n"),
            f("tests/pay.test.ts", "import { pay } from '../src/lib/pay';\n"),
            f("api/server.py", "from .util import clean\nimport os, json\ntry:\n    pass\nexcept:\n    pass\n"),
            f("api/util.py", "def clean(x):\n    return x  # TODO tidy\n"),
        ]
    }

    #[test]
    fn resolves_js_and_python_imports() {
        let files = repo();
        let nodes = build_index(&files);
        let by: HashMap<&str, &Node> = nodes.iter().map(|x| (x.path.as_str(), x)).collect();
        assert_eq!(by["src/pages/Checkout.tsx"].deps, vec!["src/components/Btn.tsx", "src/lib/pay.ts"]);
        assert_eq!(by["src/lib/pay.ts"].dependents, vec!["src/pages/Checkout.tsx", "tests/pay.test.ts"]);
        assert_eq!(by["api/server.py"].deps, vec!["api/util.py"]);
        assert!(by["src/components/Btn.tsx"].handlers >= 1);
        assert_eq!(by["src/lib/pay.ts"].apis, vec!["/api/pay"]);
    }

    #[test]
    fn scans_issues() {
        let issues = scan_issues(&repo(), 100);
        let rules: Vec<&str> = issues.iter().map(|i| i.rule).collect();
        assert!(rules.contains(&"click-without-guard") && rules.contains(&"unhandled-request") && rules.contains(&"broad-except") && rules.contains(&"todo"));
    }

    #[test]
    fn tokenises_camel_and_snake_case() {
        assert_eq!(tokens_of("checkoutButton pay_now the"), vec!["checkout", "button", "pay", "now"].into_iter().filter(|w| *w != "button").map(String::from).collect::<Vec<_>>());
    }

    #[test]
    fn locates_blast_radius_and_reports() {
        let files = repo();
        let bug = parse(r#"{"title":"Pay button clicked repeatedly at checkout","signal":"rage_click","routes":["/checkout"],"facts":["Customer clicked 'Pay now' 6 times"]}"#).unwrap();
        let out = analyse(&files, &bug);
        let cands = out.get("candidates").unwrap().as_arr();
        assert!(!cands.is_empty());
        assert_eq!(cands[0].get("path").unwrap().as_str().unwrap(), "src/pages/Checkout.tsx");
        let nodes = build_index(&files);
        let by: HashMap<&str, &Node> = nodes.iter().map(|x| (x.path.as_str(), x)).collect();
        let b = blast_radius(&by, nodes.len(), "src/lib/pay.ts", 4);
        assert_eq!(b.affected, 2);
        assert_eq!(b.tests, vec!["tests/pay.test.ts"]);
        assert!(out.get("insights").unwrap().get("health_score").is_some());
    }
}
