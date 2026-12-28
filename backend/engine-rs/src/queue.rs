//! Review-queue scheduling: a faithful port of backend/app/chunk_queue.py (five algorithms, manual pins, slots, ETA).
use crate::json::{n, obj, s, J};

const SIGNAL_WEIGHT: &[(&str, f64)] = &[("timeout", 5.0), ("error", 5.0), ("unresponsive", 4.0), ("validation_failure", 3.0), ("slow", 3.0), ("abandoned", 3.0), ("no_results", 2.0)];
const SECONDS_PER_EVIDENCE_LINE: f64 = 5.0;
pub const MIN_SLOTS: i64 = 1;
pub const MAX_SLOTS: i64 = 20;
const ALGOS: &[&str] = &["fcfs", "edf", "priority", "fair", "hrrn"];

#[derive(Clone, Debug)]
pub struct Item { pub id: String, pub session: String, pub created: f64, pub deadline: Option<f64>, pub flagged: bool, pub manual_review: bool, pub signal: String, pub events: i64, pub manual_rank: Option<f64> }

fn cmp_f(a: f64, b: f64) -> std::cmp::Ordering { a.partial_cmp(&b).unwrap_or(std::cmp::Ordering::Equal) }
fn by_created(a: &Item, b: &Item) -> std::cmp::Ordering { cmp_f(a.created, b.created).then_with(|| a.id.cmp(&b.id)) }

fn priority_score(i: &Item) -> f64 {
    let w = SIGNAL_WEIGHT.iter().find(|(k, _)| *k == i.signal).map(|(_, w)| *w).unwrap_or(1.0);
    (if i.flagged { 100.0 } else { 0.0 }) + w * 10.0 + i.events.max(1).min(12) as f64
}
fn response_ratio(i: &Item, now: f64) -> f64 {
    let service = i.events.max(1) as f64 * SECONDS_PER_EVIDENCE_LINE;
    ((now - i.created).max(0.0) + service) / service
}

fn order(items: &[Item], algo: &str, now: f64) -> Vec<Item> {
    let mut v: Vec<Item> = items.to_vec();
    match algo {
        "edf" => v.sort_by(|a, b| cmp_f(a.deadline.unwrap_or(f64::MAX), b.deadline.unwrap_or(f64::MAX)).then_with(|| by_created(a, b))),
        "priority" => v.sort_by(|a, b| cmp_f(priority_score(b), priority_score(a)).then_with(|| by_created(a, b))),
        "hrrn" => v.sort_by(|a, b| cmp_f(response_ratio(b, now), response_ratio(a, now)).then_with(|| by_created(a, b))),
        "fair" => {
            v.sort_by(by_created);
            let mut groups: Vec<(String, Vec<Item>)> = Vec::new();
            for it in v.drain(..) {
                match groups.iter_mut().find(|(k, _)| *k == it.session) { Some((_, g)) => g.push(it), None => groups.push((it.session.clone(), vec![it])) }
            }
            groups.sort_by(|a, b| by_created(&a.1[0], &b.1[0]));
            let total = items.len();
            let mut depth = 0;
            while v.len() < total {
                for (_, g) in &groups { if depth < g.len() { v.push(g[depth].clone()); } }
                depth += 1;
            }
        }
        _ => v.sort_by(by_created),
    }
    v
}

pub fn normalise(name: &str) -> &'static str { ALGOS.iter().find(|a| **a == name).copied().unwrap_or("fcfs") }

/// Manually pinned chunks first (by manual_rank), the rest by the chosen algorithm.
pub fn rank(items: &[Item], algo: &str, now: f64) -> Vec<Item> {
    let mut pinned: Vec<Item> = items.iter().filter(|i| i.manual_rank.is_some()).cloned().collect();
    pinned.sort_by(|a, b| cmp_f(a.manual_rank.unwrap(), b.manual_rank.unwrap()).then_with(|| by_created(a, b)));
    let rest: Vec<Item> = items.iter().filter(|i| i.manual_rank.is_none()).cloned().collect();
    if !rest.is_empty() { pinned.extend(order(&rest, normalise(algo), now)); }
    pinned
}

fn clock_runs(i: &Item) -> bool { !i.flagged && !i.manual_review }
fn clamp_slots(x: i64) -> i64 { x.max(MIN_SLOTS).min(MAX_SLOTS) }

pub fn split_active(ranked: &[Item], slots: i64) -> (Vec<String>, Vec<String>) {
    let slots = clamp_slots(slots);
    let (mut active, mut waiting, mut used) = (vec![], vec![], 0);
    for it in ranked {
        if !clock_runs(it) { active.push(it.id.clone()); }
        else if used < slots { active.push(it.id.clone()); used += 1; }
        else { waiting.push(it.id.clone()); }
    }
    (active, waiting)
}

