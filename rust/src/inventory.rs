//! What is on disk: every skill any agent can see, with its owner, readers,
//! token cost, skills installed twice or similar, and state (src/inventory.ts).
//! Read-only: no writes, no spawns, and the disabled store is never scanned.

use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use crate::fs;
use crate::js;
use crate::json::{self, Json, Map};
use crate::path::{basename, inside};
use crate::readers::{project_roots, root_dir, strength, user_roots, CLI_ROOT, PLUGIN_ROOT, READERS};
use crate::types::{key_at, Key, Owner, Row, Scope, Similar, Where};
use crate::join;

/// Whether a plugin is on; unknown when only installed_plugins.json could be read.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Enabled { On, Off, Unknown }
impl From<Enabled> for Json { fn from(e: Enabled) -> Json { match e { Enabled::On => true.into(), Enabled::Off => false.into(), Enabled::Unknown => "unknown".into() } } }
/// A record from `claude plugin list --json`. `read_from`: the marketplace folder it is read from instead.
#[derive(Clone, Debug)]
pub struct PluginRecord { pub id: String, pub version: String, pub enabled: Enabled, pub install_path: String, pub read_from: Option<String> }
/// A skill inside a plugin. `unit` is what disable moves: its folder, or only its SKILL.md when the folder is the plugin's root or a path its manifest declares.
#[derive(Clone, Debug)]
pub struct PluginSkill { pub skill: String, pub path: String, pub unit: String }

/// A skill hashstack installed: its folder, scope and recorded commit.
#[derive(Clone, Debug)]
pub struct Recorded { pub dir: String, pub scope: Scope, pub pin: String }
#[derive(Default)]
pub struct ScanOptions<'a> {
    /// Project folders to scan (config.projects); nothing is crawled.
    pub projects: Vec<String>,
    pub record: Map<Recorded>,
    /// Refs some category selects now, mapped to that category.
    pub selected: HashMap<String, String>,
    /// Refs of connected connectors, mapped to the connector.
    pub connected: HashMap<String, String>,
    pub disabled: Vec<Key>,
    pub plugins: &'a [PluginRecord],
    /// The commit each offered ref is pinned at now.
    pub pins: HashMap<String, String>,
    /// Folders in ~/.agents/skills whose global skills-lockfile entry names a source, mapped to it.
    pub tracked: Map<String>,
}

#[derive(Default)]
pub struct Frontmatter { pub block: String, pub name: Option<String>, pub description: Option<String> }
/// name and description from YAML frontmatter: plain, quoted or block (`>`, `|`) values.
pub fn frontmatter(text: &str) -> Frontmatter {
    let Some(rest) = text.strip_prefix("---").and_then(|r| r.strip_prefix("\r\n").or_else(|| r.strip_prefix('\n'))) else { return Frontmatter::default() };
    let Some(end) = rest.find("\n---") else { return Frontmatter::default() };
    let block = rest[..end].strip_suffix('\r').unwrap_or(&rest[..end]);
    let lines = js::lines(block);
    let mut out = Frontmatter { block: block.into(), ..Default::default() };
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        i += 1;
        let (is_name, rest) = match (line.strip_prefix("name:"), line.strip_prefix("description:")) { (Some(r), _) => (true, r), (_, Some(r)) => (false, r), _ => continue };
        let rest = js::trim_start(rest);
        if js::has_line_end(rest) { continue }
        let mut value = js::trim(rest).to_string();
        let mark = value.strip_prefix(['>', '|']).is_some_and(|m| m.is_empty() || m == "+" || m == "-");
        if mark {
            let mut body = Vec::new();
            while i < lines.len() && (lines[i].is_empty() || lines[i].starts_with(js::is_space)) { body.push(js::trim(lines[i])); i += 1 }
            value = js::trim(&body.join(if value.starts_with('|') { "\n" } else { " " })).into();
        } else if value.len() > 1 && ((value.starts_with('"') && value.ends_with('"')) || (value.starts_with('\'') && value.ends_with('\''))) {
            value = value[1..value.len() - 1].into();
        }
        *(if is_name { &mut out.name } else { &mut out.description }) = Some(value);
    }
    out
}
/// The frontmatter of a file, empty when it can't be read.
/// A SKILL.md that is there but can't be read ends the command (`fs::throw`).
fn frontmatter_at(p: &str) -> Frontmatter { frontmatter(&fs::read(p).unwrap_or_else(|e| fs::throw(e))) }

