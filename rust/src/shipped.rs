//! The files the package ships: `core/`, `stack/` and the panel's page. They
//! are read from a checkout or a package folder when there is one, and are
//! otherwise the copies built into this program.

use crate::fs;
use crate::join;
use crate::path::dirname;

macro_rules! ships { ($($p:literal),+ $(,)?) => { &[$(($p, include_str!(concat!("../../", $p)))),+] } }
/// Every shipped file this program reads, by its path in the repository.
const BUILT_IN: &[(&str, &str)] = ships![
    "core/AGENTS.md",
    "stack/manifest.json",
    "stack/connectors.json",
    "stack/summaries.json",
    "stack/profiles/minimal.json",
    "stack/runners/hook.ps1",
    "stack/runners/runner.ps1",
    "src/ui/index.html",
    "src/ui/app.css",
    "src/ui/app.js",
];

/// Where the shipped files are: a folder, or None for the copies built in.
#[derive(Clone, Debug)]
pub struct Root(pub Option<String>);

impl Root {
    /// `HASHSTACK_ROOT`, else the nearest folder above this program that is a checkout or a package.
    pub fn find(named: Option<&str>) -> Root {
        if let Some(r) = named { return Root(Some(crate::path::resolve(&[r]))) }
        let Some(exe) = std::env::current_exe().ok().and_then(|p| fs::real(&p.to_string_lossy()).ok()) else { return Root(None) };
        let mut at = dirname(&exe);
        loop {
            if fs::exists(&join!(at, "stack", "manifest.json")) && fs::exists(&join!(at, "core", "AGENTS.md")) { return Root(Some(at)) }
            let up = dirname(&at);
            if up == at { return Root(None) }
            at = up;
        }
    }
    /// A clone, where the core is used in place and `git pull` updates it.
    pub fn is_clone(&self) -> bool { self.0.as_ref().is_some_and(|r| fs::exists(&join!(r, ".git"))) }
    /// A shipped file, by its path in the repository.
    pub fn read(&self, path: &str) -> fs::R<String> {
        match &self.0 {
            Some(r) => fs::read(&join!(r, path)),
            None => BUILT_IN.iter().find(|(p, _)| *p == path).map(|(_, text)| text.to_string()).ok_or_else(|| format!("{path} isn't built in").into()),
        }
    }
    /// The names in a shipped folder; none when it isn't there.
    pub fn list(&self, dir: &str) -> Vec<String> {
        match &self.0 {
            Some(r) => fs::read_dir(&join!(r, dir)).unwrap_or_default(),
            None => BUILT_IN.iter().filter_map(|(p, _)| p.strip_prefix(dir)?.strip_prefix('/')).filter(|n| !n.contains('/')).map(String::from).collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_shipped_file_is_built_in() {
        let repo = join!(env!("CARGO_MANIFEST_DIR"), "..");
        for dir in ["core", "stack", "stack/profiles", "stack/runners", "src/ui"] {
            for name in fs::read_dir(&join!(repo, dir)).unwrap() {
                let path = format!("{dir}/{name}");
                if path != "core/CORE_LOCK.json" && fs::is_file(&join!(repo, path)) { assert!(BUILT_IN.iter().any(|(p, _)| *p == path), "{path} isn't built in") }
            }
        }
        assert_eq!(Root(None).list("stack/profiles"), ["minimal.json"]);
    }
}
