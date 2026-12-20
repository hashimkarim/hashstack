//! Profiles: whole setups saved and switched, and putting a backup back.

use super::*;
use crate::agents::RULE_FILES;
use crate::manifest::load_manifest;
use crate::profiles::*;
use crate::steps::key_label;
use crate::types::Chosen;

impl Cli {
    pub(super) fn cmd_restore(&self, id: Option<&str>, mode: Mode) -> R<()> {
        let home = self.home();
        let Some(id) = id.filter(|i| !i.is_empty()) else {
            self.fail("usage: hashstack restore <id>   (a removed skill's backup id, listed below, or a rule-file backup id from hashstack backup list)\n");
            return self.list_skill_store();
        };
        if pat::skill_backup_id(id) { return self.cmd_skill("restore", Some(id), mode) }
        if !backups(&self.backup_dir)?.iter().any(|b| b.id == id) { self.fail(format!("no backup {id}; hashstack backup list shows them")); return Ok(()) }
        let (put, removed) = restore_plan(home, &self.backup_dir, id)?;
        let shown = |p: &str| self.tilde(&join!(home, p));
        let mut steps = self.backup_step(true)?;
        steps.extend(put.iter().map(|p| line::backup_put(&shown(p))));
        steps.extend(removed.iter().map(|p| line::backup_remove(&shown(p))));
        let s = Steps { excluded: NEVER_RESTORED.iter().map(|p| line::never_restored(&shown(p))).collect(), ..steps_of("backup-restore", steps) };
        if dry_run(&s, mode, NOTHING) || !confirm(&format!("Put back backup {id}? Your current files are backed up first."), mode.yes) { return Ok(()) }
        let held = acquire(home, &format!("restore {id}"))?;
        self.ensure_backup(true)?;
        restore(home, &self.backup_dir, id)?;
        drop(held);
        out!("restored {id}");
        Ok(())
    }

    /// Your rule files become one profile, hashstack's rules another (the setup's "profiles" choice).
    pub(super) fn cmd_profile_split(&self, mode: Mode) -> R<()> {
        let (home, dir) = (self.home(), &self.profiles_dir);
        let mut steps = self.backup_step(true)?;
        steps.extend(line::profile_split(&outgoing_name(dir)?, &free_name(dir, "hashstack")));
        steps.push(line::set_up_rules(&rule_files_shown()));
        if dry_run(&steps_of("rules-profiles", steps), mode, NOTHING) { return Ok(()) }
        if !confirm("Save your rule files as a profile and give hashstack's rules a profile of their own?", mode.yes) { return Ok(()) }
        let _held = acquire(home, "profile split")?;
        self.ensure_backup(true)?;
        let mine = outgoing_name(dir)?;
        let stack = self.snapshot_now()?;
        save_profile(home, dir, &mine, &stack)?;
        let ours = free_name(dir, "hashstack");
        new_profile(home, dir, &ours, false, None)?;
        use_profile(home, dir, &ours, &stack)?;
        // After the switch, which saved the live files into it: your profile holds
        // only your rules, even if an earlier run merged hashstack's in.
        for (_, rel) in RULE_FILES {
            let kept = join!(dir, mine, rel);
            if !fs::exists(&kept) { continue }
            let own = self.without_ours(&fs::read(&kept)?);
            if js::trim(&own).is_empty() { fs::rm(&kept)? } else { fs::write(&kept, &own)? }
        }
        self.set_up_rules(true, true, false)?;
        save_profile(home, dir, &ours, &stack)?;
        out!("\nprofiles: your rules are in \"{mine}\", hashstack's in \"{ours}\" (active).");
        out!("switch back any time: hashstack profile use {mine}");
        Ok(())
    }

    /// Saved profiles, and the shipped examples not created yet (`profile use` creates one on first use).
    pub(super) fn profile_list(&self) -> R<(Profiles, Vec<String>)> {
        let p = profiles(&self.profiles_dir)?;
        let examples = example_names(&self.place.root).into_iter().filter(|n| !p.list.iter().any(|(x, _)| x == n)).collect();
        Ok((p, examples))
    }

