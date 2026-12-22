//! Custom folders (specs/folders): a profile's skills and rules in a folder of your own.

use super::*;
use crate::agents::import_of;
use crate::folders::*;
use crate::manifest::load_manifest;
use crate::stack_state::check_pick;
use crate::steps::{step, step_text, Op};
use crate::types::Scope;

const USE: &str = "usage: hashstack folder list | add <path> --profile <name> | apply <path> | remove <path>";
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
    fn folder_contents(&self, profile: &str) -> R<Contents> {
        let dir = join!(self.profiles_dir, profile);
        if !pat::profile_name(profile) || !fs::exists(&dir) { bail!("no saved profile {profile}; hashstack profile list shows them") }
        let manifest = load_manifest(&self.place.root)?;
        contents_of(profile, &Sources {
            manifest: &manifest, connectors: &load_connectors(&self.place.root, &manifest)?, dir: &dir, stack: profiles::read_stack(&self.profiles_dir, profile)?.as_ref(),
            core: &self.shipped_core()?, personal: self.overlay_now()?.as_deref(), personal_import: &import_of(&self.overlay_rules), listed: &|r| check_pick(self.home(), &manifest, r).is_ok(),
        })
    }

    fn folder_list(&self, json: bool) -> R<()> {
        let rows: Vec<(Folder, R<&'static str>)> = read_folders(self.home())?.into_iter().map(|f| { let s = self.folder_contents(&f.profile).and_then(|c| state_of(&f.path, &c)); (f, s) }).collect();
        if json {
            print_json(arr(&rows, |(f, s)| obj! { "path" => &f.path, "profile" => &f.profile, "state" => *s.as_ref().unwrap_or(&"error") }.maybe("error", s.as_ref().err().map(|e| e.msg.clone())).into()));
            return Ok(());
        }
        if rows.is_empty() { out!("no folders yet. hashstack folder add <path> --profile <name> puts a profile's skills and rules in one.") }
        for (f, s) in rows { out!("  {}  {}  {}", self.tilde(&f.path), f.profile, match s { Ok(s) => state_words(s).into(), Err(e) => e.msg }) }
        Ok(())
    }

    /// `folder list|add|apply|remove`.
    pub(super) fn cmd_folder(&self, rest: &[String], mode: Mode) -> R<()> {
        let home = self.home();
        let sub = rest.first().map_or("list", String::as_str);
        if sub == "list" || sub == "--json" { return self.folder_list(has(rest, "--json")) }
        let at = rest.iter().position(|a| a == "--profile");
        let named = at.and_then(|i| rest.get(i + 1)).map(String::as_str).filter(|n| !n.is_empty());
        let given: Vec<&str> = rest.iter().enumerate().filter(|(i, a)| *i > 0 && !is_flag(a) && at.is_none_or(|at| *i != at + 1)).map(|(_, a)| a.as_str()).collect();
        let [given] = given[..] else { bail!("{USE}") };
        if !["add", "apply", "remove"].contains(&sub) || given.is_empty() || (sub == "add") != at.is_some() || (at.is_some() && named.is_none()) { bail!("{USE}") }
        let list = read_folders(home)?;
        // A folder that has gone, or whose parent has, can still be taken off the list.
        let path = if sub == "remove" && list.iter().any(|f| f.path == given) { given.to_string() } else { check_folder(home, given)? };
        let have = list.into_iter().find(|f| f.path == path);
        if sub != "add" && have.is_none() { bail!("{given} isn't one of your folders; hashstack folder list shows them") }
        let shown = self.tilde(&path);
        check_ours(&path)?;
        let others = || -> R<Vec<Folder>> { Ok(read_folders(home)?.into_iter().filter(|f| f.path != path).collect()) };

        if sub == "remove" {
            let s = steps_of("folder-remove", vec![line::folder_remove(&shown)]);
            if dry_run(&s, mode, NOTHING) { return Ok(()) }
            print_steps(&s, NOTHING);
            if !confirm(&format!("Take hashstack's files out of {shown}?"), mode.yes) { return Ok(()) }
            let held = acquire(home, &format!("folder remove {path}"))?;
            clear_folder(&path)?;
            save_folders(home, &others()?)?;
            drop(held);
            out!("removed {shown} from your folders");
            return Ok(());
        }

        let had = have.map(|f| f.profile);
        let Some(profile) = named.map(String::from).or(had.clone()) else { bail!("{USE}") };
        let want = self.folder_contents(&profile)?;
        let state = state_of(&path, &want)?;
        let mut steps = Vec::new();
        if state != "upToDate" || had.as_ref() != Some(&profile) {
            for b in batches(&want.skills) {
                let op = Op::Install { names: b.skills.iter().map(|x| x.name.clone()).collect(), refs: b.skills.iter().map(|x| x.r.clone()).collect(), repo: b.repo, pin: b.commit, scope: Scope::Project(shown.clone()) };
                steps.push(step("install", step_text(&op, &|_| None)));
            }
            if !want.rules.is_empty() { steps.push(line::folder_rules(&want.rules.iter().map(|r| r.file.trim_start_matches("rules/")).collect::<Vec<_>>(), &shown)) }
            steps.push(line::folder_use(&shown, state != "notWritten"));
        }
        let mut notices = Vec::new();
        if state == "damaged" { notices.push(format!("the files hashstack put in {shown} were changed or are missing; this writes them again")) }
        if want.personal { notices.push("the rule files include your personal rules".into()) }
        if profiles::profiles(&self.profiles_dir)?.active.as_ref() == Some(&profile) { notices.push(format!("{profile} is your active profile: this uses what was last saved in it (hashstack profile save {profile} saves your setup as it is now)")) }
        if state == "notWritten" && holds_others(&path)? { notices.push(format!("{shown} already holds other files; hashstack adds hashstack.json and versions/ and leaves the rest alone")) }
        let s = Steps { warnings: want.warnings.clone(), notices, excluded: want.left_out.iter().map(|l| format!("{}: {}", l.name, l.reason)).collect(), ..steps_of(if sub == "add" { "folder-add" } else { "folder-apply" }, steps) };
        let empty = format!("{shown} is up to date");
        if dry_run(&s, mode, &empty) { return Ok(()) }
        print_steps(&s, &empty);
        if s.steps.is_empty() || !confirm(&format!("Put the profile {profile} in {shown}? This computer's own setup stays as it is."), mode.yes) { return Ok(()) }
        let held = acquire(home, &format!("folder {sub} {path}"))?;
        write_folder(home, &path, &want, self.env(), true, &|b| out!("install {} from {}", b.skills.iter().map(|x| x.name.as_str()).collect::<Vec<_>>().join(", "), b.repo))?;
        let mut list = others()?;
        list.push(Folder { path: path.clone(), profile: profile.clone() });
        save_folders(home, &list)?;
        drop(held);
        out!("done: {shown} holds {profile}");
        Ok(())
    }
}
