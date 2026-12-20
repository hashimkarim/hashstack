//! The revision stamp running agent sessions compare against:
//! `~/.config/hashstack/live.json` (src/live.ts, specs/live-sync.md). One
//! writer, called once at the end of a writing command.

use crate::disable::{list_skill_backups, Meta};
use crate::fs::{self, R};
use crate::js;
use crate::json::Json;
use crate::stack_state::{read_state, Place, Read};
use crate::store::{config_dir, try_json, write_json};
use crate::types::{arr, Scope};
use crate::{join, obj};

pub fn live_path(home: &str) -> String { join!(config_dir(home), "live.json") }
fn sha(text: &str) -> String { js::sha256(text.as_bytes())[..16].into() }

/// What every session should know now: the enabled skills, what is off, and the rules' hash. `rules` are the rule files that exist, with their text.
fn snapshot_of(read: &Read, removed: &[Meta], rules: &[(String, String)]) -> crate::json::Obj {
    let skills: Vec<Json> = read.rows().iter().filter(|r| r.on()).map(|r| {
        let o = obj! { "name" => &r.name, "path" => join!(r.at.path, "SKILL.md"), "agents" => r.readers.iter().map(|(a, _)| *a).collect::<Vec<_>>() };
        o.maybe("project", if let Scope::Project(p) = &r.at.scope { Some(p) } else { None }).into()
    }).collect();
    let off: Vec<Json> = read.disabled.iter().chain(removed).map(|m| obj! { "name" => m.key().name(), "origin" => m.origin() }.into()).collect();
    let hash = sha(&rules.iter().map(|(p, t)| format!("{p}\0{t}")).collect::<Vec<_>>().join("\0"));
    let body = obj! { "skills" => skills, "off" => off, "rules" => obj! { "hash" => hash, "files" => arr(rules, |(p, _)| p.into()) } };
    obj! { "version" => 1usize, "revision" => sha(&Json::from(&body).compact()) }.spread(&body)
}

/// Writes live.json when what it would say changed. The read never asks
/// `claude plugin list`, so every command stamps the same disk the same way.
pub fn stamp_live(place: &Place, rule_files: &[String]) -> R<()> {
    let rules = rule_files.iter().filter(|p| fs::exists(p)).map(|p| Ok((p.clone(), fs::read(p)?))).collect::<R<Vec<_>>>()?;
    let next = snapshot_of(&read_state(place, None, None)?, &list_skill_backups(&place.home)?, &rules);
    let path = live_path(&place.home);
    if try_json(&path).is_some_and(|v| v.get("revision") == next.get("revision")) { return Ok(()) }
    write_json(&path, next)
}
