//! The name, id and path shapes hashstack accepts, each as the pattern in
//! src/manifest.ts, src/disable.ts, src/profiles.ts and src/deploy.ts says it.

use std::sync::LazyLock;
use regex::Regex;

fn all(s: &str, ok: impl Fn(u8) -> bool) -> bool { s.bytes().all(ok) }
fn word(b: u8) -> bool { b.is_ascii_alphanumeric() || b == b'_' }
fn starts(s: &str, ok: impl Fn(u8) -> bool) -> bool { s.bytes().next().is_some_and(ok) }
fn low(b: u8) -> bool { b.is_ascii_lowercase() || b.is_ascii_digit() }
fn plain(s: &str) -> bool { !s.is_empty() && all(s, |b| word(b) || b == b'.' || b == b'-') }

/// `/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/`: a name the skills CLI accepts for `-s`.
pub fn skill_name(s: &str) -> bool { s.len() <= 100 && starts(s, |b| b.is_ascii_alphanumeric()) && all(s, |b| b.is_ascii_alphanumeric() || b"._:-".contains(&b)) }
/// `/^[a-z0-9][a-z0-9-]{0,63}$/`: a source, connector, category or preset id.
pub fn manifest_id(s: &str) -> bool { s.len() <= 64 && starts(s, low) && all(s, |b| low(b) || b == b'-') }
/// `/^[0-9a-f]{40}$/`.
pub fn commit(s: &str) -> bool { s.len() == 40 && all(s, |b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) }
/// `/^[\w.-]+\/[\w.-]+$/`.
pub fn repo(s: &str) -> bool { s.split_once('/').is_some_and(|(a, b)| plain(a) && plain(b)) }
/// `/^[\w.-]+@[\w.-]+$/`: a Claude plugin id, `<plugin>@<marketplace>`.
pub fn plugin(s: &str) -> bool { s.split_once('@').is_some_and(|(a, b)| plain(a) && plain(b)) }
/// A repo-relative path to a SKILL.md: plain segments, none of them `.` or `..`.
pub fn skill_path(s: &str) -> bool {
    let mut parts: Vec<&str> = s.split('/').collect();
    let last = parts.pop().unwrap_or("");
    last.eq_ignore_ascii_case("skill.md") && parts.iter().all(|p| !p.is_empty() && *p != "." && *p != ".." && all(p, |b| word(b) || b".@-".contains(&b)))
}
/// A disabled id, which is also a skill's row id: `/^[0-9a-f]{12}$/`.
pub fn disabled_id(s: &str) -> bool { s.len() == 12 && all(s, |b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) }
/// One plain folder name: not `.` or `..`, no separator, at most 255 characters.
pub fn folder(s: &str) -> bool { !s.is_empty() && s != "." && s != ".." && !s.contains(['/', '\\', '\0']) && crate::js::len(s) <= 255 }
/// `2026-12-15T10-00-00-000Z`.
pub fn backup_id(s: &str) -> bool {
    const SHAPE: &[u8] = b"0000-00-00T00-00-00-000Z";
    s.len() == SHAPE.len() && s.bytes().zip(SHAPE).all(|(b, w)| if *w == b'0' { b.is_ascii_digit() } else { b == *w })
}
/// A removed skill's backup: the timestamp, then its disabled id.
pub fn skill_backup_id(s: &str) -> bool { s.is_char_boundary(24) && s.len() == 37 && backup_id(&s[..24]) && s.as_bytes()[24] == b'-' && disabled_id(&s[25..]) }

