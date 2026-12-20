//! The stack read model (src/stack-state.ts): one command's view of the
//! manifest, connectors, config, install record, disabled store and disk, and
//! everything derived from it for printing and for `--json`. Read-only. A
//! command that writes reads again afterwards.

use std::cell::{OnceCell, RefCell};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use crate::changes::{by_hand, switch_of, Intent};
use crate::describe::{card_state, find_ref, own, similar_for, sum_tokens, summary_of, tokens_for, SimilarIndex};
use crate::disable::{disabled_status, in_place, read_disabled_store, Meta};
use crate::fs::R;
use crate::install_record::{managed, Installed};
use crate::inventory::{scan, tilde, tokens_of, Billed, Enabled, PluginRecord, Recorded, ScanOptions};
use crate::json::{Json, Map, Obj};
use crate::manifest::{self, all_sources, folder_of, offer_of, ref_of, split_ref, Category, Connector, Manifest, Offer, Preset, Source, SkillsSource, Summaries};
use crate::needs::{locate, needs};
use crate::plan::{plan, Entry, Want};
use crate::plugins::Ask;
use crate::run::Env;
use crate::selection::{display_mode, picks_of, resolve, same_name, Context, Desired, Resolved, Selector};
use crate::shipped::Root;
use crate::skills_cli::{find_lock_entry, lock_of, lock_sources, skills_root, Listed};
use crate::stack_config::{self, project_dirs, StackConfig};
use crate::steps::{to_steps, Op, Planned, Step, Steps};
use crate::types::{arr, tokens_json, Choice, Mode, Owner, Row, Scope, Similar, Warning};
use crate::upstream::{cached, cached_available, in_listing, is_pickable};
use crate::{bail, join, obj, pat, words};

/// Where hashstack runs: the user's home, the shipped files, and the environment.
#[derive(Clone)]
pub struct Place { pub home: String, pub root: Root, pub env: Env }

/// Everything one command reads, once, for one config. `records`: Claude's
/// plugins when the command asked for them; `status` doesn't start `claude`,
/// so it plans no plugin steps and lists no plugin skills.
pub struct Read {
    pub place: Place, pub cfg: StackConfig,
    pub manifest: Manifest, pub connectors: Map<Connector>, pub summaries: Summaries,
    /// The manifest's sources and each connector's, by id.
    pub sources: Map<Source>,
    pub installed: Map<Installed>,
    pub records: Option<Vec<PluginRecord>>,
    pub plugins_on: Option<HashSet<String>>,
    pub resolved: Resolved,
    pub disabled: Vec<Meta>, pub broken: Vec<String>,
    pub projects: Vec<String>, pub project_notices: Vec<String>,
    rows: OnceCell<Vec<Row>>,
    listings: RefCell<HashMap<String, Option<Rc<Vec<Listed>>>>>,
    pub similar: OnceCell<SimilarIndex>,
}

pub fn read_state(place: &Place, cfg: Option<StackConfig>, plugins: Option<Ask>) -> R<Read> {
    let home = &place.home;
    let cfg = match cfg { Some(c) => c, None => stack_config::load(home)? };
    let manifest = manifest::load_manifest(&place.root)?;
    let connectors = manifest::load_connectors(&place.root, &manifest)?;
    let summaries = manifest::load_summaries(&place.root)?;
    let installed = managed(home, &Scope::Global)?;
    let records = plugins.map(|ask| ask()); // asked after the files above are known to read
    let plugins_on: Option<HashSet<String>> = records.as_ref().map(|l| l.iter().filter(|r| r.enabled == Enabled::On).map(|r| r.id.clone()).collect());
    let resolved = resolve(&manifest, &cfg.stack.categories, &Context { plugins_on: plugins_on.as_ref(), listed: Some(&|r| listed_in(home, &manifest, &installed, r)), connectors: Some(&connectors), connected: &cfg.stack.connected });
    let (disabled, broken) = read_disabled_store(home)?;
    let (projects, project_notices) = project_dirs(home, &cfg);
    let sources = all_sources(&manifest, &connectors);
    Ok(Read { place: place.clone(), cfg, manifest, connectors, summaries, sources, installed, records, plugins_on, resolved, disabled, broken, projects, project_notices, rows: OnceCell::new(), listings: RefCell::default(), similar: OnceCell::new() })
}

