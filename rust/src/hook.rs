//! What an agent's hook runs on every prompt and after every tool call
//! (src/hashstack-hook.ts, specs/live-sync.md). It compares live.json with
//! what this session last saw and, once per change, prints a short note in
//! the agent's own add-context JSON. Any error prints nothing and exits 0, so
//! it never fails the agent's turn.

use std::collections::HashSet;
use std::time::UNIX_EPOCH;

use crate::fs::{self, R};
use crate::js;
use crate::json::{self, Json, Obj};
use crate::live::live_path;
use crate::path::inside;
use crate::store::{config_dir, try_json};
use crate::{join, obj, out};

pub const HARNESSES: [&str; 4] = ["claude", "codex", "gemini", "agy"];
pub fn harness(v: &str) -> Option<&'static str> { HARNESSES.into_iter().find(|h| *h == v) }

const LISTED: usize = 40;
const PRUNE_AFTER_MS: i64 = 30 * 24 * 60 * 60 * 1000;
/// A session lock older than this was left by a call that died.
const STALE_LOCK_MS: i64 = 10_000;

/// A skill this session reads, from live.json.
struct Skill { name: String, path: String }
impl Skill { fn id(&self) -> String { format!("{}\t{}", self.name, self.path) } }

/// The session's state-file key: the agent, its session id, and Claude's subagent id, hashed. None when the input names no session.
fn key_of(h: &str, input: &Obj) -> Option<String> {
    let id = input.str(if h == "agy" { "conversationId" } else { "session_id" }).filter(|s| !s.is_empty())?;
    Some(js::sha256(format!("{h}\0{id}\0{}", input.str("agent_id").unwrap_or("")).as_bytes())[..32].into())
}

/// Creates `path` only if it doesn't exist: the one invocation that wins a race.
fn claim(path: &str, text: &str) -> bool { fs::create_new(path, text).is_ok() }
fn age(path: &str, now: i64) -> Option<i64> { Some(now - std::fs::metadata(path).ok()?.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as i64) }
/// Drops state files no session has written for 30 days. Run when a session starts, so the cost is once per session.
fn prune(dir: &str, now: i64) {
    for f in fs::read_dir(dir).unwrap_or_default() {
        let p = join!(dir, f);
        if age(&p, now).is_some_and(|a| a > PRUNE_AFTER_MS) { let _ = fs::unlink(&p); }
    }
}

/// The note: what changed for this agent, in plain words. Never asks for a restart or to call a new skill now.
fn note_of(on: &[&Skill], off: &[String], rules: Option<&[String]>) -> String {
    let mut parts: Vec<String> = Vec::new();
    if !on.is_empty() || !off.is_empty() {
        parts.push("Your hashstack skills changed.".into());
        if !on.is_empty() {
            let mut listed: Vec<String> = on.iter().take(LISTED).map(|s| format!("{} ({})", s.name, s.path)).collect();
            if on.len() > LISTED { listed.push(format!("and {} more (hashstack skills lists them)", on.len() - LISTED)) }
            parts.push(format!("Now on: {}.", listed.join(", ")));
        }
        if !off.is_empty() { parts.push(format!("Now off: {}.", off.join(", "))) }
        parts.push("Re-read a skill's SKILL.md before using it; ignore any skill listed earlier that is now off.".into());
    }
    if let Some(files) = rules { parts.push(format!("Your hashstack rules changed{}: re-read {}.", if parts.is_empty() { "" } else { " too" }, files.join(", "))) }
    parts.push("You don't need a restart.".into());
    parts.join(" ")
}

/// What a session's state file holds: the revision, each skill as `name\tpath`, the rules' hash, and the folder it started in.
struct Seen { revision: String, skills: Vec<String>, rules: String }
fn seen_of(v: &Json) -> Option<Seen> {
    let o = v.as_obj()?;
    Some(Seen { revision: o.str("revision")?.into(), skills: o.get("skills")?.as_arr()?.iter().filter_map(|s| s.as_str().map(String::from)).collect(), rules: o.text("rules") })
}

