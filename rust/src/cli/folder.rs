//! Custom folders (specs/folders): a profile's skills and rules in a folder of your own.

use super::*;
use crate::agents::import_of;
use crate::folder_agent::*;
use crate::folders::*;
use crate::manifest::load_manifest;
use crate::stack_state::check_pick;
use crate::steps::{step, step_text, Op};
use crate::types::Scope;

const USE: &str = "usage: hashstack folder list | add <path> --profile <name> [--agent claude|codex|gemini] [--follow] | apply <path> | follow <path> on|off | remove <path>";
fn state_words(state: &str) -> &'static str {
    match state {
        "upToDate" => "up to date",
        "changed" => "its profile or hashstack's versions changed: apply it to update",
        "damaged" => "damaged: apply it to repair",
        _ => "nothing written yet: apply it",
    }
}

impl Cli {
    /// What `profile` puts in a folder now.
    fn folder_contents(&self, profile: &str, agent: Option<&'static str>) -> R<Contents> {
        let dir = join!(self.profiles_dir, profile);
        if !pat::profile_name(profile) || !fs::exists(&dir) { bail!("no saved profile {profile}; hashstack profile list shows them") }
        let manifest = load_manifest(&self.place.root)?;
        contents_of(profile, &Sources {
            manifest: &manifest, connectors: &load_connectors(&self.place.root, &manifest)?, dir: &dir, stack: profiles::read_stack(&self.profiles_dir, profile)?.as_ref(),
            core: &self.shipped_core()?, personal: self.overlay_now()?.as_deref(), personal_import: &import_of(&self.overlay_rules), listed: &|r| check_pick(self.home(), &manifest, r).is_ok(), agent,
        })
    }

    fn folder_state(&self, f: &Folder, want: &Contents) -> R<&'static str> { match f.agent { Some(a) => agent_state_of(&f.path, a, want), None => state_of(&f.path, want) } }
    /// Where a backup made of a folder's own files is, as shown.
    fn folder_backup(&self, id: &str) -> String { self.tilde(&join!(folder_backups(self.home()), id)) }