fn list(dir: &str) -> Vec<String> {
    let mut l = fs::read_dir(dir).unwrap_or_default();
    js::sort(&mut l);
    l
}
fn some(s: Option<String>) -> Option<String> { s.filter(|s| !s.is_empty()) }

/// The skills Claude loads from a plugin folder: `skills/<name>/`, the
/// manifest's `skills` paths (a skill folder itself, or a folder of them),
/// and a root SKILL.md when there are neither. Nothing outside the plugin
/// folder counts, even through a link. A root skill is named by its
/// frontmatter, else by the plugin, never by the version folder.
pub fn skill_dirs(id: &str, folder: &str) -> Vec<PluginSkill> {
    let Ok(root) = fs::real(folder) else { return vec![] };
    let skills = json::parse(&fs::read(&join!(folder, ".claude-plugin", "plugin.json")).unwrap_or_default()).and_then(|v| v.get("skills").cloned());
    let declared: Vec<String> = match &skills { Some(Json::Arr(a)) => a.iter().filter_map(|p| p.as_str().map(String::from)).collect(), Some(Json::Str(s)) => vec![s.clone()], _ => vec![] };
    let mut seen: HashSet<String> = HashSet::new(); // by real path: a folder declared twice is one skill
    let mut found = Vec::new();
    let mut take = |path: String, own: bool| {
        let md = join!(path, "SKILL.md");
        if !fs::is_file(&md) { return }
        let Ok(real) = fs::real(&path) else { return };
        if !inside(&root, &real) || seen.contains(&real) { return }
        let skill = if real == root { some(frontmatter_at(&md).name).unwrap_or_else(|| id.split('@').next().unwrap_or("").into()) } else { basename(&path) };
        seen.insert(real);
        found.push(PluginSkill { skill, unit: if own { md } else { path.clone() }, path });
    };
    let own = join!(folder, "skills");
    for dir in list(&own) { take(join!(own, dir), false) }
    for p in &declared {
        let dir = join!(folder, p);
        if fs::is_file(&join!(dir, "SKILL.md")) { take(dir, true) } else { for sub in list(&dir) { take(join!(dir, sub), false) } }
    }
    if !fs::is_dir(&own) && declared.is_empty() { take(folder.into(), true) }
    found
}
pub fn plugin_skills(p: &PluginRecord) -> Vec<PluginSkill> { skill_dirs(&p.id, p.read_from.as_ref().unwrap_or(&p.install_path)) }

struct Group { file: Option<String>, entries: Vec<Where>, plugin: Option<String>, skill: Option<String> }

fn readers_of(entries: &[Where]) -> Vec<(&'static str, &'static str)> {
    READERS.iter().filter_map(|r| {
        let mut best: Option<&'static str> = None;
        for e in entries {
            let c = if e.root == PLUGIN_ROOT { r.plugins } else { (if e.scope == Scope::Global { r.user } else { r.project }).iter().find(|(k, _)| *k == e.root).map(|(_, c)| *c) };
            if let Some(c) = c && best.is_none_or(|b| strength(c) > strength(b)) { best = Some(c) }
        }
        best.map(|c| (r.agent, c))
    }).collect()
}

