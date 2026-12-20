//! The stack manifest (`stack/manifest.json`), the connectors and the curated
//! summaries: src/manifest.ts, the same rules and messages. Parsing collects
//! every problem; what passes is typed, with the parts that are printed as
//! they were written kept as JSON.

use std::collections::HashSet;

use crate::fs::R;
use crate::js;
use crate::json::{self, Json, Map, Obj};
use crate::pat::{self, Shape};
use crate::shipped::Root;

#[derive(Clone, Debug)]
pub struct Offer { pub name: String, pub licence: Option<String>, pub credit: Option<String>, pub path: String }
/// Programs that must all be on PATH, the first probed for a version (its arguments, and the oldest that works).
#[derive(Clone, Debug, PartialEq)]
pub struct ProgramCheck { pub bin: Vec<String>, pub version: Option<(Vec<String>, String)> }
/// How hashstack installs a requirement's program: a package at an exact version. `then` runs with the program afterwards.
#[derive(Clone, Debug, PartialEq)]
pub struct Install { pub manager: &'static str, pub package: String, pub version: String, pub then: Vec<Vec<String>> }
/// `check`: None when only a person can tell. `raw`: as written, for printing.
#[derive(Clone, Debug, PartialEq)]
pub struct Requirement { pub label: String, pub docs: Option<String>, pub check: Option<ProgramCheck>, pub install: Option<Install>, pub raw: Json }
impl Requirement {
    /// The program check and recipe of a requirement hashstack can install.
    pub fn installable(&self) -> Option<(&ProgramCheck, &Install)> { self.check.as_ref().zip(self.install.as_ref()) }
}
#[derive(Clone, Debug)]
pub struct SkillsSource { pub repo: String, pub pin: String, pub licence: String, pub credit: String, pub offer: Vec<Offer>, pub requires: Vec<Requirement> }
#[derive(Clone, Debug)]
pub struct ManualSource { pub url: String, pub note: String, pub credit: String, pub licence: Option<String>, pub requires: Vec<Requirement> }
#[derive(Clone, Debug)]
pub enum Source { Skills(SkillsSource), Manual(ManualSource) }
impl Source {
    pub fn requires(&self) -> &[Requirement] { match self { Source::Skills(s) => &s.requires, Source::Manual(s) => &s.requires } }
    pub fn skills(&self) -> Option<&SkillsSource> { if let Source::Skills(s) = self { Some(s) } else { None } }
}
#[derive(Clone, Debug)]
pub struct Preset { pub title: String, pub about: String, pub recommended: bool, pub picks: Vec<String>, pub manual: Vec<String>, pub check: Option<Json> }
#[derive(Clone, Debug)]
pub struct Category {
    pub title: String, pub description: String, pub question: String,
    pub presets: Map<Preset>,
    /// Sources offered in this category's own-mix picker beyond those its presets use.
    pub sources: Vec<String>,
    pub listed: Vec<Json>,
    pub coming_soon: bool,
}
#[derive(Clone, Debug)]
pub struct Conflict { pub refs: Vec<String>, pub plugin: Option<String>, pub why: String }
#[derive(Clone, Debug)]
pub struct Manifest { pub sources: Map<Source>, pub categories: Map<Category>, pub conflicts: Vec<Conflict> }
#[derive(Clone, Debug)]
pub struct Connector { pub title: String, pub description: String, pub question: String, pub source: Source }
/// `summary_key(repo, ref)` → skill name → summary.
pub type Summaries = Map<Map<String>>;

/// The longest a preset's `about` or a curated summary may be.
const SENTENCE_MAX: usize = 140;

pub fn ref_of(source: &str, name: &str) -> String { format!("{source}:{name}") }
/// Source and name, split at the first colon: source ids never contain one, skill names may.
pub fn split_ref(r: &str) -> (&str, &str) { r.split_once(':').unwrap_or((r, "")) }
/// The folder the skills CLI installs a skill into: `stitch::generate-design` → `stitch-generate-design`.
pub fn folder_of(name: &str) -> String {
    let mut out = String::new();
    for c in name.to_lowercase().chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '_' { out.push(c) } else if !out.ends_with('-') { out.push('-') }
    }
    out.trim_matches('-').into()
}

