//! Any skill, on disk, disabled or only offered (src/describe.ts): its
//! description, token figure and SKILL.md text, by row id or by ref. `own` is
//! the one description rule and `tokens_for` the one token rule. Everything
//! here reads the disk, the disabled store and the caches, except `text`,
//! which may fetch once and caches what it got.

use std::collections::{HashMap, HashSet};

use crate::changes::switch_of;
use crate::disable::{stored_skill_md, Meta};
use crate::fetch::{raw_url, tree_url, Fetcher};
use crate::fs::{self, text_of, R};
use crate::inventory::{frontmatter, similar_pairs, tokens_of};
use crate::json::{self, Json, Map, Obj};
use crate::manifest::{folder_of, offer_of, ref_of, split_ref, summary_key, Offer, SkillsSource};
use crate::path::{basename, dirname};
use crate::plan::{live, slot_key};
use crate::selection::picks_of;
use crate::skills_cli::Listed;
use crate::stack_state::{intents_json, offer_in_lock, Read};
use crate::store::{try_json, write_json, write_text};
use crate::types::{arr, object, tokens_json, Owner, Row, Scope, Similar, Tokens};
use crate::upstream::{cache_root, pinned};
use crate::{bail, join, obj, pat, words};

/// The most of a SKILL.md that is read, shown and cached.
pub const TEXT_LIMIT: usize = 256 * 1024;

/// A skill as describe finds it.
pub struct Found<'a> {
    pub name: String,
    pub r: Option<String>,
    /// Its inventory row: on disk, a broken link, or disabled.
    pub row: Option<&'a Row>,
    /// Its disabled store entry, when it is disabled.
    pub stored: Option<&'a Meta>,
    /// The skills-cli source it comes from, at its pin, with its offer when curated.
    pub source: Option<(&'a SkillsSource, Option<&'a Offer>)>,
}
impl Found<'_> {
    /// The inventory row id when it is on disk or disabled.
    pub fn id(&self) -> Option<String> { self.row.map(|r| r.id.clone()).or_else(|| self.stored.map(|m| m.id().into())) }
}

// ---------------------------------------------------------------- finding a skill

fn source_of<'a>(read: &'a Read, r: &str) -> Option<(&'a SkillsSource, Option<&'a Offer>)> {
    let (id, name) = split_ref(r);
    let s = read.sources.get(id)?.skills()?;
    Some((s, s.offer.iter().find(|o| o.name == name)))
}

/// A ref's skill, without checking that it may be picked: of two picks that
/// share a folder, the disabled entry says which one is disabled, and a row on
/// disk is this ref's only when its install record (or, unrecorded, your own
/// skill in that folder) says so.
pub fn find_ref<'a>(read: &'a Read, r: &str) -> Found<'a> {
    let name = split_ref(r).1.to_string();
    let rec = read.installed.get(r);
    let id = slot_key(rec, &name).id();
    let here = read.row(&id);
    let source = source_of(read, r);
    if let Some(e) = rec.and_then(|_| read.entry(&id)) && (e.managed() == Some(r) || (e.managed().is_none() && live(here).is_none())) {
        return Found { name, r: Some(r.into()), row: here.filter(|h| h.state == "disabled"), stored: Some(e), source };
    }
    let mine = here.filter(|h| if rec.is_some() { h.state != "disabled" && h.owner.skill_ref().is_none_or(|o| o == r) } else { h.on() && h.owner == Owner::Yours });
    Found { name, r: Some(r.into()), row: mine, stored: None, source }
}

/// A skill by row id (on disk or disabled) or by ref (offered, or in its source's cached listing at the pin).
pub fn find<'a>(read: &'a Read, id_or_ref: &str) -> R<Found<'a>> {
    if pat::disabled_id(id_or_ref) {
        let Some(row) = read.row(id_or_ref) else { bail!("no skill with id {id_or_ref} (hashstack skills lists them)") };
        let stored = if row.state == "disabled" { read.entry(&row.id) } else { None };
        let r = row.owner.skill_ref().or_else(|| stored.and_then(Meta::managed)).map(String::from)
            .or_else(|| read.installed.iter().find(|(r, rec)| slot_key(Some(rec), split_ref(r).1).id() == row.id).map(|(r, _)| r.clone()));
        let source = r.as_ref().and_then(|r| source_of(read, r));
        return Ok(Found { name: row.name.clone(), r, row: Some(row), stored, source });
    }
    let Some(hit) = offer_of(&read.sources, id_or_ref).filter(|h| pat::skill_name(h.name)) else {
        bail!("{id_or_ref} is neither a skill id nor a ref hashstack offers (ids come from hashstack skills; refs look like anthropic-skills:frontend-design)")
    };
    if hit.offer.is_none() && !read.installed.has(id_or_ref) && !read.listing(hit.source).is_some_and(|l| l.iter().any(|x| x.name == hit.name)) {
        let source = split_ref(id_or_ref).0;
        bail!("{id_or_ref} isn't offered, and isn't in {source}'s listing at its pin (`hashstack sources {source} --all` fetches it)")
    }
    Ok(find_ref(read, id_or_ref))
}

