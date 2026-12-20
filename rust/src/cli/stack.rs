//! Categories and presets, apply, everything upstream, compare, try and
//! connected apps.

use std::collections::HashSet;

use super::skills::figure;
use super::*;
use crate::apply::{apply, With};
use crate::changes::{changes_of, intend, labels_of, Intent};
use crate::disable::read_disabled_store;
use crate::install_record::{managed, record, Installed};
use crate::json;
use crate::manifest::{all_sources, offer_of, Source};
use crate::plan::plan_into;
use crate::readers::{project_roots, root_dir, CLI_ROOT};
use crate::say;
use crate::selection::Desired;
use crate::skills_cli::skills_root;
use crate::stack_config::check_project_dir;
use crate::stack_state::{check_pick, compare_state, offer_in_lock, source_listings};
use crate::steps::{step_text, to_steps, Op, Planned};
use crate::types::{Mode as Choice, Scope};

const MATCHES: &str = "the disk matches your choices; nothing to do";
const STACK_USAGE: &str = "usage: hashstack stack [--json] | set <category> <preset|off> | enable <category> <skill>… | disable <category> <skill>… | apply [--changes <file|->] | manage <id>   [--dry-run [--json]] [--yes]";

/// The command line's lower-case "off" and "coming soon", else the category's mode title.
pub(super) fn mode_label(c: &Obj) -> String {
    if c.get("comingSoon").and_then(Json::as_bool) == Some(true) { "coming soon".into() } else if c.str("mode") == Some("off") { "off".into() } else { c.text("modeTitle") }
}
fn list<'a>(o: &'a Obj, key: &str) -> &'a [Json] { o.get(key).and_then(Json::as_arr).unwrap_or_default() }
fn strs(o: &Obj, key: &str) -> Vec<String> { o.get(key).and_then(Json::strs).unwrap_or_default() }
fn objs<'a>(o: &'a Obj, key: &str) -> impl Iterator<Item = &'a Obj> { list(o, key).iter().filter_map(Json::as_obj) }
fn by_hand(manual: &[String]) -> String { if manual.is_empty() { String::new() } else { format!("  (+ by hand: {})", manual.join(", ")) } }

impl Cli {
    fn cmd_stack_show(&self, json: bool) -> R<()> {
        let p = self.stack_plan(self.config()?, None)?;
        let view = stack_state(&p);
        if json { print_json(view); return Ok(()) }
        let view = view.as_obj().cloned().unwrap_or_default();
        for c in objs(&view, "categories") {
            let picks = strs(c, "picks");
            out!("  {} {}{}{}", pad_end(&c.text("id"), 10), mode_label(c), if c.str("mode") == Some("ownMix") { format!(": {}", picks.join(", ")) } else { String::new() }, by_hand(&strs(c, "manual")));
            let skills: Vec<&Obj> = objs(c, "sources").filter(|s| s.str("kind") == Some("skills-cli")).flat_map(|s| objs(s, "skills")).collect();
            let refs: HashSet<String> = picks.into_iter().chain(skills.iter().map(|s| s.text("ref"))).collect();
            let conflicts: Vec<(&Obj, Vec<String>)> = objs(&view, "conflicts").map(|w| (w, strs(w, "refs"))).filter(|(_, l)| l.iter().any(|r| refs.contains(r))).collect();
            for (w, l) in &conflicts { out!("    ! {}: {}{}", w.text("label"), l.join(" + "), w.get("fix").and_then(Json::as_obj).map_or(String::new(), |f| format!(" ({})", f.text("label")))) }
            for pair in objs(c, "pairs") {
                let l = strs(pair, "refs");
                if conflicts.iter().any(|(_, w)| l.iter().all(|r| w.contains(r))) { continue }
                out!("    - {}: {}", pair.text("label"), l.join(" + "));
            }
            for s in skills {
                if !list(s, "installedTwice").is_empty() { out!("    - {}: Installed twice", s.text("ref")) }
                let similar: Vec<String> = objs(s, "similar").map(|x| x.text("name")).collect();
                if !similar.is_empty() { out!("    - {}: Similar to {}", s.text("ref"), similar.join(", ")) }
            }
        }
        out!();
        print_steps(&p.steps("stack-apply", vec![]), MATCHES);
        Ok(())
    }