/// A ref's skills-cli source and name, with its offer when the source offers it. None when it names no skills-cli source.
pub struct Hit<'a> { pub source: &'a SkillsSource, pub name: &'a str, pub offer: Option<&'a Offer> }
pub fn offer_of<'a>(sources: &'a Map<Source>, r: &'a str) -> Option<Hit<'a>> {
    let (source, name) = split_ref(r);
    let source = sources.get(source)?.skills()?;
    Some(Hit { source, name, offer: source.offer.iter().find(|o| o.name == name) })
}
/// The key a source's summaries sit under in `stack/summaries.json`.
pub fn summary_key(repo: &str, pin: &str) -> String { format!("{repo}@{pin}") }

/// Where a sentence could end in `s[at..]`: a mark and its closing quotes; returns what follows.
fn after_end(s: &str, at: usize) -> Option<&str> { s[at..].strip_prefix(['.', '!', '?']).map(|r| r.trim_start_matches(['"', '\'', ')', ']'])) }
/// Reads as an English sentence: starts with a capital letter or a digit and ends in `.`, `!` or `?`.
pub fn is_sentence(text: &str) -> bool {
    text.starts_with(|c: char| c.is_ascii_uppercase() || c.is_ascii_digit()) && text.trim_end_matches(['"', '\'', ')', ']']).ends_with(['.', '!', '?'])
}
fn has_break(text: &str) -> bool { text.char_indices().any(|(i, _)| after_end(text, i).is_some_and(|r| r.starts_with(js::is_space))) }

/// Every source by id: the manifest's and each connector's. Connector ids never reuse a source id.
pub fn all_sources(manifest: &Manifest, connectors: &Map<Connector>) -> Map<Source> {
    let mut out = manifest.sources.clone();
    for (id, c) in connectors.iter() { out.set(id, c.source.clone()) }
    out
}

/// The checks every file shares; each problem is collected.
#[derive(Default)]
struct Checker { errors: Vec<String> }
type List<'a> = Option<&'a [Json]>;

/// `${v}` in a message.
fn shown(v: &Json) -> String {
    match v {
        Json::Str(s) => s.clone(),
        Json::Obj(_) => "[object Object]".into(),
        Json::Arr(a) => a.iter().map(|x| if *x == Json::Null { String::new() } else { shown(x) }).collect::<Vec<_>>().join(","),
        v => v.compact(),
    }
}

