//! The rule files hashstack sets up, and the backup made before the first write.

use std::io::Write as _;

use super::*;
use crate::agents::{checkout_set_up_in, import_of, MARK_BEGIN, MARK_END};

/// One rule file setting up the rules would write: the whole new text, the question asked first, and the line printed after.
pub struct Write { file: String, text: String, ask: String, done: String, step: Step }
pub enum Line { Ok(String), Write(Write) }
/// What setting up the rules would do, in order, without doing it. `owner`:
/// another hashstack checkout owns these rule files, so nothing is written.
pub struct Plan { owner: Option<String>, copy_core: bool, lines: Vec<Line>, cursor: bool }
impl Plan {
    pub fn notices(&self) -> Vec<String> { match &self.owner { Some(o) => vec![owned_elsewhere(o)], None if self.cursor => vec![CURSOR_NOTE.into()], None => vec![] } }
}

const CURSOR_NOTE: &str = "Cursor reads project-level rules; add AGENTS.md per project.";
fn owned_elsewhere(owner: &str) -> String { format!("your rule files are set up from the hashstack checkout at {owner}; run hashstack rules refresh from there") }

/// `text` with everything from the block's first mark to its last replaced, or None without both.
fn around(text: &str) -> Option<(&str, &str)> { let (start, end) = (text.find(MARK_BEGIN)?, text.find(MARK_END)?); Some((&text[..start], &text[end + MARK_END.len()..])) }

fn text_at(p: &str) -> R<String> { if fs::exists(p) { fs::read(p) } else { Ok(String::new()) } }

impl Cli {
    pub(super) fn shipped_core(&self) -> R<String> { self.place.root.read("core/AGENTS.md") }
    /// The personal rules' text, or None when there is no file.
    pub(super) fn overlay_now(&self) -> R<Option<String>> { if fs::exists(&self.overlay_rules) { fs::read(&self.overlay_rules).map(Some) } else { Ok(None) } }
    fn installed_core(&self) -> String { join!(config_dir(self.home()), "core", "AGENTS.md") }

    /// A backup before the first rule file hashstack ever writes; `force` makes a fresh one now.
    pub(super) fn ensure_backup(&self, force: bool) -> R<()> {
        if self.backed_up.get() || (!force && !profiles::backups(&self.backup_dir)?.is_empty()) { return Ok(()) }
        let m = profiles::backup(self.home(), &self.backup_dir)?;
        self.backed_up.set(true);
        out!("backup  {} to {}", plural(m.present.len(), "rule and settings file"), join!(self.backup_dir, m.id));
        Ok(())
    }
    /// The backup a write makes first: always (`fresh`), or only when there is none yet.
    pub(super) fn backup_step(&self, fresh: bool) -> R<Vec<Step>> {
        Ok(if fresh || profiles::backups(&self.backup_dir)?.is_empty() { vec![line::backup(profiles::backed_up_files(self.home()).len(), &self.tilde(&self.backup_dir))] } else { vec![] })
    }

    /// `all`: also write rule files for agents that aren't installed yet, so
    /// their rules start set up. `overlay`: the personal rules' text as it will
    /// be (deploy add previews the pointer line it adds).
    pub(super) fn rule_plan(&self, all: bool, overlay: Option<String>) -> R<Plan> {
        let home = self.home();
        let detected = detect_agents(home, self.env());
        let wanted = |name: &str| (all && rule_file(name).is_some()) || detected.iter().any(|(n, on)| *n == name && *on);
        let file = |name: &str| join!(home, rule_file(name).unwrap_or(""));
        let core = &self.rules.core;
        // One owner per set of rule files. An installed copy defers to a
        // checkout whose rules are already set up, rather than adding its own
        // core beside it or refreshing blocks with an older core.
        let claude = file("claude");
        let owner = if !self.in_place && fs::exists(&claude) { checkout_set_up_in(&fs::read(&claude)?, &self.place.root) } else { None };
        let mut plan = Plan { owner, copy_core: false, lines: vec![], cursor: wanted("cursor") };
        if plan.owner.is_some() { return Ok(plan) }
        let shipped = self.shipped_core()?;
        plan.copy_core = !self.in_place && (!fs::exists(core) || fs::read(core)? != shipped);

        if wanted("claude") {
            let f = claude;
            let existing = text_at(&f)?;
            // A checkout takes over from an installed copy's core instead of importing both.
            let installed = import_of(&self.installed_core());
            let kept = if self.in_place { existing.split('\n').filter(|l| *l != installed).collect::<Vec<_>>().join("\n").trim_start_matches('\n').to_string() } else { existing.clone() };
            let missing: Vec<String> = [Some(import_of(core)), overlay.as_ref().map(|_| import_of(&self.overlay_rules))].into_iter().flatten().filter(|l| !kept.contains(l.as_str())).collect();
            plan.lines.push(if missing.is_empty() && kept == existing { Line::Ok(format!("ok      {f} already imports the core")) } else {
                let text = if missing.is_empty() { kept } else { format!("{}\n\n{kept}", missing.join("\n")) };
                Line::Write(Write { text, ask: format!("Point {f} at the hashstack core?"), done: format!("set up  {f}"), step: line::point_rules(&self.tilde(&f)), file: f })
            });
        }
        for name in ["codex", "gemini"] {
            if !wanted(name) { continue }
            let f = file(name);
            let existing = text_at(&f)?;
            // Core text plus the personal rules, embedded for agents without imports.
            let block = format!("{MARK_BEGIN}\n{shipped}{}\n{MARK_END}\n", overlay.as_ref().map_or(String::new(), |o| format!("\n{o}")));
            let shown = self.tilde(&f);
            plan.lines.push(if existing.contains(MARK_BEGIN) {
                let updated = around(&existing).map_or(existing.clone(), |(before, after)| format!("{before}{block}{}", after.strip_prefix('\n').unwrap_or(after)));
                if updated == existing { Line::Ok(format!("ok      {f}")) } else { Line::Write(Write { text: updated, ask: format!("Refresh hashstack block in {f}?"), done: format!("updated {f}"), step: line::refresh_rules(&shown), file: f }) }
            } else { Line::Write(Write { text: format!("{block}\n{existing}"), ask: format!("Prepend hashstack core block to {f}?"), done: format!("set up  {f}"), step: line::prepend_rules(&shown), file: f }) });
        }
        Ok(plan)
    }

