//! Custom folders laid out as an agent's own config folder (src/folder-agent.ts;
//! specs/folders, "An agent's own layout"): skills/ and the agent's rule file
//! straight in it, beside whatever else is there. hashstack.json lists the
//! files hashstack wrote; anything not as listed is someone's own, and is
//! backed up before it is replaced.

use std::collections::HashSet;

use crate::agents::{rule_file, AGENTS};
use crate::folders::*;
use crate::fs::{self, R};
use crate::js::{self, sha256};
use crate::json::{Json, Obj};
use crate::path::basename;
use crate::run::Env;
use crate::store::{canonical, config_dir, parse_json, stamp_id, write_json};
use crate::types::arr;
use crate::{bail, join, obj, pat};

const STAGING: &str = ".hashstack-";
fn rule_name(agent: &str) -> String { rule_file(agent).map_or(String::new(), basename) }
pub fn folder_backups(home: &str) -> String { join!(config_dir(home), "backups", "folders") }

/// The part of the folder a listed file belongs to: `skills/<folder>` or the rule file. None for any path hashstack never writes.
fn piece_of(path: &str, agent: &str) -> Option<String> {
    if path == rule_name(agent) { return Some(path.into()) }
    let parts: Vec<&str> = path.split('/').collect();
    let plain = !path.contains(['\\', '\0']) && parts.len() > 2 && parts[0] == "skills" && !parts.iter().any(|x| ["", ".", ".."].contains(x));
    plain.then(|| format!("skills/{}", parts[1]))
}

struct Record { json: Obj, files: Vec<Json>, was: Option<Vec<Json>>, backups: Vec<String> }
impl Record {
    fn all(&self) -> impl Iterator<Item = &Json> { self.files.iter().chain(self.was.iter().flatten()) }
    fn pieces(&self, agent: &str) -> Vec<String> { pieces_in(self.all().map(|f| text(f, "path")), agent) }
}
fn text<'a>(f: &'a Json, k: &str) -> &'a str { f.get(k).and_then(Json::as_str).unwrap_or("") }
fn pieces_in<'a>(paths: impl Iterator<Item = &'a str>, agent: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for p in paths.filter_map(|p| piece_of(p, agent)) { if !out.contains(&p) { out.push(p) } }
    out
}

/// hashstack.json of an agent's folder, or None when there is none. Anything else is refused: what it lists is what gets removed.
fn read_record(path: &str, agent: &str) -> R<Option<Record>> {
    let p = join!(path, POINTER);
    if !fs::lexists(&p) { return Ok(None) }
    let j = if fs::lstat(&p)?.is_file() { parse_json(&fs::read(&p)?, &p)? } else { Json::Null };
    if text(&j, "madeBy") != "hashstack" { bail!("{p} isn't hashstack's, so this folder is left alone") }
    if j.get("layout").is_none() || rule_agent(text(&j, "agent")).is_some_and(|a| a != agent) { bail!("{path} {OTHER_LAYOUT}") }
    let files = |k: &str| -> Option<Vec<Json>> {
        let l = j.get(k)?.as_arr()?;
        l.iter().all(|f| f.get("sha256").and_then(Json::as_str).is_some() && f.get("path").and_then(Json::as_str).is_some_and(|p| piece_of(p, agent).is_some())).then(|| l.to_vec())
    };
    let read = || -> Option<Record> {
        let ours = j.get("formatVersion")?.is(FORMAT as f64) && text(&j, "layout") == "agent" && text(&j, "agent") == agent && j.get("rules")?.as_arr()?.iter().all(|r| r.as_obj().is_some());
        let backups = j.get("backups")?.strs().filter(|l| l.iter().all(|b| pat::backup_id(b)))?;
        let was = match j.get("was") { None => None, Some(_) => Some(files("was")?) };
        ours.then_some(Record { json: j.as_obj()?.clone(), files: files("files")?, was, backups })
    };
    match read() { Some(r) => Ok(Some(r)), None => bail!("{p}: not in a format this hashstack knows") }
}

/// Refuses a folder this layout can't be used in, before anything is asked.
pub fn check_agent_folder(home: &str, path: &str, agent: &str) -> R<()> {
    for dir in std::iter::once(".agents").chain(AGENTS.iter().map(|a| a.1)) {
        let own = join!(home, dir);
        // One that isn't there yet is still that agent's own.
        if (if fs::exists(&own) { fs::real(&own)? } else { join!(fs::real(home)?, dir) }) == path { bail!("{path} is a folder hashstack already sets up; hashstack profile use changes what it holds") }
    }
    read_record(path, agent)?;
    let (skills, rules) = (join!(path, "skills"), join!(path, rule_name(agent)));
    if fs::lexists(&skills) && !fs::is_real_dir(&skills) { bail!("{skills} is a link or a file, so hashstack won't write skills there") }
    if fs::is_real_dir(&rules) { bail!("{rules} is a folder, so hashstack can't write rules there") }
    Ok(())
}