impl Checker {
    fn err(&mut self, path: &str, msg: &str) { self.errors.push(format!("{path}: {msg}")) }
    fn str(&mut self, v: Option<&Json>, path: &str, shape: Option<&Shape>) -> String {
        match v.and_then(Json::as_str) {
            Some(s) if !js::trim(s).is_empty() => {
                if let Some(x) = shape && !x.1(s) { self.err(path, &format!("doesn't match {}", x.0)) }
                s.into()
            }
            _ => { self.err(path, "must be a non-empty string"); String::new() }
        }
    }
    fn maybe(&mut self, o: &Obj, key: &str, path: &str, shape: Option<&Shape>) -> Option<String> { o.get(key).map(|v| self.str(Some(v), &format!("{path}.{key}"), shape)) }
    fn only(&mut self, o: &Obj, path: &str, allowed: &[&str]) { for k in o.keys() { if !allowed.contains(&k.as_str()) { self.err(&format!("{path}.{k}"), "unknown key") } } }
    fn obj<'a>(&mut self, v: Option<&'a Json>, path: &str, msg: &str) -> Option<&'a Obj> {
        let o = v.and_then(Json::as_obj);
        if o.is_none() { self.err(path, msg) }
        o
    }
    fn id(&mut self, id: &str, path: &str) { if !pat::manifest_id(id) { self.err(path, "id must be lowercase letters, digits and dashes") } }

    fn requires(&mut self, v: Option<&Json>, path: &str) -> Vec<Requirement> {
        let Some(v) = v else { return vec![] };
        let Some(list) = v.as_arr() else { self.err(path, "must be a list"); return vec![] };
        let mut out = Vec::new();
        for (i, r) in list.iter().enumerate() {
            let p = format!("{path}[{i}]");
            let Some(o) = self.obj(Some(r), &p, "must be an object") else { continue };
            self.only(o, &p, &["label", "docs", "check", "install"]);
            let label = self.str(o.get("label"), &format!("{p}.label"), None);
            let docs = self.maybe(o, "docs", &p, Some(&pat::S_URL));
            let check = match o.get("check") { Some(c) if c.as_str() != Some("by-hand") => self.check(c, &format!("{p}.check")), _ => None };
            let install = o.get("install").and_then(|x| {
                // A recipe needs a program to verify the install with.
                let at = format!("{p}.install");
                if o.get("check").and_then(Json::as_obj).is_none() { self.err(&at, "needs a check with bin") }
                self.install(x, &at)
            });
            out.push(Requirement { label, docs, check, install, raw: r.clone() });
        }
        out
    }
    fn strs(&mut self, list: &[Json], path: &str, shape: &Shape) -> Vec<String> { list.iter().enumerate().map(|(i, v)| self.str(Some(v), &format!("{path}[{i}]"), Some(shape))).collect() }
    fn install(&mut self, v: &Json, path: &str) -> Option<Install> {
        let o = self.obj(Some(v), path, "must be an object")?;
        let npm = o.has("npm");
        if npm == o.has("uv") { self.err(path, "must name exactly one of npm or uv"); return None }
        let mut then = Vec::new();
        let (manager, package) = if npm {
            self.only(o, path, &["npm", "version"]);
            ("npm", self.str(o.get("npm"), &format!("{path}.npm"), Some(&pat::S_NPM)))
        } else {
            self.only(o, path, &["uv", "version", "then"]);
            let package = self.str(o.get("uv"), &format!("{path}.uv"), Some(&pat::S_PYPI));
            if let Some(t) = o.get("then") {
                match t.as_arr() {
                    None => self.err(&format!("{path}.then"), "must be a list of argument lists"),
                    Some(lists) => for (i, args) in lists.iter().enumerate() {
                        let at = format!("{path}.then[{i}]");
                        match args.as_arr().filter(|a| !a.is_empty()) {
                            None => self.err(&at, "must list at least one argument"),
                            Some(args) => then.push(self.strs(args, &at, &pat::S_THEN)),
                        }
                    },
                }
            }
            ("uv", package)
        };
        Some(Install { manager, package, version: self.str(o.get("version"), &format!("{path}.version"), Some(&pat::S_EXACT)), then })
    }
    fn check(&mut self, v: &Json, path: &str) -> Option<ProgramCheck> {
        let o = self.obj(Some(v), path, "must be \"by-hand\" or an object")?;
        self.only(o, path, &["bin", "version"]);
        let full = |v: Option<&Json>| -> Option<Vec<Json>> { v.and_then(Json::as_arr).filter(|a| !a.is_empty()).map(<[Json]>::to_vec) };
        let bin = match full(o.get("bin")) {
            None => { self.err(&format!("{path}.bin"), "must name at least one program"); vec![] }
            Some(b) => self.strs(&b, &format!("{path}.bin"), &pat::S_BIN),
        };
        let version = match o.get("version") {
            None => None,
            Some(v) => {
                let at = format!("{path}.version");
                let v = self.obj(Some(v), &at, "must be an object")?;
                self.only(v, &at, &["args", "min"]);
                let args = match full(v.get("args")) {
                    None => { self.err(&format!("{at}.args"), "must list the probe's arguments"); vec![] }
                    Some(a) => self.strs(&a, &format!("{at}.args"), &pat::S_ARG),
                };
                Some((args, self.str(v.get("min"), &format!("{at}.min"), Some(&pat::S_VERSION))))
            }
        };
        Some(ProgramCheck { bin, version })
    }
    /// One source, either kind; None when it isn't one at all.
    fn source(&mut self, v: Option<&Json>, path: &str) -> Option<Source> {
        let s = self.obj(v, path, "must be an object")?;
        let at = |k: &str| format!("{path}.{k}");
        match s.get("kind").filter(|k| **k != Json::Null).map_or(Some("skills-cli"), Json::as_str) {
            Some("skills-cli") => {
                self.only(s, path, &["kind", "repo", "ref", "licence", "credit", "offer", "requires"]);
                let repo = self.str(s.get("repo"), &at("repo"), Some(&pat::S_REPO));
                let pin = self.str(s.get("ref"), &at("ref"), Some(&pat::S_COMMIT));
                let licence = self.str(s.get("licence"), &at("licence"), None);
                let credit = self.str(s.get("credit"), &at("credit"), None);
                let mut offer = Vec::new();
                let list: List = s.get("offer").and_then(Json::as_arr).filter(|a| !a.is_empty());
                if list.is_none() { self.err(&at("offer"), "must list at least one skill") }
                let mut seen: HashSet<String> = HashSet::new();
                for (i, o) in list.unwrap_or_default().iter().enumerate() {
                    let op = format!("{path}.offer[{i}]");
                    let Some(o) = self.obj(Some(o), &op, "must be an object") else { continue };
                    self.only(o, &op, &["name", "licence", "credit", "path"]);
                    let name = self.str(o.get("name"), &format!("{op}.name"), Some(&pat::S_SKILL_NAME));
                    let file = self.str(o.get("path"), &format!("{op}.path"), Some(&pat::S_SKILL_PATH));
                    let said = o.get("name").map_or("undefined".into(), shown);
                    if !seen.insert(said.clone()) { self.err(&op, &format!("offers {said} twice")) }
                    offer.push(Offer { name, path: file, licence: self.maybe(o, "licence", &op, None), credit: self.maybe(o, "credit", &op, None) });
                }
                let requires = self.requires(s.get("requires"), &at("requires"));
                Some(Source::Skills(SkillsSource { repo, pin, licence, credit, offer, requires }))
            }
            Some("manual") => {
                self.only(s, path, &["kind", "url", "note", "credit", "licence", "requires"]);
                let url = self.str(s.get("url"), &at("url"), Some(&pat::S_URL));
                let note = self.str(s.get("note"), &at("note"), None);
                let credit = self.str(s.get("credit"), &at("credit"), None);
                let licence = self.maybe(s, "licence", path, None);
                let requires = self.requires(s.get("requires"), &at("requires"));
                Some(Source::Manual(ManualSource { url, note, credit, licence, requires }))
            }
            _ => {
                self.err(&at("kind"), "must be \"skills-cli\" or \"manual\"");
                self.requires(s.get("requires"), &at("requires"));
                None
            }
        }
    }
}

