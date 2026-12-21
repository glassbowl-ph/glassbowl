//! Lowercase hex, as every hash in the algorithm is written.

const DIGITS: &[u8; 16] = b"0123456789abcdef";

/// Lowercase hex of `bytes`.
pub fn encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(DIGITS[usize::from(byte >> 4)] as char);
        out.push(DIGITS[usize::from(byte & 0x0f)] as char);
    }
    out
}

/// Whether `text` is exactly `len` lowercase hex characters (uppercase is rejected, as the
/// reference does).
pub fn is_lowercase_hex(text: &str, len: usize) -> bool {
    text.len() == len
        && text
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// The bytes of lowercase hex `text`, or `None` if it isn't lowercase hex of even length.
pub fn decode(text: &str) -> Option<Vec<u8>> {
    if !is_lowercase_hex(text, text.len()) || !text.len().is_multiple_of(2) {
        return None;
    }
    let nibble = |b: u8| {
        if b.is_ascii_digit() {
            b - b'0'
        } else {
            b - b'a' + 10
        }
    };
    let bytes = text.as_bytes();
    Some(
        bytes
            .as_chunks::<2>()
            .0
            .iter()
            .map(|[high, low]| (nibble(*high) << 4) | nibble(*low))
            .collect(),
    )
}

/// The 32 bytes of a 64-character lowercase hex hash.
pub fn decode_hash(text: &str) -> Option<[u8; 32]> {
    if !is_lowercase_hex(text, 64) {
        return None;
    }
    decode(text)?.try_into().ok()
}

/// Bytes from hex as Python's `bytes.fromhex` reads it: either case, and ASCII whitespace allowed
/// between bytes but not inside one. For values a verifier compares or checks exactly as the
/// Python reference does (a beacon's signature and randomness); the algorithm itself only ever
/// takes lowercase hex ([`decode`]).
pub fn decode_loose(text: &str) -> Option<Vec<u8>> {
    let is_space = |b: u8| matches!(b, b' ' | b'\t' | b'\n' | b'\r' | 0x0b | 0x0c);
    let nibble = |b: u8| (b as char).to_digit(16).map(|d| d as u8);
    let mut out = Vec::with_capacity(text.len() / 2);
    let raw = text.as_bytes();
    let mut i = 0;
    while i < raw.len() {
        if is_space(raw[i]) {
            i += 1;
            continue;
        }
        let high = nibble(raw[i])?;
        let low = nibble(*raw.get(i + 1)?)?;
        out.push((high << 4) | low);
        i += 2;
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips() {
        assert_eq!(encode(&[0x00, 0x0f, 0xab, 0xff]), "000fabff");
        assert_eq!(decode("000fabff"), Some(vec![0x00, 0x0f, 0xab, 0xff]));
    }

    #[test]
    fn rejects_uppercase_odd_length_and_other_characters() {
        assert_eq!(decode("AB"), None);
        assert_eq!(decode("abc"), None);
        assert_eq!(decode("zz"), None);
        assert_eq!(decode_hash(&"ab".repeat(31)), None);
        assert!(decode_hash(&"ab".repeat(32)).is_some());
    }

    #[test]
    fn loose_hex_reads_as_python_bytes_fromhex() {
        assert_eq!(decode_loose(" ab\tCD\n"), Some(vec![0xab, 0xcd]));
        assert_eq!(decode_loose(""), Some(vec![]));
        assert_eq!(decode_loose("a b"), None);
        assert_eq!(decode_loose("abc"), None);
        assert_eq!(decode_loose("zz"), None);
    }
}