impl Read {
    /// Every skill any agent can see, in HOME and the configured project folders.
    pub fn rows(&self) -> &[Row] {
        self.rows.get_or_init(|| {
            let (selected, connected) = owners_of(&self.resolved.by);
            scan(&self.place.home, &ScanOptions {
                projects: self.projects.clone(),
                record: owners_record(&self.place, &self.installed),
                selected, connected,
                disabled: self.disabled.iter().map(Meta::key).collect(),
                plugins: self.records.as_deref().unwrap_or_default(),
                pins: self.installed.keys().filter_map(|r| self.pin_of(r).map(|d| (r.clone(), d.pin))).collect(),
                tracked: lock_sources(&lock_of(&self.place.home, &Scope::Global, &self.place.env)),
            })
        })
    }
    pub fn row(&self, id: &str) -> Option<&Row> { self.rows().iter().find(|r| r.id == id) }
    /// A disabled store entry by its id.
    pub fn entry(&self, id: &str) -> Option<&Meta> { self.disabled.iter().find(|m| m.id() == id) }
    /// A source's cached listing at its pin, read once; never fetches.
    pub fn listing(&self, s: &SkillsSource) -> Option<Rc<Vec<Listed>>> {
        self.listings.borrow_mut().entry(manifest::summary_key(&s.repo, &s.pin)).or_insert_with(|| cached(&self.place.home, &s.repo, &s.pin).map(Rc::new)).clone()
    }
    /// The repo and commit a ref's source is pinned at now, and the skill's name. A ref whose source is gone, or is manual, has none.
    pub fn pin_of(&self, r: &str) -> Option<Desired> { offer_of(&self.sources, r).map(|h| Desired { r: r.into(), repo: h.source.repo.clone(), pin: h.source.pin.clone(), name: h.name.into() }) }
}

/// Whether a show-all ref counts: its name is in the source's cached listing at
/// the pin, or hashstack already installed it.
fn listed_in(home: &str, manifest: &Manifest, installed: &Map<Installed>, r: &str) -> bool { installed.has(r) || in_listing(home, &manifest.sources, r) }

/// Refuses a ref a person may not pick, saying why.
pub fn check_pick(home: &str, manifest: &Manifest, r: &str) -> R<()> {
    if offer_of(&manifest.sources, r).is_none() { bail!("{r} isn't offered (refs look like anthropic-skills:frontend-design)") }
    let source = split_ref(r).0;
    if !is_pickable(home, &manifest.sources, r) { bail!("{r} isn't offered, and isn't in {source}'s listing at its pin (`hashstack sources {source} --all` fetches it)") }
    Ok(())
}

/// The manifest offer the global skills lockfile says the folder `dir` was installed from, and at which commit: what `stack manage` records.
pub struct InLock { pub r: String, pub repo: String, pub commit: String }
pub fn offer_in_lock(place: &Place, manifest: &Manifest, dir: &str) -> R<InLock> {
    let hit = find_lock_entry(&lock_of(&place.home, &Scope::Global, &place.env), dir)?;
    let text = |k: &str| hit.as_ref().and_then(|h| h.entry.get(k)).and_then(Json::as_str);
    let commit = [text("commit"), text("ref")].into_iter().flatten().find(|c| pat::commit(c));
    let (Some(h), Some(commit)) = (&hit, commit) else { bail!("the skills lockfile doesn't say which commit {} came from, so hashstack can't manage it", tilde(&place.home, &join!(skills_root(&place.home, &Scope::Global), dir))) };
    let source = text("source").unwrap_or("");
    let mut refs: Vec<String> = manifest.sources.iter().filter(|(_, s)| s.skills().is_some_and(|s| s.repo == source && s.offer.iter().any(|o| o.name == h.name))).map(|(id, _)| ref_of(id, &h.name)).collect();
    if refs.len() != 1 { bail!("{} from {source} isn't a skill the manifest offers", h.name) }
    Ok(InLock { r: refs.remove(0), repo: source.into(), commit: commit.into() })
}

