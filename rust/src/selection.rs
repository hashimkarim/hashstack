//! Category choices → the skills wanted, how each category displays, and what
//! to warn about (src/selection.ts).

use std::collections::{HashMap, HashSet};

use crate::json::Map;
use crate::manifest::{folder_of, offer_of, ref_of, split_ref, Category, Connector, Manifest, Source};
use crate::pat;
use crate::types::{Choice, Chosen, Mode, Warning};
use crate::words;

#[derive(Clone, Debug)]
pub struct Desired { pub r: String, pub repo: String, pub pin: String, pub name: String }
/// Who selects a ref. A category's pick that is ignored still names its skill.
#[derive(Clone, Debug, PartialEq)]
pub enum Selector { Category(String), Connector(String) }
#[derive(Debug)]
pub struct Resolved {
    /// Categories' picks first, then connected connectors' skills.
    pub desired: Vec<Desired>,
    pub by: Map<Vec<Selector>>,
    pub modes: Map<Mode>,
    /// Manual sources of the chosen presets (category, source): shown as "selected (manual)", never installed.
    pub manual: Vec<(String, String)>,
    pub warnings: Vec<Warning>,
    /// Choices (and connected ids) that name something the manifest no longer has, and so count for nothing.
    pub ignored: Vec<String>,
}
#[derive(Default)]
pub struct Context<'a> {
    /// Claude plugins that are on; a plugin conflict warns only then.
    pub plugins_on: Option<&'a HashSet<String>>,
    /// Show-all refs: accepted in an own mix only when the source's cached listing has them.
    pub listed: Option<&'a dyn Fn(&str) -> bool>,
    pub connectors: Option<&'a Map<Connector>>,
    pub connected: &'a [String],
}

pub fn same_set(a: &[String], b: &[String]) -> bool { a.len() == b.len() && a.iter().chain(b).collect::<HashSet<_>>().len() == a.len() }

/// The skills a choice selects, before validation.
pub fn picks_of(choice: Option<&Choice>, category: &Category) -> Vec<String> {
    match choice.map_or(Chosen::Off, Choice::view) {
        Chosen::Off => vec![],
        Chosen::Preset(p) => category.presets.get(p).map_or(vec![], |p| p.picks.clone()),
        Chosen::OwnMix(refs) => refs,
    }
}

pub fn display_mode(choice: Option<&Choice>, category: &Category) -> Mode {
    match choice.map_or(Chosen::Off, Choice::view) {
        Chosen::Preset(p) if category.presets.has(p) => Mode::Preset(p.into()),
        Chosen::OwnMix(refs) if !refs.is_empty() => category.presets.iter().find(|(_, p)| p.manual.is_empty() && same_set(&p.picks, &refs)).map_or(Mode::OwnMix, |(id, _)| Mode::Preset(id.clone())),
        _ => Mode::Off,
    }
}

/// Any enable or disable makes the choice an own mix, starting from what it
/// picks now. Ticking a skill unticks any pick that installs into the same
/// folder: the two act as a radio pair.
pub fn toggle(choice: Option<&Choice>, category: &Category, r: &str, on: bool) -> Choice {
    let dir = folder_of(split_ref(r).1);
    let mut refs: Vec<String> = picks_of(choice, category).into_iter().filter(|x| x != r && !(on && folder_of(split_ref(x).1) == dir)).collect();
    if on { refs.push(r.into()) }
    Choice::own_mix(refs)
}

pub fn resolve(manifest: &Manifest, choices: &Map<Choice>, ctx: &Context) -> Resolved {
    let mut desired: Map<Desired> = Map::new();
    let mut by: Map<Vec<Selector>> = Map::new();
    let mut modes = Map::new();
    let mut manual = Vec::new();
    let mut ignored = Vec::new();

    for (id, category) in manifest.categories.iter() {
        let choice = choices.get(id);
        modes.set(id, display_mode(choice, category));
        let view = choice.map_or(Chosen::Off, Choice::view);
        if let Chosen::Preset(p) = &view {
            match category.presets.get(p) { None => ignored.push(format!("{id}: no preset {p}")), Some(p) => manual.extend(p.manual.iter().map(|s| (id.clone(), s.clone()))) }
        }
        let own = matches!(view, Chosen::OwnMix(_));
        for r in picks_of(choice, category) {
            by.entry(&r).push(Selector::Category(id.clone()));
            match offer_of(&manifest.sources, &r).filter(|h| h.offer.is_some() || (own && pat::skill_name(h.name) && ctx.listed.is_some_and(|f| f(&r)))) {
                None => ignored.push(format!("{id}: {r} is not offered")),
                Some(h) => desired.set(&r, Desired { r: r.clone(), repo: h.source.repo.clone(), pin: h.source.pin.clone(), name: h.name.into() }),
            }
        }
    }
    for id in choices.keys() { if !manifest.categories.has(id) { ignored.push(format!("{id}: no such category")) } }

    let mut desired: Vec<Desired> = desired.values().cloned().collect();
    let mut warnings: Vec<Warning> = Vec::new();
    for c in &manifest.conflicts {
        let hit: Vec<String> = c.refs.iter().filter(|r| desired.iter().any(|d| d.r == **r)).cloned().collect();
        match &c.plugin {
            Some(p) => if !hit.is_empty() && ctx.plugins_on.is_some_and(|on| on.contains(p)) { warnings.push(Warning { kind: "plugin", label: words::CONFLICT_PLUGIN, refs: hit, plugin: Some(p.clone()), why: c.why.clone() }) },
            None => if hit.len() >= 2 { warnings.push(Warning { kind: "conflict", label: words::CONFLICT_CONFLICT, refs: hit, plugin: None, why: c.why.clone() }) },
        }
    }
    // A curated conflict already explains a pair that installs into one folder in its own words.
    let same: Vec<Warning> = same_name(&desired).into_iter().filter(|s| !warnings.iter().any(|w| w.kind == "conflict" && s.refs.iter().all(|r| w.refs.contains(r)))).collect();
    warnings.extend(same);

    // Connector ids never reuse a source id, so their refs never meet a category's.
    for id in ctx.connected {
        match ctx.connectors.and_then(|c| c.get(id)).map(|c| &c.source) {
            None => ignored.push(format!("connected: no connector {id}; it is ignored")),
            Some(Source::Manual(_)) => {}
            Some(Source::Skills(s)) => for o in &s.offer {
                let r = ref_of(id, &o.name);
                by.entry(&r).push(Selector::Connector(id.clone()));
                desired.push(Desired { r, repo: s.repo.clone(), pin: s.pin.clone(), name: o.name.clone() });
            },
        }
    }
    Resolved { desired, by, modes, manual, warnings, ignored }
}

/// Picks that would install into the same folder. Nothing is ever installed over another skill.
pub fn same_name(desired: &[Desired]) -> Vec<Warning> {
    let mut dirs: Vec<(String, Vec<String>)> = Vec::new();
    let mut at: HashMap<String, usize> = HashMap::new();
    for d in desired {
        let dir = folder_of(&d.name);
        let i = *at.entry(dir.clone()).or_insert_with(|| { dirs.push((dir, vec![])); dirs.len() - 1 });
        dirs[i].1.push(d.r.clone());
    }
    dirs.into_iter().filter(|(_, refs)| refs.len() > 1).map(|(dir, refs)| Warning { kind: "samePlace", label: words::CONFLICT_SAME_PLACE, refs, plugin: None, why: format!("Both install into the folder {dir}; only one can be installed.") }).collect()
}
