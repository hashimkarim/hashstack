//! The command line (src/cli.ts): what each command reads, previews, asks and
//! writes. Nothing is changed without confirmation; status, skills, compare,
//! health, profile show, rules show and update --check are read-only.

mod deploy_apps;
mod folder;
mod profile;
mod rules;
mod runners;
mod skills;
mod stack;
mod sync;

use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::cell::{Cell, RefCell};
use std::io::{IsTerminal, Write};
use std::time::Duration;

use crate::actions::action_of;
use crate::agents::{catalog, detect_agents, rule_file, rules_state, AgentSpec, RulePaths, RULE_FILES};
use crate::fs::{self, R};
use crate::health::health;
use crate::inventory::{tilde, token_bill, tokens_of, PluginRecord};
use crate::js::{self, pad_end, pad_start, plural};
use crate::json::{Json, Obj};
use crate::lock::{acquire, taken};
use crate::manifest::{load_connectors, load_manifest, Connector};
use crate::path::WIN;
use crate::run::{run, status, Env, Opts};
use crate::shipped::Root;
use crate::stack_config::{self, StackConfig};
use crate::stack_state::{card_source, layers, manual_changes, plan_of, read_state, stack_state, Place, Plan, Read};
use crate::steps::{line, steps_of, Step, Steps};
use crate::store::{config_dir, stamp_id};
use crate::types::arr;
use crate::update_check::check_for_update;
use crate::{bail, deploy, disable, eout, hook, hook_install, join, live, obj, out, pat, plugins, profiles, ui, words};

const USAGE: &str = include_str!("cli/usage.txt");
const DEPLOY_POINTER: &str = "- Machines, CI runners and deploy targets: read ~/.config/hashstack/deploy/DEPLOY.md before deploying or choosing a GitHub Actions runner; it never holds secret values.";
const CODEX_TRUST: &str = "Codex runs a new hook only after you trust it: open /hooks in Codex and trust hashstack's.";

/// `--yes`, and whether this run only previews (`--dry-run`), as JSON (`--dry-run --json`).
#[derive(Clone, Copy)]
pub struct Mode { yes: bool, dry_run: bool, json: bool }

fn has(args: &[String], flag: &str) -> bool { args.iter().any(|a| a == flag) }
fn is_flag(a: &str) -> bool { a.starts_with('-') }
/// The arguments that aren't flags.
fn words_of(args: &[String]) -> Vec<&str> { args.iter().map(String::as_str).filter(|a| !is_flag(a)).collect() }
fn print_json(v: impl Into<Json>) { out!("{}", v.into().pretty()) }
fn or_none(list: &str, none: &str) -> String { if list.is_empty() { none.into() } else { list.into() } }

/// Steps as a person reads them: warnings and notes, then each step's line, numbered in run order.
fn print_steps(s: &Steps, empty: &str) {
    for w in &s.warnings { out!("warning  {w}") }
    for n in &s.notices { out!("note     {n}") }
    for x in &s.excluded { out!("skipped  {x}") }
    if s.steps.is_empty() { return out!("{empty}") }
    out!("{}:", plural(s.steps.len(), "step"));
    for (i, x) in s.steps.iter().enumerate() { out!("  {}. {}", i + 1, x.text) }
}
const NOTHING: &str = "nothing to do";
/// A dry run's whole answer: the Steps as one JSON object, or printed. True when the command stops here, having changed nothing.
fn dry_run(s: &Steps, mode: Mode, empty: &str) -> bool {
    if !mode.dry_run { return false }
    if mode.json { print_json(s.json()) } else {
        print_steps(s, empty);
        out!("dry run: nothing saved or changed");
    }
    true
}

fn confirm(prompt: &str, yes: bool) -> bool {
    if yes { out!("{prompt} [y/N] y  (--yes)"); return true }
    if !std::io::stdin().is_terminal() { out!("{prompt} [y/N] n  (no terminal; rerun with --yes to accept)"); return false }
    // Once input has ended (Ctrl-D, or Ctrl-C), it has ended for every later question too.
    static ENDED: AtomicBool = AtomicBool::new(false);
    let said = if ENDED.load(Relaxed) { None } else {
        let mut o = std::io::stdout();
        let _ = write!(o, "{prompt} [y/N] ").and_then(|()| o.flush());
        answer_line()
    };
    let Some(said) = said else { ENDED.store(true, Relaxed); out!("(input ended — assuming no)"); return false };
    matches!(js::trim(&said).to_lowercase().as_str(), "y" | "yes")
}
/// The line typed at a question; None when input ended. Ctrl-C ends the input, not the program, so what was done before the question is still recorded.
#[cfg(unix)]
fn answer_line() -> Option<String> {
    extern "C" fn wake(_: libc::c_int) {}
    // SAFETY: the handler does nothing; without SA_RESTART the signal makes read() return EINTR. The old action is put back.
    unsafe {
        let mut new: libc::sigaction = std::mem::zeroed();
        let mut old: libc::sigaction = std::mem::zeroed();
        new.sa_sigaction = wake as *const () as usize;
        libc::sigaction(libc::SIGINT, &new, &mut old);
        let mut buf = [0u8; 4096]; // a terminal hands over one line at a time
        let n = libc::read(0, buf.as_mut_ptr().cast(), buf.len());
        libc::sigaction(libc::SIGINT, &old, std::ptr::null_mut());
        (n > 0).then(|| String::from_utf8_lossy(&buf[..n as usize]).into_owned())
    }
}
#[cfg(not(unix))]
fn answer_line() -> Option<String> {
    let mut said = String::new();
    matches!(std::io::stdin().lines().next().map(|l| l.map(|l| said = l)), Some(Ok(()))).then_some(said)
}

