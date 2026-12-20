//! Intents: the one way the config changes (src/changes.ts). `intend` resolves
//! a batch against one read into the next config, so the command saves once
//! and plans once. Reads only through `read`; writes nothing.

use std::collections::HashSet;

use crate::disable::{plugin_disable_refusal, Meta};
use crate::fs::R;
use crate::inventory::{tilde, Enabled};
use crate::js;
use crate::json::{quote, Json, Obj};
use crate::manifest::{folder_of, offer_of, ref_of, split_ref, Category, Source};
use crate::plan::live;
use crate::selection::{picks_of, toggle, Selector};
use crate::stack_config::StackConfig;
use crate::stack_state::{check_pick, sources_of, Read};
use crate::steps::Kept;
use crate::types::{Choice, Key, Mode, Owner, Scope};
use crate::upstream::cached;
use crate::{bail, obj, pat, words};

pub const MAX_INTENTS: usize = 500;

/// One unsaved change the panel sends.
#[derive(Clone, Debug, PartialEq)]
pub enum Intent {
    Choose { category: String, to: Mode },
    Skill { category: String, r: String, on: bool },
    /// Enable all / Disable all: expanded here, so no ref list crosses the server.
    Source { category: String, source: String, on: bool },
    Connector { id: String, on: bool },
    Plugin { id: String, on: bool },
    /// A hand disable by row id; `on` releases it.
    Disk { id: String, on: bool },
}
const SHAPES: [(&str, &[&str]); 6] = [
    ("choose", &["kind", "category", "to"]),
    ("skill", &["kind", "category", "ref", "on"]),
    ("source", &["kind", "category", "source", "on"]),
    ("connector", &["kind", "id", "on"]),
    ("plugin", &["kind", "id", "on"]),
    ("disk", &["kind", "id", "on"]),
];
impl Intent {
    pub fn json(&self) -> Json {
        match self {
            Intent::Choose { category, to } => obj! { "kind" => "choose", "category" => category, "to" => to.json() },
            Intent::Skill { category, r, on } => obj! { "kind" => "skill", "category" => category, "ref" => r, "on" => *on },
            Intent::Source { category, source, on } => obj! { "kind" => "source", "category" => category, "source" => source, "on" => *on },
            Intent::Connector { id, on } => obj! { "kind" => "connector", "id" => id, "on" => *on },
            Intent::Plugin { id, on } => obj! { "kind" => "plugin", "id" => id, "on" => *on },
            Intent::Disk { id, on } => obj! { "kind" => "disk", "id" => id, "on" => *on },
        }.into()
    }
}

fn is_name(v: &Json) -> bool { v.as_str().is_some_and(|s| !s.is_empty() && js::len(s) <= 200) }
fn exactly(o: &Obj, want: &[&str]) -> bool { o.len() == want.len() && want.iter().all(|k| o.has(k)) }

/// One intent, or why it isn't one. Names are only checked to be short strings: their meaning is `intend`'s.
fn intent_of(v: &Json) -> Result<Intent, String> {
    let shape = v.as_obj().and_then(|o| SHAPES.iter().find(|(k, _)| o.str("kind") == Some(k)).map(|s| (o, s)));
    let Some((o, (kind, keys))) = shape else { return Err(format!("kind must be one of {}", SHAPES.map(|(k, _)| k).join(", "))) };
    if !exactly(o, keys) { return Err(format!("a {kind} intent has exactly {}", keys.join(", "))) }
    if let Some(k) = ["category", "ref", "source", "id"].iter().find(|k| o.get(k).is_some_and(|v| !is_name(v))) { return Err(format!("{k} must be a name")) }
    let category = o.text("category");
    if *kind == "choose" {
        let to = match o.get("to") {
            Some(Json::Str(s)) if s == "off" => Mode::Off,
            Some(Json::Str(s)) if s == "ownMix" => Mode::OwnMix,
            Some(Json::Obj(p)) if exactly(p, &["preset"]) && p.get("preset").is_some_and(is_name) => Mode::Preset(p.text("preset")),
            _ => return Err("to must be \"off\", \"ownMix\" or {\"preset\": …}".into()),
        };
        return Ok(Intent::Choose { category, to });
    }
    let Some(on) = o.get("on").and_then(Json::as_bool) else { return Err("on must be true or false".into()) };
    let id = o.text("id");
    Ok(match *kind {
        "skill" => Intent::Skill { category, r: o.text("ref"), on },
        "source" => Intent::Source { category, source: o.text("source"), on },
        "connector" => Intent::Connector { id, on },
        "plugin" => Intent::Plugin { id, on },
        _ => Intent::Disk { id, on },
    })
}

