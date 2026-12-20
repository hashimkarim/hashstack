//! The shapes more than one module passes around (src/contract.ts), each
//! printed with its keys in the order the TypeScript command line gives them.

use crate::js;
use crate::json::{quote, Json, Map, Obj};
use crate::obj;

#[derive(Clone, Debug, PartialEq)]
pub enum Scope { Global, Project(String) }
impl Scope {
    pub fn json(&self) -> Json { match self { Scope::Global => "global".into(), Scope::Project(p) => obj! { "project" => p }.into() } }
    pub fn of(v: Option<&Json>) -> Scope { v.and_then(|v| v.get("project")).and_then(Json::as_str).map_or(Scope::Global, |p| Scope::Project(p.into())) }
    /// The folder its skill roots sit in.
    pub fn base<'a>(&'a self, home: &'a str) -> &'a str { match self { Scope::Global => home, Scope::Project(p) => p } }
}

/// What disabling moves: `{root, name}`, `{project, root, name}` or `{plugin, skill}`, kept as written.
#[derive(Clone, Debug, PartialEq)]
pub struct Key(pub Obj);
impl Key {
    pub fn folder(scope: &Scope, root: &str, name: &str) -> Key {
        Key(match scope { Scope::Global => obj! { "root" => root, "name" => name }, Scope::Project(p) => obj! { "project" => p, "root" => root, "name" => name } })
    }
    pub fn plugin_skill(plugin: &str, skill: &str) -> Key { Key(obj! { "plugin" => plugin, "skill" => skill }) }
    pub fn plugin(&self) -> Option<&str> { self.0.get("plugin").map(|p| p.as_str().unwrap_or("")) }
    /// The skill's folder name, in either kind.
    pub fn name(&self) -> &str { self.0.str(if self.plugin().is_some() { "skill" } else { "name" }).unwrap_or("") }
    pub fn root(&self) -> &str { self.0.str("root").unwrap_or("") }
    pub fn scope(&self) -> Scope { self.0.str("project").map_or(Scope::Global, |p| Scope::Project(p.into())) }
    pub fn json(&self) -> Json { (&self.0).into() }
    /// A skill's stable id, and its disabled id: holds no home path, so it is the same across temp HOMEs.
    pub fn id(&self) -> String {
        let mut keys: Vec<String> = self.0.keys().cloned().collect();
        js::sort(&mut keys);
        js::sha256(only(&self.json(), &keys).as_bytes())[..12].into()
    }
}
/// `JSON.stringify(v, keys)`: only these keys, in this order.
fn only(v: &Json, keys: &[String]) -> String {
    match v {
        Json::Obj(o) => format!("{{{}}}", keys.iter().filter_map(|k| o.get(k).map(|x| format!("{}:{}", quote(k), only(x, keys)))).collect::<Vec<_>>().join(",")),
        Json::Arr(a) => format!("[{}]", a.iter().map(|x| only(x, keys)).collect::<Vec<_>>().join(",")),
        v => v.compact(),
    }
}

/// A category's choice as config or a profile holds it: `"off"`, `{preset}`,
/// `{ownMix}`, or a profile's `{preset, picks}`.
#[derive(Clone, Debug, PartialEq)]
pub struct Choice(pub Json);
pub enum Chosen<'a> { Off, Preset(&'a str), OwnMix(Vec<String>) }
impl Choice {
    pub fn off() -> Choice { Choice("off".into()) }
    pub fn preset(id: &str) -> Choice { Choice(obj! { "preset" => id }.into()) }
    pub fn own_mix(refs: Vec<String>) -> Choice { Choice(obj! { "ownMix" => refs }.into()) }
    pub fn view(&self) -> Chosen<'_> {
        if let Some(p) = self.0.get("preset").and_then(Json::as_str) { return Chosen::Preset(p) }
        self.0.get("ownMix").and_then(Json::strs).map_or(Chosen::Off, Chosen::OwnMix)
    }
    pub fn is_off(&self) -> bool { matches!(self.view(), Chosen::Off) }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Mode { Off, OwnMix, Preset(String) }
impl Mode { pub fn json(&self) -> Json { match self { Mode::Off => "off".into(), Mode::OwnMix => "ownMix".into(), Mode::Preset(p) => obj! { "preset" => p }.into() } } }