/// Where a card skill stands on disk.
pub fn card_state(read: &Read, f: &Found) -> &'static str {
    if f.stored.is_some() { return "disabled" }
    if live(f.row).is_none() { return "notInstalled" }
    if f.r.as_ref().is_some_and(|r| read.installed.has(r)) { "enabled" } else { "outsideHashstack" }
}

// ---------------------------------------------------------------- the description and token rules

fn listed(read: &Read, f: &Found) -> Option<Listed> { read.listing(f.source?.0)?.iter().find(|l| l.name == f.name).cloned() }
/// The disabled copy's SKILL.md, when the store still has it.
fn stored_text(read: &Read, f: &Found) -> Option<String> { fs::read(&stored_skill_md(&read.place.home, f.stored?)).ok() }

/// A skill's own description and where it came from: the frontmatter on disk, of its disabled copy or of its cached SKILL.md at the pin, else the cached listing at the pin.
pub fn own(read: &Read, f: &Found) -> Option<(String, &'static str)> {
    if let Some(r) = live(f.row) && !r.description.is_empty() { return Some((r.description.clone(), "disk")) }
    let of = |text: Option<String>| text.and_then(|t| frontmatter(&t).description).filter(|d| !d.is_empty());
    if let Some(d) = of(stored_text(read, f)) { return Some((d, "disabled")) }
    if let Some(d) = of(cached_text(read, f)) { return Some((d, "cache")) }
    listed(read, f).map(|l| l.description).filter(|d| !d.is_empty()).map(|d| (d, "listing"))
}

/// Exact from SKILL.md frontmatter on disk, disabled or cached; else about the size of the listing's name and description lines; else None.
pub fn tokens_for(read: &Read, f: &Found) -> Option<Tokens> {
    if let Some(r) = live(f.row) { return Some(Tokens { value: r.tokens, exact: true }) }
    if let Some(text) = stored_text(read, f).or_else(|| cached_text(read, f)) { return Some(Tokens { value: tokens_of(frontmatter(&text).block.len()), exact: true }) }
    listed(read, f).map(|l| Tokens { value: tokens_of(format!("name: {}\ndescription: {}", l.name, l.description).len()), exact: false })
}

/// Several skills' tokens together: None when any has no figure, exact only when all are.
pub fn sum_tokens(all: impl Iterator<Item = Option<Tokens>>) -> Option<Tokens> {
    let all = all.collect::<Option<Vec<_>>>()?;
    Some(Tokens { value: all.iter().map(|t| t.value).sum(), exact: all.iter().all(|t| t.exact) })
}

/// The curated summary for this skill at its source's pin; a summary keyed to another commit is never shown.
pub fn summary_of<'a>(read: &'a Read, f: &Found) -> Option<&'a String> { let s = f.source?.0; read.summaries.get(&summary_key(&s.repo, &s.pin))?.get(&f.name) }

/// The newest preset check whose commits hold this source at its pin now.
fn checked_at(read: &Read, source: &str, pin: &str) -> Option<String> {
    read.manifest.categories.values().flat_map(|c| c.presets.values()).filter_map(|p| p.check.as_ref())
        .filter(|c| c.get("commits").and_then(|c| c.get(source)).and_then(Json::as_str) == Some(pin)).filter_map(|c| c.get("date").and_then(Json::as_str).map(String::from)).max()
}