    /// The stack choices a profile saves now.
    fn snapshot_now(&self) -> R<StackProfile> { Ok(stack_snapshot(&self.config()?, &load_manifest(&self.place.root)?, &self.plugins())) }

    /// `profile use <name>`: under the writer lock, back up, save the outgoing
    /// profile, swap the rule files, write config, then make the disk match. A
    /// failure leaves config pointing at the target; using it again finishes the
    /// job. A shipped example is created on first use. A dry run only previews.
    fn cmd_profile_use(&self, name: &str, mode: Mode) -> R<()> {
        let (home, dir) = (self.home(), &self.profiles_dir);
        let saved = fs::exists(&join!(dir, name));
        let shipped = if saved { None } else { example(&self.place.root, name)? };
        if !saved && shipped.is_none() { bail!("no profile {name}") }
        let prof = if saved { read_stack(dir, name)? } else { shipped.clone() };
        // The target for config as it is, and its plan.
        let aim = |was: &StackConfig| -> R<Option<(Target, Plan)>> {
            let Some(prof) = &prof else { return Ok(None) };
            let t = profile_config(was, prof, &load_manifest(&self.place.root)?, &self.plugins());
            let p = self.stack_plan(t.next.clone(), Some(was))?;
            Ok(Some((t, p)))
        };
        let target = aim(&self.config()?)?;
        let kept_as = outgoing_name(dir)?;
        let mut before = self.backup_step(false)?;
        before.extend([line::profile_keep(&kept_as, kept_as == name), line::profile_use(name)]);
        if shipped.is_some() { before.push(line::set_up_rules(&rule_files_shown())) }
        let shown = match target {
            None => Steps { notices: vec!["this profile holds rule files only; your skills stay as they are".into()], ..steps_of("profile-use", before) },
            Some((t, p)) => { let v = p.steps("profile-use", before); Steps { warnings: [t.warnings, v.warnings.clone()].concat(), notices: [t.notices, v.notices.clone()].concat(), ..v } }
        };
        if dry_run(&shown, mode, NOTHING) { return Ok(()) }
        print_steps(&shown, NOTHING);
        let _held = acquire(home, &format!("profile use {name}"))?;
        self.ensure_backup(false)?;
        if let Some(s) = &shipped { new_profile(home, dir, name, false, Some(s))? }
        // Config as it is now, under the lock: a change saved since the preview is the one switched from.
        let was = self.config()?;
        let next = match &prof { Some(p) => Some(profile_config(&was, p, &load_manifest(&self.place.root)?, &self.plugins()).next), None => None };
        let saved_as = use_profile(home, dir, name, &self.snapshot_now()?)?;
        if let Some(cfg) = &next { self.save(cfg)? }
        if let Some(s) = &shipped {
            self.set_up_rules(true, true, false)?;
            save_profile(home, dir, name, s)?;
        }
        if saved_as != name { out!("saved current setup as \"{saved_as}\"") }
        out!("active: {name} (agents read it from their next session)");
        // Planned again under the lock, against the disk as it is now.
        let Some(cfg) = next else { return Ok(()) };
        let p = self.stack_plan(cfg, Some(&was))?;
        if p.ops.is_empty() { Ok(()) } else { self.run_plan(&p, &format!("hashstack profile use {name}")) }
    }