pub fn eta_seconds(ranked: &[Item], slots: i64, review_seconds: i64) -> Vec<(String, i64)> {
    let slots = clamp_slots(slots);
    let mut out = vec![];
    let mut k = 0;
    for it in ranked { if clock_runs(it) { out.push((it.id.clone(), (k / slots) * review_seconds)); k += 1; } }
    out
}

fn num(v: &J, k: &str) -> Option<f64> { if let Some(J::Num(x)) = v.get(k) { Some(*x) } else { None } }
fn flag(v: &J, k: &str) -> bool { matches!(v.get(k), Some(J::Bool(true))) }

pub fn op(req: &J) -> Result<J, String> {
    let now = num(req, "now").ok_or("queue.rank needs \"now\" (epoch seconds)")?;
    let mut items = vec![];
    for x in req.get("items").map(|a| a.as_arr()).unwrap_or(&[]) {
        items.push(Item {
            id: x.str_of("id"), session: x.str_of("session_id"), created: num(x, "created_at").ok_or("item needs created_at (epoch seconds)")?,
            deadline: num(x, "deadline"), flagged: flag(x, "flagged"), manual_review: flag(x, "manual_review"), signal: x.str_of("signal"),
            events: num(x, "events").unwrap_or(1.0) as i64, manual_rank: num(x, "manual_rank"),
        });
    }
    let algo = normalise(&req.str_of("algorithm"));
    let slots = num(req, "slots").unwrap_or(5.0) as i64;
    let ranked = rank(&items, algo, now);
    let (active, waiting) = split_active(&ranked, slots);
    let eta = eta_seconds(&ranked, slots, num(req, "review_seconds").unwrap_or(60.0) as i64);
    Ok(obj(vec![
        ("algorithm", s(algo)),
        ("order", J::Arr(ranked.iter().map(|i| s(&i.id)).collect())),
        ("active", J::Arr(active.iter().map(|x| s(x)).collect())),
        ("waiting", J::Arr(waiting.iter().map(|x| s(x)).collect())),
        ("eta", J::Obj(eta.into_iter().map(|(k, v)| (k, n(v as f64))).collect())),
    ]))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn it(id: &str, sess: &str, created: f64) -> Item { Item { id: id.into(), session: sess.into(), created, deadline: None, flagged: false, manual_review: false, signal: String::new(), events: 1, manual_rank: None } }
    fn ids(v: &[Item]) -> Vec<&str> { v.iter().map(|i| i.id.as_str()).collect() }
    #[test]
    fn fcfs_edf_and_pins() {
        let mut a = it("a", "s1", 10.0); a.deadline = Some(900.0);
        let mut b = it("b", "s1", 20.0); b.deadline = Some(100.0);
        let c = it("c", "s2", 5.0);
        assert_eq!(ids(&rank(&[a.clone(), b.clone(), c.clone()], "fcfs", 100.0)), ["c", "a", "b"]);
        assert_eq!(ids(&rank(&[a.clone(), b.clone(), c.clone()], "edf", 100.0)), ["b", "a", "c"]);
        let mut p = b.clone(); p.manual_rank = Some(1.0);
        assert_eq!(ids(&rank(&[a, p, c], "fcfs", 100.0)), ["b", "c", "a"]);
    }
    #[test]
    fn priority_fair_hrrn() {
        let mut f = it("flag", "s1", 50.0); f.flagged = true;
        let mut e = it("err", "s2", 40.0); e.signal = "error".into();
        let plain = it("plain", "s3", 1.0);
        assert_eq!(ids(&rank(&[plain.clone(), e.clone(), f.clone()], "priority", 100.0)), ["flag", "err", "plain"]);
        let (a1, a2, b1) = (it("a1", "A", 1.0), it("a2", "A", 2.0), it("b1", "B", 3.0));
        assert_eq!(ids(&rank(&[a1.clone(), a2.clone(), b1.clone()], "fair", 10.0)), ["a1", "b1", "a2"]);
        let mut big = it("big", "x", 0.0); big.events = 10;
        let small = it("small", "y", 0.0);
        assert_eq!(ids(&rank(&[big, small], "hrrn", 60.0)), ["small", "big"]);
    }
    #[test]
    fn slots_and_eta() {
        let mut m = it("m", "s", 1.0); m.manual_review = true;
        let r: Vec<Item> = vec![m, it("a", "s", 2.0), it("b", "s", 3.0), it("c", "s", 4.0)];
        let (act, wait) = split_active(&r, 2);
        assert_eq!((act, wait), (vec!["m".into(), "a".into(), "b".into()], vec!["c".to_string()]));
        assert_eq!(eta_seconds(&r, 2, 60), vec![("a".into(), 0), ("b".into(), 0), ("c".into(), 60)]);
    }
}