/// Whether what is at `piece` is exactly what hashstack wrote there: every file listed and unchanged, and no link.
fn untouched(path: &str, piece: &str, rec: Option<&Record>) -> R<bool> {
    let listed: HashSet<(&str, &str)> = rec.iter().flat_map(|r| r.all()).map(|f| (text(f, "path"), text(f, "sha256"))).collect();
    let at = join!(path, piece);
    let st = fs::lstat(&at)?;
    if st.is_file() { return Ok(listed.contains(&(piece, sha256(&fs::read_bytes(&at)?).as_str()))) }
    if !st.is_dir() { return Ok(false) }
    Ok(files_in(&at).is_ok_and(|l| l.iter().all(|(p, e)| listed.contains(&(format!("{piece}/{p}").as_str(), e.get("sha256").and_then(Json::as_str).unwrap_or(""))))))
}

pub fn agent_state_of(path: &str, agent: &str, want: &Contents) -> R<&'static str> {
    let Some(rec) = read_record(path, agent)? else { return Ok("notWritten") };
    let as_listed = |f: &Json| -> R<bool> {
        let p = join!(path, text(f, "path"));
        Ok(fs::lexists(&p) && fs::lstat(&p)?.is_file() && sha256(&fs::read_bytes(&p)?) == text(f, "sha256"))
    };
    if rec.was.is_some() { return Ok("damaged") }
    for f in &rec.files { if !as_listed(f)? { return Ok("damaged") } }
    let have = || -> Option<String> {
        let hash = |file: &str| rec.files.iter().find(|f| text(f, "path") == file).and_then(|f| f.get("sha256").cloned());
        let rules = rec.json.get("rules")?.as_arr()?.iter().map(|r| Some(r.as_obj()?.clone().with("sha256", hash(text(r, "file"))?).into())).collect::<Option<Vec<Json>>>()?;
        Some(canonical(&obj! { "profile" => rec.json.get("profile")?, "skills" => rec.json.get("skills")?, "leftOut" => rec.json.get("leftOut")?, "rules" => rules }.maybe("copiedSkills", rec.json.get("copiedSkills").cloned()).into()))
    };
    Ok(if have() == Some(want.essence()) { "upToDate" } else { "changed" })
}

/// What an apply does to things already there. `gone` names what the profile
/// no longer has; `theirs` is what gets a backup first, whether replaced or gone.
pub struct Clearing { pub gone: Vec<String>, pub theirs: Vec<String> }
pub fn clearing(path: &str, agent: &str, want: &Contents) -> R<Clearing> {
    let rec = read_record(path, agent)?;
    let next: Vec<String> = want.skill_folders().iter().map(|f| format!("skills/{f}")).chain(want.rules.iter().map(|r| r.file.clone())).collect();
    let there = |p: &String| fs::lexists(&join!(path, p));
    let mut replaced: Vec<String> = next.iter().filter(|p| there(p)).cloned().collect();
    let mut gone: Vec<String> = rec.as_ref().map_or(vec![], |r| r.pieces(agent)).into_iter().filter(|p| !next.contains(p) && there(p)).collect();
    js::sort(&mut replaced);
    js::sort(&mut gone);
    let mut theirs = Vec::new();
    for p in replaced.iter().chain(&gone) { if !untouched(path, p, rec.as_ref())? { theirs.push(p.clone()) } }
    Ok(Clearing { gone, theirs })
}
/// What `remove` takes out, what it leaves because it was changed, and the backups made for this folder.
pub struct Removing { pub out: Vec<String>, pub left: Vec<String>, pub backups: Vec<String> }
pub fn removing(path: &str, agent: &str) -> R<Removing> {
    let rec = if fs::exists(path) { read_record(path, agent)? } else { None };
    let mut have: Vec<String> = rec.as_ref().map_or(vec![], |r| r.pieces(agent)).into_iter().filter(|p| fs::lexists(&join!(path, p))).collect();
    js::sort(&mut have);
    let mut r = Removing { out: vec![], left: vec![], backups: rec.as_ref().map_or(vec![], |r| r.backups.clone()) };
    for p in have { if untouched(path, &p, rec.as_ref())? { r.out.push(p) } else { r.left.push(p) } }
    Ok(r)
}

