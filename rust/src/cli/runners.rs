//! `hashstack runners` (src/cli.ts, specs/runners/README.md).

use super::*;
use crate::runners::{self, Port};
use crate::steps::step;

const RUNNERS_USAGE: &str = "usage:
  hashstack runners list [--all] [--json]
  hashstack runners add <owner/repo> --on <machine> [--label L]... [--keep-on]
  hashstack runners remove|sleep|wake <owner/repo> --on <machine>
  hashstack runners keep-on <owner/repo> --on <machine> on|off
  hashstack runners tick

A machine is a deploy target of kind windows-runner. Private repositories only.
The label is windows-ci unless you name others: use it as runs-on.";

impl Cli {
    fn runner_port(&self) -> Port<'_> { Port { home: self.home(), env: self.env(), root: &self.place.root } }

    fn runners_list(&self, all: bool, json: bool) -> R<()> {
        let p = self.runner_port();
        let s = runners::load(self.home())?;
        let managed = runners::runners(&s);
        let mine: Vec<String> = managed.iter().map(|r| r.text("repo")).collect();
        let mut repos = s.get("repos").and_then(Json::strs).unwrap_or_default();
        if all {
            if !json { out!("Asking GitHub about every repository you own. This takes a little while.") }
            repos = p.repos_with_runners()?.into_iter().filter(|r| !mine.contains(r)).collect();
            runners::save(self.home(), &runners::load(self.home())?.with("repos", &repos))?;
        }
        let mut names = mine;
        names.extend(repos);
        js::sort(&mut names);
        names.dedup();
        let mut shown = Vec::new();
        for repo in &names {
            let live = p.runners_of(repo)?;
            let ours: Vec<&Obj> = managed.iter().filter(|m| m.str("repo") == Some(repo)).collect();
            let doing = |r: &runners::GitHubRunner| if r.busy { "running a job".to_string() } else { r.status.clone() };
            let mut rows: Vec<Obj> = ours.iter().map(|m| {
                let r = live.iter().find(|x| m.str("name") == Some(&x.name));
                let state = if m.has("asleep") { "asleep".into() } else { r.map_or("not on GitHub".into(), doing) };
                obj! { "name" => m.text("name"), "state" => state, "labels" => &r.map_or_else(|| runners::labels(m), |r| r.labels.clone()), "machine" => m.text("machine"), "keepOn" => m.has("keepOn"), "ours" => true }
            }).collect();
            rows.extend(live.iter().filter(|x| !ours.iter().any(|m| m.str("name") == Some(&x.name))).map(|r| obj! { "name" => &r.name, "state" => doing(r), "labels" => &r.labels, "machine" => Json::Null, "keepOn" => false, "ours" => false }));
            shown.push((repo, rows));
        }
        if json { print_json(arr(&shown, |(repo, rows)| obj! { "repo" => *repo, "runners" => arr(rows, |r| r.into()) }.into())); return Ok(()) }
        if shown.is_empty() { out!("No runners known here. hashstack runners list --all looks through every repository you own.") }
        for (repo, rows) in &shown {
            out!("{repo}");
            if rows.is_empty() { out!("  no runners any more") }
            for r in rows {
                let whose = if r.str("machine").is_none() { "  (not added by hashstack)".into() } else { format!("  (on {}{})", r.text("machine"), if r.get("keepOn").and_then(Json::as_bool) == Some(true) { ", kept on" } else { "" }) };
                out!("  {} {} {}{whose}", pad_end(&r.text("name"), 28), pad_end(&r.text("state"), 14), runners::labels(r).join(", "));
            }
        }
        Ok(())
    }

