//! Text that may quote the bundle, made safe for a terminal (`cli.py` `_safe`).

use unicode_general_category::{GeneralCategory, get_general_category};

/// Longest line shown, in characters: a line can quote the bundle.
pub const MAX_SHOWN: usize = 400;

/// Whether Python's `unicodedata.category(c)` starts with `C`: control, format, surrogate,
/// private use or unassigned.
pub fn is_other(c: char) -> bool {
    matches!(
        get_general_category(c),
        GeneralCategory::Control
            | GeneralCategory::Format
            | GeneralCategory::Surrogate
            | GeneralCategory::PrivateUse
            | GeneralCategory::Unassigned
    )
}

/// `c` as Python's `unicode_escape` codec writes it.
fn unicode_escape(c: char, out: &mut String) {
    match c {
        '\t' => out.push_str("\\t"),
        '\n' => out.push_str("\\n"),
        '\r' => out.push_str("\\r"),
        c if (c as u32) < 0x20 || (0x7f..0x100).contains(&(c as u32)) => {
            out.push_str(&format!("\\x{:02x}", c as u32));
        }
        c if (c as u32) < 0x80 => out.push(c),
        c if (c as u32) < 0x1_0000 => out.push_str(&format!("\\u{:04x}", c as u32)),
        c => out.push_str(&format!("\\U{:08x}", c as u32)),
    }
}

/// `text` with control and format characters (escape sequences that could redraw the screen)
/// shown as `\x1b`-style escapes, and cut short past [`MAX_SHOWN`] characters.
pub fn safe(text: &str) -> String {
    let mut shown = String::with_capacity(text.len());
    for c in text.chars() {
        if is_other(c) {
            unicode_escape(c, &mut shown);
        } else {
            shown.push(c);
        }
    }
    if shown.chars().count() <= MAX_SHOWN {
        return shown;
    }
    let mut cut: String = shown.chars().take(MAX_SHOWN).collect();
    cut.push('…');
    cut
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_what_could_redraw_the_screen() {
        assert_eq!(safe("a\x1b[2Jb"), "a\\x1b[2Jb");
        assert_eq!(safe("\t\n\r\x7f\u{85}"), "\\t\\n\\r\\x7f\\x85");
        assert_eq!(safe("zero\u{200b}width"), "zero\\u200bwidth");
        assert_eq!(safe("\u{e000}\u{378}"), "\\ue000\\u0378");
        assert_eq!(safe("\u{f0000}"), "\\U000f0000");
        assert_eq!(safe("Round 1 · Batch 1 … é 中"), "Round 1 · Batch 1 … é 中");
        assert_eq!(safe("back\\slash"), "back\\slash");
    }

    #[test]
    fn cuts_long_text_short() {
        assert_eq!(safe(&"x".repeat(400)), "x".repeat(400));
        assert_eq!(safe(&"é".repeat(401)), format!("{}…", "é".repeat(400)));
        // Counted after escaping, as Python does.
        assert_eq!(safe(&"\x1b".repeat(100)).chars().count(), 400);
        assert_eq!(safe(&"\x1b".repeat(101)).chars().count(), 401);
    }
}