pub const PROFILE_NAME: &str = "^[a-z0-9][a-z0-9-]{0,39}$";
pub fn profile_name(s: &str) -> bool { s.len() <= 40 && manifest_id(s) }
pub const DEPLOY_NAME: &str = "^[a-z0-9][a-z0-9._-]*$";
pub fn deploy_name(s: &str) -> bool { starts(s, low) && all(s, |b| low(b) || b"._-".contains(&b)) }
pub const SECRET_KEY: &str = "^[A-Za-z_][A-Za-z0-9_]*$";
pub fn secret_key(s: &str) -> bool { starts(s, |b| word(b) && !b.is_ascii_digit()) && all(s, word) }
/// Structural tripwires for values that are obviously credentials.
pub const LOOKS_SECRET: &str = r"-----BEGIN [A-Z ]*PRIVATE KEY|\b(ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}|\bsk-[A-Za-z0-9_-]{20,}|\bAKIA[0-9A-Z]{16}\b|\bxox[abp]-[A-Za-z0-9-]{10,}";
pub fn looks_secret(s: &str) -> bool {
    // JavaScript's `\b` knows ASCII words only.
    static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(&LOOKS_SECRET.replace(r"\b", r"(?-u:\b)")).expect("the pattern is fixed"));
    RE.is_match(s)
}
/// The only accepted secret references: each kind's pattern, and the words that explain it.
pub const REFS: [(&str, &str); 4] = [
    ("^env:[A-Za-z_][A-Za-z0-9_]*$", "env:VAR            environment variable"),
    ("^gh:[A-Za-z_][A-Za-z0-9_]*$", "gh:NAME            GitHub Actions secret (gh secret set NAME)"),
    (r"^keychain:[\w.@-]+(\/[\w.@-]+)?$", "keychain:svc[/acct] OS keychain entry"),
    (r"^file:(~\/|\/)[\w./@-]+$", "file:~/path        key file path (e.g. ~/.ssh/id_ed25519)"),
];
pub fn not_a_ref() -> String { format!("not a secret reference (value not shown). Use one of:\n  {}", REFS.map(|(_, d)| d).join("\n  ")) }
pub fn secret_ref(s: &str) -> bool {
    let part = |p: &str| !p.is_empty() && all(p, |b| word(b) || b".@-".contains(&b));
    if let Some(r) = s.strip_prefix("env:").or_else(|| s.strip_prefix("gh:")) { return secret_key(r) }
    if let Some(r) = s.strip_prefix("keychain:") { return r.split_once('/').map_or_else(|| part(r), |(a, b)| part(a) && part(b)) }
    s.strip_prefix("file:").and_then(|r| r.strip_prefix("~/").or_else(|| r.strip_prefix('/'))).is_some_and(|r| !r.is_empty() && all(r, |b| word(b) || b"./@-".contains(&b)))
}

/// A pattern from src/manifest.ts as its messages print it, and what it accepts.
pub struct Shape(pub &'static str, pub fn(&str) -> bool);
fn extra(s: &str, n: usize, ok: &[u8]) -> bool { (1..=n).contains(&s.len()) && starts(s, |b| b.is_ascii_alphanumeric()) && all(s, |b| word(b) || ok.contains(&b)) }
fn pack(s: &str) -> bool { starts(s, low) && all(s, |b| low(b) || b"._-".contains(&b)) }
fn loose(s: &str) -> bool { !s.is_empty() && all(s, |b| b.is_ascii_alphanumeric() || b"._-".contains(&b)) }
pub const S_SKILL_NAME: Shape = Shape("/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/", skill_name);
pub const S_COMMIT: Shape = Shape("/^[0-9a-f]{40}$/", commit);
pub const S_REPO: Shape = Shape(r"/^[\w.-]+\/[\w.-]+$/", repo);
pub const S_PLUGIN: Shape = Shape(r"/^[\w.-]+@[\w.-]+$/", plugin);
pub const S_SKILL_PATH: Shape = Shape(r"/^(?!.*(^|\/)\.{1,2}(\/|$))([\w.@-]+\/)*skill\.md$/i", skill_path);
/// A program name looked up on PATH: no path separators.
pub const S_BIN: Shape = Shape(r"/^[A-Za-z0-9][\w.+-]{0,63}$/", |s| extra(s, 64, b".+-"));
/// A version probe's argument: a plain word or flag.
pub const S_ARG: Shape = Shape(r"/^-{0,2}[A-Za-z0-9][\w.-]*$/", |s| extra(s.strip_prefix("--").or(s.strip_prefix('-')).unwrap_or(s), usize::MAX, b".-"));
pub const S_VERSION: Shape = Shape(r"/^\d+(\.\d+){0,2}$/", version);
pub const S_EXACT: Shape = Shape(r"/^\d+\.\d+\.\d+$/", exact_version);
pub const S_NPM: Shape = Shape(r"/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/", |s| match s.strip_prefix('@') { Some(r) => r.split_once('/').is_some_and(|(a, b)| pack(a) && pack(b)), None => pack(s) });
pub const S_PYPI: Shape = Shape(r"/^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?(\[[A-Za-z0-9._-]+(,[A-Za-z0-9._-]+)*\])?$/", |s| {
    let (name, extras) = match s.split_once('[') { Some((n, e)) => (n, Some(e)), None => (s, None) };
    loose(name) && starts(name, |b| b.is_ascii_alphanumeric()) && name.as_bytes()[name.len() - 1].is_ascii_alphanumeric() && extras.is_none_or(|e| e.strip_suffix(']').is_some_and(|e| e.split(',').all(loose)))
});
pub const S_THEN: Shape = Shape("/^[A-Za-z0-9._=-]+$/", |s| !s.is_empty() && all(s, |b| b.is_ascii_alphanumeric() || b"._=-".contains(&b)));
pub const S_DATE: Shape = Shape(r"/^\d{4}-\d{2}-\d{2}$/", |s| s.len() == 10 && s.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() }));
pub const S_URL: Shape = Shape(r"/^https:\/\/\S+$/", |s| s.strip_prefix("https://").is_some_and(|r| !r.is_empty() && !r.contains(crate::js::is_space)));
/// `<owner/repo>@<40-hex sha>`.
pub fn summary_key(s: &str) -> bool { s.rsplit_once('@').is_some_and(|(r, c)| repo(r) && commit(c)) }