    /// Runs the steps; a failure leaves the saved choice in place and names
    /// what is left. The caller holds the writer lock. `rerun`: the command
    /// that finishes the job.
    pub(super) fn run_steps(&self, ops: &[Op], text: &dyn Fn(&Op) -> String, rerun: &str) -> R<()> {
        let r = apply(ops, &With { home: self.home(), env: self.env(), plugins: &|| self.plugins(), stream: true }, &mut |op| out!("{}", text(op)));
        self.settle_releasing()?;
        let Some((op, why)) = r.failed else { out!("applied  {}", plural(r.done, "step")); return Ok(()) };
        eout!("failed   {}: {why}", text(&op));
        if !r.remaining.is_empty() { eout!("not done:\n{}", r.remaining.iter().map(|op| format!("  {}", text(op))).collect::<Vec<_>>().join("\n")) }
        self.fail(format!("your choices are saved; `{rerun}` finishes the job once the problem is fixed"));
        Ok(())
    }
    pub(super) fn run_plan(&self, p: &Plan, rerun: &str) -> R<()> { self.run_steps(&p.ops, &|op| p.text(op), rerun) }

    /// Under the writer lock: forgets each released skill that is enabled now (gone from the disabled store) or disabled by hand again.
    fn settle_releasing(&self) -> R<()> {
        let mut cfg = self.config()?;
        if cfg.releasing.is_empty() { return Ok(()) }
        let stored = read_disabled_store(self.home())?.0;
        let had = cfg.releasing.len();
        let by_hand = std::mem::take(&mut cfg.stack.disabled);
        cfg.releasing.retain(|k| { let id = k.id(); stored.iter().any(|m| m.id() == id) && !by_hand.iter().any(|x| x.id() == id) });
        cfg.stack.disabled = by_hand;
        if cfg.releasing.len() == had { Ok(()) } else { self.save(&cfg) }
    }

    /// Every config change: intents → `intend` → preview, ask, save once, then
    /// apply. Declined, refused, or a dry run, and nothing changes. Under the
    /// writer lock the intents are resolved again on config as it is then, and
    /// the steps planned again there, so a change saved meanwhile isn't lost.
    pub(super) fn change_stack(&self, command: &str, intents: &[Intent], mode: Mode) -> R<()> {
        let refuse = |refused: &[(Intent, String)]| for (_, why) in refused { self.fail(why) };
        let before = self.config()?;
        let read = self.read(before.clone(), true)?;
        let next = intend(&before, &read, intents);
        if !next.refused.is_empty() { refuse(&next.refused); return Ok(()) }
        let p = self.stack_plan(next.cfg.clone(), Some(&before))?;
        let labels = labels_of(&read, intents);
        let shown = Steps { kept: next.kept, intents: Some(labels.clone()), ..p.steps("changes-apply", vec![]) };
        if mode.json { print_json(shown.json()); return Ok(()) }
        out!("{}:", plural(labels.len(), "change"));
        for (i, l) in labels.iter().enumerate() { out!("  {}. {l}", i + 1) }
        for k in &shown.kept { out!("note     kept {}, not {}: {}", k.kept, k.dropped, k.why) }
        if dry_run(&shown, mode, MATCHES) { return Ok(()) }
        print_steps(&shown, MATCHES);
        let changed = next.cfg != before;
        if !changed && p.ops.is_empty() { return Ok(()) }
        if !confirm(if changed { "Save this choice and apply it?" } else { "Apply?" }, mode.yes) { return Ok(()) }
        let _held = acquire(self.home(), command)?;
        // One read of config as it is now, one write of the next config (none if
        // nothing changed), then one plan, run. Config is saved before the plan
        // runs, so a run cut short is finished by `stack apply`.
        let was = self.config()?;
        let next = intend(&was, &self.read(was.clone(), true)?, intents);
        if !next.refused.is_empty() { refuse(&next.refused); return Ok(()) }
        if next.cfg != was { self.save(&next.cfg)? }
        let p = self.stack_plan(next.cfg, Some(&was))?;
        if p.ops.is_empty() { Ok(()) } else { self.run_plan(&p, "hashstack stack apply") }
    }

