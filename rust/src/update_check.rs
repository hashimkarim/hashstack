//! `update --check`: whether a newer hashstack exists (src/update-check.ts).
//! It asks git for a clone and npm for an installed package, so hashstack
//! itself opens no connection, and runs only when a person asks.

use std::time::Duration;

use crate::fs::R;
use crate::js;
use crate::json::{self, Json};
use crate::run::{run, Env, Opts, Ran};
use crate::shipped::Root;
use crate::{obj, pat};

/// How long one tool may take.
const LIMIT: Duration = Duration::from_millis(20_000);

/// `x.y.z`, with or without a pre-release or build after it, as its three numbers.
fn parts(v: &str) -> Option<[f64; 3]> {
    if js::has_line_end(v) { return None }
    let mut n = v.splitn(3, '.');
    let digits = |s: &str| (!s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())).then(|| s.parse().ok()).flatten();
    let (a, b, c) = (n.next()?, n.next()?, n.next()?);
    let patch = &c[..c.find(['-', '+']).unwrap_or(c.len())];
    Some([digits(a)?, digits(b)?, digits(patch)?])
}

pub struct UpdateCheck { pub install: &'static str, pub have: String, pub latest: Option<String>, pub newer: bool, pub why: Option<&'static str> }
impl UpdateCheck { pub fn json(&self) -> Json { obj! { "install" => self.install, "have" => &self.have, "latest" => self.latest.clone(), "newer" => self.newer, "why" => self.why }.into() } }

/// This hashstack's version: the package's, or this program's own.
pub fn version(root: &Root) -> R<String> {
    if root.0.is_none() { return Ok(env!("CARGO_PKG_VERSION").into()) }
    let v = json::parse(&root.read("package.json")?).and_then(|p| p.get("version").cloned());
    Ok(v.map_or("undefined".into(), |v| v.as_str().map_or_else(|| v.compact(), String::from)))
}

/// A clone compares `origin`'s HEAD with its own: newer only when that commit
/// isn't in the local history yet. A package compares npm's latest version
/// with its own. Failures say which tool failed, never what it printed.
pub fn check_for_update(root: &Root, env: &Env) -> R<UpdateCheck> {
    if let Some(dir) = root.0.as_ref().filter(|_| root.is_clone()) {
        // In the checkout as the working directory, never as an argument. No prompt for credentials: a check that would ask fails instead.
        let env = env.clone().with("GIT_TERMINAL_PROMPT", "0");
        let git = |args: &[&str]| -> Ran { run("git", args, &Opts { cwd: Some(dir), env: Some(&env), timeout: Some(LIMIT), ..Default::default() }) };
        let no = |have: &str, why| Ok(UpdateCheck { install: "clone", have: have.into(), latest: None, newer: false, why: Some(why) });
        let head = git(&["rev-parse", "HEAD"]);
        let have = js::trim(&head.stdout);
        if head.code != 0 || !pat::commit(have) { return no(have, "git couldn't read this checkout's commit") }
        let remote = git(&["ls-remote", "origin", "HEAD"]);
        let latest = js::trim(&remote.stdout).split(js::is_space).next().unwrap_or("");
        if remote.code != 0 || !pat::commit(latest) { return no(have, "git ls-remote origin HEAD failed (offline, or no origin)") }
        let known = latest == have || git(&["merge-base", "--is-ancestor", latest, "HEAD"]).code == 0;
        return Ok(UpdateCheck { install: "clone", have: have.into(), latest: Some(latest.into()), newer: !known, why: None });
    }
    let have = version(root)?;
    let r = run("npm", &["view", "hashstack", "version"], &Opts { env: Some(env), timeout: Some(LIMIT), ..Default::default() });
    let latest = js::trim(&r.stdout);
    Ok(match (parts(latest), parts(&have)) {
        (Some(new), Some(old)) if r.code == 0 => UpdateCheck { install: "package", latest: Some(latest.into()), newer: new > old, why: None, have },
        _ => UpdateCheck { install: "package", have, latest: None, newer: false, why: Some("npm view hashstack version failed (offline, or npm isn't installed)") },
    })
}
