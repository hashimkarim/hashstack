//! The only network requests hashstack makes itself (src/fetch.ts): a SKILL.md
//! at a pinned commit from raw.githubusercontent.com, and the GitHub tree at
//! that commit. The Rust built-in installer (specs/rust-cli/installer.md) adds
//! a repo's tarball at a commit, the repo's own record, its latest commit, and
//! trees at a branch. Every URL is checked against these shapes before a
//! socket opens; no redirects, a time limit. No auth, except that the
//! installer's GitHub API calls, when GitHub refuses them (rate limit, 401,
//! 404), are retried as the skills CLI retries them: with GITHUB_TOKEN or
//! GH_TOKEN, then through `gh api`. HASHSTACK_FETCH_BASE accepts loopback only.

use std::cell::Cell;
use std::time::Duration;

use crate::fs::{text_of, R};
use crate::pat;
use crate::run::Env;
use crate::bail;

pub struct Fetched { pub status: u16, pub text: String }

const RAW: &str = "https://raw.githubusercontent.com/";
const TREES: &str = "https://api.github.com/repos/";
const CODELOAD: &str = "https://codeload.github.com/";
const TIMEOUT: Duration = Duration::from_millis(15_000);
/// A whole repo can take longer than one file.
const TARBALL_TIMEOUT: Duration = Duration::from_secs(300);
/// More than any skill repo needs; a bigger answer is refused.
const TARBALL_LIMIT: u64 = 512 * 1024 * 1024;