    /// `stack apply`, or with `--changes <file|->` a batch of intents read from a file or stdin.
    fn cmd_stack_apply(&self, rest: &[String], mode: Mode) -> R<()> {
        if let Some(i) = rest.iter().position(|a| a == "--changes") {
            let Some(from) = rest.get(i + 1).filter(|f| !is_flag(f) || *f == "-") else { bail!("usage: hashstack stack apply --changes <file|-> [--dry-run [--json]] [--yes]") };
            let text = if from == "-" { fs::read_stdin()? } else { fs::read(from)? };
            let Some(json) = json::parse(&text) else { bail!("{}: not JSON", if from == "-" { "stdin" } else { from }) };
            return self.change_stack("stack apply --changes", &changes_of(&json)?, mode);
        }
        let p = self.stack_plan(self.config()?, None)?;
        let steps = p.steps("stack-apply", vec![]);
        if dry_run(&steps, mode, MATCHES) { return Ok(()) }
        print_steps(&steps, MATCHES);
        if p.ops.is_empty() || !confirm("Apply?", mode.yes) { return Ok(()) }
        let _held = acquire(self.home(), "stack apply")?;
        self.run_plan(&p, "hashstack stack apply")
    }

    /// A skill installed outside hashstack becomes hashstack's to look after: its skills lockfile entry says which offer it is.
    fn cmd_stack_manage(&self, id: Option<&str>, mode: Mode) -> R<()> {
        let home = self.home();
        let Some(id) = id.filter(|i| !i.is_empty()) else { bail!("usage: hashstack stack manage <id>   (an id from hashstack skills, or agents:<folder>)") };
        let key = self.key_for(id)?;
        let root = root_dir("~", CLI_ROOT);
        if key.plugin().is_some() || key.scope() != Scope::Global || key.root() != CLI_ROOT { bail!("only a skill in {root}, where the skills CLI installs, can be managed") }
        let path = join!(skills_root(home, &Scope::Global), key.name());
        let shown = self.tilde(&path);
        if !fs::exists(&join!(path, "SKILL.md")) { bail!("no skill folder at {shown}") }
        if let Some((owner, _)) = managed(home, &Scope::Global)?.iter().find(|(_, s)| s.dir() == key.name()) {
            let already = format!("{shown} is already managed as {owner}");
            if !dry_run(&Steps { notices: vec![already.clone()], ..steps_of("stack-manage", vec![]) }, mode, NOTHING) { out!("ok      {already}") }
            return Ok(());
        }
        let hit = offer_in_lock(&self.place, &load_manifest(&self.place.root)?, key.name())?;
        if dry_run(&steps_of("stack-manage", vec![line::manage(&shown, &hit.r)]), mode, NOTHING) { return Ok(()) }
        if !confirm(&format!("Let hashstack look after {shown} as {}? When no category chooses it, apply disables it.", hit.r), mode.yes) { return Ok(()) }
        let held = acquire(home, &format!("stack manage {id}"))?;
        record(home, &hit.r, &Installed::new(&hit.repo, &hit.commit, key.name(), &Scope::Global))?;
        drop(held);
        out!("managed {shown} as {}", hit.r);
        Ok(())
    }

    pub(super) fn cmd_stack(&self, rest: &[String], mode: Mode) -> R<()> {
        let args = words_of(rest);
        let sub = args.first().copied().unwrap_or("");
        match sub {
            "" => return self.cmd_stack_show(has(rest, "--json")),
            "apply" => return self.cmd_stack_apply(rest, mode),
            "manage" => return self.cmd_stack_manage(args.get(1).copied(), mode),
            "set" | "enable" | "disable" => {}
            _ => bail!("{STACK_USAGE}"),
        }
        let Some((category, values)) = args[1..].split_first().filter(|(c, _)| !c.is_empty()) else { bail!("{STACK_USAGE}") };
        let intents = if sub == "set" {
            let [value] = values else { bail!("usage: hashstack stack set {category} <preset|off>") };
            vec![Intent::Choose { category: category.to_string(), to: if *value == "off" { Choice::Off } else { Choice::Preset(value.to_string()) } }]
        } else {
            if values.is_empty() { bail!("usage: hashstack stack {sub} {category} <source:skill>…") }
            values.iter().map(|r| Intent::Skill { category: category.to_string(), r: r.to_string(), on: sub == "enable" }).collect()
        };
        self.change_stack(&format!("stack {sub} {category}"), &intents, mode)
    }