pub struct Cli {
    place: Place,
    /// The core file agents import. A clone is a stable path, so its own is
    /// used in place and a pull updates it. Anything else can move or be
    /// replaced, so its core is copied to the config dir.
    rules: RulePaths,
    in_place: bool,
    overlay: String,
    overlay_rules: String,
    backup_dir: String,
    profiles_dir: String,
    /// Claude's plugins, as `claude plugin list --json` reports them, asked once per run.
    records: RefCell<Option<Vec<PluginRecord>>>,
    backed_up: Cell<bool>,
    /// Whether this run may have changed rule text outside the writer lock: live.json is stamped then too.
    rules_written: Cell<bool>,
    exit: Cell<i32>,
}

/// Runs one command and says how the process ends.
pub fn main(args: &[String]) -> i32 {
    let env = Env::of_process();
    let home = env.get(if WIN { "USERPROFILE" } else { "HOME" }).map(String::from).or_else(|| std::env::home_dir().map(|p| p.to_string_lossy().into_owned())).unwrap_or_default();
    let (cmd, rest) = args.split_first().map_or(("", &[][..]), |(c, r)| (c.as_str(), r));
    // What an agent's hook runs, on its critical path: before anything else is read.
    // `hashstack-hook.<agent>` is only ever a hook: with an agent it doesn't know it says nothing, as it must never fail a turn.
    let hooked = cmd.strip_prefix(hook_install::MARK);
    if let Some(h) = hooked.or(rest.first().filter(|_| cmd == "hook").map(String::as_str)).and_then(hook::harness) { hook::main(h, &home); return 0 }
    if hooked.is_some() { return 0 }
    Cli::new(home, env).run(cmd, rest)
}

impl Cli {
    fn new(home: String, env: Env) -> Cli {
        let root = Root::find(env.some("HASHSTACK_ROOT"));
        let config = config_dir(&home);
        let in_place = root.is_clone();
        let core = match &root.0 { Some(r) if in_place => join!(r, "core", "AGENTS.md"), _ => join!(config, "core", "AGENTS.md") };
        let overlay = join!(config, "overlay");
        Cli {
            overlay_rules: join!(overlay, "AGENTS.md"), overlay, in_place, backup_dir: join!(config, "backups"), profiles_dir: join!(config, "profiles"),
            rules: RulePaths { home: home.clone(), root: root.clone(), core }, place: Place { home, root, env },
            records: RefCell::default(), backed_up: Cell::default(), rules_written: Cell::default(), exit: Cell::default(),
        }
    }

    fn home(&self) -> &str { &self.place.home }
    fn env(&self) -> &Env { &self.place.env }
    fn tilde(&self, p: &str) -> String { tilde(self.home(), p) }
    fn config(&self) -> R<StackConfig> { stack_config::load(self.home()) }
    fn save(&self, cfg: &StackConfig) -> R<()> { stack_config::save(self.home(), cfg) }
    fn fail(&self, why: impl std::fmt::Display) { eout!("{why}"); self.exit.set(1) }

    fn run(&self, cmd: &str, rest: &[String]) -> i32 {
        let yes = has(rest, "--yes") || has(rest, "-y");
        let mode = self.mode_of(rest, yes);
        if let Err(e) = fs::caught(|| self.command(cmd, rest, mode)) { self.fail(e) }
        // Every write that changes skills, config or profiles takes the writer lock; rule files are the one write outside it.
        if !mode.dry_run && (taken() || self.rules_written.get()) {
            self.stamp();
            if self.exit.get() == 0 && cmd != "folder" { self.follow_folders() }
        }
        self.exit.get()
    }
    fn mode_of(&self, rest: &[String], yes: bool) -> Mode { let dry_run = has(rest, "--dry-run"); Mode { yes, dry_run, json: dry_run && has(rest, "--json") } }

    /// live.json, stamped under the writer lock; skipped when another hashstack holds it, since that one stamps when it finishes.
    fn stamp(&self) {
        let Ok(_held) = acquire(self.home(), "stamp live.json") else { return };
        let files: Vec<String> = [self.rules.core.clone(), self.overlay_rules.clone()].into_iter().chain(RULE_FILES.iter().map(|(_, f)| join!(self.home(), f))).collect();
        if let Err(e) = fs::caught(|| live::stamp_live(&self.place, &files)) { eout!("couldn't update {}: {e}", live::live_path(self.home())) }
    }

