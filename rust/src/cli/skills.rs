//! The skill list, one skill's details, disabling, removing and updating, and
//! Claude's plugins and project folders beside them.

use super::*;
use crate::changes::{intents_for, switch_of, Intent};
use crate::describe::{describe, text as skill_text, TEXT_LIMIT};
use crate::disable::{disabled_store, parse_address, plugin_disable_refusal, read_disabled_store, skill_backups, Target, NOT_DISABLABLE};
use crate::fetch::Fetcher;
use crate::install_record::{managed, record, Installed};
use crate::inventory::Enabled;
use crate::plan::record_key;
use crate::readers::{CLI_ROOT, READERS};
use crate::say;
use crate::skills_cli::{find_lock_entry, install, lock_of, update_tracked, InstallSpec};
use crate::stack_config::check_project_dir;
use crate::stack_state::{listed_row, owners_record, remove_refusal};
use crate::steps::key_label;
use crate::types::{Key, Owner, Row, Scope};

const OWNERS: [&str; 5] = ["category", "connector", "plugin", "notChosen", "yours"];
const SORTS: [&str; 2] = ["tokens", "name"];
fn skills_usage() -> String {
    format!("usage: hashstack skills [--json] [--search <text>] [--sort {}] [--scope global|<project folder>] [--agent {}] [--owner {}] [--state {}] [--duplicates] [--updates]", SORTS.join("|"), READERS.iter().map(|r| r.agent).collect::<Vec<_>>().join("|"), OWNERS.join("|"), words::STATES.join("|"))
}

/// A skill hashstack installed and its source's pin now.
struct PinUpdate { row: Row, r: String, was: Installed, repo: String, pin: String, name: String }
impl PinUpdate {
    fn at_pin(&self) -> bool { self.was.pin() == self.pin && self.was.repo() == self.repo }
    fn disabled(&self) -> bool { self.row.state == "disabled" }
    fn step(&self) -> Step { line::skill_update(&self.r, self.was.pin(), &self.pin, self.disabled()) }
}