    /// `profile show <name>`: what a saved profile, or a shipped example not created yet, holds (read-only).
    fn profile_show(&self, name: &str, json: bool) -> R<()> {
        let dir = &self.profiles_dir;
        let saved = fs::exists(&join!(dir, name));
        let stack = if saved { read_stack(dir, name)? } else { example(&self.place.root, name)? };
        if !saved && stack.is_none() { bail!("no profile {name}") }
        let all = profiles(dir)?;
        let held = all.list.into_iter().find(|(n, _)| n == name).map_or(vec![], |(_, a)| a);
        let active = all.active.as_deref() == Some(name);
        if json {
            let stack = stack.map(|p| p.fields(arr(&p.stack.disabled, |k| obj! { "key" => k.json(), "label" => key_label(k) }.into())));
            print_json(obj! { "name" => name, "active" => active, "example" => !saved, "ruleFiles" => arr(&held, |a| obj! { "agent" => *a, "path" => rule_file_shown(a) }.into()), "stack" => stack });
            return Ok(());
        }
        out!("{name}{}{}", if active { " (active)" } else { "" }, if saved { String::new() } else { format!(" (example: hashstack profile use {name} creates it)") });
        out!("  rule files  {}", or_none(&held.iter().map(|a| rule_file_shown(a)).collect::<Vec<_>>().join(", "), "none"));
        let Some(StackProfile { stack: s, .. }) = stack else { out!("  stack       not saved: switching to it leaves your skills as they are"); return Ok(()) };
        out!("  categories{}", if s.categories.is_empty() { "  none" } else { "" });
        for (id, c) in s.categories.iter() {
            out!("    {} {}", pad_end(id, 10), match c.view() { Chosen::Off => "off".into(), Chosen::Preset(p) => format!("preset {p}"), Chosen::OwnMix(l) => format!("your own mix: {}", or_none(&l.join(", "), "nothing")) });
        }
        out!("  connected   {}", or_none(&s.connected.join(", "), "none"));
        out!("  disabled    {}", or_none(&s.disabled.iter().map(key_label).collect::<Vec<_>>().join(", "), "none"));
        out!("  plugins     {}", or_none(&s.plugins.iter().map(|(id, on)| format!("{id} {}", if *on { "enabled" } else { "disabled" })).collect::<Vec<_>>().join(", "), "none"));
        Ok(())
    }

    pub(super) fn cmd_profile(&self, rest: &[String], mode: Mode) -> R<()> {
        let (home, dir) = (self.home(), &self.profiles_dir);
        let sub = rest.first().map_or("", String::as_str);
        if sub.is_empty() || sub == "list" {
            let (Profiles { active, list }, examples) = self.profile_list()?;
            if list.is_empty() { out!("no profiles yet. hashstack profile save <name> stores your current rule files and stack.") }
            for (n, agents) in list { out!("  {} {} {}", if Some(&n) == active.as_ref() { "*" } else { " " }, pad_end(&n, 20), or_none(&agents.join(", "), "no rule files")) }
            for n in examples { out!("    {} example (hashstack profile use {n} creates it)", pad_end(&n, 20)) }
            return Ok(());
        }
        let Some(name) = words_of(&rest[1..]).first().copied().filter(|n| !n.is_empty()) else { bail!("usage: hashstack profile {sub} <name>") };
        if !pat::profile_name(name) { bail!("profile names are lowercase letters, digits and dashes, like work or my-setup") }
        let empty = has(rest, "--empty");
        let (action, preview) = match sub {
            "use" => return self.cmd_profile_use(name, mode),
            "show" => return self.profile_show(name, has(rest, "--json")),
            "save" => ("profile-save", line::profile_save(name, fs::exists(&join!(dir, name)) && profiles(dir)?.active.as_deref() != Some(name))),
            "new" => { check_new(dir, name)?; ("profile-new", line::profile_new(name, empty)) }
            "remove" => { check_remove(dir, name)?; ("profile-remove", line::profile_remove(name)) }
            _ => bail!("usage: hashstack profile list|show|use|save|new|remove <name>"),
        };
        if dry_run(&steps_of(action, vec![preview]), mode, NOTHING) { return Ok(()) }
        let _held = acquire(home, &format!("profile {sub} {name}"))?;
        match sub {
            "save" => { save_profile(home, dir, name, &self.snapshot_now()?)?; out!("saved current rule files and stack as \"{name}\" (active)") }
            "new" => {
                let stack = if empty { None } else { Some(self.snapshot_now()?) };
                new_profile(home, dir, name, !empty, stack.as_ref())?;
                out!("created {name}{}. hashstack profile use {name} switches to it.", if empty { " (empty)" } else { " from your current rule files and stack" });
            }
            _ => { remove_profile(dir, name)?; out!("removed {name}") }
        }
        Ok(())
    }
}