    pub(super) fn cmd_runners(&self, rest: &[String], mode: Mode) -> R<()> {
        let sub = rest.first().map_or("list", String::as_str);
        let (mut args, mut labels, mut on, mut keep_on) = (Vec::new(), Vec::new(), None, false);
        let mut left = rest.iter().skip(1);
        while let Some(a) = left.next() {
            match a.as_str() {
                "--on" | "--label" => {
                    let Some(v) = left.next().filter(|v| !v.is_empty() && !is_flag(v)) else { bail!("{a} needs a value") };
                    if a == "--on" { on = Some(v.clone()) } else { labels.push(v.clone()) }
                }
                "--keep-on" => keep_on = true,
                "--all" | "--json" | "--yes" | "-y" | "--dry-run" => {}
                _ if is_flag(a) => bail!("unknown option {a}\n{RUNNERS_USAGE}"),
                _ => args.push(a.as_str()),
            }
        }
        let p = self.runner_port();
        let home = self.home();
        let profiles = || deploy::load(&self.deploy_files().path);
        if sub == "list" { return self.runners_list(has(rest, "--all"), has(rest, "--json")) }
        if sub == "tick" {
            let Some(_held) = runners::lock(home)? else { out!("another hashstack is changing runners; the next look is in 2 minutes"); return Ok(()) };
            for x in p.tick(&profiles()?, &|line| out!("{line}"))? { self.fail(x) }
            return Ok(());
        }
        let action = match sub { "add" => "runners-add", "remove" => "runners-remove", "sleep" => "runners-sleep", "wake" => "runners-wake", "keep-on" => "runners-keep-on", _ => bail!("{RUNNERS_USAGE}") };
        let value = args.get(1).copied();
        let (Some(repo), Some(on)) = (args.first().copied(), on) else { bail!("{RUNNERS_USAGE}") };
        if (sub == "keep-on") != matches!(value, Some("on" | "off")) { bail!("{RUNNERS_USAGE}") }
        let turn_on = value == Some("on");
        let machine = runners::machine_of(&profiles()?, &on, home)?;
        let s = runners::load(home)?;
        let timers = cfg!(target_os = "linux");
        let timer = timers && p.timer_on()?;
        if labels.is_empty() { labels.push("windows-ci".into()) }
        let planned = if sub == "add" { Some(p.plan_add(&s, repo, &machine, &labels, keep_on)?) } else { None };
        let foreign = planned.as_ref().is_some_and(|(_, mine)| !mine);
        let Some(m) = planned.map(|(m, _)| m).or_else(|| runners::find(&s, repo, &on)) else { bail!("hashstack didn't add a runner for {repo} on {on}") };
        let (name, repo, labels) = (m.text("name"), m.text("repo"), runners::labels(&m));
        let asleep = m.has("asleep");
        let mut steps = Vec::new();
        match sub {
            "add" => {
                steps.push(step("install", format!("Set up a runner for {repo} on {on}, named {name}, with {} {}", if labels.len() == 1 { "the label" } else { "the labels" }, labels.join(", "))));
                steps.push(step("write", format!("Let it take only {} and v* tags, one job at a time on {on}", m.text("branch"))));
                if timers && !timer { steps.push(step("write", "Look for waiting jobs every 2 minutes while this computer is on, with a timer of your own user")) }
            }
            "remove" => {
                steps.push(step("remove", format!("Stop {name} and delete its folder on {on}, with what its jobs built there")).destructive());
                steps.push(step("remove", format!("Take {name} off {repo} on GitHub")).destructive());
                if timer && runners::runners(&s).len() == 1 { steps.push(step("remove", "Take out the timer that looks for waiting jobs")) }
            }
            "sleep" if !asleep => steps.push(step("disable", format!("Stop {name} on {on} until a job waits for it"))),
            "wake" if asleep => steps.push(step("enable", format!("Start {name} on {on}"))),
            "keep-on" if m.has("keepOn") != turn_on => steps.push(step("write", if turn_on { format!("Never put {name} to sleep by itself") } else { format!("Put {name} to sleep after {} days without a job", runners::IDLE_DAYS) })),
            _ => {}
        }
        let mut notices = Vec::new();
        if foreign { notices.push(format!("{repo} belongs to someone else or an organization: that needs your own answer in a terminal")) }
        if !timers && sub == "add" { notices.push("Jobs waking a runner by themselves needs Linux on this computer so far; use hashstack runners wake".into()) }
        let shown = Steps { notices, ..steps_of(action, steps) };
        const SAME: &str = "nothing to change";
        if dry_run(&shown, mode, SAME) { return Ok(()) }
        print_steps(&shown, SAME);
        if shown.steps.is_empty() { return Ok(()) }
        if foreign {
            // An answer --yes doesn't give (R5).
            let ask = format!("{repo} isn't your own. Give it a runner on {on}?");
            if !std::io::stdin().is_terminal() { bail!("{ask}\nThat needs your own answer in a terminal; --yes doesn't give it.") }
            if !confirm(&ask, false) { return Ok(()) }
        }
        if !confirm("Do this?", mode.yes) { return Ok(()) }
        let Some(_held) = runners::lock(home)? else { bail!("busy: another hashstack is changing runners. Try again in a moment.") };
        let none_left = || runners::load(home).map(|s| runners::runners(&s).is_empty());
        match sub {
            "add" => {
                if timers && !timer {
                    let exe = std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
                    p.start_timer(&[&exe, "runners", "tick"])?;
                }
                if let Err(e) = p.add(&machine, &m) {
                    if timers && none_left()? { p.stop_timer()? }
                    return Err(e);
                }
                out!("{name} is online. Use it with runs-on: {}", if labels.len() == 1 { labels[0].clone() } else { format!("[{}]", labels.join(", ")) });
            }
            "remove" => {
                p.remove(&machine, &m)?;
                if timer && none_left()? { p.stop_timer()? }
                out!("removed {name}");
            }
            "sleep" => { p.sleep(&machine, &m)?; out!("{name} is asleep") }
            "wake" => out!("{name} is online{}", if p.wake(&machine, &m)? { ", registered again" } else { "" }),
            _ => { p.keep_on(&m, turn_on)?; out!("saved") }
        }
        Ok(())
    }
}