/// Two picks that collide. `kind`: "conflict", "plugin" or "samePlace".
#[derive(Clone, Debug)]
pub struct Warning { pub kind: &'static str, pub label: &'static str, pub refs: Vec<String>, pub plugin: Option<String>, pub why: String }
impl Warning { pub fn json(&self) -> Json { obj! { "kind" => self.kind, "label" => self.label, "refs" => &self.refs }.maybe("plugin", self.plugin.as_ref()).with("why", &self.why).into() } }

#[derive(Clone, Debug, PartialEq)]
pub enum Owner { Category { category: String, r: String }, Connector(String), Plugin(String), NotChosen(String), Yours }
impl Owner {
    pub fn kind(&self) -> &'static str { match self { Owner::Category { .. } => "category", Owner::Connector(_) => "connector", Owner::Plugin(_) => "plugin", Owner::NotChosen(_) => "notChosen", Owner::Yours => "yours" } }
    pub fn skill_ref(&self) -> Option<&str> { match self { Owner::Category { r, .. } | Owner::NotChosen(r) => Some(r), _ => None } }
    pub fn json(&self) -> Json {
        let o = obj! { "kind" => self.kind() };
        match self {
            Owner::Category { category, r } => o.with("category", category).with("ref", r),
            Owner::Connector(c) => o.with("connector", c),
            Owner::Plugin(p) => o.with("plugin", p),
            Owner::NotChosen(r) => o.with("ref", r),
            Owner::Yours => o,
        }.into()
    }
}

#[derive(Clone, Debug)]
pub struct Where { pub scope: Scope, pub root: &'static str, pub path: String, pub link: Option<String> }
#[derive(Clone, Debug, PartialEq)]
pub struct Similar { pub r: Option<String>, pub id: Option<String>, pub name: String }
impl Similar { pub fn json(&self) -> Json { obj! { "ref" => self.r.clone(), "id" => self.id.clone(), "name" => &self.name }.into() } }

/// One skill any agent can see, as the inventory scan finds it. `state`: "enabled", "disabled", "reenabled" or "missing".
#[derive(Clone, Debug)]
pub struct Row {
    pub id: String, pub name: String, pub dir: String, pub description: String,
    pub bytes: usize, pub tokens: usize,
    pub at: Where, pub owner: Owner,
    /// Each agent that reads it, and how sure that is.
    pub readers: Vec<(&'static str, &'static str)>,
    pub state: &'static str,
    pub installed_twice: Vec<String>,
    pub similar: Vec<Similar>,
    /// `{have, pin}`: the recorded commit isn't its source's pin now.
    pub update_available: Option<(String, String)>,
    /// Your own skill whose skills-lockfile entry names this source.
    pub tracked: Option<String>,
}
impl Row {
    pub fn on(&self) -> bool { self.state == "enabled" || self.state == "reenabled" }
    /// The key that disables this row.
    pub fn key(&self) -> Key { key_at(&self.at, &self.owner, &self.dir) }
    pub fn update_json(&self) -> Option<Json> { self.update_available.as_ref().map(|(have, pin)| obj! { "have" => have, "pin" => pin }.into()) }
}
pub fn key_at(at: &Where, owner: &Owner, dir: &str) -> Key {
    if at.root == crate::readers::PLUGIN_ROOT { return Key::plugin_skill(if let Owner::Plugin(p) = owner { p } else { "" }, dir) }
    Key::folder(&at.scope, at.root, dir)
}
pub fn readers_json(readers: &[(&str, &str)]) -> Json { Json::Arr(readers.iter().map(|(agent, c)| obj! { "agent" => *agent, "confidence" => *c }.into()).collect()) }

/// A token figure: exact, or an estimate.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Tokens { pub value: usize, pub exact: bool }
pub fn tokens_json(t: Option<Tokens>) -> Json { t.map(|t| obj! { "value" => t.value, "exact" => t.exact }).into() }

pub fn arr<T>(list: &[T], f: impl Fn(&T) -> Json) -> Json { Json::Arr(list.iter().map(f).collect()) }
/// A map of plain values as an object.
pub fn object<V: Clone + Into<Json>>(m: &Map<V>) -> Json { m.iter().map(|(k, v)| (k.clone(), v.clone().into())).collect::<Obj>().into() }