/// What the details view may offer; each action's dry run still refuses what doesn't apply.
fn actions_of(read: &Read, f: &Found) -> Vec<&'static str> {
    if f.stored.is_some() || f.row.is_some_and(|r| r.state == "disabled") { return vec!["changes-apply", "skill-remove"] }
    let Some(r) = f.row else { return if f.r.is_some() { vec!["changes-apply"] } else { vec![] } };
    if r.state == "missing" { return vec!["skill-remove"] }
    let plugin = matches!(r.owner, Owner::Plugin(_));
    let mut out = vec!["changes-apply"];
    if !plugin { out.push("skill-remove") }
    if plugin || r.update_available.is_some() || r.tracked.is_some() { out.push("skill-update") }
    // Whether `stack manage` would take this row.
    if r.tracked.is_some() && offer_in_lock(&read.place, &read.manifest, &r.dir).is_ok() { out.push("stack-manage") }
    out
}

#[derive(Default)]
pub struct SimilarIndex { items: Vec<(Similar, String)>, by_ref: HashMap<String, Vec<Similar>>, by_id: HashMap<String, Vec<Similar>> }
fn pairs(items: &[(Similar, String)]) -> Vec<(usize, usize)> {
    similar_pairs(&items.iter().map(|(s, d)| (s.name.as_str(), d.as_str())).collect::<Vec<_>>()).into_iter().map(|(a, b, _)| (a, b)).collect()
}

/// Every offered or picked skill plus every other skill on disk, judged once per read.
fn similar_index(read: &Read) -> &SimilarIndex {
    read.similar.get_or_init(|| {
        let offered = read.sources.iter().filter_map(|(id, s)| s.skills().map(|s| (id, s))).flat_map(|(id, s)| s.offer.iter().map(move |o| ref_of(id, &o.name)));
        let picked = read.manifest.categories.iter().flat_map(|(id, c)| picks_of(read.cfg.stack.choice(id), c));
        let mut seen = HashSet::new();
        let refs: Vec<String> = offered.chain(picked).filter(|r| seen.insert(r.clone())).collect();
        let mut ix = SimilarIndex::default();
        let mut covered = HashSet::new();
        for r in refs {
            let f = find_ref(read, &r);
            let id = f.id();
            if let Some(id) = &id { covered.insert(id.clone()); }
            let text = own(read, &f).map_or(String::new(), |(t, _)| t);
            ix.items.push((Similar { r: Some(r), id, name: f.name }, text));
        }
        for r in read.rows() {
            if r.at.scope != Scope::Global || covered.contains(&r.id) { continue }
            ix.items.push((Similar { r: r.owner.skill_ref().map(String::from), id: Some(r.id.clone()), name: r.name.clone() }, r.description.clone()));
        }
        for (a, b) in pairs(&ix.items) {
            for (from, to) in [(a, b), (b, a)] {
                let (from, to) = (ix.items[from].0.clone(), ix.items[to].0.clone());
                if let Some(r) = from.r { ix.by_ref.entry(r).or_default().push(to.clone()) }
                if let Some(id) = from.id { ix.by_id.entry(id).or_default().push(to) }
            }
        }
        ix
    })
}

/// Skills whose descriptions say nearly the same thing as `f`, on disk or before install.
pub fn similar_for(read: &Read, f: &Found) -> Vec<Similar> {
    if let Some(r) = f.row && r.at.scope != Scope::Global { return r.similar.clone() }
    let ix = similar_index(read);
    let id = f.id();
    if let Some(hit) = f.r.as_ref().and_then(|r| ix.by_ref.get(r)).or_else(|| id.as_ref().and_then(|id| ix.by_id.get(id))) { return hit.clone() }
    // An unpicked show-all ref not in the index: judge it against the same pool.
    let Some(r) = f.r.as_ref().filter(|r| !ix.items.iter().any(|(s, _)| s.r.as_ref() == Some(r))) else { return vec![] };
    let mut items = ix.items.clone();
    let last = items.len();
    items.push((Similar { r: Some(r.clone()), id, name: f.name.clone() }, own(read, f).map_or(String::new(), |(t, _)| t)));
    pairs(&items).into_iter().filter(|(_, b)| *b == last).map(|(a, _)| items[a].0.clone()).collect()
}