    // ---------------------------------------------------------------- everything upstream, compare, try
    /// `sources [<id>] [--all] [--json]`: each source's curated skills, or with
    /// `--all` every skill the pinned skills CLI finds in it at the pin. A
    /// connected app's source is listed only by name (its id is the app's).
    pub(super) fn cmd_sources(&self, rest: &[String]) -> R<()> {
        let id = words_of(rest).first().copied();
        let all = has(rest, "--all");
        let manifest = load_manifest(&self.place.root)?;
        let sources = all_sources(&manifest, &load_connectors(&self.place.root, &manifest)?);
        let ids: Vec<String> = sources.iter().filter(|(_, s)| s.skills().is_some()).map(|(id, _)| id.clone()).collect();
        if let Some(id) = id.filter(|id| !ids.iter().any(|x| x == id)) { self.fail(format!("unknown source: {id}. Sources: {}", ids.join(", "))); return Ok(()) }
        let wanted = id.map_or_else(|| ids.into_iter().filter(|s| manifest.sources.has(s)).collect(), |id| vec![id.to_string()]);
        let listings = source_listings(self.home(), &sources, &wanted, all);
        if has(rest, "--json") { print_json(match &listings[..] { [one] if id.is_some() => one.json(), l => arr(l, |l| l.json()) }); return Ok(()) }
        for l in &listings {
            let curated = l.skills.iter().filter(|s| s.curated).count();
            out!("{}  {}@{}  {}{}", l.id, l.repo, js::head(&l.pin, 12), plural(curated, "curated skill"), if l.state == "cached" || l.state == "empty" { format!(", {} at the pin", l.skills.len()) } else { String::new() });
            if let Some(why) = &l.error { out!("  couldn't list it: {why}"); self.exit.set(1) }
            if !all && id.is_none() { continue }
            for s in l.skills.iter().filter(|s| all || s.curated) {
                let d = if js::len(&s.description) > 100 { format!("{}…", js::head(&s.description, 99)) } else { s.description.clone() };
                out!("  {} {}{}", if s.curated { "*" } else { " " }, s.name, if d.is_empty() { d } else { format!("  {d}") });
            }
        }
        if !all { out!("\n--all lists every skill a source has at its pin (fetched once, then cached); * marks the curated ones") }
        Ok(())
    }

    /// `compare <category> [presets…] [--json]`, read-only.
    pub(super) fn cmd_compare(&self, rest: &[String]) -> R<()> {
        let args: Vec<String> = words_of(rest).into_iter().map(String::from).collect();
        let Some((cat, wanted)) = args.split_first().filter(|(c, _)| !c.is_empty()) else { bail!("usage: hashstack compare <category> [presets…] [--json]") };
        let cmp = compare_state(&self.read_now()?, cat, wanted)?;
        if has(rest, "--json") { print_json(cmp); return Ok(()) }
        let current = cmp.get("current").and_then(|c| c.get("preset")).and_then(Json::as_str);
        for p in objs(&cmp, "presets") {
            let each = |key: &str| objs(p, "skills").map(|s| s.text(key)).collect::<Vec<_>>();
            out!("{}{}{}", p.text("title"), if p.get("recommended").and_then(Json::as_bool) == Some(true) { " (recommended)" } else { "" }, if current == p.str("id") { "  [your choice]" } else { "" });
            out!("  skills    {}{}", or_none(&each("ref").join(", "), "none"), by_hand(&strs(p, "manual")));
            out!("  tokens    {}", p.get("tokens").and_then(figure).map_or("unknown until installed or listed".into(), |(n, exact)| say::tokens(n, exact)));
            let needs: Vec<String> = objs(p, "requires").map(|r| r.text("label")).collect();
            if !needs.is_empty() { out!("  needs     {}", needs.join("; ")) }
            let mut licences: Vec<String> = Vec::new();
            for l in each("licence") { if !licences.contains(&l) { licences.push(l) } }
            if !licences.is_empty() { out!("  licence   {}", licences.join(", ")) }
            if let Some(check) = p.get("check").and_then(Json::as_obj) {
                let at: Vec<String> = check.get("commits").and_then(Json::as_obj).into_iter().flat_map(Obj::iter).map(|(s, c)| format!("{s}@{}", js::head(c.as_str().unwrap_or(""), 7))).collect();
                out!("  checked   {} at {}: {}", check.text("date"), at.join(", "), check.text("note"));
            }
            for w in objs(p, "conflicts") { out!("  warning   {}: {}", strs(w, "refs").join(" + "), w.text("why")) }
            out!();
        }
        for l in objs(&cmp, "listed") { out!("also worth knowing: {}: {} ({})", l.text("title"), l.text("note"), l.text("url")) }
        Ok(())
    }