/// `1.2.3` with nothing but digits and dots: up to three numbers.
pub fn version(s: &str) -> bool { (1..=3).contains(&s.split('.').count()) && s.split('.').all(|n| !n.is_empty() && all(n, |b| b.is_ascii_digit())) }
pub fn exact_version(s: &str) -> bool { version(s) && s.split('.').count() == 3 }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shapes_accept_and_refuse_as_their_patterns_do() {
        // Every hand-written shape against the pattern it stands for, over near misses of each.
        let re = |p: &str| Regex::new(&p.replace(r"\w", "[A-Za-z0-9_]").replace(r"\d", "[0-9]")).unwrap();
        let shapes: Vec<(&str, fn(&str) -> bool)> = vec![
            ("^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$", skill_name), ("^[a-z0-9][a-z0-9-]{0,63}$", manifest_id), ("^[0-9a-f]{40}$", commit),
            (r"^[\w.-]+/[\w.-]+$", repo), (r"^[\w.-]+@[\w.-]+$", plugin), ("^[0-9a-f]{12}$", disabled_id), (PROFILE_NAME, profile_name),
            (DEPLOY_NAME, deploy_name), (SECRET_KEY, secret_key), (r"^\d+(\.\d+){0,2}$", version), (r"^\d+\.\d+\.\d+$", exact_version),
            (r"^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$", backup_id), (r"^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[0-9a-f]{12}$", skill_backup_id),
            (r"^([\w@-][\w.@-]*/|\.[\w.@-]*[\w@-][\w.@-]*/|\.{3,}/)*(?i:skill\.md)$", skill_path),
        ];
        let mut tries: Vec<String> = ["", "a", "A", "-a", "a-", "a.b", "_a", "1", "1.2", "1.2.3", "1.2.3.4", "1..2", "a/b", "a/b/c", "/b", "a/", "a@b", "a@b@c", "@b", "a b", "é", "a:b", "stitch::x", "a\n",
            "SKILL.md", "skills/a/SKILL.md", "./SKILL.md", "a/../SKILL.md", "a//SKILL.md", "/SKILL.md", ".a/skill.MD", ".../SKILL.md", "a/SKILL.md/", "SKILLxmd",
            "2026-12-15T10-00-00-000Z", "2026-12-15T10:00-00-000Z", "2026-12-15T10-00-00-000Z-0123456789ab", "2026-12-15T10-00-00-000Z-0123456789aB", "2026-12-15T10-00-00-000é-0123456789a"].map(String::from).into();
        for s in [S_SKILL_NAME, S_COMMIT, S_REPO, S_PLUGIN, S_BIN, S_ARG, S_VERSION, S_EXACT, S_NPM, S_PYPI, S_THEN, S_DATE, S_URL] {
            let r = re(&s.0[1..s.0.len() - 1].replace(r"\/", "/"));
            for t in ["", "a", "-a", "--a", "---a", "a+b", "@a/b", "@a", "@/b", "a/b", "A", "a_b", "a-", "a[b]", "a[b,c]", "a[]", "a[b,]", "a[b", "a=b", "1", "1.2", "1.2.3", "2026-01-02", "2026-1-2", "https://", "https://x", "https://x y", "http://x", "é", "a@b", "x/y@z"] {
                assert_eq!(s.1(t), r.is_match(t), "{} on {t:?}", s.0);
            }
        }
        for n in [12, 39, 40, 41, 63, 64, 65, 99, 100, 101] { tries.push("a".repeat(n)); tries.push("g".repeat(n)) }
        for (p, f) in shapes { for t in &tries { assert_eq!(f(t), re(p).is_match(t), "{p} on {t:?}") } }
        let refs: Vec<Regex> = REFS.iter().map(|(p, _)| re(&p.replace(r"\/", "/"))).collect();
        for t in ["env:A", "env:1", "env:", "gh:a_b", "gh:a-b", "keychain:a", "keychain:a/b", "keychain:a/b/c", "keychain:/b", "keychain:a/", "file:~/x", "file:/x/y", "file:x", "file:/", "file:~/", "file:~x", "ENV:A", "x"] {
            assert_eq!(secret_ref(t), refs.iter().any(|r| r.is_match(t)), "{t}");
        }
        for (t, want) in [(format!("x ghp_{}", "a".repeat(20)), true), (format!("xghp_{}", "a".repeat(20)), false), (format!("éghp_{}", "a".repeat(20)), true), ("sk-short".into(), false), ("-----BEGIN RSA PRIVATE KEY".into(), true)] {
            assert_eq!(looks_secret(&t), want, "{t}");
        }
        assert!(folder("a b") && folder("...") && !folder("..") && !folder("a/b") && !folder(&"a".repeat(256)));
    }
}