impl Cli {
    /// Every skill any agent can see, in HOME and the configured project folders (read-only).
    pub(super) fn cmd_skills(&self, rest: &[String]) -> R<()> {
        if rest.first().is_some_and(|a| a == "show") { return self.cmd_skill_show(rest.get(1), has(rest, "--json")) }
        // Each valued flag takes the next argument as its value, never as a flag of its own.
        let mut values: Vec<(&str, &str)> = Vec::new();
        let mut switches: Vec<&str> = Vec::new();
        let mut bad = false;
        let mut i = 0;
        while i < rest.len() {
            let a = rest[i].as_str();
            if ["--search", "--sort", "--scope", "--agent", "--owner", "--state"].contains(&a) && i + 1 < rest.len() { i += 1; values.push((a, &rest[i])) }
            else if ["--json", "--duplicates", "--updates"].contains(&a) { switches.push(a) }
            else if is_flag(a) { bad = true }
            i += 1;
        }
        let value = |flag: &str| values.iter().rev().find(|(f, _)| *f == flag).map(|(_, v)| *v);
        let (agent, owner, state, sort, asked) = (value("--agent"), value("--owner"), value("--state"), value("--sort"), value("--scope"));
        let mut scope = None;
        if let Some(s) = asked {
            scope = if s == "global" { Some(Scope::Global) } else {
                let real = if fs::exists(s) { fs::real(s)? } else { s.into() };
                self.read(self.config()?, false)?.projects.contains(&real).then_some(Scope::Project(real))
            };
            bad |= scope.is_none();
        }
        if bad || agent.is_some_and(|a| !READERS.iter().any(|r| r.agent == a)) || owner.is_some_and(|o| !OWNERS.contains(&o)) || state.is_some_and(|s| !words::STATES.contains(&s)) || sort.is_some_and(|s| !SORTS.contains(&s)) {
            let unlisted = asked.filter(|_| scope.is_none()).map_or(String::new(), |s| format!("{s} isn't a listed project folder (hashstack projects lists them)\n"));
            self.fail(format!("{unlisted}{}", skills_usage()));
            return Ok(());
        }
        let needle = value("--search").map(str::to_lowercase);
        let read = self.read_now()?;
        let mut rows = Vec::new();
        for r in read.rows() {
            let mut r = r.clone();
            // The scan sees no file for a disabled skill; its description is in its disabled copy.
            if r.state == "disabled" { r.description = describe(&read, &r.id)?.text("own") }
            let wanted = agent.is_none_or(|a| r.readers.iter().any(|(x, _)| *x == a)) && owner.is_none_or(|o| r.owner.kind() == o) && state.is_none_or(|s| r.state == s) && scope.as_ref().is_none_or(|s| r.at.scope == *s)
                && needle.as_ref().is_none_or(|n| r.name.to_lowercase().contains(n.as_str()) || r.description.to_lowercase().contains(n.as_str()))
                && (!switches.contains(&"--duplicates") || !r.installed_twice.is_empty() || !r.similar.is_empty())
                && (!switches.contains(&"--updates") || r.update_available.is_some());
            if wanted { rows.push(r) }
        }
        match sort { Some("tokens") => rows.sort_by_key(|r| std::cmp::Reverse(r.tokens)), Some(_) => { let by = js::collator(); rows.sort_by(|a, b| by(&a.name, &b.name)) } None => {} }
        if switches.contains(&"--json") { print_json(arr(&rows, |r| listed_row(&read, r))); return Ok(()) }
        if rows.is_empty() { out!("no skills found") }
        let records = self.plugins();
        for r in &rows {
            let owned = match &r.owner {
                Owner::Category { category, .. } => format!("category {category}"),
                Owner::Plugin(p) => format!("plugin {p}{}", records.iter().find(|x| x.id == *p).filter(|x| !x.version.is_empty()).map_or(String::new(), |x| format!(" {}", x.version))),
                Owner::Connector(c) => format!("connector {c}"),
                o => words::owner(o.kind()).to_lowercase(),
            };
            let state = words::state(r.state).to_lowercase();
            let flags = [(r.state != "enabled", state.as_str()), (!r.installed_twice.is_empty(), "installed twice"), (!r.similar.is_empty(), "similar to another skill"), (r.update_available.is_some(), "update available")].into_iter().filter(|(on, _)| *on).map(|(_, t)| t).collect::<Vec<_>>().join(", ");
            out!("{}  {}{}", pad_start(&r.tokens.to_string(), 6), r.name, if flags.is_empty() { flags } else { format!("  [{flags}]") });
            out!("        {owned} · {}{}", self.tilde(&r.at.path), r.at.link.as_ref().map_or(String::new(), |l| format!(" -> {}", self.tilde(l))));
            let readers = r.readers.iter().map(|(a, c)| if *c == "documented" { a.to_string() } else { format!("{a} ({c})") }).collect::<Vec<_>>().join(", ");
            out!("        read by: {}", or_none(&readers, "no agent"));
            if let Some((have, pin)) = &r.update_available { out!("        installed at {}, tested version {} (hashstack skill update {})", js::head(have, 12), js::head(pin, 12), r.id) }
            else if let Some(from) = &r.tracked { out!("        from {from}, not held to a tested version by hashstack (hashstack skill update {} runs skills update)", r.id) }
            if let Some(why) = switch_of(&read, Some(&r.id), None, r.state).1 {
                let instead = match &r.owner { Owner::Plugin(p) if why == NOT_DISABLABLE => format!(" (hashstack plugin disable {p})"), _ => String::new() };
                out!("        {why}{instead}");
            }
        }
        Ok(())
    }