    /// `try <category> <preset|skill…> --project <dir>`: installs into one
    /// project only. The folder is added to config before anything runs, and the
    /// install is recorded under it; the global setup is untouched, and nothing
    /// is installed over a skill already in the project.
    pub(super) fn cmd_try(&self, rest: &[String], mode: Mode) -> R<()> {
        let home = self.home();
        let at = rest.iter().position(|a| a == "--project");
        let dir = at.and_then(|i| rest.get(i + 1));
        let args: Vec<&str> = rest.iter().enumerate().filter(|(i, a)| !is_flag(a) && at.is_none_or(|p| *i != p + 1)).map(|(_, a)| a.as_str()).collect();
        let (Some((cat, values)), Some(dir)) = (args.split_first().filter(|(c, v)| !c.is_empty() && !v.is_empty()), dir) else { bail!("usage: hashstack try <category> <preset|skill…> --project <dir> [--dry-run [--json]] [--yes]") };
        let manifest = load_manifest(&self.place.root)?;
        let Some(c) = manifest.categories.get(cat).filter(|c| !c.coming_soon) else { bail!("unknown category: {cat}") };
        let project = check_project_dir(home, dir)?;
        let preset = if let [one] = values { c.presets.get(one) } else { None };
        let picks: Vec<String> = preset.map_or_else(|| values.iter().map(|v| v.to_string()).collect(), |p| p.picks.clone());
        if preset.is_none() { for r in &picks { check_pick(home, &manifest, r)? } }

        let desired: Vec<Desired> = picks.iter().filter_map(|r| offer_of(&manifest.sources, r).map(|h| Desired { r: r.clone(), repo: h.source.repo.clone(), pin: h.source.pin.clone(), name: h.name.into() })).collect();
        let held = |folder: &str| project_roots().into_iter().map(|r| join!(root_dir(&project, r), folder)).find(|p| fs::exists(p));
        let disabled: HashSet<String> = read_disabled_store(home)?.0.iter().map(|m| m.id().to_string()).collect();
        let (mut ops, warnings) = plan_into(&project, &desired, &managed(home, &Scope::Project(project.clone()))?, &disabled, &held);
        ops.extend(preset.iter().flat_map(|p| &p.manual).filter_map(|m| if let Some(Source::Manual(s)) = manifest.sources.get(m) { Some(Op::Manual { source: m.clone(), note: format!("{} ({})", s.note, s.url) }) } else { None }));
        let origin = |_: &str| None;
        let shown = to_steps("try", &Planned { ops: &ops, origin: &origin, warnings: &warnings, notices: &[format!("installs into {project} only; your global setup is untouched")], conflicts: &[] }, vec![]);
        let empty = format!("nothing to install into {project}");
        if dry_run(&shown, mode, &empty) { return Ok(()) }
        print_steps(&shown, &empty);
        if ops.is_empty() || !confirm(&format!("Install into {project}? Your global setup is untouched."), mode.yes) { return Ok(()) }
        if !self.config()?.projects.contains(&project) { self.list_project(&format!("try {cat}"), &project)? }
        let _held = acquire(home, "stack apply")?;
        self.run_steps(&ops, &|op| step_text(op, &origin), &format!("hashstack try {} --project {project}", args.join(" ")))
    }

    // ---------------------------------------------------------------- connected apps
    /// `connector` lists the connected apps; `connector on|off <name>`: a connector's skills are a fixed selection, installed and disabled through the same plan.
    pub(super) fn cmd_connector(&self, rest: &[String], mode: Mode) -> R<()> {
        let args = words_of(rest);
        let sub = args.first().copied().unwrap_or("");
        if sub.is_empty() {
            let cfg = self.config()?;
            out!("Connected apps: optional apps that plug into your agents. Off unless you turn them on.\n");
            for (name, c) in self.connectors()?.iter() {
                out!("  {} {} {}", pad_end(name, 18), pad_end(if cfg.stack.connected.contains(name) { "ON" } else { "off" }, 10), c.title);
                out!("  {} {} {}", pad_end("", 18), pad_end("", 10), c.description);
            }
            out!("\nhashstack connector on <name>   ·   hashstack connector off <name>");
            return Ok(());
        }
        let Some(name) = args.get(1).filter(|n| (sub == "on" || sub == "off") && !n.is_empty()) else { self.fail("usage: hashstack connector [on|off <name> [--dry-run [--json]] [--yes]]"); return Ok(()) };
        self.change_stack(&format!("connector {sub} {name}"), &[Intent::Connector { id: name.to_string(), on: sub == "on" }], mode)
    }
}
