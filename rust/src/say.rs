//! The words that choose between wordings, from src/words.ts; the rest are
//! generated (words.rs), where these are checked too.

pub fn row_similar(name: &str, more: usize) -> String { format!("Similar to {name}{}", if more > 0 { format!(" and {more} more") } else { String::new() }) }
pub fn unfinished_detail(steps: usize) -> String { format!("{} left", crate::js::plural(steps, "step")) }
pub fn updates_title(skills: usize) -> String { format!("{skills} skill{} an update", if skills == 1 { " has" } else { "s have" }) }
pub fn twice_detail(paths: &[String]) -> String { format!("Copies in {}.", paths.join(", ")) }
/// `old`: the version installed, and the oldest that works.
pub fn need_detail(old: Option<(&str, &str)>) -> String { old.map_or("It isn't installed.".into(), |(version, min)| format!("{version} is installed; this needs {min} or newer.")) }
pub fn tool_failed(command: &str, code: i32, tail: &str) -> String { format!("{command} exited with code {code}{}", if tail.is_empty() { String::new() } else { format!(": {tail}") }) }
pub fn tool_not_on_path(bin: &str, docs: Option<&str>) -> String { format!("installed, but {bin} isn't on your PATH: npm's global bin folder or uv's tool folder may be missing from it{}", docs.map_or(String::new(), |d| format!(" ({d})"))) }
/// A requirement's label made to sit mid-sentence: "The Astryx CLI" → "the Astryx CLI".
pub fn lower_article(label: &str) -> String {
    for a in ["The ", "An ", "A "] { if let Some(rest) = label.strip_prefix(a) { return format!("{}{rest}", a.to_lowercase()) } }
    label.into()
}

/// `console.log` and `console.error`: a reader that has gone away is never an error.
#[macro_export]
macro_rules! out { () => { $crate::out!("") }; ($($t:tt)*) => {{ use std::io::Write as _; let _ = writeln!(std::io::stdout(), $($t)*); }} }
#[macro_export]
macro_rules! eout { ($($t:tt)*) => {{ use std::io::Write as _; let _ = writeln!(std::io::stderr(), $($t)*); }} }
/// A `Tokens` value in words: "about" when it is an estimate.
pub fn tokens(value: usize, exact: bool) -> String { format!("{}{} tokens", if exact { "" } else { "about " }, crate::js::thousands(value)) }