    fn command(&self, cmd: &str, rest: &[String], mode: Mode) -> R<()> {
        let json = has(rest, "--json");
        let first = rest.first().map_or("", String::as_str);
        let arg = words_of(rest).first().copied();
        let after = words_of(rest.get(1..).unwrap_or_default()).first().copied();
        let need = |what: &str| self.fail(format!("usage: hashstack {cmd} <{what}>"));
        match cmd {
            "init" if has(rest, "--done") => {
                if dry_run(&steps_of("setup-done", vec![line::setup_done()]), mode, NOTHING) { return Ok(()) }
                let _held = acquire(self.home(), "init --done")?;
                self.save(&StackConfig { setup_done: true, ..self.config()? })?; // the panel's setup was finished or skipped
                out!("setup marked done");
            }
            "init" => self.cmd_init(mode.yes)?,
            "agents" => self.cmd_agents(rest, mode)?,
            "status" if json => print_json(self.state()?),
            "status" => self.cmd_status()?,
            "health" => self.cmd_health(json)?,
            "skills" => self.cmd_skills(rest)?,
            "skill" if first == "update" && has(rest, "--all") => self.cmd_skill_update_all(mode)?,
            "skill" if first == "update" => self.cmd_skill_update(after, mode)?,
            "skill" => need("update <id>"),
            "update" => self.cmd_update(rest, mode)?,
            "rules" => match first {
                "refresh" => self.cmd_rules("rules-refresh", false, false, mode)?,
                "setup" => self.cmd_rules("rules-setup", true, has(rest, "--backup"), mode)?,
                "show" => self.cmd_rules_show(after, json)?,
                _ => need("refresh|setup|show"),
            },
            "backup" if first == "list" => {
                let all = profiles::backups(&self.backup_dir)?;
                if json { print_json(arr(&all, |b| obj! { "id" => &b.id }.maybe("created", b.created.clone()).with("files", &b.present).into())); return Ok(()) }
                if all.is_empty() { out!("no backups yet") }
                for b in all { out!("  {}  {}", b.id, plural(b.present.len(), "file")) }
            }
            "backup" => if !dry_run(&steps_of("backup", self.backup_step(true)?), mode, NOTHING) { self.ensure_backup(true)? },
            "restore" => self.cmd_restore(arg, mode)?,
            "profile" if first == "split" => self.cmd_profile_split(mode)?,
            "profile" => self.cmd_profile(rest, mode)?,
            "folder" => self.cmd_folder(rest, mode)?,
            "secrets" => cmd_secrets(),
            "sync" if first == "items" => self.cmd_sync_items(json)?,
            "sync" => need("items"),
            "ui" => {
                let port = match rest.iter().position(|a| a == "--port") { Some(i) => rest.get(i + 1).map_or(f64::NAN, |p| js::to_number(p)), None => 0.0 };
                if port.fract() != 0.0 || !(0.0..=65535.0).contains(&port) { self.fail("usage: hashstack ui [--port 1-65535] [--no-open] [--exit-with-stdin]"); return Ok(()) }
                ui::start(port as u16, !has(rest, "--no-open"), has(rest, "--exit-with-stdin"), self.env().some("HASHSTACK_UI_REQUEST_LOG"))?;
            }
            "disable" | "enable" | "remove" => self.cmd_skill(cmd, arg, mode)?,
            "plugin" => self.cmd_plugin(rest, mode)?,
            "projects" => self.cmd_projects(rest, mode)?,
            "stack" => self.cmd_stack(rest, mode)?,
            "sources" => self.cmd_sources(rest)?,
            "compare" => self.cmd_compare(rest)?,
            "try" => self.cmd_try(rest, mode)?,
            "deploy" => self.cmd_deploy(rest, mode)?,
            "runners" => if let Err(e) = self.cmd_runners(rest, mode) { self.fail(e) },
            "connector" => self.cmd_connector(rest, mode)?,
            "hook" => self.cmd_hook(first, mode)?,
            _ => { out!("{USAGE}"); if !cmd.is_empty() { self.exit.set(1) } }
        }
        Ok(())
    }

    // ---------------------------------------------------------------- reading the stack
    fn plugins(&self) -> Vec<PluginRecord> { self.records.borrow_mut().get_or_insert_with(|| plugins::installed(self.home())).clone() }
    /// One read of the stack for this config; `ask`: with Claude's plugins.
    fn read(&self, cfg: StackConfig, ask: bool) -> R<Read> { read_state(&self.place, Some(cfg), ask.then_some(&|| self.plugins())) }
    /// The stack as it is now, with Claude's plugins.
    fn read_now(&self) -> R<Read> { self.read(self.config()?, true) }
    /// The stack's plan for config `cfg`, with what to print for manual sources that changed since `before`.
    fn stack_plan(&self, cfg: StackConfig, before: Option<&StackConfig>) -> R<Plan> {
        let read = self.read(cfg, true)?;
        let manual = before.map_or(vec![], |b| manual_changes(&read, b, &read.cfg));
        plan_of(read, manual)
    }
    fn connectors(&self) -> R<crate::json::Map<Connector>> { load_connectors(&self.place.root, &load_manifest(&self.place.root)?) }