    /// `skills show <id|ref>`: any skill, on disk, disabled or only offered,
    /// then its SKILL.md as plain text. Fetches at most once per skill and pin.
    fn cmd_skill_show(&self, id_or_ref: Option<&String>, json: bool) -> R<()> {
        let Some(which) = id_or_ref.filter(|s| !s.is_empty()) else { bail!("usage: hashstack skills show <id|ref> [--json]   (an id from hashstack skills, or a ref like anthropic-skills:frontend-design)") };
        let read = self.read_now()?;
        let text = skill_text(&read, which, &Fetcher::new(self.env())?)?; // first: a text it fetches is cached, so the description reads it
        let d = describe(&read, which)?;
        if json {
            print_json(obj! { "description" => d, "text" => text.as_ref().map_or_else(|why| obj! { "unavailable" => why }.into(), |t| t.json()) });
            return Ok(());
        }
        let state = d.text("state");
        out!("{}{}  {}", d.text("name"), d.str("ref").map_or(String::new(), |r| format!("  ({r})")), if state == "notInstalled" { words::CARD_NOT_INSTALLED } else { words::state(&state) });
        if let Some(own) = d.str("own").filter(|s| !s.is_empty()) { out!("{own}") }
        if let Some(s) = d.str("summary").filter(|s| !s.is_empty()) { out!("summary: {s}") }
        if let Some((n, exact)) = d.get("tokens").and_then(figure) { out!("{} loaded into every session", say::tokens(n, exact)) }
        if let Some(t) = d.get("testedVersion").and_then(Json::as_obj) { out!("tested version: {} at {}{}", t.text("repo"), js::head(&t.text("commit"), 12), t.str("checked").map_or(String::new(), |c| format!(", checked {c}"))) }
        if let Some(l) = d.str("licence").filter(|s| !s.is_empty()) { out!("licence: {l}") }
        out!();
        match text {
            Err(why) => out!("(no SKILL.md to show: {why})"),
            Ok(t) => {
                let _ = std::io::stdout().write_all(t.text.as_bytes());
                if t.truncated { eout!("\n(cut at {} KB of {} bytes)", TEXT_LIMIT / 1024, t.bytes) }
            }
        }
        Ok(())
    }

    // ---------------------------------------------------------------- disabled and removed skills
    /// Disabled skills and skill backups, with the ids the commands take.
    pub(super) fn list_skill_store(&self) -> R<()> {
        let home = self.home();
        let (disabled, removed) = (read_disabled_store(home)?.0, disable::list_skill_backups(home)?);
        out!("{}", if disabled.is_empty() { format!("nothing disabled ({})", disabled_store(home)) } else { "disabled (hashstack enable <id>):".into() });
        for m in disabled { out!("  {}  {}{}", m.id(), m.origin(), if m.0.str("entry") == Some("link") { "  (link)" } else { "" }) }
        if !removed.is_empty() { out!("\nremoved, kept as a backup (hashstack restore <id>):") }
        for b in removed { out!("  {}  {}", b.backup_id(), b.origin()) }
        Ok(())
    }

    /// The id a `hashstack skills` id, or a `<root>:<folder>` address, names.
    fn id_of(id: &str) -> R<String> { if pat::disabled_id(id) { Ok(id.into()) } else { Ok(parse_address(id)?.id()) } }
    /// Its row now, from a fresh scan.
    fn row_of(&self, id: &str) -> R<Option<Row>> { let want = Self::id_of(id)?; Ok(self.read_now()?.row(&want).cloned()) }
    fn row_or_refuse(&self, id: &str) -> R<Row> { self.row_of(id)?.ok_or_else(|| format!("no skill with id {id} (hashstack skills lists them)").into()) }
    /// A skill named by its `hashstack skills` id (which is also its disabled id) or by `<root>:<folder>`.
    pub(super) fn key_for(&self, id: &str) -> R<Key> { if pat::disabled_id(id) { Ok(self.row_or_refuse(id)?.key()) } else { parse_address(id) } }

    /// What remove or restore of one skill would do, checked as the command checks it.
    fn skill_steps(&self, remove: bool, id: &str) -> R<Steps> {
        let home = self.home();
        let stored = read_disabled_store(home)?.0;
        let origin = |id: &str| stored.iter().find(|m| m.id() == id).map(|m| m.origin().to_string());
        if remove {
            let at = match origin(id) { Some(o) => o, None => self.row_or_refuse(id)?.at.path };
            return Ok(steps_of("skill-remove", vec![line::skill_remove(&self.tilde(&at))]));
        }
        let Some(b) = disable::list_skill_backups(home)?.into_iter().find(|b| b.backup_id() == id) else { bail!("no skill backup {id}") };
        if origin(b.id()).is_some() { bail!("{} is disabled again ({}); enable or remove that first", b.origin(), b.id()) }
        Ok(steps_of("skill-restore", vec![line::skill_restore(&self.tilde(b.origin()))]))
    }

