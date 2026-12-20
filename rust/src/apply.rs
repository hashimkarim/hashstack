//! Runs plan steps (src/apply.ts), holding the writer lock. It stops at the
//! first failure and reports what is left; the desired state was saved
//! before, so planning and applying again finishes the job.

use std::sync::LazyLock;

use crate::disable::{disable, enable, swap};
use crate::fs::{self, R};
use crate::install_record::{forget, record, Installed};
use crate::inventory::PluginRecord;
use crate::js;
use crate::manifest::{folder_of, Requirement};
use crate::needs::locate;
use crate::plugins::set_enabled;
use crate::run::{run, Env, Opts};
use crate::skills_cli::{install, skills_root, InstallSpec};
use crate::stack_state::need_of;
use crate::steps::Op;
use crate::types::Scope;
use crate::{bail, join, say, words};

/// What the steps run with. `plugins`: Claude's installed plugins, asked for only when a step needs them.
pub struct With<'a> { pub home: &'a str, pub env: &'a Env, pub plugins: &'a dyn Fn() -> Vec<PluginRecord>, pub stream: bool }

pub struct Outcome { pub done: usize, pub failed: Option<(Op, String)>, pub remaining: Vec<Op> }

/// `on_step` hears of each step as it starts. The caller holds the lock.
pub fn apply(ops: &[Op], with: &With, on_step: &mut dyn FnMut(&Op)) -> Outcome {
    for (i, op) in ops.iter().enumerate() {
        on_step(op);
        if let Err(e) = one(op, with) { return Outcome { done: i, failed: Some((op.clone(), e.msg)), remaining: ops[i + 1..].to_vec() } }
    }
    Outcome { done: ops.len(), failed: None, remaining: vec![] }
}

fn one(op: &Op, w: &With) -> R<()> {
    match op {
        Op::Enable(id) => enable(w.home, id, w.env, &(w.plugins)()).map(drop),
        Op::Disable(key) => disable(w.home, key, w.env, &(w.plugins)()).map(drop),
        Op::Swap { id, out } => swap(w.home, id, out, w.env).map(drop),
        Op::Install { repo, pin, names, refs, scope } => install_op(w, repo, pin, names, refs, scope),
        Op::Plugin { id, on } => set_enabled(id, *on).map(drop),
        Op::Tool { source, requirement } => install_tool(w, source, requirement),
        Op::Manual { .. } => Ok(()), // only printed
    }
}

/// An install is recorded before the skills CLI runs, so a process killed after
/// the folder lands still owns it; the record then gets the folder that
/// actually appeared, and a failed install forgets the skills that didn't land.
pub fn install_op(w: &With, repo: &str, pin: &str, names: &[String], refs: &[String], scope: &Scope) -> R<()> {
    let at = Installed::new(repo, pin, "", scope);
    let entry = |dir: &str| Installed(at.0.clone().with("dir", dir));
    for (r, name) in refs.iter().zip(names) { record(w.home, r, &entry(&folder_of(name)))? }
    match install(w.home, &InstallSpec { repo, pin, names, scope }, w.env, w.stream) {
        Err(e) => {
            for (r, name) in refs.iter().zip(names) { if !fs::exists(&join!(skills_root(w.home, scope), folder_of(name), "SKILL.md")) { forget(w.home, r, scope)? } }
            Err(e)
        }
        Ok(landed) => {
            for l in landed { if let Some(i) = names.iter().position(|n| *n == l.name) { record(w.home, &refs[i], &entry(&l.dir))? } }
            Ok(())
        }
    }
}

/// The last lines a program wrote to stderr, for its failure.
fn tail(text: &str) -> String { let l = js::lines(js::trim(text)); l[l.len().saturating_sub(5)..].join("\n") }

/// Installs a program by its recipe (specs/requirement-installs.md): the
/// package manager found on PATH, with structured arguments, then each `then`
/// with the installed program, then the need is checked again. Nothing is ever
/// retried with elevation.
fn install_tool(w: &With, source: &str, r: &Requirement) -> R<()> {
    static EACCES: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"(?-u:\b)EACCES(?-u:\b)").expect("the pattern is fixed"));
    let Some((check, i)) = r.installable() else { return Ok(()) };
    let path = w.env.path();
    let Some(exe) = locate(i.manager, path) else { bail!("{}", words::tool_no_manager(i.manager)) };
    let package = format!("{}{}{}", i.package, if i.manager == "npm" { "@" } else { "==" }, i.version);
    let args: &[&str] = if i.manager == "npm" { &["install", "-g", &package] } else { &["tool", "install", &package] };
    let ran = run(&exe, args, &Opts { env: Some(w.env), ..Default::default() });
    if ran.code != 0 {
        if i.manager == "npm" && EACCES.is_match(&ran.stderr) { return Err(words::TOOL_NPM_ACCESS.into()) }
        return Err(say::tool_failed(&format!("{} {}", i.manager, args.join(" ")), ran.code, &tail(&ran.stderr)).into());
    }
    let bin = &check.bin[0];
    let missing = || -> fs::Error { say::tool_not_on_path(bin, r.docs.as_deref()).into() };
    let program = locate(bin, path).ok_or_else(missing)?;
    for then in &i.then {
        let args: Vec<&str> = then.iter().map(String::as_str).collect();
        let t = run(&program, &args, &Opts { env: Some(w.env), stream: w.stream, ..Default::default() });
        if t.code != 0 { return Err(say::tool_failed(&format!("{bin} {}", args.join(" ")), t.code, &tail(&t.stderr)).into()) }
    }
    let need = need_of(source, r, path, w.home);
    if need.state == "met" { return Ok(()) }
    Err(if need.found.is_some() { need.why.unwrap_or(words::NEED_CANT_CHECK.into()).into() } else { missing() })
}