    fn folder_list(&self, json: bool) -> R<()> {
        let rows: Vec<(Folder, R<&'static str>)> = read_folders(self.home())?.into_iter().map(|f| { let s = self.folder_contents(&f.profile, f.agent).and_then(|c| self.folder_state(&f, &c)); (f, s) }).collect();
        if json {
            print_json(arr(&rows, |(f, s)| obj! { "path" => &f.path, "profile" => &f.profile }.maybe("agent", f.agent).maybe("follow", f.follow.then_some(true)).with("state", *s.as_ref().unwrap_or(&"error")).maybe("error", s.as_ref().err().map(|e| e.msg.clone())).into()));
            return Ok(());
        }
        if rows.is_empty() { out!("no folders yet. hashstack folder add <path> --profile <name> puts a profile's skills and rules in one.") }
        for (f, s) in rows { out!("  {}  {}  {}", self.tilde(&f.path), format!("{}{}{}", f.profile, f.agent.map_or(String::new(), |a| format!(" ({a})")), if f.follow { ", following" } else { "" }), match s { Ok(s) => state_words(s).into(), Err(e) => e.msg }) }
        Ok(())
    }

    /// Writes `want` into a folder, under the writer lock.
    fn put_folder(&self, f: &Folder, want: &Contents) -> R<()> {
        let said = |b: &Batch| out!("install {} from {}", b.skills.iter().map(|x| x.name.as_str()).collect::<Vec<_>>().join(", "), b.repo);
        let Some(a) = f.agent else { return write_folder(self.home(), &f.path, want, self.env(), true, &said) };
        if let Some(b) = write_agent_folder(self.home(), &f.path, a, want, self.env(), true, &said)? { out!("what was replaced is in {}", self.folder_backup(&b)) }
        Ok(())
    }

    /// Brings each following folder that is behind its profile up to date, after a command that changed something.
    /// Never over a person's own changes, and never failing that command.
    pub(super) fn follow_folders(&self) {
        // `folder list` says what is wrong with a list that can't be read.
        for f in read_folders(self.home()).unwrap_or_default().into_iter().filter(|f| f.follow) {
            let shown = self.tilde(&f.path);
            let bring = || -> R<bool> {
                if let Some(a) = f.agent { check_agent_folder(self.home(), &check_folder(self.home(), &f.path)?, a)? }
                let want = self.folder_contents(&f.profile, f.agent)?;
                let state = self.folder_state(&f, &want)?;
                if state == "upToDate" { return Ok(false) }
                let theirs = match f.agent { Some(a) if state == "changed" => !clearing(&f.path, a, &want)?.theirs.is_empty(), _ => false };
                if state != "changed" || theirs { bail!("something in it was changed or is missing; hashstack folder apply {shown} shows what it would do") }
                let _held = acquire(self.home(), &format!("folder apply {}", f.path))?;
                self.put_folder(&f, &want).map(|()| true)
            };
            match fs::caught(bring) {
                Ok(true) => out!("updated {shown}, which follows {}", f.profile),
                Ok(false) => {}
                Err(e) => eout!("couldn't update {shown}, which follows {}: {e}", f.profile),
            }
        }
    }

    /// `folder list|add|apply|follow|remove`.
    pub(super) fn cmd_folder(&self, rest: &[String], mode: Mode) -> R<()> {
        let home = self.home();
        let sub = rest.first().map_or("list", String::as_str);
        if sub == "list" || sub == "--json" { return self.folder_list(has(rest, "--json")) }
        let [at, at_agent] = ["--profile", "--agent"].map(|o| rest.iter().position(|a| a == o));
        let [named, asked] = [at, at_agent].map(|at| at.and_then(|i| rest.get(i + 1)).map(String::as_str).filter(|n| !n.is_empty()));
        let asked = asked.and_then(rule_agent);
        let switched: Vec<&str> = if sub == "follow" { rest.iter().map(String::as_str).filter(|a| ["on", "off"].contains(a)).collect() } else { vec![] };
        let given: Vec<&str> = rest.iter().enumerate().filter(|(i, a)| *i > 0 && !is_flag(a) && [at, at_agent].iter().flatten().all(|at| *i != at + 1) && !switched.contains(&a.as_str())).map(|(_, a)| a.as_str()).collect();
        let [given] = given[..] else { bail!("{USE}") };
        if !["add", "apply", "follow", "remove"].contains(&sub) || (sub == "follow") != (switched.len() == 1) || (has(rest, "--follow") && sub != "add") || given.is_empty() || (sub == "add") != at.is_some() || (at.is_some() && named.is_none()) || (at_agent.is_some() && (sub != "add" || asked.is_none())) { bail!("{USE}") }
        let list = read_folders(home)?;
        // A folder that has gone, or whose parent has, can still be taken off the list.
        let path = if sub == "remove" && list.iter().any(|f| f.path == given) { given.to_string() } else { check_folder(home, given)? };
        let have = list.into_iter().find(|f| f.path == path);
        if sub != "add" && have.is_none() { bail!("{given} isn't one of your folders; hashstack folder list shows them") }
        let shown = self.tilde(&path);
        let agent = asked.or(have.as_ref().and_then(|f| f.agent));
        match agent {
            None => check_ours(&path)?,
            Some(a) if sub != "remove" || fs::exists(&path) => check_agent_folder(home, &path, a)?,
            Some(_) => {}
        }
        let others = || -> R<Vec<Folder>> { Ok(read_folders(home)?.into_iter().filter(|f| f.path != path).collect()) };

        if sub == "remove" {
            let mut notices = Vec::new();
            if let Some(a) = agent {
                let r = removing(&path, a)?;
                let (it, stay) = if r.left.len() == 1 { ("it", "it stays") } else { ("them", "they stay") };
                if !r.left.is_empty() { notices.push(format!("{} changed since hashstack wrote {it}, so {stay}", r.left.join(", "))) }
                if !r.backups.is_empty() { notices.push(format!("what hashstack replaced here is kept in {}", r.backups.iter().map(|b| self.folder_backup(b)).collect::<Vec<_>>().join(", "))) }
            }
            let s = Steps { notices, ..steps_of("folder-remove", vec![line::folder_remove(&shown)]) };
            if dry_run(&s, mode, NOTHING) { return Ok(()) }
            print_steps(&s, NOTHING);
            if !confirm(&format!("Take hashstack's files out of {shown}?"), mode.yes) { return Ok(()) }
            let held = acquire(home, &format!("folder remove {path}"))?;
            match agent { Some(a) => clear_agent_folder(&path, a)?, None => clear_folder(&path)? }
            save_folders(home, &others()?)?;
            drop(held);
            out!("removed {shown} from your folders");
            return Ok(());
        }

        if sub == "follow" {
            let (on, had) = (switched[0] == "on", have.as_ref().is_some_and(|f| f.follow));
            let profile = have.map_or(String::new(), |f| f.profile);
            let s = steps_of("folder-follow", if on == had { vec![] } else { vec![line::folder_follow(&shown, &profile, on)] });
            let same = if on { format!("{shown} already follows {profile}") } else { format!("{shown} doesn't follow its profile") };
            if dry_run(&s, mode, &same) { return Ok(()) }
            print_steps(&s, &same);
            if s.steps.is_empty() || !confirm(&if on { format!("Let {shown} follow {profile}?") } else { format!("Stop {shown} following {profile}?") }, mode.yes) { return Ok(()) }
            let held = acquire(home, &format!("folder follow {path}"))?;
            save_folders(home, &read_folders(home)?.into_iter().map(|f| Folder { follow: if f.path == path { on } else { f.follow }, ..f }).collect::<Vec<_>>())?;
            drop(held);
            if on { out!("{shown} follows {profile}") } else { out!("{shown} no longer follows {profile}") }
            return Ok(());
        }

        let followed = have.as_ref().is_some_and(|f| f.follow);
        let had = have.map(|f| f.profile);
        let Some(profile) = named.map(String::from).or(had.clone()) else { bail!("{USE}") };
        let folder = Folder { path: path.clone(), profile: profile.clone(), agent, follow: followed || has(rest, "--follow") };
        let want = self.folder_contents(&profile, agent)?;
        let state = self.folder_state(&folder, &want)?;
        let mut steps = Vec::new();
        let settled = state == "upToDate" && had.as_ref() == Some(&profile);
        if !settled {
            for b in batches(&want.skills) {
                let op = Op::Install { names: b.skills.iter().map(|x| x.name.clone()).collect(), refs: b.skills.iter().map(|x| x.r.clone()).collect(), repo: b.repo, pin: b.commit, scope: Scope::Project(shown.clone()) };
                steps.push(step("install", step_text(&op, &|_| None)));
            }
            if !want.rules.is_empty() { steps.push(line::folder_rules(&want.rules.iter().map(|r| r.file.trim_start_matches("rules/")).collect::<Vec<_>>(), &shown)) }
            if let Some(a) = agent {
                let c = clearing(&path, a, &want)?;
                let gone: Vec<String> = c.gone.into_iter().filter(|p| !c.theirs.contains(p)).collect();
                if !c.theirs.is_empty() { steps.push(line::folder_replace(&c.theirs, &shown, &self.tilde(&folder_backups(home)))) }
                if !gone.is_empty() { steps.push(line::folder_drop(&gone, &shown)) }
                steps.push(line::folder_record(&shown));
            } else { steps.push(line::folder_use(&shown, state != "notWritten")) }
        }
        if folder.follow && !followed { steps.push(line::folder_follow(&shown, &profile, true)) }
        let mut notices = Vec::new();
        if state == "damaged" { notices.push(format!("the files hashstack put in {shown} were changed or are missing; this writes them again")) }
        if want.personal { notices.push("the rule files include your personal rules".into()) }
        if profiles::profiles(&self.profiles_dir)?.active.as_ref() == Some(&profile) { notices.push(format!("{profile} is your active profile: this uses what was last saved in it (hashstack profile save {profile} saves your setup as it is now)")) }
        if state == "notWritten" && holds_others(&path)? { notices.push(format!("{shown} already holds other files; hashstack {} and leaves the rest alone", if agent.is_some() { "changes only what is listed here" } else { "adds hashstack.json and versions/" })) }
        if agent == Some("codex") && !want.skills.is_empty() { notices.push("Codex's own docs don't say it reads skills from this folder, so check that they show up there".into()) }
        let s = Steps { warnings: want.warnings.clone(), notices, excluded: want.left_out.iter().map(|l| format!("{}: {}", l.name, l.reason)).collect(), ..steps_of(if sub == "add" { "folder-add" } else { "folder-apply" }, steps) };
        let empty = format!("{shown} is up to date");
        if dry_run(&s, mode, &empty) { return Ok(()) }
        print_steps(&s, &empty);
        if s.steps.is_empty() || !confirm(&format!("Put the profile {profile} in {shown}? This computer's own setup stays as it is."), mode.yes) { return Ok(()) }
        let held = acquire(home, &format!("folder {sub} {path}"))?;
        if !settled { self.put_folder(&folder, &want)? }
        let mut list = others()?;
        list.push(folder);
        save_folders(home, &list)?;
        drop(held);
        out!("done: {shown} holds {profile}");
        Ok(())
    }
}
