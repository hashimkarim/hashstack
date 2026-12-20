//! The JavaScript string, number and date rules the command line's text
//! depends on, where Rust's own differ: lengths count UTF-16 units, sorts
//! compare them, and white space is JavaScript's list.

use std::cmp::Ordering;
use std::time::{SystemTime, UNIX_EPOCH};

/// JavaScript's `\s`.
pub fn is_space(c: char) -> bool {
    matches!(c, '\t'..='\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}
pub fn trim(s: &str) -> &str { s.trim_matches(is_space) }
pub fn trim_start(s: &str) -> &str { s.trim_start_matches(is_space) }
pub fn trim_end(s: &str) -> &str { s.trim_end_matches(is_space) }
/// What `.` doesn't match in a JavaScript pattern.
pub fn has_line_end(s: &str) -> bool { s.contains(['\n', '\r', '\u{2028}', '\u{2029}']) }

/// `s.length`.
pub fn len(s: &str) -> usize { s.encode_utf16().count() }
/// `s.slice(0, n)`.
pub fn head(s: &str, n: usize) -> String {
    if s.len() <= n { return s.into() }
    String::from_utf16_lossy(&s.encode_utf16().take(n).collect::<Vec<_>>())
}
/// The order `sort()` gives strings.
pub fn order(a: &str, b: &str) -> Ordering { a.encode_utf16().cmp(b.encode_utf16()) }
pub fn sort(list: &mut [String]) { list.sort_by(|a, b| order(a, b)) }

pub fn pad_end(s: &str, n: usize) -> String { format!("{s}{}", " ".repeat(n.saturating_sub(len(s)))) }
pub fn pad_start(s: &str, n: usize) -> String { format!("{}{s}", " ".repeat(n.saturating_sub(len(s)))) }

/// `text.split(/\r?\n/)`.
pub fn lines(text: &str) -> Vec<&str> {
    let mut out: Vec<&str> = text.split('\n').collect();
    let last = out.len() - 1;
    for l in &mut out[..last] { *l = l.strip_suffix('\r').unwrap_or(l) }
    out
}

/// `Math.round(bytes / 4)`.
pub fn quarter(n: usize) -> usize { (n + 2) / 4 }

/// `n.toLocaleString("en")` for a whole number.
pub fn thousands(n: usize) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 { out.push(',') }
        out.push(c);
    }
    out
}

/// `${n} ${word}${n === 1 ? "" : "s"}`.
pub fn plural(n: usize, word: &str) -> String { format!("{n} {word}{}", if n == 1 { "" } else { "s" }) }

/// `Number(text)`.
pub fn to_number(s: &str) -> f64 {
    let t = trim(s);
    if t.is_empty() { return 0.0 }
    let radix = |p: [&str; 2], r: u32| p.iter().find_map(|p| t.strip_prefix(p)).map(|d| if d.is_empty() || !d.bytes().all(|b| (b as char).is_digit(r)) { f64::NAN } else { d.bytes().fold(0.0, |n, b| n * f64::from(r) + f64::from((b as char).to_digit(r).unwrap_or(0))) });
    if let Some(n) = radix(["0x", "0X"], 16).or_else(|| radix(["0o", "0O"], 8)).or_else(|| radix(["0b", "0B"], 2)) { return n }
    let word = t.trim_start_matches(['+', '-']);
    if word != "Infinity" && word.bytes().any(|b| !b.is_ascii_digit() && !b"eE.+-".contains(&b)) { return f64::NAN }
    t.parse().unwrap_or(f64::NAN)
}

pub fn now_ms() -> i64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64) }

/// `new Date(ms).toISOString()`, for years 1970 to 9999.
pub fn iso(ms: i64) -> String {
    let (days, rest) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000));
    // Days since 0000-03-01, in 400-year eras (Howard Hinnant's civil_from_days).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", rest / 3_600_000, rest / 60_000 % 60, rest / 1000 % 60, rest % 1000)
}
pub fn now() -> String { iso(now_ms()) }

pub fn sha256(bytes: &[u8]) -> String {
    use sha2::Digest;
    hex(&sha2::Sha256::digest(bytes))
}
pub fn hex(bytes: &[u8]) -> String { bytes.iter().map(|b| format!("{b:02x}")).collect() }

/// `a.localeCompare(b)`.
pub fn collator() -> impl Fn(&str, &str) -> Ordering {
    let c = icu_collator::Collator::try_new(icu_locale_core::locale!("en").into(), Default::default()).expect("the collation data is built in");
    move |a, b| c.compare(a, b)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_counts_and_sorts_as_javascript_does() {
        assert_eq!(len("a—😀"), 4);
        assert_eq!(head("a😀b", 2), "a\u{fffd}");
        let mut l = vec!["\u{ffff}".to_string(), "😀".into(), "B".into(), "a".into()];
        sort(&mut l);
        assert_eq!(l, ["B", "a", "😀", "\u{ffff}"], "UTF-16 order, not UTF-8");
        assert_eq!(trim("\u{feff}\u{a0} x\u{85}\n"), "x\u{85}");
        assert_eq!(lines("a\r\nb\nc\r"), ["a", "b", "c\r"]);
        assert_eq!(pad_end("é", 3), "é  ");
        assert_eq!([quarter(1), quarter(2), quarter(6)], [0, 1, 2]);
        assert_eq!(thousands(1234567), "1,234,567");
        assert_eq!(thousands(999), "999");
    }

    #[test]
    fn dates_read_as_toisostring() {
        assert_eq!(iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso(951_782_400_123), "2000-02-29T00:00:00.123Z");
        assert_eq!(iso(1_798_761_599_999), "2026-12-31T23:59:59.999Z");
    }

    #[test]
    fn names_collate_as_localecompare() {
        // From Node: ["b","A","a","a-b","ab","a b","Z","é","e","10","2","_x"].sort((x, y) => x.localeCompare(y))
        let c = collator();
        let mut l = ["b", "A", "a", "a-b", "ab", "a b", "Z", "é", "e", "10", "2", "_x"];
        l.sort_by(|a, b| c(a, b));
        assert_eq!(l, NODE_ORDER);
    }
    const NODE_ORDER: [&str; 12] = include!("../tests/localecompare.in");
}
