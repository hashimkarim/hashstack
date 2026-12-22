//! Device sync's model, as src/sync-model.ts (specs/device-sync/slices/02-sync-model.md):
//! what an item, a version, a clash, a follow and a grant are. Pure, with no
//! I/O, and held to the same vectors (tests/fixtures/sync/vectors.json).

// Only `items_of` has a caller yet. Slices 03 (grants), 04 (copies) and 06
// (`allowed`) bring the rest theirs; drop this when 06 lands.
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

/// How many edits each computer (by its random ID) has made to an item. No
/// computer hands out numbers, so two computers can compare what they hold
/// with or without the hub (D9). A computer with no entry has made none.
pub type Version = Map<u64>;
/// A copy of an item, on the hub or on any computer.
#[derive(Clone)]
pub struct Copy { pub version: Version, pub hash: String }

fn count(v: &Version, device: &str) -> u64 { v.get(device).copied().unwrap_or(0) }
fn covers(a: &Version, b: &Version) -> bool { b.iter().all(|(d, n)| count(a, d) >= *n) }
fn join(a: &Version, b: &Version) -> Version {
    let mut out = a.clone();
    for (d, n) in b.iter() { out.set(d.clone(), count(a, d).max(*n)) }
    out
}
fn bump(v: &Version, device: &str) -> Version {
    let mut out = v.clone();
    out.set(device.to_string(), count(v, device) + 1);
    out
}

pub enum Meeting {
    /// The other copy was made from this one: take it.
    Take(Copy),
    /// This copy already includes the other one.
    Keep(Copy),
    /// Both hold the same body: no clash, and the edits of both count as seen.
    Same(Copy),
    /// Each has an edit the other hasn't seen: both are kept, and a person picks one (D5).
    Clash { mine: Copy, theirs: Copy },
}

/// What happens when a computer (or the hub) holding `mine` is shown `theirs`.
pub fn meet(mine: Option<&Copy>, theirs: &Copy) -> Meeting {
    let Some(mine) = mine else { return Meeting::Take(theirs.clone()) };
    if mine.hash == theirs.hash { return Meeting::Same(Copy { version: join(&mine.version, &theirs.version), hash: mine.hash.clone() }) }
    match (covers(&theirs.version, &mine.version), covers(&mine.version, &theirs.version)) {
        (true, false) => Meeting::Take(theirs.clone()),
        (false, true) => Meeting::Keep(mine.clone()),
        // Equal versions with different bodies can't come from honest counting, so a person looks at them too.
        _ => Meeting::Clash { mine: mine.clone(), theirs: theirs.clone() },
    }
}

/// The copy that ends a clash: the picked body, as an edit by `device` made after both.
pub fn pick(a: &Copy, b: &Copy, hash: &str, device: &str) -> Copy { Copy { version: bump(&join(&a.version, &b.version), device), hash: hash.into() } }

/// Which ways a computer follows an item. Following nothing is the default (no entry).
pub struct Follow { pub receive: bool, pub send: bool }
/// A computer's record of an item: the version it last recorded, that version's hash, and the hash it holds now.
pub struct Local { pub version: Version, pub recorded: String, pub hash: String }

/// The copy a computer holds: one edit after its record if the item changed since. Record it before sending it.
pub fn copy_of(l: &Local, device: &str) -> Copy {
    Copy { version: if l.hash == l.recorded { l.version.clone() } else { bump(&l.version, device) }, hash: l.hash.clone() }
}

/// A change waiting for a yes. `clash`: this computer changed the item too.
pub struct Change { pub id: String, pub copy: Copy, pub clash: bool }

