//! `hashstack deploy app`, `deploy builds` and `deploy routes` (src/cli.ts, specs/deploy/README.md).

use super::*;
use crate::apps;
use crate::routes::{self, system_name};
use crate::runners::{self, Port};
use crate::steps::step;

const APP_USAGE: &str = "usage:
  hashstack deploy app list [--json]
  hashstack deploy app show <app> [--json]
  hashstack deploy app add <app> [--repo OWNER/NAME] [--env ENV] [--build BUILD]
                                 [--method METHOD] [--on TARGET] [--with SKILL]
                                 [--needs linux|windows|macos] [--branch BRANCH]
                                 [--url URL] [--secret NAME=REF]...
  hashstack deploy app remove <app> [--env ENV]
  hashstack deploy routes <app> [--env ENV] [--on TARGET] [--json]

An environment is production unless you name another. Adding one again changes
only what you give. BUILD is github:linux, github:windows, github:macos, here,
server:TARGET or runner:LABEL. METHOD is dokploy, ssh-compose or ssh-files, as
the target allows, or publish for a store or a registry (no --on).";

impl Cli {
    pub(super) fn deploy_apps(&self, args: &[String], mode: Mode) -> R<()> {
        let json = has(args, "--json");
        let deploy::Parsed { positional, flags } = deploy::parse(args)?;
        let at = |i: usize| positional.get(i).map(String::as_str);
        let only = |known: &[&str]| -> R<()> {
            let unknown: Vec<String> = flags.keys().filter(|k| !known.contains(&k.as_str())).map(|k| format!("--{k}")).collect();
            if !unknown.is_empty() { bail!("unknown flag(s): {}\n{APP_USAGE}", unknown.join(" ")) }
            Ok(())
        };
        let last = |k: &str| flags.get(k).and_then(|l| l.last()).map(String::as_str);
        let files = self.deploy_files();
        let (profiles, all) = (deploy::load(&files.path)?, apps::load(&files.dir)?);
        let managed = runners::runners(&runners::load(self.home())?);
        let saved = |name: Option<&str>| -> R<(String, Obj)> {
            let Some(name) = name.filter(|n| !n.is_empty()) else { bail!("{APP_USAGE}") };
            match all.get(name).and_then(Json::as_obj) {
                Some(app) => Ok((name.into(), app.clone())),
                None => bail!("no app named {name}: hashstack deploy app add {} --repo me/app ...", if pat::deploy_name(name) { name } else { "<app>" }),
            }
        };
        let names = |envs: &Obj| { let mut l: Vec<String> = envs.keys().cloned().collect(); js::sort(&mut l); l };
        let has_env = |name: &str, app: &Obj, env: &str| -> R<()> {
            let envs = apps::environments(app);
            if !envs.has(env) { bail!("{name} has no environment named {env}. It has: {}", names(&envs).join(", ")) }
            Ok(())
        };

        if at(0) == Some("builds") {
            only(&[])?;
            let (builds, machines) = (routes::builds_now(&profiles), routes::runner_machines(&profiles, &managed));
            if json { print_json(obj! { "builds" => arr(&builds, routes::Build::json), "machines" => arr(&machines, routes::RunnerMachine::json) }); return Ok(()) }
            for b in &builds {
                let about = match b.runs_on { Some(on) => format!("GitHub's own, runs-on: {on}"), None if b.server.is_some() => "on the server itself".into(), None => "this computer".into() };
                out!("  {} {} {about}", pad_end(&b.id, 18), pad_end(system_name(b.system), 8));
            }
            if machines.is_empty() { return Ok(()) }
            out!("\nMachines for GitHub runners. Each repository needs its own there:");
            for m in &machines {
                let about = if !m.repos.is_empty() { format!("added for {}", m.repos.join(", ")) } else if m.can_add { format!("hashstack runners add <owner/repo> --on {}", m.name) } else { "set up by hand".into() };
                out!("  {} {} {about}", pad_end(&m.name, 18), pad_end(system_name(m.system), 8));
            }
            out!("\nhashstack deploy routes <app> asks GitHub which runners that app has.");
            return Ok(());
        }
        if at(0) == Some("routes") {
            only(&["env", "on"])?;
            let (name, app) = saved(at(1))?;
            let (env, on) = (last("env"), last("on"));
            if let Some(env) = env { has_env(&name, &app, env)? }
            if let Some(on) = on && !profiles.has(on) { bail!("no deploy target named {on}") }
            let answer = routes::ask_github(&Port { home: self.home(), env: self.env(), root: &self.place.root }, &app.text("repo"));
            let envs = env.map_or_else(|| names(&apps::environments(&app)), |e| vec![e.into()]);
            let list: Vec<routes::Routes> = envs.iter().map(|e| routes::routes_of(&name, &app, e, &profiles, &managed, &answer, on)).collect();
            if json { print_json(arr(&list, routes::Routes::json)); return Ok(()) }
            for (i, r) in list.iter().enumerate() { if i > 0 { out!("") } r.print() }
            return Ok(());
        }
        let keep = |next: &Obj| -> R<()> { apps::save(&files.dir, next)?; deploy::write_doc(&files.dir, &files.doc, &profiles) };
        match at(1) {
            None | Some("list") => {
                only(&[])?;
                if json { print_json(&all) }
                else if all.is_empty() { out!("no apps yet. hashstack deploy app add <app> --repo me/app --build github:linux --method ssh-compose --on <target>") }
                else { routes::print_apps(&all) }
            }
            Some("show") => {
                only(&[])?;
                let (name, app) = saved(at(2))?;
                if json { print_json(obj! { "name" => &name }.spread(&app)) } else { out!("{}", apps::render_app(&name, &app)) }
            }
            Some("add") => {
                only(&["repo", "env", "build", "method", "on", "with", "needs", "branch", "url", "secret"])?;
                let Some(name) = at(2).filter(|n| !n.is_empty()) else { bail!("{APP_USAGE}") };
                let plan = match routes::plan_app(&all, &profiles, name, &flags) { Ok(p) => p, Err(why) => bail!("{why}") };
                let shown = Steps { notices: plan.notices.clone(), ..steps_of("deploy-app-save", vec![step("write", format!("Save {}", plan.text))]) };
                if dry_run(&shown, mode, NOTHING) { return Ok(()) }
                keep(&all.clone().with(name, plan.app))?;
                out!("saved {}", plan.text);
                for n in &plan.notices { out!("note  {n}") }
                out!("hashstack deploy routes {name} says which other ways work");
            }
            Some("remove") => {
                only(&["env"])?;
                let (name, app) = saved(at(2))?;
                let mut left = apps::environments(&app);
                if let Some(env) = last("env") { has_env(&name, &app, env)?; left.remove(env); }
                let whole = last("env").is_none() || left.is_empty();
                let text = if whole { name.clone() } else { format!("{name} {}", last("env").unwrap_or("")) };
                let shown = steps_of("deploy-app-remove", vec![step("remove", format!("Remove {text} from hashstack's list. What runs on a server stays there")).destructive()]);
                if dry_run(&shown, mode, NOTHING) { return Ok(()) }
                let mut next = all.clone();
                if whole { next.remove(&name); } else { next.set(name.clone(), app.with("environments", left)) }
                keep(&next)?;
                out!("removed {text} from hashstack's list. What runs on a server stays there");
            }
            _ => bail!("{APP_USAGE}"),
        }
        Ok(())
    }
}