    // ---------------------------------------------------------------- state (machine-readable)
    /// Everything `status` knows, as data. The control panel and the native app read only this.
    fn state(&self) -> R<Json> {
        let home = self.home();
        let cfg = self.config()?;
        let mut set_up = false;
        let agents = detect_agents(home, self.env()).into_iter().map(|(name, found)| {
            let rules = if found { Some(rules_state(name, &self.rules)?) } else { None };
            set_up |= rules == Some("setUp");
            // Rules need nothing when they are set up, or when the agent reads them per project.
            Ok(obj! { "name" => name, "label" => words::agent(name), "found" => found, "rules" => rules, "rulesLabel" => rules.map(words::rules), "rulesOk" => rules.map(|r| r == "setUp" || r == "projectLevel") }.into())
        }).collect::<R<Vec<Json>>>()?;
        let p = plan_of(self.read(cfg.clone(), false)?, vec![])?;
        let read = &p.read;
        let bill = token_bill(read.rows());
        let overlay = self.overlay_now()?;
        let (core, over) = (js::len(&self.shipped_core()?), overlay.as_deref().map_or(0, js::len));
        let rule_files = RULE_FILES.iter().map(|(agent, rel)| { let f = join!(home, rel); Ok(obj! { "agent" => *agent, "path" => format!("~/{rel}"), "exists" => fs::exists(&f), "own" => self.has_own_rules(&f)? }.into()) }).collect::<R<Vec<Json>>>()?;
        let (saved, examples) = self.profile_list()?;
        let targets = deploy::load(&self.deploy_files().path)?;
        let list = |v: Vec<Json>| Json::Arr(v);
        Ok(obj! {
            // First run is derived, not only recorded: a machine already set up by hand or by the command line never sees the setup wizard.
            "setup" => obj! { "done" => cfg.setup_done || cfg.stack.categories.values().any(|c| !c.is_off()) || !cfg.stack.connected.is_empty() || set_up },
            "agents" => list(agents),
            "rules" => obj! {
                "files" => list(rule_files),
                "profiles" => obj! { "active" => saved.active.clone(), "list" => arr(&saved.list, |(n, a)| obj! { "name" => n, "agents" => a.clone() }.into()), "examples" => examples },
                "backups" => arr(&profiles::backups(&self.backup_dir)?, |b| obj! { "id" => &b.id, "files" => b.present.len() }.into()),
            },
            "core" => obj! { "bytes" => core, "overlayBytes" => over, "overlay" => &self.overlay_rules },
            "personalRules" => obj! { "path" => &self.overlay_rules, "exists" => fs::exists(&self.overlay_rules), "bytes" => overlay.map_or(0, |t| t.len()) },
            "skills" => arr(&bill, |b| obj! { "name" => &b.name, "bytes" => b.bytes }.into()),
            "layers" => arr(&layers(read, &bill, core, over), |l| l.json()),
            "stack" => stack_state(&p),
            "home" => home,
            "projects" => &read.projects,
            "projectsDisplay" => arr(&read.projects, |d| self.tilde(d).into()),
            "removed" => arr(&disable::list_skill_backups(home)?, |b| obj! { "id" => b.backup_id(), "origin" => b.origin(), "originDisplay" => self.tilde(b.origin()), "removedAt" => b.removed_at() }.into()),
            "connectors" => list(read.connectors.iter().map(|(name, c)| obj! {
                "name" => name, "title" => &c.title, "description" => &c.description, "question" => &c.question, "on" => cfg.stack.connected.contains(name), "source" => card_source(read, name, &c.source, &[], None),
            }.into()).collect()),
            // References, never values: a saved target can only hold references (deploy.rs).
            "deploy" => list(targets.iter().map(|(name, p)| {
                let secrets = p.get("secrets").and_then(Json::as_obj).map_or(vec![], |s| s.iter().map(|(k, r)| obj! { "key" => k, "ref" => r }.into()).collect());
                ["kind", "host", "user", "port", "url", "notes"].iter().fold(obj! { "name" => name }, |o, f| o.with(f, p.get(f).cloned())).with("secrets", list(secrets)).into()
            }).collect()),
            // The page checks input with these before sending; the server re-checks with check_profile.
            "deployRules" => obj! { "name" => pat::DEPLOY_NAME, "secretKey" => pat::SECRET_KEY, "looksSecret" => pat::LOOKS_SECRET, "refs" => arr(&pat::REFS, |(p, hint)| obj! { "pattern" => *p, "hint" => *hint }.into()) },
            "profileRules" => obj! { "name" => pat::PROFILE_NAME },
        }.into())
    }

    fn agents_here(&self) -> String { detect_agents(self.home(), self.env()).iter().filter(|(_, on)| *on).map(|(n, _)| *n).collect::<Vec<_>>().join(", ") }

