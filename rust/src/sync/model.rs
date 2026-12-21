//! Device sync's model, as src/sync-model.ts (specs/device-sync/slices/02-sync-model.md):
//! what an item, a version, a clash, a follow and a grant are. Pure, with no
//! I/O, and held to the same vectors (tests/fixtures/sync/vectors.json).

// Only `items_of` has a caller yet. Slices 03 (edit), 04 (pending) and 06
// (grants) bring the rest theirs; drop this when 06 lands.
#![allow(dead_code)]

use crate::js;
use crate::json::{Json, Map};
use crate::obj;
use crate::store::canonical;

/// `stack`, `rules`, `profile:<name>` or `deploy:<name>`, with its body as canonical JSON and that text's sha256.
pub struct Item { pub id: String, pub canonical: String, pub hash: String }

fn item(id: String, body: &Json) -> Item {
    let text = canonical(body);
    Item { id, hash: js::sha256(text.as_bytes()), canonical: text }
}

/// Stack choices with `connected` and `disabled` sorted: they are sets, so the order they were saved in doesn't change the hash.
fn stack_body(stack: &Json) -> Json {
    let Some(o) = stack.as_obj() else { return stack.clone() };
    let mut s = o.clone();
    for k in ["connected", "disabled"] {
        if let Some(Json::Arr(l)) = s.get(k) {
            let mut l = l.clone();
            l.sort_by(|a, b| js::order(a.as_str().unwrap_or(""), b.as_str().unwrap_or("")));
            s.set(k, Json::Arr(l));
        }
    }
    Json::Obj(s)
}

/// Every item a computer holds (`HomeState` in model.ts: only the fields that sync, D8), sorted by id.
pub fn items_of(state: &Json) -> Vec<Item> {
    let entries = |k: &str| state.get(k).and_then(Json::as_obj).map(|o| o.iter().map(|(n, v)| (n.clone(), v.clone())).collect::<Vec<_>>()).unwrap_or_default();
    let mut items = vec![item("stack".into(), &stack_body(state.get("stack").unwrap_or(&Json::Null))), item("rules".into(), state.get("rules").unwrap_or(&Json::Null))];
    for (name, p) in entries("profiles") {
        let body = obj! { "rules" => p.get("rules").cloned().unwrap_or(Json::Null), "stack" => stack_body(p.get("stack").unwrap_or(&Json::Null)) };
        items.push(item(format!("profile:{name}"), &Json::Obj(body)));
    }
    for (name, t) in entries("deploy") { items.push(item(format!("deploy:{name}"), &t)) }
    items.sort_by(|a, b| js::order(&a.id, &b.id));
    items
}

/// The hub's copy of an item: its version counts accepted edits, from 1.
#[derive(Clone, Debug, PartialEq)]
pub struct HubItem { pub version: u64, pub hash: String }

#[derive(Debug, PartialEq)]
pub enum EditResult {
    Accepted { version: u64 },
    /// The hub already holds this body: nothing to record, and no clash.
    Same { version: u64 },
    /// The hub moved on since `base`: both are kept, and a person picks one (D5).
    Clash { theirs: HubItem, base: u64, hash: String },
}

/// An edit to item `id` whose body hashes to `hash`, made from the hub's version `base` (0: never synced).
pub fn edit(id: &str, hash: &str, base: u64, hub: &Map<HubItem>) -> EditResult {
    let Some(cur) = hub.get(id) else { return EditResult::Accepted { version: 1 } };
    if cur.hash == hash { return EditResult::Same { version: cur.version } }
    if cur.version == base { return EditResult::Accepted { version: base + 1 } }
    EditResult::Clash { theirs: cur.clone(), base, hash: hash.into() }
}

/// Which ways a computer follows an item. Following nothing is the default (no entry).
pub struct Follow { pub receive: bool, pub send: bool }
/// A computer's record of an item: the hub version and hash it last synced, and the hash it holds now.
pub struct Local { pub version: u64, pub synced: String, pub hash: String }

/// A change waiting for a yes. `clash`: this computer changed the item too since it last synced.
#[derive(Debug, PartialEq)]
pub struct Change { pub id: String, pub from: u64, pub to: u64, pub hash: String, pub clash: bool }

/// What a computer would receive: items it follows with `receive`, where the hub is newer and holds another body.
pub fn pending(followed: &Map<Follow>, hub: &Map<HubItem>, local: &Map<Local>) -> Vec<Change> {
    let mut ids: Vec<String> = followed.keys().cloned().collect();
    js::sort(&mut ids);
    ids.into_iter().filter_map(|id| {
        let (h, l) = (hub.get(&id)?, local.get(&id));
        let from = l.map_or(0, |l| l.version);
        if !followed.get(&id)?.receive || h.version <= from || l.is_some_and(|l| l.hash == h.hash) { return None }
        Some(Change { from, to: h.version, hash: h.hash.clone(), clash: l.is_some_and(|l| l.hash != l.synced), id })
    }).collect()
}