/// The install record as a scan sees it: of two picks that share a folder, only the one in place owns it.
pub fn owners_record(place: &Place, all: &Map<Installed>) -> Map<Recorded> {
    all.iter().filter(|(r, s)| {
        if all.values().filter(|o| o.dir() == s.dir()).count() < 2 { return true }
        in_place(&place.home, s.dir(), &place.env).ok().flatten().is_none_or(|here| here == **r)
    }).map(|(r, s)| (r.clone(), Recorded { dir: s.dir().into(), scope: s.scope(), pin: s.pin().into() })).collect()
}

/// A row's owner for the inventory: the first category that selects its ref, else the first connector.
fn owners_of(by: &Map<Vec<Selector>>) -> (HashMap<String, String>, HashMap<String, String>) {
    let (mut selected, mut connected) = (HashMap::new(), HashMap::new());
    for (r, who) in by.iter() {
        for w in who {
            let (to, name) = match w { Selector::Category(c) => (&mut selected, c), Selector::Connector(c) => (&mut connected, c) };
            to.entry(r.clone()).or_insert_with(|| name.clone());
        }
    }
    (selected, connected)
}

// ---------------------------------------------------------------- the skill list

/// Why remove refuses a row: apply would install it again. Picks and connectors are global, so a project row is never refused.
pub fn remove_refusal(row: &Row) -> Option<String> {
    if row.at.scope != Scope::Global { return None }
    match &row.owner {
        Owner::Category { category, r } => Some(format!("{r} is picked in {category}, so apply would install it again; disable it first (that takes it out of your own mix), then remove it")),
        Owner::Connector(c) => Some(format!("this skill comes with the connector {c}, so apply would install it again; turn off {c} first")),
        _ => None,
    }
}

/// What `skill update` would run for a row, when it would change something.
fn update_of(row: &Row, records: &[PluginRecord]) -> Option<&'static str> {
    if row.update_available.is_some() { return Some("pin") }
    if row.tracked.is_some() { return Some("unpinned") }
    let Owner::Plugin(p) = &row.owner else { return None };
    records.iter().find(|x| x.id == *p).filter(|x| x.enabled != Enabled::Unknown).map(|_| "plugin")
}

/// Where a row comes from, in words.
fn owner_label(read: &Read, owner: &Owner) -> String {
    match owner {
        Owner::Category { category, .. } => read.manifest.categories.get(category).map_or(String::new(), |c| c.title.clone()),
        Owner::Connector(c) => read.connectors.get(c).map_or(String::new(), |c| c.title.clone()),
        Owner::Plugin(p) => words::row_plugin(p.split('@').next().unwrap_or("")),
        o => words::owner(o.kind()).into(),
    }
}

pub fn indicators(row: &Row) -> Vec<String> {
    let mut out = Vec::new();
    if row.update_available.is_some() { out.push(words::ROW_UPDATE_AVAILABLE.into()) }
    if !row.installed_twice.is_empty() { out.push(words::ROW_INSTALLED_TWICE.into()) }
    if let Some(s) = row.similar.first() { out.push(crate::say::row_similar(&s.name, row.similar.len() - 1)) }
    out
}

pub fn intents_json(list: &[Intent]) -> Json { arr(list, Intent::json) }

/// A row as `skills --json` lists it: each path with its `~` form, its labels, and what its switch and each action would do.
pub fn listed_row(read: &Read, row: &Row) -> Json {
    let home = &read.place.home;
    let (toggle, refused) = switch_of(read, Some(&row.id), None, row.state);
    let scope: Json = match &row.at.scope { Scope::Global => "global".into(), Scope::Project(p) => obj! { "project" => p, "projectDisplay" => tilde(home, p) }.into() };
    let at = obj! { "scope" => scope, "root" => row.at.root, "path" => &row.at.path }.maybe("link", row.at.link.as_ref())
        .with("pathDisplay", tilde(home, &row.at.path)).maybe("linkDisplay", row.at.link.as_ref().map(|l| tilde(home, l)));
    let hand = row.state == "disabled" && by_hand(&read.cfg, &row.id);
    obj! {
        "id" => &row.id, "name" => &row.name, "dir" => &row.dir, "description" => &row.description, "bytes" => row.bytes, "tokens" => row.tokens,
        "where" => at, "owner" => row.owner.json(), "readers" => crate::types::readers_json(&row.readers), "state" => row.state,
        "installedTwice" => &row.installed_twice, "similar" => arr(&row.similar, Similar::json),
    }
        .maybe("updateAvailable", row.update_json()).maybe("tracked", row.tracked.as_ref().map(|s| obj! { "source" => s }))
        .maybe("disableRefused", refused).maybe("removeRefused", remove_refusal(row))
        .with("ownerLabel", owner_label(read, &row.owner)).with("stateLabel", if hand { words::ROW_DISABLED_BY_HAND } else { words::state(row.state) }).with("indicators", indicators(row))
        .with("toggle", intents_json(&toggle)).with("update", update_of(row, read.records.as_deref().unwrap_or_default()))
        .into()
}