/// A `Changes` document's intents, or its first shape error. The command and the server both check with this, and only this.
pub fn changes_of(json: &Json) -> R<Vec<Intent>> {
    let list = json.as_obj().filter(|o| o.get("version").is_some_and(|v| v.is(1.0)) && exactly(o, &["version", "intents"])).and_then(|o| o.get("intents")?.as_arr());
    let Some(list) = list else { bail!("changes must be {{\"version\": 1, \"intents\": […]}}") };
    if list.len() > MAX_INTENTS { bail!("changes hold at most {MAX_INTENTS} intents") }
    list.iter().enumerate().map(|(i, v)| intent_of(v).map_err(|why| format!("intent {}: {why}", i + 1).into())).collect()
}

pub struct Intended { pub cfg: StackConfig, pub kept: Vec<Kept>, pub refused: Vec<(Intent, String)> }

/// Applies `intents` in order to a copy of `cfg`, checking each against `read`
/// (the stack as it is now): every meaning check is here. Any refused intent
/// refuses the batch; the caller writes nothing then.
pub fn intend(cfg: &StackConfig, read: &Read, intents: &[Intent]) -> Intended {
    let mut out = Intended { cfg: cfg.clone(), kept: vec![], refused: vec![] };
    for i in intents { if let Err(why) = one(&mut out.cfg, read, i, &mut out.kept) { out.refused.push((i.clone(), why)) } }
    out
}

fn names<'a>(keys: impl Iterator<Item = &'a String>) -> String { keys.map(String::as_str).collect::<Vec<_>>().join(", ") }

/// Applies one intent to `next`, or says why not.
fn one(next: &mut StackConfig, read: &Read, intent: &Intent, kept: &mut Vec<Kept>) -> Result<(), String> {
    let (manifest, home) = (&read.manifest, &read.place.home);
    let category = match intent {
        Intent::Connector { id, on } => {
            if !read.connectors.has(id) { return Err(format!("unknown connector: {id}. Available: {}", names(read.connectors.keys()))) }
            let mut seen = HashSet::new();
            if *on { next.stack.connected.push(id.clone()); next.stack.connected.retain(|n| seen.insert(n.clone())) } else { next.stack.connected.retain(|n| n != id) }
            return Ok(());
        }
        Intent::Plugin { id, on } => {
            if !pat::plugin(id) { return Err(format!("not a plugin id: {} (expected <plugin>@<marketplace>)", quote(id))) }
            match read.records.iter().flatten().find(|p| p.id == *id).map(|p| p.enabled) {
                None => return Err(format!("{id} isn't an installed Claude plugin (claude plugin list)")),
                Some(Enabled::Unknown) => return Err(format!("`claude plugin list` didn't answer, so {id} can't be switched; plugins switch only through Claude's own CLI")),
                _ => next.stack.plugins.set(id, *on),
            }
            return Ok(());
        }
        Intent::Disk { id, on } => return disk(next, read, id, *on),
        Intent::Choose { category, .. } | Intent::Skill { category, .. } | Intent::Source { category, .. } => category,
    };
    let Some(c) = manifest.categories.get(category) else { return Err(format!("unknown category: {category}. Categories: {}", names(manifest.categories.keys()))) };
    if c.coming_soon { return Err(format!("{category} is not released yet: {}", c.description)) }
    let was = next.stack.choice(category).cloned();
    let was = was.as_ref();
    // The refs this intent switches on, for the same-folder pairs it resolves.
    let (now, asked) = match intent {
        Intent::Choose { to, .. } => {
            let now = match to {
                Mode::Off => Choice::off(),
                Mode::OwnMix => Choice::own_mix(picks_of(was, c)),
                Mode::Preset(p) if c.presets.has(p) => Choice::preset(p),
                Mode::Preset(p) => return Err(format!("{category} has no preset {p}. Presets: {}", c.presets.keys().map(String::as_str).chain(["off"]).collect::<Vec<_>>().join(", "))),
            };
            (now, None)
        }
        Intent::Skill { r, on, .. } => {
            // A skill switched off may be anything chosen now; one switched on must be offered or in its source's listing.
            if *on || !picks_of(was, c).contains(r) { check_pick(home, manifest, r).map_err(|e| e.msg)? }
            (toggle(was, c, r, *on), on.then(|| vec![r.clone()]))
        }
        Intent::Source { source, on, .. } => {
            let of = sources_of(c);
            let Some(s) = manifest.sources.get(source).filter(|_| of.contains(source)) else { return Err(format!("{} has no source {source}. Sources: {}", c.title, of.join(", "))) };
            let Source::Skills(s) = s else { return Err(format!("{source} is set up by hand, so it has no skills to {}", if *on { "enable" } else { "disable" })) };
            // Enable all: every offer, then everything in the source's cached listing; same-folder pairs resolve as single switches do.
            let refs: Vec<String> = if *on {
                let listed = cached(home, &s.repo, &s.pin).unwrap_or_default().into_iter().map(|l| l.name).filter(|n| pat::skill_name(n) && !s.offer.iter().any(|o| o.name == *n));
                s.offer.iter().map(|o| o.name.clone()).chain(listed).map(|n| ref_of(source, &n)).collect()
            } else { picks_of(was, c).into_iter().filter(|r| split_ref(r).0 == source).collect() };
            let mut now = was.cloned();
            for r in &refs { now = Some(toggle(now.as_ref(), c, r, *on)) }
            (now.unwrap_or_else(Choice::off), on.then_some(refs))
        }
        _ => unreachable!("handled above"),
    };
    if let Some(asked) = asked {
        let before: Vec<String> = picks_of(was, c).into_iter().chain(asked).collect();
        kept.extend(pairs_of(&before, &picks_of(Some(&now), c), read));
    }
    next.stack.categories.set(category, now);
    Ok(())
}