/// What a computer may do (D11). `manage`: change what others follow and send them changes.
pub const SCOPES: [&str; 3] = ["receive", "send", "manage"];

fn checked<'a>(list: &'a [String]) -> Result<&'a [String], String> {
    match list.iter().find(|s| !SCOPES.contains(&s.as_str())) {
        Some(s) => Err(format!("not a scope: {} (scopes: {})", crate::json::quote(s), SCOPES.join(", "))),
        None => Ok(list),
    }
}

/// Whether a grant allows an action; each action needs the scope of its name.
pub fn allowed(grant: &[String], action: &str) -> Result<bool, String> { Ok(checked(grant)?.iter().any(|s| s == action)) }

/// The grant a join gets: what it asked for, cut down to what its code allows. Scopes only shrink.
pub fn grant_of(asked: &[String], code_limit: &[String]) -> Result<Vec<String>, String> {
    let (a, c) = (checked(asked)?, checked(code_limit)?);
    Ok(SCOPES.iter().filter(|s| a.iter().any(|x| x == *s) && c.iter().any(|x| x == *s)).map(|s| s.to_string()).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::json::Obj;

    fn vectors() -> Json { crate::json::parse(include_str!("../../../tests/fixtures/sync/vectors.json")).expect("the vectors are JSON") }
    fn cases(k: &str) -> Vec<Json> { vectors().get(k).and_then(Json::as_arr).expect("a list of cases").to_vec() }
    fn num(j: &Json, k: &str) -> u64 { j.get(k).and_then(Json::as_num).expect("a number") as u64 }
    fn text(j: &Json, k: &str) -> String { j.get(k).and_then(Json::as_str).expect("a string").into() }
    fn strs(j: &Json, k: &str) -> Vec<String> { j.get(k).and_then(Json::strs).expect("strings") }
    fn map<V>(j: &Json, k: &str, f: impl Fn(&Json) -> V) -> Map<V> {
        let mut m = Map::new();
        for (id, v) in j.get(k).and_then(Json::as_obj).expect("an object").iter() { m.set(id.clone(), f(v)) }
        m
    }
    fn hub(j: &Json) -> Map<HubItem> { map(j, "hub", |v| HubItem { version: num(v, "version"), hash: text(v, "hash") }) }
    /// Compared as canonical text, so key order doesn't matter.
    fn same(a: &Json, b: &Json, name: &str) { assert_eq!(canonical(a), canonical(b), "{name}") }

    #[test]
    fn items_match_the_vectors() {
        for c in cases("itemsOf") {
            let got: Vec<Json> = items_of(c.get("state").unwrap()).into_iter().map(|i| Json::Obj(obj! { "id" => i.id, "canonical" => i.canonical, "hash" => i.hash })).collect();
            same(&Json::Arr(got), c.get("items").unwrap(), &text(&c, "name"));
        }
    }
    #[test]
    fn edits_match_the_vectors() {
        for c in cases("edit") {
            let out: Obj = match edit(&text(&c, "id"), &text(&c, "hash"), num(&c, "base"), &hub(&c)) {
                EditResult::Accepted { version } => obj! { "result" => "accepted", "version" => version as f64 },
                EditResult::Same { version } => obj! { "result" => "same", "version" => version as f64 },
                EditResult::Clash { theirs, base, hash } => obj! { "result" => "clash", "theirs" => Json::Obj(obj! { "version" => theirs.version as f64, "hash" => theirs.hash }), "mine" => Json::Obj(obj! { "base" => base as f64, "hash" => hash }) },
            };
            same(&Json::Obj(out), c.get("out").unwrap(), &text(&c, "name"));
        }
    }
    #[test]
    fn pending_matches_the_vectors() {
        for c in cases("pending") {
            let followed = map(&c, "followed", |v| Follow { receive: v.get("receive") == Some(&Json::Bool(true)), send: v.get("send") == Some(&Json::Bool(true)) });
            let local = map(&c, "local", |v| Local { version: num(v, "version"), synced: text(v, "synced"), hash: text(v, "hash") });
            let got: Vec<Json> = pending(&followed, &hub(&c), &local).into_iter().map(|ch| Json::Obj(obj! { "id" => ch.id, "from" => ch.from as f64, "to" => ch.to as f64, "hash" => ch.hash, "kind" => if ch.clash { "clash" } else { "update" } })).collect();
            same(&Json::Arr(got), c.get("out").unwrap(), &text(&c, "name"));
        }
    }
    #[test]
    fn grants_match_the_vectors() {
        for c in cases("allowed") { assert_eq!(allowed(&strs(&c, "grant"), &text(&c, "action")), Ok(c.get("out") == Some(&Json::Bool(true))), "{}", text(&c, "name")) }
        for c in cases("grantOf") {
            let got = grant_of(&strs(&c, "asked"), &strs(&c, "limit"));
            match c.get("error").and_then(Json::as_str) { Some(e) => assert_eq!(got, Err(e.into())), None => assert_eq!(got, Ok(strs(&c, "out"))) }
        }
    }
}