    /// disable takes a `hashstack skills` id or `<root>:<folder>`; enable and remove also take a disabled id, restore a skill backup id.
    pub(super) fn cmd_skill(&self, cmd: &str, id: Option<&str>, mode: Mode) -> R<()> {
        let home = self.home();
        let Some(id) = id.filter(|i| !i.is_empty()) else {
            out!("usage: hashstack {cmd} <id>   (an id from hashstack skills, or <root>:<folder> such as agents:write-docs{})\n", if cmd == "disable" { "" } else { ", or an id listed below" });
            self.exit.set(1);
            return self.list_skill_store();
        };
        // Explorer actions agree with apply: a category's choice changes rather than the skill being disabled behind its back.
        if cmd == "disable" || cmd == "enable" {
            let intents = intents_for(&self.read_now()?, &Self::id_of(id)?, cmd == "enable");
            return self.change_stack(&format!("{cmd} {id}"), &intents, mode);
        }
        let remove = cmd == "remove";
        if remove && let Some(why) = self.row_of(id)?.as_ref().and_then(remove_refusal) { return Err(why.into()) }
        if dry_run(&self.skill_steps(remove, id)?, mode, NOTHING) { return Ok(()) }
        let prompt = if remove { format!("Remove {id}? It is kept as a backup in {} first.", skill_backups(home)) } else { format!("Put removed skill {id} back where it was?") };
        if !confirm(&prompt, mode.yes) { return Ok(()) }
        let _held = acquire(home, &format!("{cmd} {id}"))?;
        if remove {
            let stored = pat::disabled_id(id) && read_disabled_store(home)?.0.iter().any(|m| m.id() == id);
            let b = if stored { disable::remove(home, Target::Disabled(id), self.env(), &|| self.plugins())? } else { disable::remove(home, Target::Key(&self.key_for(id)?), self.env(), &|| self.plugins())? };
            // A removed skill is no longer disabled by hand.
            let mut cfg = self.config()?;
            cfg.stack.disabled.retain(|k| k.id() != b.id());
            self.save(&cfg)?;
            out!("removed {}; backup {1} (hashstack restore {1})", b.origin(), b.backup_id());
        } else {
            let (b, dropped) = disable::restore(home, id, self.env(), &|| self.plugins())?;
            if dropped { out!("ok      {} is back in {}'s current version; dropped the restored copy", b.origin(), b.key().plugin().unwrap_or("")) } else { out!("restored {}", b.origin()) }
        }
        Ok(())
    }

    // ---------------------------------------------------------------- updating
    /// `skill update <id>`: a skill hashstack installed is installed again at
    /// its source's pin; a disabled one is enabled, updated and disabled again.
    /// Your own lock-tracked skill runs the unpinned `skills update`; a plugin
    /// skill runs `claude plugin update`.
    pub(super) fn cmd_skill_update(&self, id: Option<&str>, mode: Mode) -> R<()> {
        let Some(id) = id.filter(|i| !i.is_empty()) else { bail!("usage: hashstack skill update <id> | --all   (an id from hashstack skills)") };
        let row = self.row_or_refuse(id)?;
        if let Owner::Plugin(p) = &row.owner { return self.update_plugin(p, mode, "skill-update") }
        if row.at.scope != Scope::Global { bail!("{} is in a project folder; hashstack updates only global skills, and a project install (Try) stays at the commit it was tried at", row.name) }
        if let Some(r) = self.managed_ref_of(&row)? { return self.update_managed(&self.pin_update(row, r)?, mode) }
        if row.state == "disabled" { bail!("{} is disabled; enable it to update it", row.name) }
        let Some(from) = &row.tracked else { bail!("{}: upstream unknown. No skills lockfile entry names where it came from, so there's nothing to update it from", row.name) };
        let Some(name) = find_lock_entry(&lock_of(self.home(), &Scope::Global, self.env()), &row.dir)?.map(|h| h.name).filter(|n| !n.is_empty()) else { bail!("{} has no skills lockfile entry any more", row.name) };
        if dry_run(&steps_of("skill-update", vec![line::skills_update(&name)]), mode, NOTHING) { return Ok(()) }
        if !confirm(&format!("Update {name} from {from} with skills update? It's your own skill, so hashstack doesn't pin it: it moves to whatever its skills lockfile entry names. Edits you made to its folder are lost."), mode.yes) { return Ok(()) }
        {
            let _held = acquire(self.home(), &format!("skill update {id}"))?;
            update_tracked(&name, self.env(), true)?;
        }
        out!("updated {name} (unpinned, through skills update)");
        Ok(())
    }