/// Each skill an Enable switched off because a pick now on installs into the same folder.
fn pairs_of(candidates: &[String], after: &[String], read: &Read) -> Vec<Kept> {
    let dir = |r: &str| folder_of(offer_of(&read.manifest.sources, r).map_or(split_ref(r).1, |h| h.name));
    let on: HashSet<&String> = after.iter().collect();
    let dirs: Vec<String> = after.iter().map(|r| dir(r)).collect();
    let mut seen = HashSet::new();
    candidates.iter().filter(|r| seen.insert(*r) && !on.contains(r)).filter_map(|dropped| {
        let d = dir(dropped);
        let i = dirs.iter().position(|x| *x == d)?;
        Some(Kept { kept: after[i].clone(), dropped: dropped.clone(), why: format!("Both install into the folder {d}; only one can be installed.") })
    }).collect()
}

fn picks_in(cfg: &StackConfig, id: &str, c: &Category, r: &str) -> bool { picks_of(cfg.stack.choice(id), c).iter().any(|p| p == r) }
/// Whether a category or a connected app chooses `r` in `cfg`.
fn chosen(cfg: &StackConfig, read: &Read, r: &str) -> bool {
    read.manifest.categories.iter().any(|(id, c)| picks_in(cfg, id, c, r)) || cfg.stack.connected.iter().any(|id| read.connectors.has(id) && split_ref(r).0 == id)
}
/// The skill hashstack installed globally that a disabled entry holds.
fn managed_global(entry: &Meta) -> Option<&str> { let k = entry.key(); if k.plugin().is_none() && k.scope() == Scope::Global { entry.managed() } else { None } }
/// The connected app that brings a ref.
fn connector_of<'a>(read: &'a Read, r: &str) -> Option<&'a String> { read.resolved.by.get(r)?.iter().find_map(|w| if let Selector::Connector(c) = w { Some(c) } else { None }) }

/// A hand disable of the skill whose row (or disabled) id is `id`, or its release.
fn disk(next: &mut StackConfig, read: &Read, id: &str, on: bool) -> Result<(), String> {
    let entry = read.entry(id);
    if on {
        let by_hand = next.stack.disabled.iter().any(|k| k.id() == id);
        // Already enabled: a batch that failed later on is sent again whole.
        if entry.is_none() && !by_hand { return if live(read.row(id)).is_some() { Ok(()) } else { Err(format!("nothing is disabled as {id}")) } }
        if let Some(r) = entry.and_then(managed_global) && read.installed.has(r) && !chosen(next, read, r) {
            return Err(format!("no category chooses {r}, so apply would disable it again; enable it in a category instead (hashstack stack enable <category> {r})"));
        }
        next.stack.disabled.retain(|k| k.id() != id);
        if let Some(e) = entry && !next.releasing.iter().any(|k| k.id() == id) { next.releasing.push(e.key()) }
        return Ok(());
    }
    let key = match (live(read.row(id)), entry) {
        (Some(row), _) => {
            match &row.owner {
                // A hand disable wins over a choice, with a warning; but a category's pick that a connected app brings too is switched off in the app.
                Owner::Category { r, .. } if row.at.scope == Scope::Global => if let Some(c) = connector_of(read, r) {
                    return Err(format!("this skill comes with the connector {c} too, so taking it out of the category wouldn't disable it; turn off {c} first"));
                },
                Owner::Plugin(p) => if let Some(why) = plugin_disable_refusal(&read.place.home, p, read.records.as_deref().unwrap_or_default()) { return Err(why) },
                _ => {}
            }
            row.key()
        }
        (None, Some(e)) => e.key(),
        (None, None) => return Err(format!("no skill with id {id} (hashstack skills lists them)")),
    };
    next.stack.disabled.retain(|k| k.id() != id);
    next.stack.disabled.push(key);
    next.releasing.retain(|k| k.id() != id);
    Ok(())
}