// ---------------------------------------------------------------- the plan and the category cards

/// The sources in use: a pick's, a chosen preset's manual source, a connected app's. Only these raise a missing need or get a program installed.
pub fn sources_in_use(read: &Read) -> Vec<String> {
    let mut seen = HashSet::new();
    read.resolved.desired.iter().map(|d| split_ref(&d.r).0.to_string())
        .chain(read.resolved.manual.iter().map(|(_, s)| s.clone()))
        .chain(read.cfg.stack.connected.iter().filter(|id| read.connectors.has(id)).cloned())
        .filter(|s| seen.insert(s.clone())).collect()
}

/// The install steps apply would run now: one per requirement of a source in
/// use that has a recipe whose package manager is on PATH and whose need reads
/// `notFound`. Only those requirements are checked, so a read starts no other
/// probe.
fn tool_ops(read: &Read) -> Vec<Op> {
    let path = read.place.env.path();
    let mut out = Vec::new();
    for source in sources_in_use(read) {
        for r in read.sources.get(&source).map_or(&[][..], Source::requires) {
            let Some((_, install)) = r.installable() else { continue };
            if locate(install.manager, path).is_none() { continue }
            if need_of(&source, r, path, &read.place.home).state == "notFound" { out.push(Op::Tool { source: source.clone(), requirement: r.clone() }) }
        }
    }
    out
}
/// One requirement's need, checked alone.
pub fn need_of(source: &str, r: &manifest::Requirement, path: &str, home: &str) -> crate::needs::NeedResult {
    let alone = Source::Manual(manifest::ManualSource { url: String::new(), note: String::new(), credit: String::new(), licence: None, requires: vec![r.clone()] });
    needs(&Map::new().with(source, alone), path, home).remove(0)
}

/// One read with its plan.
pub struct Plan { pub read: Read, pub ops: Vec<Op>, pub warnings: Vec<String>, pub notices: Vec<String> }
impl Plan {
    pub fn origin(&self, id: &str) -> Option<String> { self.read.entry(id).map(|m| m.origin().into()) }
    pub fn steps(&self, action: &'static str, before: Vec<Step>) -> Steps {
        to_steps(action, &Planned { ops: &self.ops, origin: &|id| self.origin(id), warnings: &self.warnings, notices: &self.notices, conflicts: &self.read.resolved.warnings }, before)
    }
    pub fn text(&self, op: &Op) -> String { crate::steps::step_text(op, &|id| self.origin(id)) }
}

/// The desired stack against the disk. `manual`: what to print for manual sources whose selection changed.
pub fn plan_of(read: Read, manual: Vec<Op>) -> R<Plan> {
    let home = &read.place.home;
    let entries = read.disabled.iter().map(|m| Ok(Entry { id: m.id().into(), key: m.key(), managed: m.managed().map(String::from), status: disabled_status(home, m, &read.place.env)? })).collect::<R<Vec<_>>>()?;
    let mut more = tool_ops(&read);
    more.extend(manual);
    let s = &read.cfg.stack;
    let (ops, warnings) = plan(Want { skills: &read.resolved.desired, disabled: &s.disabled, released: &read.cfg.releasing, plugins: &s.plugins, more }, read.rows(), &entries, &read.installed, read.records.as_deref());
    let notices = stack_config::notice(home)?.into_iter().chain(read.broken.iter().cloned()).chain(read.project_notices.iter().cloned()).chain(read.resolved.ignored.iter().cloned()).collect();
    Ok(Plan { read, ops, warnings, notices })
}

