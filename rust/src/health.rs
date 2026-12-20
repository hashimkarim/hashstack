//! Health (src/health.ts): what needs you, each item with at most one fix,
//! and the standing checks (specs/panel/data.md, "Health"). It never fetches;
//! Claude's plugin facts come from the read's records.

use std::collections::HashSet;

use crate::agents::{detect_agents, rules_state, RulePaths};
use crate::describe::find_ref;
use crate::fs::{self, R};
use crate::inventory::{tilde, token_bill, tokens_of, Enabled};
use crate::js;
use crate::json::{Json, Obj};
use crate::manifest::split_ref;
use crate::needs::{needs, NeedResult};
use crate::plan::{disabled_by_hand, live};
use crate::selection::Selector;
use crate::skills_cli::lock_of;
use crate::stack_config::notice;
use crate::stack_state::{fix_changes, plan_of, sources_in_use, Plan, Read};
use crate::steps::Op;
use crate::types::{arr, Chosen, Owner, Row, Scope};
use crate::changes::Intent;
use crate::{obj, say, words};

pub struct Item { pub severity: &'static str, pub title: String, pub detail: String, pub fix: Json, kind: &'static str, key: String }
impl Item {
    fn json(&self) -> Json { obj! { "kind" => self.kind, "key" => &self.key, "title" => &self.title, "detail" => &self.detail, "severity" => self.severity, "fix" => &self.fix }.into() }
}
pub struct Check { pub label: &'static str, pub ok: bool, pub detail: String }
pub struct Health { pub attention: Vec<Item>, pub needs: Vec<NeedResult>, pub plugins: Json, pub checks: Vec<Check> }
impl Health {
    pub fn json(&self) -> Json {
        obj! {
            "checkedAt" => js::now(), "attention" => arr(&self.attention, Item::json), "needs" => arr(&self.needs, NeedResult::json), "plugins" => &self.plugins,
            "checks" => arr(&self.checks, |c| obj! { "label" => c.label, "ok" => c.ok, "detail" => &c.detail }.into()),
        }.into()
    }
}

fn action(id: &str, body: Obj, label: &str) -> Json { obj! { "action" => id, "body" => body, "label" => label }.into() }

/// The choice that brings a ref: its first category's title, else its connector's.
fn choice_of(read: &Read, r: &str) -> String {
    match read.resolved.by.get(r).and_then(|l| l.first()) {
        Some(Selector::Category(c)) => read.manifest.categories.get(c).map_or(c.clone(), |x| x.title.clone()),
        Some(Selector::Connector(c)) => read.connectors.get(c).map_or(c.clone(), |x| x.title.clone()),
        None => split_ref(r).0.into(),
    }
}

/// A plugin warning narrowed to the skills that are loaded; its fix disables the plugin.
struct Conflict { refs: Vec<String>, plugin: String, fix: Json, json: Json }
/// Claude's plugin facts: unavailable when `claude` didn't answer or the read didn't ask.
fn plugin_facts(read: &Read) -> (Json, Vec<Conflict>) {
    let Some(records) = read.records.as_ref().filter(|l| l.iter().all(|r| r.enabled != Enabled::Unknown)) else { return (obj! { "state" => "unavailable", "reason" => words::HEALTH_PLUGINS_UNAVAILABLE }.into(), vec![]) };
    let rows = read.rows();
    let conflicts: Vec<Conflict> = read.resolved.warnings.iter().filter(|w| w.kind == "plugin").filter_map(|w| {
        let plugin = w.plugin.clone()?;
        let refs: Vec<String> = w.refs.iter().filter(|r| live(find_ref(read, r).row).is_some()).cloned().collect();
        if refs.is_empty() { return None }
        let fix: Json = fix_changes(&[Intent::Plugin { id: plugin.clone(), on: false }], words::ATTENTION_PLUGIN_CONFLICT_FIX).into();
        let json = obj! { "kind" => w.kind, "refs" => &refs, "plugin" => &plugin, "why" => &w.why, "label" => w.label, "fix" => &fix }.into();
        Some(Conflict { refs, plugin, fix, json })
    }).collect();
    // Each enabled plugin's loaded skills, billed on their own: a skill the plugin shares a name with is loaded twice, so it costs twice.
    let cost: Vec<Json> = records.iter().filter(|p| p.enabled == Enabled::On).map(|p| {
        let own: Vec<Row> = rows.iter().filter(|r| matches!(&r.owner, Owner::Plugin(id) if *id == p.id)).cloned().collect();
        let bill = token_bill(&own);
        let bytes: usize = bill.iter().map(|b| b.bytes).sum();
        obj! { "plugin" => &p.id, "skills" => bill.len(), "bytes" => bytes, "tokens" => tokens_of(bytes) }.into()
    }).collect();
    let reenabled: Vec<&str> = rows.iter().filter(|r| r.state == "reenabled" && matches!(r.owner, Owner::Plugin(_))).map(|r| r.id.as_str()).collect();
    (obj! { "state" => "ok", "conflicts" => arr(&conflicts, |c| c.json.clone()), "cost" => cost, "reenabled" => reenabled }.into(), conflicts)
}

/// `paths`: the rules' owner and the core file agents import. `personal`: the personal rules file.
pub fn health(read: Read, paths: &RulePaths, personal: &str) -> R<Health> {
    let Plan { read, ops, .. } = plan_of(read, vec![])?;
    let (home, env) = (&read.place.home, &read.place.env);
    let rows = read.rows();
    let mut act: Vec<Item> = Vec::new();
    let mut info: Vec<Item> = Vec::new();
    let item = |kind, of: &str, severity, title: String, detail: String, fix: Json| Item { kind, key: if of.is_empty() { kind.into() } else { format!("{kind}:{of}") }, severity, title, detail, fix };

    let (plugins, conflicts) = plugin_facts(&read);
    for c in &conflicts {
        let names: Vec<&str> = c.refs.iter().map(|r| split_ref(r).1).collect();
        act.push(item("pluginConflict", &c.plugin, "act", words::attention_plugin_conflict_title(&names.join(", ")), words::attention_plugin_conflict_detail(&c.plugin, &choice_of(&read, &c.refs[0])), c.fix.clone()));
    }

    // An apply that stopped part way: the plan has steps. A plugin update that
    // brought back a disabled skill also gives the plan a step, but that is
    // reenabledByPlugin's item, not an unfinished apply; a program to install
    // is its needMissing item's.
    let ops: Vec<&Op> = ops.iter().filter(|o| !matches!(o, Op::Tool { .. })).collect();
    let reenabled: Vec<&Row> = rows.iter().filter(|r| r.state == "reenabled").collect();
    if !ops.iter().all(|o| matches!(o, Op::Disable(k) if reenabled.iter().any(|r| r.id == k.id()))) {
        act.push(item("unfinishedApply", "", "act", words::ATTENTION_UNFINISHED_APPLY_TITLE.into(), say::unfinished_detail(ops.len()), action("stack-apply", Obj::new(), words::ATTENTION_UNFINISHED_APPLY_FIX)));
    }

    // Each agent's rules, or None when it isn't on this computer.
    let agents = detect_agents(home, env).into_iter().map(|(name, found)| Ok((name, if found { Some(rules_state(name, paths)?) } else { None }))).collect::<R<Vec<_>>>()?;
    for (name, rules) in &agents {
        if !matches!(rules, Some("notSetUp" | "missing")) { continue }
        let agent = words::agent(name);
        act.push(item("rulesNotSetUp", name, "act", words::attention_rules_not_set_up_title(agent), words::attention_rules_not_set_up_detail(agent), action("rules-refresh", Obj::new(), words::ATTENTION_RULES_NOT_SET_UP_FIX)));
    }

    // Every source's needs; only a source in use (a pick, a preset's manual source, a connected app) raises an item.
    let needed = needs(&read.sources, env.path(), home);
    let in_use = sources_in_use(&read);
    for n in needed.iter().filter(|n| n.state == "notFound" && in_use.contains(&n.source)) {
        // A program too old already says so in `why` (the same words as the detail).
        let detail = n.why.clone().unwrap_or_else(|| say::need_detail(None));
        let of = format!("{}:{}", n.source, n.label);
        let title = words::attention_need_missing_title(&n.label);
        if n.installs { act.push(item("needMissing", &of, "act", title, detail, action("stack-apply", Obj::new(), words::ATTENTION_NEED_MISSING_INSTALL))); continue }
        let manager = read.sources.get(&n.source).and_then(|s| s.requires().iter().find(|r| r.label == n.label)).and_then(|r| r.installable()).map(|(_, i)| i.manager);
        let why = manager.map_or(detail.clone(), |m| format!("{detail} {}", words::attention_need_missing_needs_manager(m)));
        // Without a docs link there is nothing to press, so it is info.
        match n.docs.as_ref().filter(|d| !d.is_empty()) {
            Some(docs) => act.push(item("needMissing", &of, "act", title, why, obj! { "docs" => docs, "label" => words::ATTENTION_NEED_MISSING_FIX }.into())),
            None => info.push(item("needMissing", &of, "info", title, why, Json::Null)),
        }
    }

    if let Some(old) = notice(home)? { info.push(item("configNotice", "", "info", words::ATTENTION_CONFIG_NOTICE_TITLE.into(), words::attention_config_notice_detail(&old), Json::Null)) }

    for r in &reenabled {
        info.push(item("reenabledByPlugin", &r.id, "info", words::attention_reenabled_by_plugin_title(&r.name), words::ATTENTION_REENABLED_BY_PLUGIN_DETAIL.into(), action("stack-apply", Obj::new(), words::ATTENTION_REENABLED_BY_PLUGIN_FIX)));
    }

    // Global rows only: `skill update --all` leaves a project's copy at the commit it was tried at (B08-5).
    let updates = rows.iter().filter(|r| r.update_available.is_some() && r.at.scope == Scope::Global).count();
    if updates > 0 { info.push(item("updateAvailable", "", "info", say::updates_title(updates), words::ATTENTION_UPDATE_AVAILABLE_DETAIL.into(), action("skill-update-all", Obj::new(), words::ATTENTION_UPDATE_AVAILABLE_FIX))) }

    for r in rows.iter().filter(|r| r.state == "missing") {
        info.push(item("brokenLink", &r.id, "info", words::attention_broken_link_title(&r.name), words::attention_broken_link_detail(&tilde(home, &r.at.path)), action("skill-remove", obj! { "id" => &r.id }, words::ATTENTION_BROKEN_LINK_FIX)));
    }

    // Copies an agent loads: a disabled copy of the same name isn't loaded twice.
    // A plugin conflict already says its skill is loaded twice, with the fix.
    let conflicted: HashSet<&str> = conflicts.iter().flat_map(|c| c.refs.iter().map(|r| split_ref(r).1)).collect();
    let mut twice: Vec<(&str, Vec<String>)> = Vec::new();
    for r in rows.iter().filter(|r| r.on() && !r.installed_twice.is_empty()) {
        let path = tilde(home, &r.at.path);
        match twice.iter_mut().find(|(n, _)| *n == r.name) { Some((_, l)) => l.push(path), None => twice.push((&r.name, vec![path])) }
    }
    for (name, paths) in twice.iter().filter(|(n, l)| l.len() >= 2 && !conflicted.contains(n)) {
        info.push(item("installedTwice", name, "info", words::attention_installed_twice_title(name), say::twice_detail(paths), Json::Null));
    }

    // Two picks for one folder are one hand-disabled folder: one item, named for the first.
    let mut by_hand = HashSet::new();
    for (skill, id) in disabled_by_hand(&read.resolved.desired, &read.cfg.stack.disabled, &read.installed) {
        if !by_hand.insert(id.clone()) { continue }
        info.push(item("disabledByHand", &id, "info", words::attention_disabled_by_hand_title(&skill.name), words::attention_disabled_by_hand_detail(&choice_of(&read, &skill.r)), fix_changes(&[Intent::Disk { id: id.clone(), on: true }], words::ATTENTION_DISABLED_BY_HAND_FIX).into()));
    }

    // A chosen preset whose check names a commit its source isn't pinned at now.
    for (category, choice) in read.cfg.stack.categories.iter() {
        let Chosen::Preset(p) = choice.view() else { continue };
        let Some((c, preset)) = read.manifest.categories.get(category).and_then(|c| c.presets.get(p).map(|x| (c, x))) else { continue };
        for (source, commit) in preset.check.as_ref().and_then(|c| c.get("commits")).and_then(Json::as_obj).into_iter().flat_map(Obj::iter) {
            if read.manifest.sources.get(source).and_then(|s| s.skills()).is_none_or(|s| commit.as_str() == Some(&s.pin)) { continue }
            info.push(item("testedVersionMoved", &format!("{category}:{p}:{source}"), "info", words::attention_tested_version_moved_title(&preset.title), words::attention_tested_version_moved_detail(&c.title, source), Json::Null));
        }
    }

    // Neither file is required: the first two say where things are, and are never a problem.
    let lock = lock_of(home, &Scope::Global, env).path;
    let mut checks = vec![
        Check { label: "Skills lockfile", ok: true, detail: if fs::exists(&lock) { tilde(home, &lock) } else { format!("none yet ({})", tilde(home, &lock)) } },
        Check { label: words::LAYER_OVERLAY, ok: true, detail: if fs::exists(personal) { tilde(home, personal) } else { format!("none (optional; {})", tilde(home, personal)) } },
    ];
    checks.extend(agents.iter().map(|(name, rules)| Check { label: words::agent(name), ok: matches!(rules, None | Some("setUp" | "projectLevel")), detail: rules.map_or("Not found", words::rules).into() }));
    act.extend(info);
    Ok(Health { attention: act, needs: needed, plugins, checks })
}
