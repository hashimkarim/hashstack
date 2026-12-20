//! `hashstack hook install` / `hook uninstall` (src/hook-install.ts,
//! specs/live-sync.md): hashstack's own live-sync entries in each agent's hook
//! settings, and nothing else. A file is rewritten in its own indentation and
//! final newline, and refused when it wouldn't come back byte for byte.

use crate::agents::catalog;
use crate::fs::{self, R};
use crate::js;
use crate::json::{self, Json, Obj};
use crate::path::{dirname, relative, resolve, WIN};
use crate::run::Env;
use crate::{bail, join, obj};

/// Every hook command hashstack registers holds this; it is how install and
/// uninstall tell their entries from anyone else's, whichever program wrote them.
pub const MARK: &str = "hashstack-hook.";
/// The hook's name where an agent names hooks.
const HOOK_NAME: &str = "hashstack-live-sync";

/// Where an agent reads user hooks, the events that fire on a prompt and after
/// a tool (or before each model call), its timeout, and the folder or file
/// that says it is set up here.
pub struct Target { pub agent: &'static str, pub file: &'static str, pub events: &'static [(&'static str, Option<&'static str>)], timeout: usize, present: &'static str }
pub const TARGETS: [Target; 4] = [
    Target { agent: "claude", file: ".claude/settings.json", events: &[("UserPromptSubmit", None), ("PostToolUse", Some("*"))], timeout: 10, present: ".claude" },
    Target { agent: "codex", file: ".codex/hooks.json", events: &[("UserPromptSubmit", None), ("PostToolUse", Some("*"))], timeout: 10, present: ".codex" },
    Target { agent: "gemini", file: ".gemini/settings.json", events: &[("BeforeAgent", None), ("AfterTool", Some("*"))], timeout: 10_000, present: ".gemini/settings.json" },
    Target { agent: "agy", file: ".gemini/config/hooks.json", events: &[("PreInvocation", None)], timeout: 10, present: ".gemini/antigravity-cli" },
];

fn ours(h: &Json) -> bool { h.as_obj().and_then(|o| o.str("command")).is_some_and(|c| c.contains(MARK)) }

/// The agents found here, in a fixed order.
pub fn found(home: &str, env: &Env) -> Vec<&'static Target> {
    let all = catalog(home, env);
    TARGETS.iter().filter(|t| fs::exists(&join!(home, t.present)) || all.iter().any(|s| s.id == t.agent && s.locate(env.path()).is_some())).collect()
}

/// The command every agent runs: this program, as that agent's hook. A missing program fails quietly.
pub fn hook_command(exe: &str, agent: &str) -> R<String> {
    if !WIN && exe.contains(['"', '$', '`', '\\']) { bail!("can't put {exe} in a hook command: the path holds a quote, $, ` or \\") }
    let cmd = format!("\"{exe}\" {MARK}{agent}");
    Ok(if WIN { cmd } else { format!("{cmd} 2>/dev/null || true") })
}

/// `json` with hashstack's entries added, or their command brought up to date in place. Fails when the file's shape isn't one to add to.
fn with_hooks(json: &Obj, t: &Target, command: &str) -> R<Obj> {
    let mut next = json.clone();
    let handler = |o: Obj| o.with("type", "command").with("command", command).with("timeout", t.timeout);
    if t.agent == "agy" {
        next.set(HOOK_NAME, obj! { "PreInvocation" => vec![handler(Obj::new())] });
        return Ok(next);
    }
    if !next.has("hooks") { next.set("hooks", Obj::new()) }
    let Some(hooks) = next.get_mut("hooks").and_then(Json::as_obj_mut) else { bail!("its hooks setting isn't an object") };
    for (event, matcher) in t.events {
        if !hooks.has(event) { hooks.set(*event, Json::Arr(vec![])) }
        let Some(Json::Arr(list)) = hooks.get_mut(event) else { bail!("its {event} hooks aren't a list") };
        let mut mine = 0;
        for h in list.iter_mut().filter_map(|g| match g.as_obj_mut()?.get_mut("hooks")? { Json::Arr(l) => Some(l), _ => None }).flatten().filter(|h| ours(h)) {
            if let Some(o) = h.as_obj_mut() { o.set("command", command) }
            mine += 1;
        }
        if mine == 0 {
            let one = handler(if t.agent == "gemini" { obj! { "name" => HOOK_NAME } } else { Obj::new() });
            list.push(Obj::new().maybe("matcher", *matcher).with("hooks", vec![one]).into());
        }
    }
    Ok(next)
}