/// Everything the details view shows about a skill, from disk and the caches; never fetches.
pub fn describe(read: &Read, id_or_ref: &str) -> R<Obj> {
    let f = find(read, id_or_ref)?;
    let id = f.id();
    let state = f.row.map_or(if f.stored.is_some() { "disabled" } else { "notInstalled" }, |r| r.state);
    let toggle = switch_of(read, id.as_deref(), f.r.as_deref(), state).0;
    let (text, from) = own(read, &f).unzip();
    let credit = |of: fn(&Offer) -> &Option<String>, s: fn(&SkillsSource) -> &String| f.source.map(|(src, o)| o.and_then(|o| of(o).as_ref()).unwrap_or(s(src)));
    let tested = f.source.zip(f.r.as_ref()).map(|((s, _), r)| obj! { "repo" => &s.repo, "commit" => &s.pin, "checked" => checked_at(read, split_ref(r).0, &s.pin) });
    let readers = f.row.map_or(&[][..], |r| &r.readers);
    let actions: Vec<&str> = actions_of(read, &f).into_iter().filter(|a| *a != "changes-apply" || !toggle.is_empty()).collect();
    Ok(obj! {
        "name" => &f.name, "ref" => f.r.clone(), "id" => id, "state" => state, "own" => text, "ownFrom" => from,
        "summary" => summary_of(read, &f).cloned(), "tokens" => tokens_json(tokens_for(read, &f)),
        "licence" => credit(|o| &o.licence, |s| &s.licence), "credit" => credit(|o| &o.credit, |s| &s.credit), "testedVersion" => tested,
        "readers" => arr(readers, |(agent, c)| obj! { "agent" => *agent, "confidence" => *c, "label" => words::agent(agent) }.into()),
        "similar" => arr(&similar_for(read, &f), Similar::json), "actions" => actions, "toggle" => intents_json(&toggle),
    })
}

// ---------------------------------------------------------------- the text

/// `skill-md/<owner>__<repo>@<sha>/<name>.md`, the name percent-encoded (`::` can't be in a Windows file name).
fn text_path(home: &str, s: &SkillsSource, name: &str) -> R<String> { Ok(join!(cache_root(home), "skill-md", pinned(&s.repo, &s.pin)?, format!("{}.md", name.replace(':', "%3A")))) }

fn cached_text(read: &Read, f: &Found) -> Option<String> {
    if !pat::skill_name(&f.name) { return None }
    fs::read(&text_path(&read.place.home, f.source?.0, &f.name).ok()?).ok()
}