    /// The install record's name for a global skill hashstack installed. A
    /// disabled folder's own record names its skill; two picks that share the
    /// folder are both recorded.
    fn managed_ref_of(&self, row: &Row) -> R<Option<String>> {
        let home = self.home();
        let all = managed(home, &Scope::Global)?;
        if row.state == "disabled" && let Some(m) = read_disabled_store(home)?.0.iter().find(|m| m.id() == row.id) {
            let key = m.key();
            if key.plugin().is_none() && key.scope() == Scope::Global && let Some(r) = m.managed().filter(|r| all.get(r).is_some_and(|s| s.scope() == Scope::Global)) { return Ok(Some(r.into())) }
        }
        if row.at.root != CLI_ROOT || row.at.link.is_some() { return Ok(None) }
        Ok(owners_record(&self.place, &all).iter().find(|(_, s)| s.dir == row.dir && s.scope == row.at.scope).map(|(r, _)| r.clone()))
    }
    fn pin_update(&self, row: Row, r: String) -> R<PinUpdate> {
        let Some(offer) = self.read(self.config()?, false)?.pin_of(&r) else { bail!("{r}'s source isn't in the manifest any more, so there's no pin to update it to") };
        let Some(was) = managed(self.home(), &Scope::Global)?.get(&r).cloned() else { bail!("{r} isn't in the install record any more") };
        Ok(PinUpdate { row, r, was, repo: offer.repo, pin: offer.pin, name: offer.name })
    }

    /// Under the writer lock: a skill to its source's pin. A failed install
    /// leaves the record at the old commit, so it still shows an update available.
    fn install_at_pin(&self, u: &PinUpdate) -> R<()> {
        let home = self.home();
        if u.disabled() { disable::enable(home, &u.row.id, self.env(), &|| self.plugins())?; }
        let done = install(home, &InstallSpec { repo: &u.repo, pin: &u.pin, names: std::slice::from_ref(&u.name), scope: &u.was.scope() }, self.env(), true)
            .and_then(|landed| record(home, &u.r, &Installed(u.was.0.clone().with("repo", &u.repo).with("ref", &u.pin).with("dir", landed.first().map_or(String::new(), |l| l.dir.clone())).with("installedAt", js::now()))));
        // Updated or not, a disabled skill stays disabled. A failed install's error is the one reported.
        if u.disabled() {
            let again = managed(home, &Scope::Global).and_then(|all| disable::disable(home, &record_key(all.get(&u.r).unwrap_or(&u.was)), self.env(), &|| self.plugins()));
            if let Err(e) = again { if done.is_ok() { return Err(e) } eout!("and disabling it again failed: {e}") }
        }
        done?;
        out!("updated {} to {}{}", u.r, js::head(&u.pin, 12), if u.disabled() { "; it stays disabled" } else { "" });
        Ok(())
    }

    /// A skill hashstack installed, to its source's pin now.
    fn update_managed(&self, u: &PinUpdate, mode: Mode) -> R<()> {
        let (r, pin) = (&u.r, js::head(&u.pin, 12));
        let preview = if u.at_pin() { Steps { notices: vec![format!("{r} is at its tested version ({pin})")], ..steps_of("skill-update", vec![]) } } else { steps_of("skill-update", vec![u.step()]) };
        if dry_run(&preview, mode, NOTHING) { return Ok(()) }
        if u.at_pin() { out!("ok      {r} is at its pin ({pin})"); return Ok(()) }
        if !confirm(&format!("Update {r} from {} to the manifest's pin {pin}? Its folder is replaced, so edits you made to it are lost.{}", js::head(u.was.pin(), 12), if u.disabled() { " It's disabled: the disabled copy is updated and stays disabled." } else { "" }), mode.yes) { return Ok(()) }
        let _held = acquire(self.home(), &format!("skill update {}", u.row.id))?;
        self.install_at_pin(u)
    }

