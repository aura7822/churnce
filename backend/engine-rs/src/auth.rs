//! API-key gate. The engine only keeps the SHA-256 of the key in memory; callers prove possession of the key itself.
//! Comparison is constant-time. Configure with CHURNCE_ENGINE_KEY (plain, hashed on load) or CHURNCE_ENGINE_KEY_SHA256 (hex digest).

pub const MIN_KEY_LEN: usize = 24;

pub fn sha256(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64) * 8;
    msg.push(0x80);
    while msg.len() % 64 != 56 { msg.push(0); }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 { w[i] = u32::from_be_bytes([chunk[4 * i], chunk[4 * i + 1], chunk[4 * i + 2], chunk[4 * i + 3]]); }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ (!e & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g; g = f; f = e; e = d.wrapping_add(t1); d = c; c = b; b = a; a = t1.wrapping_add(t2);
        }
        for (x, y) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) { *x = x.wrapping_add(y); }
    }
    let mut out = [0u8; 32];
    for (i, v) in h.iter().enumerate() { out[4 * i..4 * i + 4].copy_from_slice(&v.to_be_bytes()); }
    out
}

pub fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{:02x}", x)).collect() }

fn unhex(s: &str) -> Option<[u8; 32]> {
    let s = s.trim();
    if s.len() != 64 || !s.is_ascii() { return None; }
    let mut out = [0u8; 32];
    for i in 0..32 { out[i] = u8::from_str_radix(&s[2 * i..2 * i + 2], 16).ok()?; }
    Some(out)
}

fn ct_eq(a: &[u8; 32], b: &[u8; 32]) -> bool {
    let mut d = 0u8;
    for i in 0..32 { d |= a[i] ^ b[i]; }
    d == 0
}

pub struct Gate { digest: Option<[u8; 32]> }

impl Gate {
    pub fn from_env() -> Result<Gate, String> {
        if let Ok(h) = std::env::var("CHURNCE_ENGINE_KEY_SHA256") {
            if !h.trim().is_empty() { return unhex(&h).map(|d| Gate { digest: Some(d) }).ok_or_else(|| "CHURNCE_ENGINE_KEY_SHA256 must be 64 hex characters".to_string()); }
        }
        match std::env::var("CHURNCE_ENGINE_KEY") {
            Ok(k) if !k.trim().is_empty() => Gate::from_key(k.trim()),
            _ => Ok(Gate { digest: None }),
        }
    }
    pub fn from_key(k: &str) -> Result<Gate, String> {
        if k.len() < MIN_KEY_LEN { return Err(format!("engine key must be at least {} characters", MIN_KEY_LEN)); }
        Ok(Gate { digest: Some(sha256(k.as_bytes())) })
    }
    pub fn configured(&self) -> bool { self.digest.is_some() }
    /// True when no key is configured (open, local use) or the presented key matches.
    pub fn allows(&self, presented: &str) -> bool {
        match &self.digest { None => true, Some(d) => ct_eq(d, &sha256(presented.trim().as_bytes())) }
    }
}

/// 32 random bytes from the operating system, hex encoded with a recognisable prefix.
pub fn generate_key() -> Result<String, String> {
    use std::io::Read;
    let mut b = [0u8; 32];
    std::fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut b)).map_err(|e| format!("no OS randomness available: {}", e))?;
    Ok(format!("ce_{}", hex(&b)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sha256_known_vectors() {
        assert_eq!(hex(&sha256(b"")), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        assert_eq!(hex(&sha256(b"abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
    #[test]
    fn gate_accepts_only_the_key() {
        let g = Gate::from_key("ce_0123456789abcdef01234567").unwrap();
        assert!(g.allows("ce_0123456789abcdef01234567") && g.allows("  ce_0123456789abcdef01234567\n"));
        assert!(!g.allows("") && !g.allows("ce_0123456789abcdef01234568"));
        assert!(Gate::from_key("short").is_err());
        assert!(Gate { digest: None }.allows("anything"));
    }
}
