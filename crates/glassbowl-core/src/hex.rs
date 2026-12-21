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
}