#[derive(Default)]
struct Groups { list: Vec<Group>, at: HashMap<String, usize> }
impl Groups {
    fn add(&mut self, identity: String, file: Option<String>, entry: Where, plugin: Option<&str>, skill: Option<String>) {
        let i = *self.at.entry(identity).or_insert_with(|| { self.list.push(Group { file, entries: vec![], plugin: plugin.map(String::from), skill }); self.list.len() - 1 });
        self.list[i].entries.push(entry);
    }
    fn plugin(&mut self, id: &str, folder: &str) {
        for s in skill_dirs(id, folder) {
            let real = fs::real(&s.path).unwrap_or_else(|_| s.path.clone());
            self.add(real, Some(join!(s.path, "SKILL.md")), Where { scope: Scope::Global, root: PLUGIN_ROOT, path: s.path, link: None }, Some(id), Some(s.skill));
        }
    }
    fn walk(&mut self, base: &str, scope: Scope, roots: &[&'static str]) {
        for root in roots {
            let folder = root_dir(base, root);
            for dir in list(&folder) {
                let path = join!(folder, dir);
                let linked = fs::is_link(&path);
                let Ok(real) = fs::real(&path) else {
                    if linked { // a dangling link
                        let link = fs::read_link(&path).ok();
                        self.add(path.clone(), None, Where { scope: scope.clone(), root, path, link }, None, None);
                    }
                    continue;
                };
                let manifest = join!(real, ".claude-plugin", "plugin.json");
                if *root == "claude" && scope == Scope::Global && fs::is_file(&manifest) {
                    // A skills-dir plugin: Claude loads it as a plugin, not as one skill.
                    let name = json::parse(&fs::read(&manifest).unwrap_or_default()).and_then(|v| v.get("name").and_then(Json::as_str).map(String::from));
                    self.plugin(&some(name).unwrap_or(dir), &real);
                    continue;
                }
                let file = join!(real, "SKILL.md");
                if !fs::is_dir(&real) || !fs::is_file(&file) { continue }
                let link = linked.then(|| real.clone());
                self.add(real, Some(file), Where { scope: scope.clone(), root, path, link }, None, None);
            }
        }
    }
}

impl ScanOptions<'_> {
    /// The skills CLI installs a real folder in .agents; a link there, or a same-name folder elsewhere, is the user's own.
    fn record_of(&self, dir: &str, at: &Where) -> Option<(&String, &Recorded)> {
        if at.root != CLI_ROOT || at.link.is_some() { return None }
        self.record.iter().find(|(_, r)| r.dir == dir && r.scope == at.scope)
    }
    fn owner_of(&self, dir: &str, at: &Where, plugin: Option<&str>) -> Owner {
        if let Some(p) = plugin.filter(|p| !p.is_empty()) { return Owner::Plugin(p.into()) }
        let Some((r, _)) = self.record_of(dir, at) else { return Owner::Yours };
        if let Some(c) = self.selected.get(r) { return Owner::Category { category: c.clone(), r: r.clone() } }
        self.connected.get(r).map_or_else(|| Owner::NotChosen(r.clone()), |c| Owner::Connector(c.clone()))
    }
    /// update_available for a managed skill whose pin moved; tracked for your own skill the global lockfile names a source for.
    fn updates(&self, row: &mut Row) {
        if let Some((r, rec)) = self.record_of(&row.dir, &row.at) && let Some(pin) = self.pins.get(r) && !rec.pin.is_empty() && rec.pin != *pin {
            row.update_available = Some((rec.pin.clone(), pin.clone()));
        }
        if row.owner == Owner::Yours && row.at.root == CLI_ROOT && row.at.link.is_none() && row.at.scope == Scope::Global && row.state != "disabled" {
            row.tracked = self.tracked.get(&row.dir).cloned();
        }
    }
}

/// Every skill any agent can see under `home`, plus thin rows for disabled keys.
pub fn scan(home: &str, opts: &ScanOptions) -> Vec<Row> {
    let mut groups = Groups::default();
    groups.walk(home, Scope::Global, &user_roots());
    for p in &opts.projects { groups.walk(p, Scope::Project(p.clone()), &project_roots()) }
    // "unknown" may be loaded, so it is listed.
    for p in opts.plugins { if p.enabled != Enabled::Off { groups.plugin(&p.id, p.read_from.as_ref().unwrap_or(&p.install_path)) } }

    let mut rows: Vec<Row> = Vec::new();
    let mut by_key: HashMap<String, usize> = HashMap::new(); // every entry's key, so a disabled key matches a link to the skill too
    for g in groups.list {
        let at = g.entries.iter().find(|e| e.link.is_none()).unwrap_or(&g.entries[0]).clone();
        let dir = g.skill.clone().unwrap_or_else(|| basename(&at.path));
        let fm = g.file.as_ref().map(|f| frontmatter_at(f)).unwrap_or_default();
        let bytes = fm.block.len();
        let mut row = Row {
            id: String::new(), name: some(fm.name).unwrap_or_else(|| dir.clone()), description: fm.description.unwrap_or_default(),
            bytes, tokens: tokens_of(bytes),
            owner: opts.owner_of(&dir, &at, g.plugin.as_deref()),
            readers: if g.file.is_some() { readers_of(&g.entries) } else { vec![] },
            state: if g.file.is_some() { "enabled" } else { "missing" },
            dir, at, installed_twice: vec![], similar: vec![], update_available: None, tracked: None,
        };
        row.id = row.key().id();
        opts.updates(&mut row);
        for e in &g.entries { by_key.insert(key_at(e, &row.owner, g.skill.as_ref().unwrap_or(&basename(&e.path))).id(), rows.len()); }
        rows.push(row);
    }
    for key in &opts.disabled {
        let id = key.id();
        // It came back (a plugin update, `skills update`); apply disables it again.
        if let Some(i) = by_key.get(&id) { rows[*i].state = "reenabled"; continue }
        let dir = key.name().to_string();
        let scope = key.scope();
        let root = if key.plugin().is_some() { PLUGIN_ROOT } else { crate::readers::root(key.root()).unwrap_or("") };
        let path = if key.plugin().is_some() { String::new() } else { join!(root_dir(scope.base(home), root), dir) };
        let at = Where { scope, root, path, link: None };
        let mut row = Row {
            id, name: dir.clone(), description: String::new(), bytes: 0, tokens: 0, owner: opts.owner_of(&dir, &at, key.plugin()), readers: vec![],
            state: "disabled", dir, at, installed_twice: vec![], similar: vec![], update_available: None, tracked: None,
        };
        opts.updates(&mut row);
        rows.push(row);
    }

    let mut names: HashMap<&str, Vec<usize>> = HashMap::new();
    for (i, r) in rows.iter().enumerate() { names.entry(&r.name).or_default().push(i) }
    let twice: Vec<Vec<String>> = rows.iter().enumerate().map(|(i, r)| names[r.name.as_str()].iter().filter(|j| **j != i).map(|j| rows[*j].id.clone()).collect()).collect();
    let pairs = similar_pairs(&rows.iter().map(|r| (r.name.as_str(), r.description.as_str())).collect::<Vec<_>>());
    let of = |r: &Row| Similar { r: r.owner.skill_ref().map(String::from), id: Some(r.id.clone()), name: r.name.clone() };
    for (r, t) in rows.iter_mut().zip(twice) { r.installed_twice = t }
    for (a, b, _) in pairs {
        let (sa, sb) = (of(&rows[a]), of(&rows[b]));
        rows[a].similar.push(sb);
        rows[b].similar.push(sa);
    }
    rows
}