/// What `device` would receive from another computer's copies: items it follows with `receive` that it hasn't got.
pub fn pending(device: &str, followed: &Map<Follow>, theirs: &Map<Copy>, local: &Map<Local>) -> Vec<Change> {
    let mut ids: Vec<String> = followed.keys().cloned().collect();
    js::sort(&mut ids);
    ids.into_iter().filter_map(|id| {
        let t = theirs.get(&id)?;
        if !followed.get(&id)?.receive { return None }
        let clash = match meet(local.get(&id).map(|l| copy_of(l, device)).as_ref(), t) {
            Meeting::Take(_) => false,
            Meeting::Clash { .. } => true,
            Meeting::Keep(_) | Meeting::Same(_) => return None,
        };
        Some(Change { id, copy: t.clone(), clash })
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

/// What is granted, at pairing or when more is asked for later: what was asked, cut down to what the approver allows (D12).
pub fn grant_of(asked: &[String], limit: &[String]) -> Result<Vec<String>, String> {
    let (a, c) = (checked(asked)?, checked(limit)?);
    Ok(SCOPES.iter().filter(|s| a.iter().any(|x| x == *s) && c.iter().any(|x| x == *s)).map(|s| s.to_string()).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::json::Obj;

    fn vectors() -> Json { crate::json::parse(include_str!("../../../tests/fixtures/sync/vectors.json")).expect("the vectors are JSON") }
    fn cases(k: &str) -> Vec<Json> { vectors().get(k).and_then(Json::as_arr).expect("a list of cases").to_vec() }
    fn text(j: &Json, k: &str) -> String { j.get(k).and_then(Json::as_str).expect("a string").into() }
    fn strs(j: &Json, k: &str) -> Vec<String> { j.get(k).and_then(Json::strs).expect("strings") }
    fn map<V>(j: &Json, k: &str, f: impl Fn(&Json) -> V) -> Map<V> {
        let mut m = Map::new();
        for (id, v) in j.get(k).and_then(Json::as_obj).expect("an object").iter() { m.set(id.clone(), f(v)) }
        m
    }
    fn version(j: &Json) -> Version { map(j, "version", |n| n.as_num().expect("a number") as u64) }
    fn copy(j: &Json) -> Copy { Copy { version: version(j), hash: text(j, "hash") } }
    fn local(j: &Json) -> Local { Local { version: version(j), recorded: text(j, "recorded"), hash: text(j, "hash") } }
    fn json(c: Copy) -> Json {
        let mut v = Obj::new();
        for (d, n) in c.version.iter() { v.set(d.clone(), Json::Num(*n as f64)) }
        Json::Obj(obj! { "version" => Json::Obj(v), "hash" => c.hash })
    }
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
    fn meetings_match_the_vectors() {
        for c in cases("meet") {
            let mine = c.get("mine").map(copy);
            let out: Obj = match meet(mine.as_ref(), &copy(c.get("theirs").unwrap())) {
                Meeting::Take(k) => obj! { "result" => "take", "copy" => json(k) },
                Meeting::Keep(k) => obj! { "result" => "keep", "copy" => json(k) },
                Meeting::Same(k) => obj! { "result" => "same", "copy" => json(k) },
                Meeting::Clash { mine, theirs } => obj! { "result" => "clash", "mine" => json(mine), "theirs" => json(theirs) },
            };
            same(&Json::Obj(out), c.get("out").unwrap(), &text(&c, "name"));
        }
    }
    #[test]
    fn copies_and_picks_match_the_vectors() {
        for c in cases("copyOf") { same(&json(copy_of(&local(c.get("local").unwrap()), &text(&c, "device"))), c.get("out").unwrap(), &text(&c, "name")) }
        for c in cases("pick") { same(&json(pick(&copy(c.get("a").unwrap()), &copy(c.get("b").unwrap()), &text(&c, "hash"), &text(&c, "device"))), c.get("out").unwrap(), &text(&c, "name")) }
    }
    #[test]
    fn pending_matches_the_vectors() {
        for c in cases("pending") {
            let followed = map(&c, "followed", |v| Follow { receive: v.get("receive") == Some(&Json::Bool(true)), send: v.get("send") == Some(&Json::Bool(true)) });
            let got: Vec<Json> = pending(&text(&c, "device"), &followed, &map(&c, "theirs", copy), &map(&c, "local", local)).into_iter().map(|ch| Json::Obj(obj! { "id" => ch.id, "copy" => json(ch.copy), "kind" => if ch.clash { "clash" } else { "update" } })).collect();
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