type Parsed<T> = Result<T, Vec<String>>;
fn items(v: Option<&Json>) -> &[Json] { v.and_then(Json::as_arr).unwrap_or_default() }

/// The validated manifest, or every problem found.
pub fn parse_manifest(json: &Json) -> Parsed<Manifest> {
    let mut c = Checker::default();
    let Some(top) = json.as_obj() else { return Err(vec!["manifest: must be an object".into()]) };
    c.only(top, "manifest", &["_comment", "sources", "categories", "conflicts"]);
    let Some(raw_sources) = c.obj(top.get("sources"), "sources", "must be an object") else { return Err(c.errors) };
    let Some(raw_categories) = c.obj(top.get("categories"), "categories", "must be an object") else { return Err(c.errors) };

    let mut sources: Map<Source> = Map::new();
    for (id, s) in raw_sources.iter() {
        let path = format!("sources.{id}");
        c.id(id, &path);
        if let Some(s) = c.source(Some(s), &path) { sources.set(id, s) }
    }
    let offered = |r: &Json| r.as_str().is_some_and(|r| offer_of(&sources, r).is_some_and(|h| h.offer.is_some()));
    let manual = |m: &Json| m.as_str().is_some_and(|m| matches!(sources.get(m), Some(Source::Manual(_))));
    let mut used: HashSet<String> = HashSet::new();
    let mut categories: Map<Category> = Map::new();

    for (id, v) in raw_categories.iter() {
        let path = format!("categories.{id}");
        c.id(id, &path);
        let Some(o) = c.obj(Some(v), &path, "must be an object") else { continue };
        c.only(o, &path, &["title", "description", "question", "presets", "sources", "listed", "comingSoon"]);
        let [title, description, question] = ["title", "description", "question"].map(|k| c.str(o.get(k), &format!("{path}.{k}"), None));
        let Some(raw) = c.obj(o.get("presets"), &format!("{path}.presets"), "must be an object") else { continue };
        let coming_soon = o.get("comingSoon") == Some(&Json::Bool(true));
        if coming_soon && !raw.is_empty() { c.err(&format!("{path}.presets"), "a coming-soon category has no presets") }
        let mut presets: Map<Preset> = Map::new();
        for (pid, p) in raw.iter() {
            let pp = format!("{path}.presets.{pid}");
            c.id(pid, &pp);
            let Some(p) = c.obj(Some(p), &pp, "must be an object") else { continue };
            c.only(p, &pp, &["title", "about", "recommended", "picks", "manual", "check"]);
            let title = c.str(p.get("title"), &format!("{pp}.title"), None);
            let about = c.str(p.get("about"), &format!("{pp}.about"), None);
            let long = p.str("about").map_or(0, js::len);
            if long > SENTENCE_MAX { c.err(&format!("{pp}.about"), &format!("is {long} characters; at most {SENTENCE_MAX}")) }
            let recommended = p.get("recommended") == Some(&Json::Bool(true));
            let picks = p.get("picks").and_then(Json::as_arr);
            if picks.is_none() { c.err(&format!("{pp}.picks"), "must be a list") }
            for r in picks.unwrap_or_default() {
                if offered(r) { used.insert(split_ref(r.as_str().unwrap_or("")).0.into()); } else { c.err(&format!("{pp}.picks"), &format!("{} is not offered by its source", shown(r))) }
            }
            let by_hand = items(p.get("manual"));
            for m in by_hand { if manual(m) { used.insert(shown(m)); } else { c.err(&format!("{pp}.manual"), &format!("{} is not a manual source", shown(m))) } }
            if picks.is_some_and(<[Json]>::is_empty) && by_hand.is_empty() { c.err(&pp, "picks nothing") }
            let at = format!("{pp}.check");
            match p.get("check") {
                None => if !recommended { c.err(&at, "every preset that isn't recommended needs a dated check") },
                Some(k) => if let Some(k) = c.obj(Some(k), &at, "must be an object") {
                    c.only(k, &at, &["date", "commits", "note"]);
                    c.str(k.get("date"), &format!("{at}.date"), Some(&pat::S_DATE));
                    c.str(k.get("note"), &format!("{at}.note"), None);
                    if let Some(commits) = c.obj(k.get("commits"), &format!("{at}.commits"), "must be an object") {
                        for (sid, sha) in commits.iter() {
                            if !sources.has(sid) { c.err(&format!("{at}.commits.{sid}"), "unknown source") }
                            c.str(Some(sha), &format!("{at}.commits.{sid}"), Some(&pat::S_COMMIT));
                        }
                    }
                },
            }
            let texts = |l: &[Json]| l.iter().map(shown).collect();
            presets.set(pid, Preset { title, about, recommended, picks: texts(picks.unwrap_or_default()), manual: texts(by_hand), check: p.get("check").cloned() });
        }
        if presets.values().filter(|p| p.recommended).count() > 1 { c.err(&format!("{path}.presets"), "at most one preset may be recommended") }
        let mut more = Vec::new();
        for sid in items(o.get("sources")) {
            let sid = shown(sid);
            if matches!(sources.get(&sid), Some(Source::Skills(_))) { used.insert(sid.clone()); } else { c.err(&format!("{path}.sources"), &format!("{sid} is not a skills-cli source")) }
            more.push(sid);
        }
        let listed = items(o.get("listed"));
        for (i, l) in listed.iter().enumerate() {
            let lp = format!("{path}.listed[{i}]");
            let Some(l) = c.obj(Some(l), &lp, "must be an object") else { continue };
            c.only(l, &lp, &["title", "note", "url"]);
            for k in ["title", "note"] { c.str(l.get(k), &format!("{lp}.{k}"), None); }
            c.str(l.get("url"), &format!("{lp}.url"), Some(&pat::S_URL));
        }
        categories.set(id, Category { title, description, question, presets, sources: more, listed: listed.to_vec(), coming_soon });
    }
    for id in sources.keys() { if !used.contains(id) { c.err(&format!("sources.{id}"), "no category uses it") } }

    let mut conflicts = Vec::new();
    match top.get("conflicts").filter(|v| **v != Json::Null) {
        Some(v) if v.as_arr().is_none() => c.err("conflicts", "must be a list"),
        v => for (i, x) in items(v).iter().enumerate() {
            let path = format!("conflicts[{i}]");
            let Some(x) = c.obj(Some(x), &path, "must be an object") else { continue };
            c.only(x, &path, &["refs", "plugin", "why"]);
            let why = c.str(x.get("why"), &format!("{path}.why"), None);
            let refs = items(x.get("refs"));
            if refs.is_empty() { c.err(&format!("{path}.refs"), "must list skills"); continue }
            for r in refs { if !offered(r) { c.err(&format!("{path}.refs"), &format!("{} is not offered by its source", shown(r))) } }
            let plugin = c.maybe(x, "plugin", &path, Some(&pat::S_PLUGIN));
            if plugin.is_none() && refs.len() < 2 { c.err(&format!("{path}.refs"), "a conflict between skills names at least two") }
            conflicts.push(Conflict { refs: refs.iter().map(shown).collect(), plugin, why });
        },
    }
    if c.errors.is_empty() { Ok(Manifest { sources, categories, conflicts }) } else { Err(c.errors) }
}