/// What `disable <id>` and `enable <id>` send. A global skill a category
/// chooses is switched in every category that chooses it (unless a connected
/// app brings it too: then `intend` refuses its disk intent). A disabled
/// skill hashstack installed that no one chooses, offered by exactly one
/// category, is enabled there. Everything else is a disk intent.
pub fn intents_for(read: &Read, id: &str, on: bool) -> Vec<Intent> {
    let disk = || Intent::Disk { id: id.into(), on };
    if !on {
        let Some(Owner::Category { r, .. }) = live(read.row(id)).filter(|r| r.at.scope == Scope::Global).map(|r| &r.owner) else { return vec![disk()] };
        if connector_of(read, r).is_some() { return vec![disk()] }
        return read.manifest.categories.iter().filter(|(c, x)| picks_in(&read.cfg, c, x, r)).map(|(c, _)| Intent::Skill { category: c.clone(), r: r.clone(), on }).collect();
    }
    let Some(r) = read.entry(id).and_then(managed_global).filter(|r| !read.resolved.by.has(r)) else { return vec![disk()] };
    let Some(category) = offered_in(read, r) else { return vec![disk()] };
    // Enabling it in its category also forgets a hand disable, which would otherwise win over the choice.
    let mut out = vec![Intent::Skill { category: category.clone(), r: r.into(), on }];
    if read.cfg.stack.disabled.iter().any(|k| k.id() == id) { out.push(disk()) }
    out
}

/// The one released category whose sources hold `r`, if exactly one does.
fn offered_in<'a>(read: &'a Read, r: &str) -> Option<&'a String> {
    let source = split_ref(r).0;
    let mut offering = read.manifest.categories.iter().filter(|(_, c)| !c.coming_soon && sources_of(c).iter().any(|s| s == source));
    offering.next().filter(|_| offering.next().is_none()).map(|(id, _)| id)
}

/// A skill's switch: what its Enable or Disable adds, or why `intend` would
/// refuse it. Empty when there is no switch. `state` is the row's, or
/// "notInstalled".
pub fn switch_of(read: &Read, id: Option<&str>, r: Option<&str>, state: &str) -> (Vec<Intent>, Option<String>) {
    if state == "missing" { return (vec![], None) }
    let intents = match (id, r.and_then(|r| offered_in(read, r).map(|c| (r, c)))) {
        (Some(id), _) => intents_for(read, id, state == "disabled"),
        (None, Some((r, c))) => vec![Intent::Skill { category: c.clone(), r: r.into(), on: !picks_in(&read.cfg, c, read.manifest.categories.get(c).expect("it was found there"), r) }],
        _ => vec![],
    };
    match intend(&read.cfg, read, &intents).refused.into_iter().next() { Some((_, why)) => (vec![], Some(why)), None => (intents, None) }
}

/// One plain label per intent, in order: the drawer and the command line show these, so no client composes prose.
pub fn labels_of(read: &Read, intents: &[Intent]) -> Vec<String> {
    let verb = |on: bool| if on { words::VERB_ENABLE } else { words::VERB_DISABLE };
    let title = |c: &str| read.manifest.categories.get(c).map_or(c.to_string(), |x| x.title.clone());
    intents.iter().map(|i| match i {
        Intent::Choose { category, to } => {
            let to = match to {
                Mode::Off => words::MODE_OFF.into(),
                Mode::OwnMix => words::MODE_OWN_MIX.into(),
                Mode::Preset(p) => read.manifest.categories.get(category).and_then(|c| c.presets.get(p)).map_or(p.clone(), |x| x.title.clone()),
            };
            format!("{}: {to}", title(category))
        }
        Intent::Skill { category, r, on } => format!("{} {r} in {}", verb(*on), title(category)),
        Intent::Source { category, source, on } => format!("{} from {source} in {}", if *on { words::VERB_ENABLE_ALL } else { words::VERB_DISABLE_ALL }, title(category)),
        Intent::Connector { id, on } => format!("{} {}", if *on { words::VERB_TURN_ON } else { words::VERB_TURN_OFF }, read.connectors.get(id).map_or(id, |c| &c.title)),
        Intent::Plugin { id, on } => format!("{} the Claude plugin {id}", verb(*on)),
        Intent::Disk { id, on } => format!("{} {}", verb(*on), read.entry(id).map(|e| e.origin().to_string()).or_else(|| read.row(id).map(|r| tilde(&read.place.home, &r.at.path))).unwrap_or_else(|| id.clone())),
    }).collect()
}

/// A hand disable of `key`, as config holds it.
pub fn by_hand(cfg: &StackConfig, id: &str) -> bool { cfg.stack.disabled.iter().map(Key::id).any(|k| k == id) }