/// Word shingles: pairs of words, or single words for a one-word text.
fn shingles(text: &str) -> HashSet<String> {
    static WORD: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"[\p{L}\p{N}]+").expect("the pattern is fixed"));
    let text = text.to_lowercase();
    let words: Vec<&str> = WORD.find_iter(&text).map(|m| m.as_str()).collect();
    if words.len() < 2 { return words.into_iter().map(String::from).collect() }
    words.windows(2).map(|w| format!("{} {}", w[0], w[1])).collect()
}

/// Jaccard similarity of description shingles at or above this flags two skills as similar.
const SIMILAR: f64 = 0.5;

/// Differently named skills (name, description) whose descriptions say nearly the same thing, as index pairs with a score. Advisory only.
pub fn similar_pairs(items: &[(&str, &str)]) -> Vec<(usize, usize, f64)> {
    let sets: Vec<HashSet<String>> = items.iter().map(|(_, d)| shingles(d)).collect();
    let mut out = Vec::new();
    for i in 0..items.len() {
        if sets[i].is_empty() { continue }
        for j in i + 1..items.len() {
            let (a, b) = (&sets[i], &sets[j]);
            if items[i].0 == items[j].0 || b.is_empty() { continue }
            // The smaller set can't cover enough of the larger one.
            if (a.len().min(b.len()) as f64) < SIMILAR * a.len().max(b.len()) as f64 { continue }
            let shared = a.iter().filter(|s| b.contains(*s)).count();
            let score = shared as f64 / (a.len() + b.len() - shared) as f64;
            if score >= SIMILAR { out.push((i, j, (score * 100.0 + 0.5).floor() / 100.0)) }
        }
    }
    out
}

pub struct Billed { pub name: String, pub bytes: usize, pub owner: Owner }
/// What loads into every session: one entry per skill folder name, first in scan order, enabled rows only.
pub fn token_bill(rows: &[Row]) -> Vec<Billed> {
    let mut seen = HashSet::new();
    let mut bill: Vec<Billed> = rows.iter().filter(|r| r.on() && seen.insert(r.dir.clone())).map(|r| Billed { name: r.dir.clone(), bytes: r.bytes, owner: r.owner.clone() }).collect();
    bill.sort_by_key(|b| std::cmp::Reverse(b.bytes));
    bill
}

/// About four bytes of English per token, rounded: the one token count every view uses.
pub fn tokens_of(bytes: usize) -> usize { js::quarter(bytes) }

/// `~/…` for paths under home, for display.
pub fn tilde(home: &str, p: &str) -> String {
    match p.strip_prefix(home) { Some(r) if r.is_empty() || r.starts_with(['/', '\\']) => format!("~{r}"), _ => p.into() }
}