    /// `skill update --all`: every global skill hashstack installed whose
    /// tested version moved goes to its pin, with one preview, one question and
    /// one writer lock. A failure is reported and the rest still update.
    pub(super) fn cmd_skill_update_all(&self, mode: Mode) -> R<()> {
        let mut updates: Vec<PinUpdate> = Vec::new();
        let mut notices = Vec::new();
        for row in self.read(self.config()?, false)?.rows().iter().filter(|r| r.update_available.is_some()) {
            if let Scope::Project(p) = &row.at.scope { notices.push(format!("{} in {} stays at the commit it was tried at; hashstack updates only global skills", row.name, self.tilde(p))); continue }
            let Some(r) = self.managed_ref_of(row)?.filter(|r| !updates.iter().any(|u| u.r == *r)) else { continue };
            match self.pin_update(row.clone(), r) { Ok(u) if u.at_pin() => {} Ok(u) => updates.push(u), Err(e) => notices.push(e.msg) } // its source left the manifest
        }
        let steps = Steps { notices, ..steps_of("skill-update-all", updates.iter().map(PinUpdate::step).collect()) };
        const AT_PINS: &str = "every skill hashstack installed is at its tested version";
        if dry_run(&steps, mode, AT_PINS) { return Ok(()) }
        print_steps(&steps, AT_PINS);
        if updates.is_empty() { return Ok(()) }
        if !confirm(&format!("Update {} to {} tested version? Each folder is replaced, so edits you made to it are lost; a disabled one stays disabled.", plural(updates.len(), "skill"), if updates.len() == 1 { "its" } else { "their" }), mode.yes) { return Ok(()) }
        let held = acquire(self.home(), "skill update --all")?;
        let mut failed = 0;
        for u in &updates { if let Err(e) = fs::caught(|| self.install_at_pin(u)) { failed += 1; eout!("failed  {}: {e}", u.r) } }
        drop(held);
        if failed > 0 { self.fail(format!("{} not updated; hashstack skill update --all tries again", plural(failed, "skill"))) }
        Ok(())
    }

    // ---------------------------------------------------------------- plugins
    /// `claude plugin update`, then the check for skills it re-enabled: skills of it that were disabled and came back are disabled again.
    fn update_plugin(&self, plugin: &str, mode: Mode, action: &'static str) -> R<()> {
        let version = || self.plugins().into_iter().find(|p| p.id == plugin).map(|p| p.version);
        let Some(before) = version() else { bail!("{plugin} isn't an installed Claude plugin (claude plugin list)") };
        if dry_run(&Steps { notices: vec![format!("{plugin} is at {before} now; skills of it you disabled stay disabled")], ..steps_of(action, vec![line::plugin_update(plugin)]) }, mode, NOTHING) { return Ok(()) }
        if !confirm(&format!("Update the Claude plugin {plugin} (now {before})? hashstack runs `claude plugin update {plugin}`; skills of it you disabled stay disabled."), mode.yes) { return Ok(()) }
        let _held = acquire(self.home(), &format!("skill update {plugin}"))?;
        plugins::update(plugin, true)?;
        *self.records.borrow_mut() = None; // the update wrote a new version folder
        let after = version();
        for r in self.read_now()?.rows().iter().filter(|r| r.state == "reenabled" && matches!(&r.owner, Owner::Plugin(p) if p == plugin)) {
            disable::disable(self.home(), &r.key(), self.env(), &|| self.plugins())?;
            out!("disabled {} again: the update re-enabled it", r.name);
        }
        match after.filter(|v| *v != before) { Some(v) => out!("updated {plugin} {before} -> {v}"), None => out!("ok      {plugin} is at {before}") }
        Ok(())
    }

    /// `plugin list`: every installed plugin; `plugin enable|disable <id>`: Claude's own switch, checked before and after.
    pub(super) fn cmd_plugin(&self, rest: &[String], mode: Mode) -> R<()> {
        let args = words_of(rest);
        let (verb, id) = (args.first().copied().unwrap_or(""), args.get(1).copied().filter(|i| !i.is_empty()));
        if verb == "list" {
            let records = self.plugins();
            if has(rest, "--json") {
                print_json(arr(&records, |r| obj! { "id" => &r.id, "version" => &r.version, "enabled" => match r.enabled { Enabled::On => Json::Bool(true), Enabled::Off => Json::Bool(false), Enabled::Unknown => "unknown".into() } }.maybe("disableRefused", plugin_disable_refusal(self.home(), &r.id, &records)).into()));
                return Ok(());
            }
            if records.is_empty() { out!("no Claude plugins installed") }
            for p in records { out!("  {}  {}  {}", p.id, p.version, match p.enabled { Enabled::On => "enabled", Enabled::Off => "disabled", Enabled::Unknown => "unknown" }) }
            return Ok(());
        }
        let Some(id) = id.filter(|_| ["enable", "disable", "update"].contains(&verb)) else { self.fail("usage: hashstack plugin list [--json] | enable|disable|update <plugin>@<marketplace> [--dry-run [--json]] [--yes]"); return Ok(()) };
        if verb == "update" { return self.update_plugin(id, mode, "plugin-update") }
        // Kept in config, so stack apply keeps it so; the plan runs `claude plugin enable|disable`.
        self.change_stack(&format!("plugin {verb} {id}"), &[Intent::Plugin { id: id.into(), on: verb == "enable" }], mode)
    }