/// What to print for manual sources whose selection changed: never run, only shown.
pub fn manual_changes(read: &Read, before: &StackConfig, after: &StackConfig) -> Vec<Op> {
    // Manual sources of the chosen presets, and connected manual connectors, by name.
    let of = |cfg: &StackConfig| -> Map<(String, String)> {
        let mut out = Map::new();
        let mut put = |id: &str, s: Option<&Source>| if let Some(Source::Manual(m)) = s { out.set(id, (m.note.clone(), m.url.clone())) };
        for (_, s) in &resolve(&read.manifest, &cfg.stack.categories, &Context::default()).manual { put(s, read.manifest.sources.get(s)) }
        for id in &cfg.stack.connected { put(id, read.connectors.get(id).map(|c| &c.source)) }
        out
    };
    let (was, now) = (of(before), of(after));
    let mut out: Vec<Op> = now.iter().filter(|(id, _)| !was.has(id)).map(|(id, (note, url))| Op::Manual { source: id.clone(), note: format!("{note} ({url})") }).collect();
    out.extend(was.iter().filter(|(id, _)| !now.has(id)).map(|(id, (_, url))| Op::Manual { source: id.clone(), note: format!("no longer selected; remove it the way you installed it ({url})") }));
    out
}

fn requires_json(list: &[manifest::Requirement]) -> Json { arr(list, |r| r.raw.clone()) }

/// A source as the panel shows it: credit, licence and needs, and each offered
/// skill with where it stands. Current picks from it that aren't offered
/// (show all) follow, `curated: false`, so they can always be unticked.
/// `category` is the card's, for each skill's switch; a connected app's skills
/// have none.
pub fn card_source(read: &Read, id: &str, s: &Source, picks: &[String], category: Option<&str>) -> Obj {
    let s = match s {
        Source::Manual(m) => return obj! { "id" => id, "kind" => "manual", "url" => &m.url, "note" => &m.note, "credit" => &m.credit, "licence" => m.licence.clone(), "requires" => requires_json(&m.requires), "listing" => Json::Null },
        Source::Skills(s) => s,
    };
    let skill = |name: &str, o: Option<&Offer>| -> Json {
        let r = ref_of(id, name);
        let f = find_ref(read, &r);
        let twice: Vec<String> = read.rows().iter().filter(|x| x.at.scope == Scope::Global && x.name == name).map(|x| x.id.clone()).collect();
        let row_id = f.id();
        let state = card_state(read, &f);
        // The details view's switch; where it has none (two categories offer the skill, say), this category's own.
        let toggle = category.map_or(vec![], |c| {
            let shared = switch_of(read, row_id.as_deref(), f.r.as_deref(), f.row.map_or(if state == "disabled" { "disabled" } else { "notInstalled" }, |r| r.state)).0;
            if shared.is_empty() { vec![Intent::Skill { category: c.into(), r: r.clone(), on: !picks.contains(&r) }] } else { shared }
        });
        obj! {
            "ref" => &r, "name" => name, "dir" => folder_of(name),
            "licence" => o.and_then(|o| o.licence.as_ref()).unwrap_or(&s.licence), "credit" => o.and_then(|o| o.credit.as_ref()).unwrap_or(&s.credit),
            "state" => state, "curated" => o.is_some(), "id" => row_id, "description" => own(read, &f).map(|(text, _)| text), "summary" => summary_of(read, &f).cloned(), "tokens" => tokens_json(tokens_for(read, &f)),
            "updateAvailable" => f.row.and_then(Row::update_json), "similar" => arr(&similar_for(read, &f), Similar::json),
            "installedTwice" => if twice.len() > 1 { twice } else { vec![] }, "toggle" => intents_json(&toggle),
        }.into()
    };
    let mut skills: Vec<Json> = s.offer.iter().map(|o| skill(&o.name, Some(o))).collect();
    skills.extend(picks.iter().map(|r| split_ref(r)).filter(|(source, name)| *source == id && !s.offer.iter().any(|o| o.name == *name)).map(|(_, name)| skill(name, None)));
    obj! {
        "id" => id, "kind" => "skills-cli", "repo" => &s.repo, "ref" => &s.pin, "licence" => &s.licence, "credit" => &s.credit, "requires" => requires_json(&s.requires),
        "skills" => skills, "listing" => if read.listing(s).is_some() { "cached" } else { "notCached" },
    }
}