/// What the hook prints for one call (`""`: nothing).
fn answer(h: &'static str, input: &Obj, home: &str) -> R<String> {
    let silent = || Ok(if h == "agy" { "{}".to_string() } else { String::new() });
    let Some(key) = key_of(h, input) else { return silent() };
    let Some(live) = try_json(&live_path(home)) else { return silent() };
    let (Some(revision), Some(skills)) = (live.get("revision").and_then(Json::as_str), live.get("skills").and_then(Json::as_arr)) else { return silent() };

    let (dir, now) = (join!(config_dir(home), "hook-seen"), js::now_ms());
    let file = join!(dir, format!("{key}.json"));
    let was = try_json(&file);
    let seen = was.as_ref().and_then(seen_of);
    // Project skills count by the folder the session started in: an agent's cwd moves with each cd.
    let cwd = was.as_ref().filter(|_| seen.is_some()).and_then(|v| v.get("cwd")?.as_str()).or(input.str("cwd")).unwrap_or("");
    let mine: Vec<Skill> = skills.iter().filter_map(Json::as_obj).filter(|s| {
        s.get("agents").and_then(Json::as_arr).is_some_and(|a| a.iter().any(|x| x.as_str() == Some(h))) && s.str("project").filter(|p| !p.is_empty()).is_none_or(|p| !cwd.is_empty() && inside(p, cwd))
    }).map(|s| Skill { name: s.text("name"), path: s.text("path") }).collect();
    let rules = live.get("rules").and_then(Json::as_obj);
    let current = obj! { "revision" => revision, "skills" => mine.iter().map(Skill::id).collect::<Vec<_>>(), "rules" => rules.map_or(String::new(), |r| r.text("hash")) }
        .maybe("cwd", (!cwd.is_empty()).then_some(cwd));
    let text = Json::from(&current).compact();

    let Some(seen) = seen else {
        // A new session loaded the current skills already: record them, say nothing.
        fs::mkdirs(&dir)?;
        if claim(&file, &text) { prune(&dir, now) }
        return silent();
    };
    if seen.revision == revision { return silent() }
    // Parallel tool calls fire together: one call at a time compares and records, so the note is said once.
    let lock = join!(dir, format!("{key}.lock"));
    if !claim(&lock, "") {
        if age(&lock, now).is_some_and(|a| a > STALE_LOCK_MS) { let _ = fs::unlink(&lock); }
        if !claim(&lock, "") { return silent() }
    }
    let files: Vec<String> = rules.and_then(|r| r.get("files")).and_then(Json::strs).unwrap_or_default();
    let said = under(h, input, &file, &files, &mine, &current, &text);
    let _ = fs::unlink(&lock);
    match said? { Some(note) => Ok(note), None => silent() }
}

/// Under the session's lock: what changed since the session's record (read again, as another call may have just written it), recorded.
fn under(h: &str, input: &Obj, file: &str, files: &[String], mine: &[Skill], current: &Obj, text: &str) -> R<Option<String>> {
    let Some(seen) = try_json(file).as_ref().and_then(seen_of) else { return Err("the session's record can't be read".into()) };
    if Some(seen.revision.as_str()) == current.str("revision") { return Ok(None) }
    let was: HashSet<&str> = seen.skills.iter().map(String::as_str).collect();
    let is: HashSet<String> = mine.iter().map(Skill::id).collect();
    let on: Vec<&Skill> = mine.iter().filter(|s| !was.contains(s.id().as_str())).collect();
    let mut off: Vec<String> = Vec::new();
    for name in seen.skills.iter().filter(|k| !is.contains(*k)).map(|k| k.split('\t').next().unwrap_or("")) {
        if !on.iter().any(|s| s.name == name) && !off.iter().any(|n| n == name) { off.push(name.into()) }
    }
    let rules = (Some(seen.rules.as_str()) != current.str("rules")).then_some(files);
    let part = format!("{file}.{}.part", std::process::id());
    fs::write(&part, text)?;
    fs::rename(&part, file)?;
    if on.is_empty() && off.is_empty() && rules.is_none() { return Ok(None) }
    let note = note_of(&on, &off, rules);
    // The note in the agent's native add-context output.
    let answer = if h == "agy" { obj! { "injectSteps" => vec![obj! { "systemMessage" => obj! { "systemMessage" => note } }] } } else {
        let event = input.str("hook_event_name").filter(|e| !e.is_empty()).unwrap_or(if h == "gemini" { "BeforeAgent" } else { "UserPromptSubmit" });
        obj! { "hookSpecificOutput" => obj! { "hookEventName" => event, "additionalContext" => note } }
    };
    Ok(Some(Json::from(answer).compact()))
}

/// Reads the agent's stdin JSON and prints the answer; never fails, never writes to stderr.
pub fn main(h: &'static str, home: &str) {
    let Some(input) = fs::read_stdin().ok().and_then(|t| json::parse(&t)) else { return };
    let input = match input { Json::Obj(o) => o, Json::Arr(_) => Obj::new(), _ => return };
    if let Ok(text) = answer(h, &input, home) && !text.is_empty() { out!("{text}") }
}