pub fn raw_url(repo: &str, commit: &str, path: &str) -> String { format!("{RAW}{repo}/{commit}/{path}") }
pub fn tree_url(repo: &str, commit: &str) -> String { format!("{TREES}{repo}/git/trees/{commit}?recursive=1") }
pub fn tarball_url(repo: &str, commit: &str) -> String { format!("{CODELOAD}{repo}/tar.gz/{commit}") }
pub fn repo_url(repo: &str) -> String { format!("{TREES}{repo}") }
/// The newest commit, on `branch` or the default one.
pub fn commits_url(repo: &str, branch: Option<&str>) -> String { format!("{TREES}{repo}/commits?per_page=1{}", branch.map_or(String::new(), |b| format!("&sha={}", encode(b)))) }
/// A tree at a branch, tag or `HEAD`, as the tool asks for one (`encodeURIComponent`).
pub fn tree_at_url(repo: &str, git_ref: &str) -> String { format!("{TREES}{repo}/git/trees/{}?recursive=1", encode(git_ref)) }
fn encode(s: &str) -> String { url::form_urlencoded::byte_serialize(s.as_bytes()).collect::<String>().replace('+', "%20") }
/// A git ref as sent: unreserved characters and percent escapes, never `.` or `..`.
fn ref_ok(r: &str) -> bool { !r.is_empty() && r != "." && r != ".." && r.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-%*~".contains(&b)) }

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

/// The extra shapes only the built-in installer fetches: a tarball at a
/// commit, the repo's record, its newest commit, a tree at a branch.
pub fn installer_allowed(url: &str) -> bool {
    let repo_ok = |o: &str, n: &str| pat::repo(&format!("{o}/{n}")) && [o, n].iter().all(|s| *s != "." && *s != "..");
    if let Some(rest) = url.strip_prefix(CODELOAD) {
        let p: Vec<&str> = rest.split('/').collect();
        return p.len() == 4 && repo_ok(p[0], p[1]) && p[2] == "tar.gz" && pat::commit(p[3]);
    }
    let Some(rest) = url.strip_prefix(TREES) else { return false };
    if let Some((path, query)) = rest.split_once('?') {
        let p: Vec<&str> = path.split('/').collect();
        if p.len() == 5 && p[2] == "git" && p[3] == "trees" && query == "recursive=1" { return repo_ok(p[0], p[1]) && ref_ok(p[4]) }
        let branch_ok = |q: &str| q == "per_page=1" || q.strip_prefix("per_page=1&sha=").is_some_and(ref_ok);
        return p.len() == 3 && p[2] == "commits" && repo_ok(p[0], p[1]) && branch_ok(query);
    }
    let p: Vec<&str> = rest.split('/').collect();
    p.len() == 2 && repo_ok(p[0], p[1])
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
pub struct Fetcher {
    base: Option<String>,
    /// The environment `gh` runs in, and where GITHUB_TOKEN or GH_TOKEN comes from.
    env: Env,
    /// Once GitHub says the hourly limit is spent, later API calls go straight to the token and `gh`.
    rate_limited: Cell<bool>,
}
impl Fetcher {
    pub fn new(env: &Env) -> R<Self> {
        Ok(Fetcher { base: env.some("HASHSTACK_FETCH_BASE").map(loopback_base).transpose()?, env: env.clone(), rate_limited: Cell::new(false) })
    }
    /// None when it couldn't be reached, answered with a redirect, or isn't a URL hashstack fetches.
    pub fn get(&self, url: &str) -> Option<Fetched> { if allowed(url) { self.fetch(url, None).map(|(f, _)| f) } else { None } }
    /// `get`, also for the built-in installer's shapes. A GitHub API call that
    /// is refused is retried with the user's credentials (`fetchFirstGitHubApi`).
    pub fn get_for_installer(&self, url: &str) -> Option<Fetched> {
        if !(allowed(url) || installer_allowed(url)) { return None }
        if !url.starts_with(TREES) { return self.fetch(url, None).map(|(f, _)| f) }
        if !self.rate_limited.get() {
            let (res, spent) = self.fetch(url, None)?;
            if spent { self.rate_limited.set(true) } else if !matches!(res.status, 401 | 404) { return Some(res) }
        }
        self.with_auth(url)
    }
    /// `fetchGitHubApiWithAvailableAuth`: the token, then `gh api`. Only an
    /// answer that came back 200 counts; None otherwise.
    fn with_auth(&self, url: &str) -> Option<Fetched> {
        if let Some(token) = self.env.some("GITHUB_TOKEN").or_else(|| self.env.some("GH_TOKEN")) {
            if let Some((res, _)) = self.fetch(url, Some(token)).filter(|(r, _)| r.status == 200) { return Some(res) }
        }
        // `gh` talks to the real GitHub, so a test's loopback base never reaches it.
        if self.base.is_some() { return None }
        let endpoint = &url[TREES.len() - "repos/".len()..];
        let env = self.env.clone().with("GH_PROMPT_DISABLED", "1");
        let ran = crate::run::run("gh", &["api", endpoint, "--method", "GET", "--hostname", "github.com"], &crate::run::Opts { cwd: None, env: Some(&env), stream: false, timeout: Some(TIMEOUT) });
        (ran.code == 0).then(|| Fetched { status: 200, text: ran.stdout })
    }
    /// The answer, and whether it says the hourly API limit is spent.
    fn fetch(&self, url: &str, token: Option<&str>) -> Option<(Fetched, bool)> {
        let target = self.target(url);
        let agent: ureq::Agent = ureq::Agent::config_builder().max_redirects(0).http_status_as_error(false).proxy(None).timeout_global(Some(TIMEOUT)).user_agent("hashstack").build().into();
        let mut req = agent.get(target).header("accept", if url.starts_with(TREES) { "application/vnd.github+json" } else { "text/plain" });
        if let Some(t) = token { req = req.header("authorization", format!("Bearer {t}")) }
        let mut res = req.call().ok()?;
        let status = res.status().as_u16();
        if matches!(status, 301 | 302 | 303 | 307 | 308) { return None }
        let spent = status == 403 && res.headers().get("x-ratelimit-remaining").is_some_and(|v| v.as_bytes() == b"0");
        let bytes = res.body_mut().with_config().limit(u64::MAX).read_to_vec().ok()?;
        let text = text_of(bytes);
        Some((Fetched { status, text: text.strip_prefix('\u{feff}').map_or(text.clone(), String::from) }, spent))
    }
    /// `url`, or its path on the loopback base.
    fn target(&self, url: &str) -> String {
        self.base.as_ref().map_or_else(|| url.into(), |b| { let at = "https://".len(); format!("{b}{}", &url[at + url[at..].find('/').unwrap_or(0)..]) })
    }
    /// A tarball's bytes and the status, with the longer limits a whole repo needs.
    pub fn get_bytes(&self, url: &str) -> Option<(u16, Vec<u8>)> {
        if !installer_allowed(url) || !url.starts_with(CODELOAD) { return None }
        let target = self.target(url);
        let agent: ureq::Agent = ureq::Agent::config_builder().max_redirects(0).http_status_as_error(false).proxy(None).timeout_global(Some(TARBALL_TIMEOUT)).user_agent("hashstack").build().into();
        let mut res = agent.get(target).call().ok()?;
        let status = res.status().as_u16();
        if matches!(status, 301 | 302 | 303 | 307 | 308) { return None }
        Some((status, res.body_mut().with_config().limit(TARBALL_LIMIT).read_to_vec().ok()?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_two_shapes_of_url_are_fetched() {
        let c = "a".repeat(40);
        assert!(allowed(&raw_url("o/r", &c, "skills/x/SKILL.md")) && allowed(&tree_url("o/r", &c)));
        for good in [tarball_url("o/r", &c), repo_url("o/r"), commits_url("o/r", None), commits_url("o/r", Some("feature/x")), tree_at_url("o/r", "HEAD"), tree_at_url("o/r", "release/1.0")] {
            assert!(installer_allowed(&good) && !allowed(&good), "{good}")
        }
        for bad in [tarball_url("o/r", "main"), format!("{CODELOAD}o/r/zip/{c}"), format!("{TREES}o/r/commits?per_page=2"), tree_at_url("o/r", ".."), format!("{TREES}o/r/x"), format!("{TREES}o"), raw_url("o/r", &c, "README.md")] {
            assert!(!installer_allowed(&bad), "{bad}")
        }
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
