//! The only network requests hashstack makes itself (src/fetch.ts): a SKILL.md
//! at a pinned commit from raw.githubusercontent.com, and the GitHub tree at
//! that commit. Every URL is checked against those two shapes before a socket
//! opens; no auth, no redirects, a time limit. HASHSTACK_FETCH_BASE accepts
//! loopback only.

use std::time::Duration;

use crate::fs::{text_of, R};
use crate::pat;
use crate::run::Env;
use crate::bail;

pub struct Fetched { pub status: u16, pub text: String }

const RAW: &str = "https://raw.githubusercontent.com/";
const TREES: &str = "https://api.github.com/repos/";
const TIMEOUT: Duration = Duration::from_millis(15_000);

pub fn raw_url(repo: &str, commit: &str, path: &str) -> String { format!("{RAW}{repo}/{commit}/{path}") }
pub fn tree_url(repo: &str, commit: &str) -> String { format!("{TREES}{repo}/git/trees/{commit}?recursive=1") }

/// Whether `url` is one of the two shapes hashstack may fetch.
pub fn allowed(url: &str) -> bool {
    // A repo whose owner and name are real segments, not `.` or `..`.
    let repo_ok = |o: &str, n: &str| pat::repo(&format!("{o}/{n}")) && [o, n].iter().all(|s| *s != "." && *s != "..");
    if let Some(rest) = url.strip_prefix(RAW) {
        let p: Vec<&str> = rest.splitn(4, '/').collect();
        return p.len() == 4 && repo_ok(p[0], p[1]) && pat::commit(p[2]) && pat::skill_path(p[3]);
    }
    let Some(rest) = url.strip_prefix(TREES).and_then(|r| r.strip_suffix("?recursive=1")) else { return false };
    let p: Vec<&str> = rest.split('/').collect();
    p.len() == 5 && repo_ok(p[0], p[1]) && p[2] == "git" && p[3] == "trees" && pat::commit(p[4])
}

/// The HASHSTACK_FETCH_BASE origin, refused unless it is plain http on a loopback address.
fn loopback_base(base: &str) -> R<String> {
    if let Ok(u) = url::Url::parse(base) {
        let empty = |s: Option<&str>| s.is_none_or(str::is_empty);
        if u.scheme() == "http" && matches!(u.host_str(), Some("127.0.0.1" | "[::1]")) && u.username().is_empty() && empty(u.password()) && u.path() == "/" && empty(u.query()) && empty(u.fragment()) {
            return Ok(u.origin().ascii_serialization());
        }
    }
    bail!("HASHSTACK_FETCH_BASE must be http://127.0.0.1:<port> or http://[::1]:<port> (loopback only)")
}

/// Fetches from GitHub, or with HASHSTACK_FETCH_BASE set, sends the same paths to that loopback origin.
pub struct Fetcher(Option<String>);
impl Fetcher {
    pub fn new(env: &Env) -> R<Self> { Ok(Fetcher(env.some("HASHSTACK_FETCH_BASE").map(loopback_base).transpose()?)) }
    /// None when it couldn't be reached, answered with a redirect, or isn't a URL hashstack fetches.
    pub fn get(&self, url: &str) -> Option<Fetched> {
        if !allowed(url) { return None }
        let target = self.0.as_ref().map_or_else(|| url.into(), |b| { let at = "https://".len(); format!("{b}{}", &url[at + url[at..].find('/').unwrap_or(0)..]) });
        let agent: ureq::Agent = ureq::Agent::config_builder().max_redirects(0).http_status_as_error(false).proxy(None).timeout_global(Some(TIMEOUT)).user_agent("hashstack").build().into();
        let mut res = agent.get(target).header("accept", if url.starts_with(TREES) { "application/vnd.github+json" } else { "text/plain" }).call().ok()?;
        let status = res.status().as_u16();
        if matches!(status, 301 | 302 | 303 | 307 | 308) { return None }
        let bytes = res.body_mut().with_config().limit(u64::MAX).read_to_vec().ok()?;
        let text = text_of(bytes);
        Some(Fetched { status, text: text.strip_prefix('\u{feff}').map_or(text.clone(), String::from) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_two_shapes_of_url_are_fetched() {
        let c = "a".repeat(40);
        assert!(allowed(&raw_url("o/r", &c, "skills/x/SKILL.md")) && allowed(&tree_url("o/r", &c)));
        for bad in [
            raw_url("o/r", &c, "README.md"), raw_url("o/r", &c, "../SKILL.md"), raw_url("../r", &c, "SKILL.md"), raw_url("o/r", "main", "SKILL.md"),
            tree_url("o/..", &c), tree_url("o/r", "main"), format!("{TREES}o/r/git/trees/{c}"), format!("https://example.com/o/r/{c}/SKILL.md"), format!("{RAW}o/r/{c}/SKILL.md?x"),
        ] { assert!(!allowed(&bad), "{bad}") }
    }
    #[test]
    fn the_base_is_loopback_only() {
        assert_eq!(loopback_base("http://127.0.0.1:81").unwrap(), "http://127.0.0.1:81");
        assert_eq!(loopback_base("http://[::1]:81/").unwrap(), "http://[::1]:81");
        for bad in ["https://127.0.0.1", "http://localhost:81", "http://127.0.0.1:81/x", "http://u@127.0.0.1", "http://127.0.0.1/?q", "http://example.com", "x"] {
            assert!(loopback_base(bad).is_err(), "{bad}");
        }
    }
}
