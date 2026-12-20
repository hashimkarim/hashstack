//! Whether each source's requirements hold on this computer (src/needs.ts),
//! from PATH and the manifest's own version probes. The one PATH owner. A
//! requirement that names an env var or a secret is "by-hand": its label and
//! docs are shown, its value never looked at.

use std::collections::HashMap;
use std::sync::LazyLock;
use std::time::Duration;

use crate::fs;
use crate::join;
use crate::json::{Json, Map, Obj};
use crate::manifest::{Requirement, Source};
use crate::obj;
use crate::path::{inside, resolve, DELIMITER, WIN};
use crate::run::{run, Opts};
use crate::{say, words};

/// How long a version probe may run before it counts as no answer.
const PROBE_TIMEOUT: Duration = Duration::from_millis(5000);
// On Windows a program is found by extension; npm's extensionless sh script next to a .cmd can't run there.
const EXTENSIONS: &[&str] = if WIN { &[".exe", ".cmd", ".bat", ".com"] } else { &[""] };

/// The program's path on `path`, or None. Starts nothing.
pub fn locate(bin: &str, path: &str) -> Option<String> {
    path.split(DELIMITER).map(|raw| raw.strip_prefix('"').and_then(|r| r.strip_suffix('"')).unwrap_or(raw)).filter(|d| !d.is_empty())
        .flat_map(|dir| EXTENSIONS.iter().map(move |ext| join!(dir, format!("{bin}{ext}")))).find(|p| fs::runnable(p))
}

/// Other names a program goes by: Python's Windows installer puts `python` on PATH, not `python3`.
fn names_of(bin: &str) -> Vec<&str> { if WIN && bin == "python3" { vec![bin, "python"] } else { vec![bin] } }

/// Whether PATH looks like a desktop default, which may miss tools a terminal finds: no entry is inside the home folder.
pub fn looks_like_desktop_path(path: &str, home: &str) -> bool {
    let h = resolve(&[home]);
    !path.split(DELIMITER).any(|e| !e.is_empty() && inside(&h, e))
}

/// Whether version `a` is older than `b`, part by part as numbers.
fn older(a: &str, b: &str) -> bool {
    let parts = |v: &str| { let mut p: Vec<f64> = v.split('.').map(|n| n.parse().unwrap_or(0.0)).collect(); p.resize(3, 0.0); p };
    parts(a) < parts(b)
}

#[derive(Clone, Debug)]
pub struct Found { pub bin: String, pub path: String, pub version: Option<String> }
/// `state`: "met", "notFound" or "cantCheck". `installs`: apply installs it. `line`: the whole sentence.
#[derive(Clone, Debug)]
pub struct NeedResult { pub source: String, pub label: String, pub docs: Option<String>, pub state: &'static str, pub found: Option<Found>, pub why: Option<String>, pub installs: bool, pub line: String }
impl NeedResult {
    pub fn json(&self) -> Json {
        let found: Option<Obj> = self.found.as_ref().map(|f| obj! { "bin" => &f.bin, "path" => &f.path }.maybe("version", f.version.as_ref()));
        obj! { "source" => &self.source, "label" => &self.label, "docs" => self.docs.clone(), "state" => self.state }
            .maybe("found", found).maybe("why", self.why.as_ref()).with("installs", self.installs).with("line", &self.line).into()
    }
}

/// Every requirement of every source, in source order, against `path`.
pub fn needs(sources: &Map<Source>, path: &str, home: &str) -> Vec<NeedResult> {
    static VERSION: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"[0-9]+\.[0-9]+(?:\.[0-9]+)?").expect("the pattern is fixed"));
    let desktop = looks_like_desktop_path(path, home);
    // The version a probe printed, or None: it failed, timed out or printed none. Each distinct probe runs once.
    let mut probes: HashMap<(String, Vec<String>), Option<String>> = HashMap::new();
    let mut probe = |at: &str, args: &[String]| probes.entry((at.into(), args.to_vec())).or_insert_with(|| {
        let r = run(at, &args.iter().map(String::as_str).collect::<Vec<_>>(), &Opts { timeout: Some(PROBE_TIMEOUT), ..Default::default() });
        if r.code == 0 { VERSION.find(&format!("{}\n{}", r.stdout, r.stderr)).map(|m| m.as_str().into()) } else { None }
    }).clone();
    let find = |bin: &String| names_of(bin).into_iter().find_map(|n| locate(n, path).map(|p| Found { bin: n.into(), path: p, version: None }));

    let mut check = |r: &Requirement| -> (&'static str, Option<Found>, Option<String>) {
        let cant = |why: &str, found| ("cantCheck", found, Some(why.to_string()));
        let missing = |found, why| if desktop { cant(words::NEED_DESKTOP_PATH, found) } else { ("notFound", found, why) };
        let Some(c) = &r.check else { return cant(words::NEED_CANT_CHECK, None) };
        let Some(located) = c.bin.iter().map(find).collect::<Option<Vec<_>>>() else { return missing(None, None) };
        let first = located[0].clone();
        let Some((args, min)) = &c.version else { return ("met", Some(first), None) };
        let Some(version) = probe(&first.path, args) else { return cant(words::NEED_CANT_CHECK, Some(first)) };
        let found = Some(Found { version: Some(version.clone()), ..first });
        // Too old: a terminal's PATH may find a newer copy a desktop PATH misses.
        if older(&version, min) { missing(found, Some(say::need_detail(Some((&version, min))))) } else { ("met", found, None) }
    };

    let mut out = Vec::new();
    for (id, s) in sources.iter() {
        for r in s.requires() {
            let (state, found, why) = check(r);
            let manager = r.installable().map(|(_, i)| i.manager).filter(|_| state == "notFound");
            let installs = manager.is_some_and(|m| locate(m, path).is_some());
            let label = say::lower_article(&r.label);
            let line = if state == "met" { words::need_line_met(&label) }
                else if installs { words::need_line_installs(&label) }
                else if state == "cantCheck" { if why.as_deref() == Some(words::NEED_DESKTOP_PATH) { words::need_line_desktop_path(&label) } else { words::need_line_cant_check(&label) } }
                else {
                    let said = found.as_ref().and_then(|f| f.version.as_ref()).map_or_else(|| words::need_line_not_found(&label), |v| words::need_line_too_old(&label, v));
                    manager.map_or(said.clone(), |m| format!("{said}. {}", words::attention_need_missing_needs_manager(m)))
                };
            out.push(NeedResult { source: id.clone(), label: r.label.clone(), docs: r.docs.clone(), state, found, why, installs, line });
        }
    }
    out
}