    // ---------------------------------------------------------------- project folders
    /// `projects`: the project folders whose skills are listed too; `add` checks
    /// the folder; `remove` matches it as config holds it, so one that is gone
    /// can be removed.
    pub(super) fn cmd_projects(&self, rest: &[String], mode: Mode) -> R<()> {
        let home = self.home();
        let args = words_of(rest);
        let dir = args.get(1).copied().filter(|d| !d.is_empty());
        match (args.first().copied().unwrap_or(""), dir) {
            ("", _) => {
                let projects = self.config()?.projects;
                if has(rest, "--json") { print_json(arr(&projects, |p| obj! { "path" => p, "pathDisplay" => self.tilde(p) }.into())); return Ok(()) }
                if projects.is_empty() { out!("no project folders (hashstack projects add <folder>)") }
                for p in projects { out!("  {p}") }
            }
            ("remove", Some(dir)) => {
                let listed = project_to_remove(&self.config()?, dir)?;
                if dry_run(&steps_of("projects-remove", vec![line::project_remove(&self.tilde(&listed))]), mode, NOTHING) { return Ok(()) }
                if !confirm(&format!("Stop listing the skills in {listed}? The folder and its skills stay as they are."), mode.yes) { return Ok(()) }
                let held = acquire(home, &format!("projects remove {listed}"))?;
                // Checked again under the lock, on config as it is now.
                let mut cfg = self.config()?;
                let now = project_to_remove(&cfg, dir)?;
                cfg.projects.retain(|p| *p != now);
                self.save(&cfg)?;
                drop(held);
                out!("removed {listed} from the list");
            }
            ("add", Some(dir)) => {
                let real = check_project_dir(home, dir)?;
                let listed = self.config()?.projects.contains(&real);
                let steps = if listed { Steps { notices: vec![format!("{} is already listed", self.tilde(&real))], ..steps_of("projects-add", vec![]) } } else { steps_of("projects-add", vec![line::project_add(&self.tilde(&real))]) };
                if dry_run(&steps, mode, NOTHING) { return Ok(()) }
                if listed { out!("ok      {real} is already listed"); return Ok(()) }
                if !confirm(&format!("List the skills in {real} too?"), mode.yes) { return Ok(()) }
                self.list_project(&format!("projects add {real}"), &real)?;
                out!("added   {real}");
            }
            _ => bail!("usage: hashstack projects [--json] | add <folder> | remove <folder>"),
        }
        Ok(())
    }
    /// Adds a checked project folder to config, under the writer lock.
    pub(super) fn list_project(&self, command: &str, real: &str) -> R<()> {
        let _held = acquire(self.home(), command)?;
        let mut cfg = self.config()?;
        cfg.projects.push(real.into());
        self.save(&cfg)
    }
}

/// A `Tokens` value from a description.
pub fn figure(v: &Json) -> Option<(usize, bool)> { Some((v.get("value")?.as_num()? as usize, v.get("exact")?.as_bool()?)) }

/// The listed folder `dir` names, as config holds it, or why it can't be removed: not listed, or a key disabled by hand still names it.
fn project_to_remove(cfg: &StackConfig, dir: &str) -> R<String> {
    let same = |p: &str| p == dir || (fs::exists(dir) && fs::exists(p) && fs::real(p) == fs::real(dir));
    let Some(listed) = cfg.projects.iter().find(|p| same(p)) else { bail!("{dir} isn't a listed project folder (hashstack projects lists them)") };
    let holding: Vec<String> = cfg.stack.disabled.iter().chain(&cfg.releasing).filter(|k| k.scope() == Scope::Project(listed.clone())).map(key_label).collect();
    if !holding.is_empty() { bail!("{listed} still has skills disabled by hand: {}. Enable them first (hashstack enable <id>), or they could never be enabled again", holding.join(", ")) }
    Ok(listed.clone())
}