    fn cmd_status(&self) -> R<()> {
        let cfg = self.config()?;
        let here = self.agents_here();
        let p = plan_of(self.read(cfg, false)?, vec![])?;
        out!("agents : {}", or_none(&here, "none detected"));
        out!("connected: {}", or_none(&p.read.cfg.stack.connected.join(", "), "none"));
        out!("\ncategories:");
        for c in stack_state(&p).get("categories").and_then(Json::as_arr).unwrap_or_default().iter().filter_map(Json::as_obj) { out!("  {} {} {}", pad_end(&c.text("id"), 10), pad_end(&stack::mode_label(c), 28), c.text("title")) }
        for n in &p.notices { out!("note: {n}") }
        let rows = token_bill(p.read.rows());
        let total: usize = rows.iter().map(|r| r.bytes).sum();
        out!("\nloaded into every session: ~{total} bytes (~{} tokens) of skill descriptions", tokens_of(total));
        for r in rows.iter().take(5) { out!("  {}  {}", pad_start(&r.bytes.to_string(), 6), r.name) }
        if rows.len() > 5 { out!("  ...and {} more (hashstack skills --sort tokens lists all)", rows.len() - 5) }
        Ok(())
    }

    fn cmd_init(&self, yes: bool) -> R<()> {
        out!("hashstack init — a curated agent stack. Answer a few questions;");
        out!("nothing installs without your confirmation.\n");
        let here = self.agents_here();
        out!("agents : {}", or_none(&here, "none"));
        if here.is_empty() {
            out!("\nNo coding agent found. Install one first, e.g. Claude Code:");
            out!("  https://claude.com/claude-code");
            self.exit.set(1);
            return Ok(());
        }
        fs::mkdirs(&self.overlay)?;
        self.set_up_rules(yes, false, false)?;

        // Each yes sets that category to its recommended preset; one preview and apply covers them all.
        let mut choices = Vec::new();
        for (id, c) in load_manifest(&self.place.root)?.categories.iter() {
            let Some((preset, p)) = c.presets.iter().find(|(_, p)| p.recommended).or_else(|| c.presets.iter().next()) else { continue };
            if c.coming_soon { continue }
            if confirm(&format!("\n{}\n  -> set {} to \"{}\"?", c.question, c.title, p.title), yes) { choices.push(crate::changes::Intent::Choose { category: id.clone(), to: crate::types::Mode::Preset(preset.clone()) }) }
        }
        self.change_stack("init", &choices, Mode { yes, dry_run: false, json: false })?;

        let names = self.connectors()?.keys().cloned().collect::<Vec<_>>().join(", ");
        if !names.is_empty() { out!("\nOptional connected apps (off): {names} — see `hashstack connector`.") }
        out!("\nDone. Personal rules go in {} — updates never touch it;", self.overlay_rules);
        out!("run `hashstack rules refresh` after editing it so embedded copies refresh.");
        out!("`hashstack status` shows what loads into every session; keep it lean.");
        Ok(())
    }

    /// `health [--json]`: what needs you, each with its fix, then needs and the checks (read-only).
    fn cmd_health(&self, json: bool) -> R<()> {
        let h = health(self.read_now()?, &self.rules, &self.overlay_rules)?;
        if json { print_json(h.json()); return Ok(()) }
        out!("{}", if h.attention.is_empty() { "nothing needs your attention" } else { "needs your attention:" });
        for a in &h.attention {
            out!("  {} {}: {}", if a.severity == "act" { "!" } else { "-" }, a.title, a.detail);
            let Some(fix) = a.fix.as_obj() else { continue };
            let Some((action, body)) = fix.str("action").and_then(action_of).zip(fix.get("body").and_then(Json::as_obj)) else { out!("      {}: {}", fix.text("label"), fix.text("docs")); continue };
            let Ok(args) = action.args(body) else { continue };
            // A batch of changes reads its intents on stdin, so the line pipes them in and keeps --yes: with stdin taken, it can't ask.
            let input = action.input(body);
            let args: Vec<String> = args.into_iter().filter(|x| input.is_some() || x != "--yes").collect();
            out!("      {}: {}hashstack {}", fix.text("label"), input.map_or(String::new(), |i| format!("echo '{i}' | ")), args.join(" "));
        }
        if !h.needs.is_empty() { out!("\nneeds:") }
        for n in &h.needs { out!("  {}  {}", match n.state { "met" => "ok", "notFound" => "!!", _ => "? " }, n.line) }
        out!("\nchecks:");
        for c in &h.checks { out!("  {}  {} {}", if c.ok { "ok" } else { "!!" }, pad_end(c.label, 20), c.detail) }
        Ok(())
    }