/// Each once, in order.
fn once(list: impl Iterator<Item = String>) -> Vec<String> { let mut seen = HashSet::new(); list.filter(|s| seen.insert(s.clone())).collect() }
fn sources_of_preset(p: &Preset) -> impl Iterator<Item = String> + '_ { p.picks.iter().map(|r| split_ref(r).0.to_string()).chain(p.manual.iter().cloned()) }
/// The sources a category offers: those its presets use, then its extra sources.
pub fn sources_of(c: &Category) -> Vec<String> { once(c.presets.values().flat_map(sources_of_preset).chain(c.sources.iter().cloned())) }

/// What a category's current choice is called: "Off", "Your own mix" or the preset's title.
pub fn mode_title(c: &Category, mode: &Mode) -> String {
    match mode { Mode::Off => words::MODE_OFF.into(), Mode::OwnMix => words::MODE_OWN_MIX.into(), Mode::Preset(p) => c.presets.get(p).map_or(String::new(), |p| p.title.clone()) }
}

#[derive(Clone)]
pub struct Layer { pub kind: &'static str, pub name: Option<String>, pub label: String, pub bytes: usize, pub skills: Option<usize> }
impl Layer {
    pub fn tokens(&self) -> usize { tokens_of(self.bytes) }
    pub fn json(&self) -> Json { obj! { "kind" => self.kind }.maybe("name", self.name.as_ref()).with("label", &self.label).with("bytes", self.bytes).with("tokens", self.tokens()).with("skills", self.skills).into() }
}
/// Always-on bytes grouped by who put them there, base first: the core, the
/// overlay, then each category, connector or "your own skills", largest first.
pub fn layers(read: &Read, bill: &[Billed], core: usize, overlay: usize) -> Vec<Layer> {
    let mut groups: Vec<Layer> = Vec::new();
    for b in bill {
        let (kind, name, label) = match &b.owner {
            Owner::Category { category, .. } => ("category", Some(category.clone()), read.manifest.categories.get(category).map_or(category.clone(), |c| c.title.clone())),
            Owner::Connector(c) => ("connector", Some(c.clone()), read.connectors.get(c).map_or(c.clone(), |x| x.title.clone())),
            _ => ("own", None, words::LAYER_OWN.into()),
        };
        let i = groups.iter().position(|g| g.kind == kind && g.name == name).unwrap_or_else(|| { groups.push(Layer { kind, name, label, bytes: 0, skills: Some(0) }); groups.len() - 1 });
        groups[i].bytes += b.bytes;
        groups[i].skills = groups[i].skills.map(|n| n + 1);
    }
    groups.sort_by_key(|g| std::cmp::Reverse(g.bytes));
    let mut out = vec![Layer { kind: "core", name: None, label: words::LAYER_CORE.into(), bytes: core, skills: None }];
    if overlay > 0 { out.push(Layer { kind: "overlay", name: None, label: words::LAYER_OVERLAY.into(), bytes: overlay, skills: None }) }
    out.extend(groups);
    out
}

/// What a preset's sources need, each label once.
fn requires_of(manifest: &Manifest, p: &Preset) -> Json {
    let mut out: Vec<(String, Json)> = Vec::new();
    for sid in sources_of_preset(p) {
        for r in manifest.sources.get(&sid).map_or(&[][..], Source::requires) {
            match out.iter_mut().find(|(l, _)| *l == r.label) { Some(at) => at.1 = r.raw.clone(), None => out.push((r.label.clone(), r.raw.clone())) }
        }
    }
    Json::Arr(out.into_iter().map(|(_, r)| r).collect())
}

/// `{action: "changes-apply", body: {intents}, label}`.
pub fn fix_changes(intents: &[Intent], label: impl Into<Json>) -> Obj { obj! { "action" => "changes-apply", "body" => obj! { "intents" => intents_json(intents) }, "label" => label.into() } }

/// A conflict warning paired with its one fix: disable the plugin, else keep refs[0] by disabling the other(s).
pub fn conflict_view(read: &Read, w: &Warning) -> Json {
    let fix = match &w.plugin {
        Some(p) if w.kind == "plugin" => Some(fix_changes(&[Intent::Plugin { id: p.clone(), on: false }], words::ATTENTION_PLUGIN_CONFLICT_FIX)),
        _ => {
            let off: Vec<Intent> = w.refs.iter().skip(1).flat_map(|r| read.resolved.by.get(r).into_iter().flatten().filter_map(|s| if let Selector::Category(c) = s { Some(Intent::Skill { category: c.clone(), r: r.clone(), on: false }) } else { None })).collect();
            (!off.is_empty()).then(|| fix_changes(&off, words::conflict_fix_keep(&w.refs[0])))
        }
    };
    w.json().as_obj().expect("a warning is an object").clone().with("fix", fix).into()
}

/// `status --json`'s `stack`, and `stack --json`: everything a category card shows.
pub fn stack_state(p: &Plan) -> Json {
    let read = &p.read;
    let m = &read.manifest;
    let categories: Vec<Json> = m.categories.iter().map(|(id, c)| {
        let choice = read.cfg.stack.choice(id);
        let picks = picks_of(choice, c);
        // Its sources, then any an own-mix pick reaches into.
        let ids = once(sources_of(c).into_iter().chain(picks.iter().map(|r| split_ref(r).0.to_string())));
        let mut offered: Vec<Desired> = Vec::new();
        let sources: Vec<Obj> = ids.iter().filter_map(|sid| m.sources.get(sid).map(|s| (sid, s))).map(|(sid, s)| {
            let card = card_source(read, sid, s, &picks, Some(id));
            if let Some(s) = s.skills() { for sk in card.get("skills").and_then(Json::as_arr).unwrap_or_default() { offered.push(Desired { r: sk.as_obj().map_or(String::new(), |o| o.text("ref")), name: sk.as_obj().map_or(String::new(), |o| o.text("name")), repo: s.repo.clone(), pin: s.pin.clone() }) } }
            card
        }).collect();
        let presets: Vec<Json> = c.presets.iter().map(|(pid, x)| obj! {
            "id" => pid, "title" => &x.title, "about" => &x.about, "recommended" => x.recommended, "picks" => &x.picks, "manual" => &x.manual, "check" => x.check.clone(), "requires" => requires_of(m, x),
            "tokens" => tokens_json(sum_tokens(x.picks.iter().map(|r| tokens_for(read, &find_ref(read, r))))),
        }.into()).collect();
        let pairs: Vec<Json> = same_name(&offered).iter().map(|w| {
            let keep: Obj = w.refs.iter().map(|r| {
                let off: Vec<Intent> = w.refs.iter().filter(|x| *x != r).map(|x| Intent::Skill { category: id.clone(), r: x.clone(), on: false }).collect();
                (r.clone(), fix_changes(&off, words::UI_KEEP_THIS_ONE).into())
            }).collect();
            obj! { "refs" => &w.refs, "label" => w.label, "why" => &w.why, "keep" => keep }.into()
        }).collect();
        let mode = read.resolved.modes.get(id).unwrap_or(&Mode::Off);
        obj! {
            "id" => id, "title" => &c.title, "description" => &c.description, "question" => &c.question, "comingSoon" => c.coming_soon,
            "choice" => choice.map_or_else(|| Choice::off().0, |c| c.0.clone()), "mode" => mode.json(), "modeTitle" => mode_title(c, mode), "picks" => picks,
            "manual" => read.resolved.manual.iter().filter(|(cat, _)| cat == id).map(|(_, s)| s.clone()).collect::<Vec<_>>(),
            "presets" => presets, "sources" => sources, "listed" => Json::Arr(c.listed.clone()), "pairs" => pairs,
        }.into()
    }).collect();
    obj! { "categories" => categories, "conflicts" => arr(&read.resolved.warnings, |w| conflict_view(read, w)), "plan" => p.steps("stack-apply", vec![]).json(), "notices" => &p.notices }.into()
}

// ---------------------------------------------------------------- compare and sources

/// A category's presets side by side. Conflicts are what the selection
/// resolver would warn about with that preset next to your other categories'
/// picks.
pub fn compare_state(read: &Read, cat: &str, wanted: &[String]) -> R<Obj> {
    let m = &read.manifest;
    let Some(c) = m.categories.get(cat).filter(|c| !c.coming_soon) else {
        bail!("unknown category: {cat}. Categories: {}", m.categories.iter().filter(|(_, c)| !c.coming_soon).map(|(k, _)| k.as_str()).collect::<Vec<_>>().join(", "))
    };
    if let Some(id) = wanted.iter().find(|id| !c.presets.has(id)) { bail!("no preset {id} in {cat}: {}", c.presets.keys().cloned().collect::<Vec<_>>().join(", ")) }
    let presets: Vec<Json> = c.presets.iter().filter(|(id, _)| wanted.is_empty() || wanted.contains(id)).map(|(id, p)| {
        let mut all = Vec::new();
        let skills: Vec<Json> = p.picks.iter().filter_map(|r| offer_of(&m.sources, r).map(|h| (r, h))).map(|(r, h)| {
            let tokens = tokens_for(read, &find_ref(read, r));
            all.push(tokens);
            obj! { "ref" => r, "name" => h.name, "licence" => h.offer.and_then(|o| o.licence.as_ref()).unwrap_or(&h.source.licence), "credit" => h.offer.and_then(|o| o.credit.as_ref()).unwrap_or(&h.source.credit), "tokens" => tokens_json(tokens) }.into()
        }).collect();
        let choices = read.cfg.stack.categories.clone().with(cat, Choice::preset(id));
        let next = resolve(m, &choices, &Context { plugins_on: read.plugins_on.as_ref(), listed: Some(&|r| listed_in(&read.place.home, m, &read.installed, r)), ..Default::default() });
        let conflicts: Vec<Json> = next.warnings.iter().filter(|w| w.refs.iter().any(|r| p.picks.contains(r))).map(Warning::json).collect();
        obj! {
            "id" => id, "title" => &p.title, "recommended" => p.recommended, "skills" => skills.clone(), "count" => skills.len(), "tokens" => tokens_json(sum_tokens(all.into_iter())),
            "requires" => requires_of(m, p), "manual" => &p.manual, "check" => p.check.clone(), "conflicts" => conflicts,
        }.into()
    }).collect();
    Ok(obj! { "category" => cat, "current" => display_mode(read.cfg.stack.choice(cat), c).json(), "presets" => presets, "listed" => Json::Arr(c.listed.clone()) })
}

pub struct ListedSkill { pub name: String, pub description: String, pub curated: bool }
/// `state`: "curated", "cached", "failed" or "empty".
pub struct SourceListing { pub id: String, pub repo: String, pub pin: String, pub state: &'static str, pub error: Option<String>, pub skills: Vec<ListedSkill> }
impl SourceListing {
    pub fn json(&self) -> Json {
        let skills = arr(&self.skills, |s| if self.state == "cached" { obj! { "name" => &s.name, "description" => &s.description, "dir" => folder_of(&s.name), "curated" => s.curated } } else { obj! { "name" => &s.name, "dir" => folder_of(&s.name), "description" => &s.description, "curated" => s.curated } }.into());
        obj! { "id" => &self.id, "repo" => &self.repo, "ref" => &self.pin, "state" => self.state }.maybe("error", self.error.as_ref()).with("skills", skills).into()
    }
}
/// Each skills-cli source's curated skills, or with `all` every skill the
/// pinned skills CLI finds in it at the pin, fetched once and cached. A source
/// that can't be listed says why, and keeps its curated skills.
pub fn source_listings(home: &str, sources: &Map<Source>, ids: &[String], all: bool) -> Vec<SourceListing> {
    ids.iter().filter_map(|id| sources.get(id)?.skills().map(|s| (id, s))).map(|(id, s)| {
        let of = |state, error, skills| SourceListing { id: id.clone(), repo: s.repo.clone(), pin: s.pin.clone(), state, error, skills };
        let offers = || s.offer.iter().map(|o| ListedSkill { name: o.name.clone(), description: String::new(), curated: true }).collect();
        match if all { cached_available(home, &s.repo, &s.pin).map(Some) } else { Ok(cached(home, &s.repo, &s.pin)) } {
            Err(e) => of("failed", Some(e.msg), offers()),
            Ok(None) => of("curated", None, offers()),
            Ok(Some(l)) => of(if l.is_empty() { "empty" } else { "cached" }, None, l.into_iter().map(|l| ListedSkill { curated: s.offer.iter().any(|o| o.name == l.name), name: l.name, description: l.description }).collect()),
        }
    }).collect()
}