/// Copies a part of the folder as it is, links as links, private to this user.
fn keep(from: &str, to: &str) -> R<()> {
    let st = fs::lstat(from)?;
    if st.is_symlink() { return fs::symlink(&fs::read_link(from)?, to) }
    if st.is_dir() {
        mkdir(to)?;
        for n in fs::read_dir(from)? { keep(&join!(from, n), &join!(to, n))? }
        return Ok(());
    }
    if !st.is_file() { bail!("{from} isn't a file, a folder or a link; not replacing it") }
    write_file(to, &fs::read_bytes(from)?, fs::mode(from).is_some_and(|m| m & 0o100 != 0))
}
/// What an apply that was killed left behind.
fn clear_staging(path: &str) -> R<()> {
    for n in fs::read_dir(path)? { if n.strip_prefix(STAGING).is_some_and(pat::backup_id) { fs::rm_force(&join!(path, n))? } }
    Ok(())
}

/// Writes `want` into an agent's folder. Returns the backup made of what was in the way, if any.
pub fn write_agent_folder(home: &str, path: &str, agent: &'static str, want: &Contents, env: &Env, stream: bool, on_batch: &dyn Fn(&Batch)) -> R<Option<String>> {
    let rec = read_record(path, agent)?;
    let made = !fs::exists(path);
    if made { mkdir(path)? }
    clear_staging(path)?;
    let staging = join!(path, format!("{STAGING}{}", stamp_id(path, "")));
    let (next, store) = (join!(staging, "new"), folder_backups(home));
    let mut backup: Option<String> = None;
    let mut ready = || -> R<(Vec<Json>, Clearing)> {
        mkdir(&staging)?;
        mkdir(&next)?;
        let executable = fetch_skills(home, &next, want, env, stream, on_batch)?;
        for r in &want.rules { write_file(&join!(next, r.file), r.text.as_bytes(), false)? }
        let files = files_in(&next)?.into_iter().map(|(p, e)| e.with("executable", executable.contains(&join!(next, p))).into()).collect();
        // Looked at again here: the download took a while.
        let c = clearing(path, agent, want)?;
        if !c.theirs.is_empty() {
            fs::mkdirs_private(&store)?;
            let id = stamp_id(&store, "");
            let to = join!(store, id);
            backup = Some(id);
            write_json(&join!(to, "folder.json"), obj! { "path" => path })?;
            if c.theirs.iter().any(|p| p.starts_with("skills/")) { mkdir(&join!(to, "skills"))? }
            for p in &c.theirs { keep(&join!(path, p), &join!(to, p))? }
        }
        Ok((files, c))
    };
    let (files, c) = match ready() {
        Ok(r) => r,
        Err(e) => {
            let _ = fs::rm_force(&staging);
            if let Some(b) = backup { let _ = fs::rm_force(&join!(store, b)); }
            if made { drop_empty(path) }
            return Err(e);
        }
    };
    let backups: Vec<String> = rec.iter().flat_map(|r| r.backups.clone()).chain(backup.clone()).collect();
    let save = |was: Option<Vec<Json>>| -> R<()> {
        let record = obj! {
            "formatVersion" => FORMAT, "madeBy" => "hashstack", "layout" => "agent", "agent" => agent, "created" => js::now(), "profile" => &want.profile,
            "skills" => want.skills_json(),
        }.maybe("copiedSkills", want.copied_json())
            .with("rules", arr(&want.rules, |r| obj! { "agent" => r.agent, "file" => &r.file }.into())).with("leftOut", want.left_out_json())
            .with("files", files.clone()).with("backups", arr(&backups, |b| b.as_str().into())).maybe("was", was);
        write_file(&join!(staging, POINTER), format!("{}\n", Json::from(record).pretty()).as_bytes(), false)?;
        fs::rename(&join!(staging, POINTER), &join!(path, POINTER))
    };
    save(Some(rec.iter().flat_map(|r| r.all().cloned()).collect()))?;
    let old = join!(staging, "old");
    fs::mkdirs(&join!(old, "skills"))?;
    for p in &c.gone { fs::rename(&join!(path, p), &join!(old, p))? }
    let skills = join!(path, "skills");
    if !want.skill_folders().is_empty() && !fs::exists(&skills) { mkdir(&skills)? }
    for p in pieces_in(files.iter().map(|f| text(f, "path")), agent) {
        let at = join!(path, p);
        if fs::lexists(&at) { fs::rename(&at, &join!(old, p))? }
        fs::rename(&join!(next, p), &at)?;
    }
    save(None)?;
    fs::rm_force(&staging)?;
    drop_empty(&skills);
    Ok(backup)
}

/// Takes out what is still as hashstack wrote it. Everything else in the folder stays.
pub fn clear_agent_folder(path: &str, agent: &str) -> R<()> {
    if !fs::exists(path) { return Ok(()) }
    for p in removing(path, agent)?.out { fs::rm(&join!(path, p))? }
    clear_staging(path)?;
    fs::rm_force(&join!(path, POINTER))?;
    drop_empty(&join!(path, "skills"));
    Ok(())
}