/// `json` without hashstack's entries. A group, event list or `hooks` object goes only when taking ours out emptied it.
fn without_hooks(json: &Obj, t: &Target) -> Obj {
    let mut next = json.clone();
    if t.agent == "agy" { next.remove(HOOK_NAME); return next }
    let Some(hooks) = json.get("hooks").and_then(Json::as_obj) else { return next };
    let mut kept_events = Obj::new();
    for (event, list) in hooks.iter() {
        let Some(groups) = list.as_arr() else { kept_events.set(event, list); continue };
        let inner = |g: &Json| g.as_obj().and_then(|o| o.get("hooks")).and_then(Json::as_arr).filter(|l| l.iter().any(ours)).map(<[Json]>::to_vec);
        if !groups.iter().any(|g| inner(g).is_some()) { kept_events.set(event, list); continue }
        let kept: Vec<Json> = groups.iter().filter_map(|g| match inner(g) {
            None => Some(g.clone()),
            Some(l) => {
                let left: Vec<Json> = l.into_iter().filter(|h| !ours(h)).collect();
                (!left.is_empty()).then(|| g.as_obj().cloned().unwrap_or_default().with("hooks", Json::Arr(left)).into())
            }
        }).collect();
        if !kept.is_empty() { kept_events.set(event, Json::Arr(kept)) }
    }
    if kept_events.is_empty() && !hooks.is_empty() { next.remove("hooks"); } else { next.set("hooks", kept_events) }
    next
}

/// `value` as JSON in the style of `like`: its indentation and whether it ends with a newline. A new file gets two spaces and a newline.
fn format_like(like: Option<&str>, value: &Obj) -> String {
    let indent = like.and_then(|t| t.match_indices('\n').find_map(|(i, _)| {
        let rest = &t[i + 1..];
        let blanks = &rest[..rest.len() - rest.trim_start_matches([' ', '\t']).len()];
        (!blanks.is_empty() && rest[blanks.len()..].starts_with(|c| !js::is_space(c))).then_some(blanks)
    })).unwrap_or("  ");
    // JSON.stringify takes at most ten characters of it.
    let text = Json::from(value).stringify(&indent[..indent.len().min(10)]);
    if like.is_none_or(|t| t.ends_with('\n')) { format!("{text}\n") } else { text }
}

/// One agent's file: its text now and after (None: unchanged), or why it is left alone.
pub struct Change { pub target: &'static Target, pub path: String, pub before: Option<String>, pub after: Option<String>, pub refused: Option<String> }

/// What install (or, without a command, uninstall) would write for each
/// agent, without writing. A file that isn't JSON, or wouldn't re-serialise to
/// its own bytes, is refused, so nothing of yours is reformatted.
pub fn hook_changes(home: &str, targets: &[&'static Target], command: Option<&dyn Fn(&str) -> R<String>>) -> R<Vec<Change>> {
    targets.iter().map(|t| {
        let path = join!(home, t.file);
        let before = if fs::exists(&path) { Some(fs::read(&path)?) } else { None };
        let of = |after: Result<Option<String>, String>| { let (after, refused) = match after { Ok(a) => (a, None), Err(why) => (None, Some(why)) }; Ok(Change { target: t, path: path.clone(), before: before.clone(), after, refused }) };
        let Some(text) = &before else {
            let Some(command) = command else { return of(Ok(None)) };
            return of(command(t.agent).and_then(|c| with_hooks(&Obj::new(), t, &c)).map(|next| Some(format_like(None, &next))).map_err(|e| e.msg));
        };
        let Some(json) = json::parse(text) else { return of(Err("it isn't plain JSON".into())) };
        let Json::Obj(json) = json else { return of(Err("it isn't a JSON object".into())) };
        if format_like(Some(text), &json) != *text { return of(Err("rewriting it would reformat it".into())) }
        let next = match command { Some(c) => c(t.agent).and_then(|c| with_hooks(&json, t, &c)), None => Ok(without_hooks(&json, t)) };
        of(next.map(|n| Some(format_like(Some(text), &n)).filter(|after| after != text)).map_err(|e| e.msg))
    }).collect()
}

/// Writes each change, after copying every file it changes to `backup_dir`
/// (by its path from HOME). A file is replaced through a rename beside its
/// real path, so a linked settings file stays a link and keeps its mode.
pub fn write_changes(home: &str, changes: &[Change], backup_dir: &str) -> R<()> {
    for c in changes.iter().filter(|c| c.after.is_some() && c.before.is_some()) {
        let to = join!(backup_dir, relative(home, &c.path));
        fs::mkdirs_for(&to)?;
        if fs::is_link(&c.path) { fs::symlink(&resolve(&[&dirname(&c.path), &fs::read_link(&c.path)?]), &to)? } else { fs::copy(&c.path, &to, false)? }
    }
    for c in changes {
        let Some(after) = &c.after else { continue };
        let real = if fs::exists(&c.path) { fs::real(&c.path)? } else { c.path.clone() };
        let mode = fs::mode(&real).map_or(0o644, |m| m & 0o777);
        fs::mkdirs_for(&real)?;
        let part = format!("{real}.part");
        fs::write_mode(&part, after, mode)?;
        fs::chmod(&part, mode)?;
        fs::rename(&part, &real)?;
    }
    Ok(())
}