    /// A rule plan's steps, with the backup the first write makes (`fresh`: one is made first in any case).
    pub(super) fn rule_steps(&self, p: &Plan, fresh: bool) -> R<Vec<Step>> {
        let mut steps = if fresh { self.backup_step(true)? } else { vec![] };
        if p.owner.is_some() { return Ok(steps) }
        if p.copy_core { steps.push(line::copy_core(&self.tilde(&self.rules.core))) }
        let writes: Vec<Step> = p.lines.iter().filter_map(|l| if let Line::Write(w) = l { Some(w.step.clone()) } else { None }).collect();
        if !fresh && !writes.is_empty() { steps.extend(self.backup_step(false)?) }
        steps.extend(writes);
        Ok(steps)
    }

    pub(super) fn set_up_rules(&self, yes: bool, all: bool, fresh_backup: bool) -> R<()> {
        if fresh_backup { self.ensure_backup(true)? }
        let plan = self.rule_plan(all, self.overlay_now()?)?;
        if let Some(o) = &plan.owner { out!("ok      {}", owned_elsewhere(o)); return Ok(()) }
        if plan.copy_core {
            let core = &self.rules.core;
            fs::mkdirs_for(core)?;
            fs::write(core, &self.shipped_core()?)?;
            self.rules_written.set(true);
            out!("copied  core to {core}");
        }
        for l in &plan.lines {
            match l {
                Line::Ok(text) => out!("{text}"),
                Line::Write(w) => if confirm(&w.ask, yes) {
                    self.ensure_backup(false)?;
                    fs::mkdirs_for(&w.file)?;
                    fs::write(&w.file, &w.text)?;
                    self.rules_written.set(true);
                    out!("{}", w.done);
                },
            }
        }
        if plan.cursor { out!("note    {CURSOR_NOTE}") }
        Ok(())
    }

    /// `rules show core|personal`: hashstack's rules as agents import them, or Your personal rules, as plain text (read-only).
    pub(super) fn cmd_rules_show(&self, which: Option<&str>, json: bool) -> R<()> {
        let (which, path) = match which { Some("core") => ("core", &self.rules.core), Some("personal") => ("personal", &self.overlay_rules), _ => { self.fail("usage: hashstack rules show core|personal [--json]"); return Ok(()) } };
        let (exists, text) = (fs::exists(path), text_at(path)?);
        if json { print_json(obj! { "which" => which, "path" => path, "exists" => exists, "text" => &text, "bytes" => text.len() }) }
        else if !exists { out!("{path} doesn't exist yet{}", if which == "personal" { "; write your own rules there and run hashstack rules refresh" } else { "; hashstack rules refresh copies it there" }) }
        else { let _ = std::io::stdout().write_all(text.as_bytes()); }
        Ok(())
    }

    /// `rules refresh` (`all` false) and `rules setup [--backup]`.
    pub(super) fn cmd_rules(&self, action: &'static str, all: bool, fresh_backup: bool, mode: Mode) -> R<()> {
        if mode.dry_run {
            let plan = self.rule_plan(all, self.overlay_now()?)?;
            dry_run(&Steps { notices: plan.notices(), ..steps_of(action, self.rule_steps(&plan, fresh_backup)?) }, mode, NOTHING);
            return Ok(());
        }
        self.set_up_rules(mode.yes, all, fresh_backup)
    }

    /// A rule file's text without hashstack's own lines: the marked block and the core and overlay imports.
    pub(super) fn without_ours(&self, text: &str) -> String {
        let t = around(text).map_or(text.to_string(), |(before, after)| format!("{before}{after}"));
        let ours = [import_of(&self.rules.core), import_of(&self.overlay_rules), import_of(&self.installed_core())];
        let left = js::lines(&t).into_iter().filter(|l| !ours.iter().any(|o| o == js::trim(l))).collect::<Vec<_>>().join("\n");
        // The blank lines it starts with go, up to the last line end among them.
        let blank = left.len() - js::trim_start(&left).len();
        left[..blank].rfind('\n').map_or(left.clone(), |i| left[i + 1..].into())
    }
    pub(super) fn has_own_rules(&self, f: &str) -> R<bool> { Ok(fs::exists(f) && !js::trim(&self.without_ours(&fs::read(f)?)).is_empty()) }
}