    /// `update`: pull hashstack (a clone), refresh the rules, make the disk
    /// match your choices, then count skill updates. A failed pull stops it.
    /// `--check` only asks whether a newer hashstack exists.
    fn cmd_update(&self, rest: &[String], mode: Mode) -> R<()> {
        if has(rest, "--check") { return self.update_check(has(rest, "--json")) }
        if dry_run(&self.update_steps()?, mode, NOTHING) { return Ok(()) }
        if let Some(root) = self.place.root.0.as_ref().filter(|_| self.in_place) && confirm(&format!("git pull hashstack at {root}?"), mode.yes) {
            // In the checkout as the working directory, never as an argument.
            if run("git", &["pull", "--ff-only"], &Opts { cwd: Some(root), stream: true, ..Default::default() }).code != 0 {
                self.fail("git pull failed, so hashstack wasn't updated; your rules and skills weren't touched");
                return Ok(());
            }
            self.rules_written.set(true); // a clone's agents import its core in place
        }
        self.set_up_rules(mode.yes, false, false)?; // refresh embedded core and personal-rules blocks
        // Installs stay at the manifest's pinned refs: versions move only when the curated manifest moves.
        if chooses_anything(&self.config()?) && let Err(e) = fs::caught(|| self.cmd_stack(&["apply".into()], mode)) { self.fail(e) }
        // A count only: a skill moves to a new pin when you ask (hashstack skill update <id>).
        let updates = self.read(self.config()?, false)?.rows().iter().filter(|r| r.update_available.is_some()).count();
        if updates > 0 { out!("{updates} skill{} available: hashstack skills --updates lists them, hashstack skill update <id> updates one, hashstack skill update --all updates every one", if updates == 1 { " has an update" } else { "s have updates" }) }
        out!("personal rules untouched: {}", self.overlay);
        Ok(())
    }

    /// `update`'s steps as this hashstack plans them: the pull (a clone only), the rule files, then the stack plan.
    fn update_steps(&self) -> R<Steps> {
        let mut before = if self.in_place { vec![line::hashstack_pull()] } else { vec![] };
        let rules = self.rule_plan(false, self.overlay_now()?)?;
        before.extend(self.rule_steps(&rules, false)?);
        let cfg = self.config()?;
        let s = if chooses_anything(&cfg) { self.stack_plan(cfg, None)?.steps("hashstack-update", before) } else { steps_of("hashstack-update", before) };
        let later = self.in_place.then(|| "the steps after the pull are planned by the hashstack you have now; a newer one may plan more".to_string());
        Ok(Steps { notices: rules.notices().into_iter().chain(later).chain(s.notices).collect(), ..s })
    }

    /// `update --check`: whether a newer hashstack exists, through git or npm; nothing is written.
    fn update_check(&self, json: bool) -> R<()> {
        let c = check_for_update(&self.place.root, self.env())?;
        if json { print_json(c.json()); return Ok(()) }
        let clone = c.install == "clone";
        let short = |v: &str| if clone { js::head(v, 12) } else { v.into() };
        match &c.latest {
            None => self.fail(format!("couldn't check for a newer hashstack: {}", c.why.unwrap_or(""))),
            Some(v) if c.newer => out!("a newer hashstack is available: {} (you have {}); {}", short(v), short(&c.have), if clone { "hashstack update pulls it" } else { "update the package you installed hashstack from" }),
            Some(_) => out!("hashstack is up to date ({})", short(&c.have)),
        }
        Ok(())
    }

    // ---------------------------------------------------------------- agents
    fn cmd_agents(&self, rest: &[String], mode: Mode) -> R<()> {
        if rest.first().is_some_and(|a| a == "install") { return self.cmd_agent_install(words_of(&rest[1..]).first().copied(), mode) }
        let (env, path) = (self.env(), self.env().path());
        let detected = detect_agents(self.home(), env);
        let all = catalog(self.home(), env);
        let found: Vec<Option<String>> = all.iter().map(|s| s.locate(path)).collect();
        // Each agent's own sign-in check, all at once: true, false, or None when it can't tell.
        let signed: Vec<Option<bool>> = std::thread::scope(|t| {
            let asked: Vec<_> = all.iter().zip(&found).map(|(s, at)| at.as_ref().zip(s.auth).map(|(at, auth)| t.spawn(move || status(at, auth, env, false, Duration::from_secs(8)).map(|c| c == 0)))).collect();
            asked.into_iter().map(|h| h.and_then(|h| h.join().ok().flatten())).collect()
        });
        let rules = all.iter().map(|s| s.rules.filter(|r| detected.iter().any(|(n, on)| n == r && *on)).map(|r| rules_state(r, &self.rules)).transpose()).collect::<R<Vec<_>>>()?;
        if has(rest, "--json") {
            print_json(Json::Arr(all.iter().enumerate().map(|(i, s)| obj! {
                "id" => s.id, "label" => s.label(), "blurb" => s.blurb, "docs" => s.docs, "featured" => s.featured, "installed" => found[i].is_some(), "path" => found[i].clone(),
                "install" => s.install.as_ref().map(|i| i.command()), "signedIn" => signed[i], "signIn" => s.sign_in, "rules" => rules[i],
            }.into()).collect()));
            return Ok(());
        }
        for (i, s) in all.iter().enumerate() {
            let status = if found[i].is_none() { "not installed" } else { match signed[i] { Some(true) => "signed in", Some(false) => "not signed in", None => "installed" } };
            out!("  {} {} {}{}", pad_end(s.id, 9), pad_end(status, 14), s.label(), rules[i].map_or(String::new(), |r| format!("  ({})", words::rules(r).to_lowercase())));
        }
        out!("\nhashstack agents install <claude|codex|agy>   ·   more agents: their own install guides (agents --json lists links)");
        Ok(())
    }