/// The validated connectors, or every problem found. The manifest keeps their ids apart from its source ids, so every ref names one source.
pub fn parse_connectors(json: &Json, manifest: &Manifest) -> Parsed<Map<Connector>> {
    let mut c = Checker::default();
    let Some(top) = json.as_obj() else { return Err(vec!["connectors: must be an object".into()]) };
    c.only(top, "connectors file", &["_comment", "connectors"]);
    let Some(list) = c.obj(top.get("connectors"), "connectors", "must be an object") else { return Err(c.errors) };
    let mut out = Map::new();
    for (id, v) in list.iter() {
        let path = format!("connectors.{id}");
        c.id(id, &path);
        if manifest.sources.has(id) { c.err(&path, "id is already a manifest source id") }
        let Some(o) = c.obj(Some(v), &path, "must be an object") else { continue };
        c.only(o, &path, &["title", "description", "question", "source"]);
        let [title, description, question] = ["title", "description", "question"].map(|k| c.str(o.get(k), &format!("{path}.{k}"), None));
        if let Some(source) = c.source(o.get("source"), &format!("{path}.source")) { out.set(id, Connector { title, description, question, source }) }
    }
    if c.errors.is_empty() { Ok(out) } else { Err(c.errors) }
}

/// The validated summaries, or every problem found.
pub fn parse_summaries(json: &Json) -> Parsed<Summaries> {
    let mut c = Checker::default();
    let Some(top) = json.as_obj() else { return Err(vec!["summaries file: must be an object".into()]) };
    c.only(top, "summaries file", &["version", "summaries"]);
    if !top.get("version").is_some_and(|v| v.is(1.0)) { c.err("version", "must be 1") }
    let Some(list) = c.obj(top.get("summaries"), "summaries", "must be an object") else { return Err(c.errors) };
    let mut out = Summaries::new();
    for (key, names) in list.iter() {
        let path = format!("summaries.{key}");
        if !pat::summary_key(key) { c.err(&path, "key must be <owner/repo>@<40-hex sha>") }
        let Some(names) = c.obj(Some(names), &path, "must be an object") else { continue };
        let mut texts = Map::new();
        for (name, text) in names.iter() {
            let p = format!("{path}.{name}");
            if !pat::skill_name(name) { c.err(&p, "is not a skill name") }
            match text.as_str().filter(|t| !js::trim(t).is_empty()) {
                None => c.err(&p, "must be a non-empty string"),
                Some(t) => {
                    let long = js::len(t);
                    if long > SENTENCE_MAX { c.err(&p, &format!("is {long} characters; at most {SENTENCE_MAX}")) } else if !is_sentence(t) || has_break(t) { c.err(&p, "must be one sentence") }
                    texts.set(name, t);
                }
            }
        }
        out.set(key, texts);
    }
    if c.errors.is_empty() { Ok(out) } else { Err(c.errors) }
}

fn load<T>(root: &Root, file: &str, parse: impl Fn(&Json) -> Parsed<T>) -> R<T> {
    let path = format!("stack/{file}");
    let v = json::parse(&root.read(&path)?).ok_or_else(|| format!("{path}: not valid JSON"))?;
    parse(&v).map_err(|e| format!("{path} is invalid:\n  {}", e.join("\n  ")).into())
}
pub fn load_manifest(root: &Root) -> R<Manifest> { load(root, "manifest.json", parse_manifest) }
pub fn load_connectors(root: &Root, manifest: &Manifest) -> R<Map<Connector>> { load(root, "connectors.json", |v| parse_connectors(v, manifest)) }
pub fn load_summaries(root: &Root) -> R<Summaries> { load(root, "summaries.json", parse_summaries) }