/// A SKILL.md as plain text. `bytes` is the whole file's size; past TEXT_LIMIT the text is cut and `truncated` set.
pub struct SkillText { pub name: String, pub text: String, pub from: &'static str, pub bytes: usize, pub truncated: bool }
impl SkillText { pub fn json(&self) -> Json { obj! { "name" => &self.name, "text" => &self.text, "from" => self.from, "bytes" => self.bytes, "truncated" => self.truncated }.into() } }
/// The text, or why there is none: one fixed sentence per cause, never an error's own words.
pub type Text = Result<SkillText, String>;

/// `buf` cut at TEXT_LIMIT bytes, without leaving half a character.
fn cut(mut buf: Vec<u8>, bytes: usize, name: &str, from: &'static str) -> SkillText {
    let truncated = bytes > TEXT_LIMIT;
    if truncated { buf.truncate(TEXT_LIMIT) }
    let text = text_of(buf);
    let text = if truncated { text.strip_suffix('\u{fffd}').map_or(text.clone(), String::from) } else { text };
    SkillText { name: name.into(), text, from, bytes, truncated }
}
/// A SKILL.md file, read up to TEXT_LIMIT bytes.
fn read_file(path: &str, name: &str, from: &'static str) -> R<SkillText> { let (buf, bytes) = fs::read_head(path, TEXT_LIMIT + 1)?; Ok(cut(buf, bytes, name, from)) }

fn not_found(repo: &str) -> String { format!("Couldn't find its SKILL.md in {repo} at the tested version.") }

/// One fetch; a failure to connect, or an answer that isn't 200, is a fixed sentence.
fn get(fetch: &Fetcher, url: &str, repo: &str) -> Result<String, String> {
    let Some(res) = fetch.get(url) else { return Err(format!("Couldn't reach GitHub to read its SKILL.md from {repo} at the tested version.")) };
    if res.status == 200 { Ok(res.text) } else { Err(format!("GitHub answered {} for its SKILL.md in {repo} at the tested version.", res.status)) }
}

/// The tree's SKILL.md paths → blob sha, fetched once per repo@commit and cached.
fn tree_of(home: &str, s: &SkillsSource, fetch: &Fetcher) -> R<Result<Map<String>, String>> {
    let path = join!(cache_root(home), "trees", format!("{}.json", pinned(&s.repo, &s.pin)?));
    let strings = |o: &Obj| o.iter().filter_map(|(k, v)| v.as_str().map(|v| (k.clone(), v.to_string()))).collect();
    if let Some(Json::Obj(o)) = try_json(&path) { return Ok(Ok(strings(&o))) } // unreadable: fetched again
    let got = match get(fetch, &tree_url(&s.repo, &s.pin), &s.repo) { Ok(t) => t, Err(why) => return Ok(Err(why)) };
    let Some(tree) = json::parse(&got) else { return Ok(Err(not_found(&s.repo))) };
    if tree.get("truncated").is_some_and(|t| !matches!(t, Json::Bool(false) | Json::Null)) { return Ok(Err(format!("GitHub's list of {}'s files at the tested version was cut short, so its SKILL.md can't be found.", s.repo))) }
    let Some(list) = tree.get("tree").and_then(Json::as_arr) else { return Ok(Err(not_found(&s.repo))) };
    let paths: Map<String> = list.iter().filter_map(Json::as_obj).filter(|e| e.str("type") == Some("blob")).filter_map(|e| e.str("path").zip(e.str("sha"))).filter(|(p, _)| pat::skill_path(p)).map(|(p, sha)| (p.into(), sha.into())).collect();
    write_json(&path, object(&paths))?;
    Ok(Ok(paths))
}

/// A non-curated skill's SKILL.md at the pin: the tree's SKILL.md files in a
/// folder named like the skill, each kept when its frontmatter names the
/// skill. Copies with one blob sha are one text; copies that differ are
/// unavailable, since which one installs is the skills CLI's call.
fn find_in_tree(home: &str, s: &SkillsSource, name: &str, fetch: &Fetcher) -> R<Result<String, String>> {
    let paths = match tree_of(home, s, fetch)? { Ok(p) => p, Err(why) => return Ok(Err(why)) };
    let folders = [folder_of(name), folder_of(name.rsplit("::").next().unwrap_or(name))];
    let mut seen = HashSet::new();
    let mut matches = Vec::new();
    for (p, _) in paths.iter().filter(|(p, _)| folders.contains(&folder_of(&basename(&dirname(p))))).filter(|(_, sha)| seen.insert((*sha).clone())) {
        match get(fetch, &raw_url(&s.repo, &s.pin, p), &s.repo) { Err(why) => return Ok(Err(why)), Ok(t) => if frontmatter(&t).name.as_deref() == Some(name) { matches.push(t) } }
    }
    if matches.len() > 1 { return Ok(Err(format!("{} has {} different SKILL.md files for this skill at the tested version; which one installs is the skills CLI's call, so it can be read once installed.", s.repo, matches.len()))) }
    Ok(matches.pop().ok_or_else(|| not_found(&s.repo)))
}

/// A skill's SKILL.md as plain text: from disk, from the disabled store, from
/// the cache, or fetched at the pin and cached. A text over TEXT_LIMIT is
/// served cut and not cached.
pub fn text(read: &Read, id_or_ref: &str, fetch: &Fetcher) -> R<Text> {
    let f = find(read, id_or_ref)?;
    let home = &read.place.home;
    if f.row.is_some_and(|r| r.state == "missing") { return Ok(Err("Its link is broken, so there is no SKILL.md to read.".into())) }
    if let Some(r) = live(f.row) { return read_file(&join!(r.at.path, "SKILL.md"), &f.name, "disk").map(Ok) }
    if let Some(m) = f.stored { return Ok(read_file(&stored_skill_md(home, m), &f.name, "disabled").map_err(|_| "Its disabled copy is missing from hashstack's store.".into())) }
    let Some((s, offer)) = f.source.filter(|_| pat::skill_name(&f.name)) else { return Ok(Err("It doesn't come from a source hashstack can read at a tested version.".into())) };
    if let Some(have) = cached_text(read, &f) { let n = have.len(); return Ok(Ok(cut(have.into_bytes(), n, &f.name, "cache"))) }
    let got = match offer { Some(o) => get(fetch, &raw_url(&s.repo, &s.pin, &o.path), &s.repo), None => find_in_tree(home, s, &f.name, fetch)? };
    let got = match got { Ok(t) => t, Err(why) => return Ok(Err(why)) };
    if got.len() <= TEXT_LIMIT { write_text(&text_path(home, s, &f.name)?, &got)? }
    let n = got.len();
    Ok(Ok(cut(got.into_bytes(), n, &f.name, "fetched")))
}
