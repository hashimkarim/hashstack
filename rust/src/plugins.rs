//! Claude plugins, through Claude's own CLI (src/plugins.ts). Claude Code owns
//! plugin folders; this module never writes ~/.claude/settings.json,
//! installed_plugins.json or a marketplace.

use crate::fs::{self, R};
use crate::inventory::{Enabled, PluginRecord};
use crate::json::{self, quote, Json, Map};
use crate::pat;
use crate::run::{run, Opts};
use crate::{bail, join};

/// Claude's installed plugins, asked for only by what needs them.
pub type Ask<'a> = &'a dyn Fn() -> Vec<PluginRecord>;

/// Claude's own record of installed plugins: read as a fallback, never written.
fn installed_file(home: &str) -> String { join!(home, ".claude", "plugins", "installed_plugins.json") }

fn text(v: &Json, key: &str) -> Option<String> { v.get(key).and_then(Json::as_str).filter(|s| !s.is_empty()).map(String::from) }

/// `claude plugin list --json`, or None when `claude` isn't on PATH, fails, or doesn't print a list.
fn from_claude() -> Option<Vec<PluginRecord>> {
    let r = run("claude", &["plugin", "list", "--json"], &Opts::default());
    if r.code != 0 { return None }
    let list = json::parse(&r.stdout)?;
    Some(list.as_arr()?.iter().filter_map(|p| Some(PluginRecord {
        id: text(p, "id").filter(|id| pat::plugin(id))?, version: text(p, "version")?, install_path: text(p, "installPath")?,
        enabled: if p.get("enabled")?.as_bool()? { Enabled::On } else { Enabled::Off }, read_from: text(p, "readFromFolder"),
    })).collect())
}

/// installed_plugins.json (`version: 2`): it says what is installed, not what is on, and nothing about where Claude reads it from.
fn from_file(home: &str) -> Vec<PluginRecord> {
    let Some(file) = fs::read(&installed_file(home)).ok().and_then(|t| json::parse(&t)).filter(|f| f.get("version").is_some_and(|v| v.is(2.0))) else { return vec![] };
    let Some(plugins) = file.get("plugins").and_then(Json::as_obj) else { return vec![] };
    plugins.iter().filter(|(id, _)| pat::plugin(id)).flat_map(|(id, entries)| entries.as_arr().unwrap_or_default().iter().filter_map(|e| Some(PluginRecord {
        id: id.clone(), version: text(e, "version")?, enabled: Enabled::Unknown, install_path: text(e, "installPath")?, read_from: None,
    }))).collect()
}

/// One record per plugin: Claude lists a plugin once per scope, and the scopes share one cache folder. An enabled record wins.
fn one_per_id(records: Vec<PluginRecord>) -> Vec<PluginRecord> {
    let mut by_id: Map<PluginRecord> = Map::new();
    for r in records {
        if by_id.get(&r.id).is_none_or(|had| had.enabled != Enabled::On && r.enabled == Enabled::On) { by_id.set(r.id.clone(), r) }
    }
    by_id.values().cloned().collect()
}

/// Claude's installed plugins. Nothing when Claude has no installed_plugins.json
/// (then `claude` isn't started at all); otherwise `claude plugin list --json`,
/// or the file with "unknown" when `claude` can't answer.
pub fn installed(home: &str) -> Vec<PluginRecord> {
    if !fs::exists(&installed_file(home)) { return vec![] }
    one_per_id(from_claude().unwrap_or_else(|| from_file(home)))
}

/// Claude's subcommand that turns a plugin on or off.
pub fn switch_verb(on: bool) -> &'static str { if on { "enable" } else { "disable" } }
fn check_id(id: &str) -> R<()> { if pat::plugin(id) { Ok(()) } else { bail!("not a plugin id: {} (expected <plugin>@<marketplace>)", quote(id)) } }

/// Turns a plugin on or off with `claude plugin enable|disable <id>`. Reads the
/// state before (nothing runs when it is already so) and after (the change
/// must show). Returns whether it changed.
pub fn set_enabled(id: &str, on: bool) -> R<bool> {
    check_id(id)?;
    let verb = switch_verb(on);
    let state = || -> R<Enabled> {
        let Some(list) = from_claude() else { bail!("`claude plugin list --json` didn't answer. Plugins are switched only through Claude's own CLI, so `claude` must be on your PATH.") };
        one_per_id(list).into_iter().find(|p| p.id == id).map(|p| p.enabled).ok_or_else(|| format!("{id} isn't an installed Claude plugin (claude plugin list)").into())
    };
    let want = if on { Enabled::On } else { Enabled::Off };
    if state()? == want { return Ok(false) }
    let r = run("claude", &["plugin", verb, id], &Opts::default());
    if r.code != 0 { bail!("claude plugin {verb} {id} failed: {}", r.said()) }
    if state()? != want { bail!("claude plugin {verb} {id} succeeded, but the plugin is still {}", if on { "off" } else { "on" }) }
    Ok(true)
}

/// `claude plugin update <id>`, Claude's own update. No `-y`: a command the
/// marketplace declares is for a person to accept, so without a terminal
/// Claude refuses and says why. The caller checks for skills it brought back.
pub fn update(id: &str, stream: bool) -> R<()> {
    check_id(id)?;
    let r = run("claude", &["plugin", "update", id], &Opts { stream, ..Default::default() });
    if r.code != 0 { bail!("claude plugin update {id} failed{}", if r.said().is_empty() { String::new() } else { format!(": {}", r.said()) }) }
    Ok(())
}