    fn cmd_agent_install(&self, id: Option<&str>, mode: Mode) -> R<()> {
        let all = catalog(self.home(), self.env());
        let Some((spec, install)) = id.and_then(|id| all.iter().find(|s| s.id == id)).and_then(|s| s.install.as_ref().map(|i| (s, i))) else {
            self.fail(format!("usage: hashstack agents install <{}>", all.iter().filter(|s| s.install.is_some()).map(|s| s.id).collect::<Vec<_>>().join("|")));
            return Ok(());
        };
        let (label, command) = (AgentSpec::label(spec), install.command());
        let before = spec.locate(self.env().path());
        // What the installer does is the vendor's: the preview says what runs, not what it installs.
        let steps = match &before { Some(at) => Steps { notices: vec![format!("{label} is already installed at {at}")], ..steps_of("agent-install", vec![]) }, None => steps_of("agent-install", vec![line::agent_install(label, command)]) };
        if dry_run(&steps, mode, NOTHING) { return Ok(()) }
        if let Some(at) = before { out!("ok      {label} is already installed at {at}"); return Ok(()) }
        if !confirm(&format!("Run the official {label} installer: `{command}`?"), mode.yes) { return Ok(()) }
        // The vendor's script, unpinned: the one thing hashstack runs from the
        // internet as-is. No stdin, so no installer waits on a prompt nobody sees.
        let env = self.env().clone().with("CODEX_NON_INTERACTIVE", "1");
        let (shell, args) = if WIN { ("powershell", vec!["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command]) } else { (install.shell, vec!["-c", command]) };
        let code = status(shell, &args, &env, true, Duration::from_secs(600));
        // `curl | sh` can exit 0 when the download failed, so the program decides.
        let Some(at) = spec.locate(self.env().path()) else {
            out!("\nnot installed: {label} isn't on PATH or where its installer puts it{}. Install guide: {}", code.filter(|c| *c != 0).map_or(String::new(), |c| format!(" (installer exit {c})")), spec.docs);
            self.exit.set(1);
            return Ok(());
        };
        out!("\ninstalled: {label} at {at}");
        if let Some(s) = spec.sign_in { out!("sign in from a terminal: {s}") }
        Ok(())
    }

    // ---------------------------------------------------------------- deploy
    fn deploy_files(&self) -> deploy::Files { let dir = join!(config_dir(self.home()), "deploy"); deploy::Files { path: join!(dir, "profiles.json"), doc: join!(dir, "DEPLOY.md"), dir } }

    /// The preview of `deploy add` and `deploy remove`; add's pointer line in the personal rules refreshes the rule files too.
    fn deploy_steps(&self, args: &[String]) -> R<Steps> {
        let parsed = deploy::parse(args)?.positional;
        let name = parsed.get(1).map_or("", String::as_str);
        if parsed.first().is_some_and(|s| s == "remove") { return Ok(steps_of("deploy-remove", vec![line::deploy_remove(name)])) }
        let how = if !deploy::load(&self.deploy_files().path)?.has(name) { "new" } else if has(args, "--replace") { "replace" } else { "merge" };
        let mut steps = vec![line::deploy_save(name, how)];
        let overlay = self.overlay_now()?.unwrap_or_default();
        if overlay.contains("deploy/DEPLOY.md") { return Ok(steps_of("deploy-save", steps)) }
        let rules = self.rule_plan(false, Some(with_pointer(&overlay)))?;
        steps.push(line::deploy_pointer(&self.tilde(&self.overlay_rules)));
        steps.extend(self.rule_steps(&rules, false)?);
        Ok(Steps { notices: rules.notices(), ..steps_of("deploy-save", steps) })
    }

    fn cmd_deploy(&self, args: &[String], mode: Mode) -> R<()> {
        if args.first().is_some_and(|a| ["app", "builds", "routes"].contains(&a.as_str())) {
            if let Err(e) = self.deploy_apps(args, mode) { self.fail(e) }
            return Ok(());
        }
        if !deploy::cmd_deploy(args, &self.deploy_files(), mode.dry_run, has(args, "--json"))? { self.exit.set(1); return Ok(()) }
        let first = args.first().map_or("", String::as_str);
        if mode.dry_run {
            if first == "add" || first == "remove" { dry_run(&self.deploy_steps(args)?, mode, NOTHING); }
            return Ok(());
        }
        let overlay = self.overlay_now()?.unwrap_or_default();
        if first != "add" || overlay.contains("deploy/DEPLOY.md") { return Ok(()) }
        if confirm("Add one line to your personal rules so agents know where deploy targets live?", mode.yes) {
            fs::mkdirs(&self.overlay)?;
            fs::write(&self.overlay_rules, &with_pointer(&overlay))?;
            self.rules_written.set(true);
            self.set_up_rules(mode.yes, false, false)?;
        }
        Ok(())
    }

    // ---------------------------------------------------------------- live sync (specs/live-sync.md)
    /// What `hook install` (or `uninstall`) would write now. Install covers the agents found here; uninstall every agent's file.
    fn hook_plan(&self, install: bool) -> R<(Vec<hook_install::Change>, Steps)> {
        let exe = std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
        let command = |agent: &str| hook_install::hook_command(&exe, agent);
        let targets = if install { hook_install::found(self.home(), self.env()) } else { hook_install::TARGETS.iter().collect() };
        let changes = hook_install::hook_changes(self.home(), &targets, install.then_some(&command))?;
        let writes: Vec<&hook_install::Change> = changes.iter().filter(|c| c.after.is_some()).collect();
        let kept = writes.iter().filter(|c| c.before.is_some()).count();
        let mut steps: Vec<Step> = Vec::new();
        if kept > 0 { steps.push(line::hook_backup(kept, &self.tilde(&self.hook_backups()))) }
        for c in &writes {
            let (at, events) = (self.tilde(&c.path), c.target.events.iter().map(|(e, _)| *e).collect::<Vec<_>>());
            steps.push(match &c.before {
                _ if !install => line::hook_remove(&at),
                None => line::hook_create(&at, &events),
                Some(b) if b.contains(hook_install::MARK) => line::hook_update(&at),
                Some(_) => line::hook_add(&at, &events),
            });
        }
        let mut notices = Vec::new();
        if install {
            let missing: Vec<&str> = hook::HARNESSES.into_iter().filter(|h| !targets.iter().any(|t| t.agent == *h)).map(words::agent).collect();
            if !missing.is_empty() { notices.push(format!("Not found here, so left out: {}", missing.join(", "))) }
            if writes.iter().any(|c| c.target.agent == "codex") { notices.push(CODEX_TRUST.into()) }
        }
        let warnings = changes.iter().filter_map(|c| c.refused.as_ref().map(|why| format!("{} left alone: {why}", self.tilde(&c.path)))).collect();
        let steps = Steps { warnings, notices, ..steps_of(if install { "hook-install" } else { "hook-uninstall" }, steps) };
        Ok((changes, steps))
    }
    fn hook_backups(&self) -> String { join!(config_dir(self.home()), "hook-backups") }

    /// `hook install|uninstall`; `hook <agent>` never gets here (`main`).
    fn cmd_hook(&self, sub: &str, mode: Mode) -> R<()> {
        if sub != "install" && sub != "uninstall" {
            self.fail(format!("usage: hashstack hook install|uninstall [--dry-run [--json]] [--yes]   (agents run hashstack hook {})", hook::HARNESSES.join("|")));
            return Ok(());
        }
        let install = sub == "install";
        let steps = self.hook_plan(install)?.1;
        if dry_run(&steps, mode, NOTHING) { return Ok(()) }
        print_steps(&steps, NOTHING);
        if !steps.steps.is_empty() && !confirm(if install { "Add hashstack's hooks to these files?" } else { "Remove hashstack's hooks from these files?" }, mode.yes) { return Ok(()) }
        // Under the lock: planned again on the files as they are now. Taking it also stamps live.json, the baseline sessions compare against.
        let _held = acquire(self.home(), &format!("hook {sub}"))?;
        let changes = self.hook_plan(install)?.0;
        let backups = self.hook_backups();
        let to = join!(backups, stamp_id(&backups, ""));
        hook_install::write_changes(self.home(), &changes, &to)?;
        let written: Vec<_> = changes.iter().filter(|c| c.after.is_some()).collect();
        if written.iter().any(|c| c.before.is_some()) { out!("backup  {to}") }
        for c in &written { out!("{} {}", if install { "added  " } else { "removed" }, c.path) }
        if install && written.iter().any(|c| c.target.agent == "codex") { out!("note    {CODEX_TRUST}") }
        Ok(())
    }
}

fn chooses_anything(cfg: &StackConfig) -> bool { cfg.stack.categories.values().any(|c| !c.is_off()) || !cfg.stack.connected.is_empty() }

/// The personal rules with the deploy pointer line added.
fn with_pointer(overlay: &str) -> String { format!("{overlay}{}{DEPLOY_POINTER}\n", if overlay.is_empty() || overlay.ends_with('\n') { "" } else { "\n" }) }

fn cmd_secrets() {
    out!("hashstack coordinates secrets; it does not store them.

  CI secrets        gh secret set NAME            (GitHub Actions)
  local secrets     your OS keychain, or sops/age encrypted files
  SSH               ssh-keygen + ssh-copy-id; keys never leave ~/.ssh
  deploy targets    hashstack deploy add — stores references, never values

Type values into hidden prompts of those tools — never paste a secret into
an AI chat; chats are transcripts.

An encrypted vault for deploy credentials (backup + new-machine restore)
is planned; it ships only after an independent security review.");
}
