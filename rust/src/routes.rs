//! Routes (src/routes.ts): build place → method → server
//! (specs/deploy/README.md). Says where an app can be built, which ways of
//! getting it to a server work, and why the others don't. Asks GitHub about
//! the app's repository and nothing else.

use crate::apps::{self, environments, route_of, some, sorted};
use crate::deploy::{method_names, METHODS};
use crate::fs::R;
use crate::json::{Json, Map, Obj};
use crate::pat::{self, deploy_name, looks_secret, secret_key, secret_ref};
use crate::runners::{self, GitHubRunner, Port};
use crate::types::arr;
use crate::{js, obj, out};

/// Id, name, and GitHub's own runs-on.
const SYSTEMS: [(&str, &str, &str); 3] = [("linux", "Linux", "ubuntu-latest"), ("windows", "Windows", "windows-latest"), ("macos", "macOS", "macos-latest")];
const PUBLISH: &str = "publish";
pub fn system_name(id: &str) -> &str { SYSTEMS.iter().find(|s| s.0 == id).map_or(id, |s| s.1) }

fn target<'a>(profiles: &'a Obj, name: &str) -> Option<&'a Obj> { profiles.get(name).and_then(Json::as_obj) }
fn names(profiles: &Obj) -> Vec<String> { let mut l: Vec<String> = profiles.keys().cloned().collect(); js::sort(&mut l); l }
fn may_build(p: &Obj) -> bool { p.get("builds").and_then(Json::as_bool) == Some(true) }
fn system_of(p: &Obj) -> &'static str { match p.str("kind").unwrap_or("") { k if k.starts_with("windows") => "windows", k if k.starts_with("macos") => "macos", _ => "linux" } }
fn this_system() -> &'static str { if cfg!(windows) { "windows" } else if cfg!(target_os = "macos") { "macos" } else { "linux" } }

pub struct Build { pub id: String, pub system: &'static str, pub server: Option<String>, pub runs_on: Option<&'static str> }
/// Where any app can be built. Runners belong to one repository, so they are not here.
pub fn builds_now(profiles: &Obj) -> Vec<Build> {
    let mut l: Vec<Build> = SYSTEMS.iter().map(|&(id, _, on)| Build { id: format!("github:{id}"), system: id, server: None, runs_on: Some(on) }).collect();
    l.push(Build { id: "here".into(), system: this_system(), server: None, runs_on: None });
    l.extend(names(profiles).into_iter().filter_map(|n| { let p = target(profiles, &n).filter(|p| may_build(p))?; Some(Build { id: format!("server:{n}"), system: system_of(p), server: Some(n), runs_on: None }) }));
    l
}
impl Build { pub fn json(&self) -> Json { obj! { "id" => &self.id, "system" => self.system, "server" => self.server.clone(), "runsOn" => self.runs_on }.into() } }
pub struct RunnerMachine { pub name: String, pub system: &'static str, pub repos: Vec<String>, pub can_add: bool }
impl RunnerMachine { pub fn json(&self) -> Json { obj! { "name" => &self.name, "system" => self.system, "repos" => &self.repos, "canAdd" => self.can_add }.into() } }
/// Machines whose kind says they are for runners. `repos`: those hashstack added a runner for.
pub fn runner_machines(profiles: &Obj, managed: &[Obj]) -> Vec<RunnerMachine> {
    names(profiles).into_iter().filter_map(|n| {
        let p = target(profiles, &n).filter(|p| p.str("kind").is_some_and(|k| k.ends_with("-runner")))?;
        let mut repos: Vec<String> = managed.iter().filter(|m| m.str("machine") == Some(&n)).map(|m| m.text("repo")).collect();
        js::sort(&mut repos);
        Some(RunnerMachine { system: system_of(p), repos, can_add: p.str("kind") == Some("windows-runner"), name: n })
    }).collect()
}

/// An address only its own network reaches, so GitHub's computers can't.
fn is_private(host: &str) -> bool {
    let h = host.to_lowercase();
    let parts: Vec<&str> = h.split('.').collect();
    if parts.len() == 4 && parts.iter().all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())) {
        let (a, b) = (js::to_number(parts[0]), js::to_number(parts[1]));
        return a == 10.0 || a == 127.0 || (a == 172.0 && (16.0..=31.0).contains(&b)) || (a == 192.0 && b == 168.0) || (a == 169.0 && b == 254.0) || (a == 100.0 && (64.0..=127.0).contains(&b));
    }
    if h.contains(':') { return h == "::1" || ["fc", "fd", "fe8", "fe9", "fea", "feb"].iter().any(|p| h.starts_with(p)) }
    !h.contains('.') || [".local", ".lan", ".internal", ".home.arpa", ".ts.net"].iter().any(|e| h.ends_with(e))
}
fn method<'a>(p: &'a Obj, name: &str) -> Option<&'a str> { p.get("methods")?.get(name)?.as_str() }
/// Why GitHub's own computers can't hand the app over, if they can't.
fn out_of_reach(profiles: &Obj, build: &str, how: &str, on: &str) -> Option<String> {
    if !build.starts_with("github:") { return None }
    // With Dokploy it is Dokploy's page that has to answer, not the server.
    let at = if how == "dokploy" { target(profiles, on).and_then(|p| method(p, "dokploy")).filter(|v| !v.is_empty()).unwrap_or(on) } else { on };
    let p = target(profiles, at)?;
    if how == "dokploy" && some(p, "url").is_some() || !some(p, "host").is_some_and(is_private) { return None }
    Some(format!("{at} has a private address, which GitHub's computers can't reach"))
}

fn branch(s: &str) -> bool { s.bytes().next().is_some_and(|b| b.is_ascii_alphanumeric() || b == b'_') && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"._/-".contains(&b)) }

/// Every rule an app's environment must meet, without asking anyone. Messages never repeat a refused value.
fn check_env(name: &str, repo: &str, env: &str, e: &Obj, profiles: &Obj) -> Option<String> {
    let text = |k: &str| e.str(k);
    let all: Vec<&str> = [Some(name), Some(repo), Some(env), text("build"), text("method"), text("on"), text("with"), text("branch"), text("url")].into_iter().flatten().collect();
    if all.into_iter().any(looks_secret) { return Some("refusing: that looks like a credential. Store a reference with --secret instead.".into()) }
    if !deploy_name(name) || !deploy_name(env) { return Some("app and environment names are lowercase letters, digits, dot, dash and underscore".into()) }
    if !runners::repo_name(repo) { return Some("name the repository as owner/name: --repo me/app".into()) }
    let needs = e.text("needs");
    if !SYSTEMS.iter().any(|s| s.0 == needs) { return Some(format!("--needs is one of: {}", SYSTEMS.map(|s| s.0).join(", "))) }
    if text("with").is_some_and(|w| !deploy_name(w)) { return Some("--with takes a skill's name".into()) }
    if text("branch").is_some_and(|b| !branch(b)) { return Some("--branch takes a branch's name".into()) }
    if let Some(u) = text("url") {
        let Some(u) = url::Url::parse(u).ok().filter(|u| matches!(u.scheme(), "http" | "https")) else { return Some("--url takes the app's address: https://app.example.com".into()) };
        if !u.username().is_empty() || u.password().is_some_and(|p| !p.is_empty()) { return Some("refusing: --url embeds a password. Store the URL without it and add the credential with --secret.".into()) }
    }
    for (key, r) in e.get("secrets").and_then(Json::as_obj).into_iter().flat_map(Obj::iter) {
        let r = r.as_str().unwrap_or("");
        if !secret_key(key) { return Some("secret names are letters, digits and underscore, starting with a letter or underscore".into()) }
        if looks_secret(key) || looks_secret(r) { return Some("refusing: that looks like a credential, not a reference. Store where the secret lives, never the secret itself.".into()) }
        if !secret_ref(r) { return Some(pat::not_a_ref()) }
    }
    let (build, how) = (e.text("build"), e.text("method"));
    match builds_now(profiles).into_iter().find(|b| b.id == build) {
        None if !build.strip_prefix("runner:").is_some_and(runners::label) => return Some(match build.strip_prefix("server:").filter(|s| profiles.has(s)) {
            Some(s) => format!("builds may not run on {s}. Allow it with hashstack deploy add {s} --builds yes"),
            None => "--build is github:linux, github:windows, github:macos, here, server:<target> or runner:<label>".into(),
        }),
        Some(b) if b.system != needs => return Some(format!("{build} is {}, and this needs {}", system_name(b.system), system_name(&needs))),
        _ => {}
    }
    if how == PUBLISH { return text("on").map(|_| format!("{PUBLISH} is for a store or a registry, so it takes no --on")) }
    if !METHODS.iter().any(|m| m.0 == how) { return Some(format!("--method is one of: {}, {PUBLISH}", method_names())) }
    let Some(on) = text("on") else { return Some(format!("{how} needs a server: --on <deploy target>")) };
    no_method(profiles, on, &how).or_else(|| out_of_reach(profiles, &build, &how, on))
}
fn no_method(profiles: &Obj, on: &str, how: &str) -> Option<String> {
    let Some(p) = target(profiles, on) else { return Some(format!("no deploy target named {on}")) };
    if !p.has("methods") { return Some(format!("{on} doesn't say yet which methods it allows: hashstack deploy add {on} --method {how}")) }
    let Some(detail) = method(p, how) else { return Some(format!("{on} doesn't allow {how}. If it is set up there: hashstack deploy add {on} --method {how}")) };
    (how == "dokploy" && !detail.is_empty() && !profiles.has(detail)).then(|| format!("{detail}, whose Dokploy manages {on}, isn't a deploy target any more"))
}

// ---------------------------------------------------------------- the routes of one environment
#[derive(Clone)]
struct Way { build: Option<String>, method: Option<String>, on: Option<String> }
impl Way {
    fn obj(&self) -> Obj { obj! { "build" => self.build.clone(), "method" => self.method.clone(), "on" => self.on.clone() } }
    fn show(&self) -> String { [self.build.as_ref(), self.method.as_ref(), self.method.as_ref().and(self.on.as_ref())].into_iter().flatten().cloned().collect::<Vec<_>>().join(" → ") }
}
pub struct Routes {
    app: String, env: String, needs: String, branch: Option<String>, now: Way,
    /// By the settings and GitHub's answer; None when GitHub couldn't be asked. No server was asked.
    now_fits: Option<bool>, now_why: Option<String>,
    fits: Vec<Way>, not: Vec<(Way, String)>, unknown: Option<String>, hints: Vec<String>,
}
pub struct Known { private: bool, branch: String, runners: Vec<GitHubRunner> }
/// What GitHub says about the repository, or why it couldn't be asked.
pub fn ask_github(p: &Port, repo: &str) -> Result<Known, String> {
    let ask = || -> R<Known> { let r = p.repo(repo)?; let runners = p.runners_of(&r.name)?; Ok(Known { private: r.private, branch: r.branch, runners }) };
    ask().map_err(|e| e.to_string())
}

const OWN: [&str; 8] = ["self-hosted", "linux", "windows", "macos", "x64", "x86", "arm64", "arm"];
/// What to put in runs-on to get this runner: its labels that aren't GitHub's own, or self-hosted.
fn labels_of(r: &GitHubRunner) -> Vec<String> {
    let l: Vec<String> = r.labels.iter().filter(|x| !OWN.contains(&x.to_lowercase().as_str())).cloned().collect();
    if l.is_empty() { vec!["self-hosted".into()] } else { l }
}
fn os_of(r: &GitHubRunner) -> &'static str { let os = r.os.to_lowercase(); if os.starts_with("win") { "windows" } else if os.starts_with("mac") || os == "osx" { "macos" } else { "linux" } }

/// Each runner label of the repository, with why it can't build this, if it can't.
fn runner_builds(a: &Known, managed: &[&Obj], e: &Obj) -> Vec<(String, Option<String>)> {
    let needs = e.text("needs");
    let mut all = a.runners.clone();
    // One hashstack put to sleep may be gone from GitHub's list; waking it brings it back.
    all.extend(managed.iter().filter(|m| m.has("asleep") && !a.runners.iter().any(|r| m.str("name") == Some(&r.name)))
        .map(|m| GitHubRunner { id: 0.0, name: m.text("name"), os: "Windows".into(), status: "offline".into(), busy: false, labels: runners::labels(m) }));
    let mut ids: Vec<String> = all.iter().flat_map(labels_of).collect();
    js::sort(&mut ids);
    ids.dedup();
    if let Some(saved) = e.str("build").and_then(|b| b.strip_prefix("runner:")) && !ids.iter().any(|l| l == saved) { ids.push(saved.into()) }
    ids.into_iter().map(|label| {
        let with: Vec<&GitHubRunner> = all.iter().filter(|r| labels_of(r).contains(&label)).collect();
        let able: Vec<&GitHubRunner> = with.iter().copied().filter(|r| os_of(r) == needs).collect();
        let ours = |r: &GitHubRunner| managed.iter().find(|m| m.str("name") == Some(&r.name));
        let up: Vec<&GitHubRunner> = able.iter().copied().filter(|r| r.status == "online" || ours(r).is_some_and(|m| m.has("asleep"))).collect();
        let from = some(e, "branch").filter(|b| *b != a.branch && !b.starts_with('v'));
        let why = if with.is_empty() { Some("the repository has no runner with this label".into()) }
            else if !a.private { Some("the repository is public, and a stranger's pull request could run code there".into()) }
            else if able.is_empty() { Some(format!("it is {}, and this needs {}", system_name(os_of(with[0])), system_name(&needs))) }
            else if up.is_empty() { Some("every runner with this label is offline".into()) }
            else if let Some(b) = from && up.iter().all(|r| ours(r).is_some()) { Some(format!("it takes only {} and v* tags, and this is built from {b}", a.branch)) }
            else { None };
        (format!("runner:{label}"), why)
    }).collect()
}

/// Every way for `env`, to `on` or the server it uses now.
pub fn routes_of(name: &str, app: &Obj, env: &str, profiles: &Obj, managed: &[Obj], a: &Result<Known, String>, on: Option<&str>) -> Routes {
    let e = environments(app).get(env).and_then(Json::as_obj).cloned().unwrap_or_default();
    let (needs, repo, build, how) = (e.text("needs"), app.text("repo"), e.text("build"), e.text("method"));
    let to = on.or(some(&e, "on"));
    let mine: Vec<&Obj> = managed.iter().filter(|m| m.text("repo").to_lowercase() == repo.to_lowercase()).collect();
    let mut builds: Vec<(String, Option<String>)> = builds_now(profiles).into_iter()
        .map(|b| (b.id, (b.system != needs).then(|| format!("it is {}, and this needs {}", system_name(b.system), system_name(&needs))))).collect();
    if build.starts_with("server:") && !builds.iter().any(|b| b.0 == build) { builds.push((build.clone(), Some("builds may not run there".into()))) }
    if let Ok(a) = a { builds.extend(runner_builds(a, &mine, &e)) }
    let methods: Vec<(&str, Option<String>)> = match to { None => vec![(PUBLISH, None)], Some(to) => METHODS.iter().map(|m| (m.0, no_method(profiles, to, m.0))).collect() };

    let way = |b: Option<&str>, m: Option<&str>, on: Option<&str>| Way { build: b.map(String::from), method: m.map(String::from), on: on.map(String::from) };
    let (mut fits, mut not) = (Vec::new(), Vec::new());
    for (b, why) in &builds { if let Some(why) = why { not.push((way(Some(b), None, None), why.clone())) } }
    for (m, why) in &methods { if let Some(why) = why { not.push((way(None, Some(m), to), why.clone())) } }
    for (m, _) in methods.iter().filter(|m| m.1.is_none()) {
        for (b, _) in builds.iter().filter(|b| b.1.is_none()) {
            match to.and_then(|to| out_of_reach(profiles, b, m, to)) { Some(why) => not.push((way(Some(b), Some(m), to), why)), None => fits.push(way(Some(b), Some(m), to)) }
        }
    }
    let wrong = builds.iter().find(|b| b.0 == build).and_then(|b| b.1.clone())
        .or_else(|| some(&e, "on").and_then(|on| no_method(profiles, on, &how).or_else(|| out_of_reach(profiles, &build, &how, on))));
    let hints = match a {
        Ok(a) if a.private && needs == "windows" && !fits.iter().any(|w| w.build.as_ref().is_some_and(|b| b.starts_with("runner:"))) =>
            runner_machines(profiles, &mine.into_iter().cloned().collect::<Vec<_>>()).into_iter().filter(|m| m.can_add && m.repos.is_empty()).map(|m| format!("{} could build it too: hashstack runners add {repo} --on {}", m.name, m.name)).collect(),
        _ => vec![],
    };
    Routes {
        app: name.into(), env: env.into(), branch: some(&e, "branch").map(String::from).or_else(|| a.as_ref().ok().map(|a| a.branch.clone())), now: way(Some(&build), Some(&how), some(&e, "on")),
        now_fits: if wrong.is_some() { Some(false) } else if a.is_err() && build.starts_with("runner:") { None } else { Some(true) }, now_why: wrong,
        needs, fits, not, unknown: a.as_ref().err().cloned(), hints,
    }
}
impl Routes {
    pub fn json(&self) -> Json {
        obj! {
            "app" => &self.app, "env" => &self.env, "needs" => &self.needs, "branch" => self.branch.clone(), "now" => self.now.obj().with("fits", self.now_fits).with("why", self.now_why.clone()),
            "fits" => arr(&self.fits, |w| w.obj().into()), "not" => arr(&self.not, |(w, why)| w.obj().with("why", why).into()), "unknown" => self.unknown.clone(), "hints" => &self.hints,
        }.into()
    }
    pub fn print(&self) {
        out!("{} {}  (needs {}{})", self.app, self.env, system_name(&self.needs), self.branch.as_ref().map_or(String::new(), |b| format!(", from {b}")));
        out!("  now  {}{}", self.now.show(), match self.now_fits { Some(true) => String::new(), None => "  (can't tell if it works)".into(), Some(false) => format!("  (won't work: {})", self.now_why.as_deref().unwrap_or("")) });
        out!("{}", if self.fits.is_empty() { "\n  Nothing fits yet" } else { "\n  Should work" });
        for w in &self.fits { out!("    {}", w.show()) }
        if !self.not.is_empty() { out!("\n  Won't work") }
        for (w, why) in &self.not { out!("    {}: {why}", w.show()) }
        if let Some(why) = &self.unknown { out!("\n  Couldn't ask about its own runners. {why}") }
        if !self.hints.is_empty() { out!("") }
        for h in &self.hints { out!("  {h}") }
        out!("\n  This goes by your settings and GitHub. No server was asked.");
    }
}

// ---------------------------------------------------------------- saving an app
pub struct Change { pub app: Obj, pub notices: Vec<String>, pub text: String }
/// What `deploy app add` will save, or why it can't.
pub fn plan_app(all: &Obj, profiles: &Obj, name: &str, f: &Map<Vec<String>>) -> Result<Change, String> {
    let last = |k: &str| f.get(k).and_then(|l| l.last()).cloned();
    let saved = all.get(name).and_then(Json::as_obj);
    let env = last("env").unwrap_or_else(|| "production".into());
    let mut envs = saved.map(apps::environments).unwrap_or_default();
    let old = envs.get(&env).and_then(Json::as_obj).cloned().unwrap_or_default();
    let kept = |k: &str| last(k).or_else(|| old.str(k).map(String::from));
    let Some(repo) = last("repo").or_else(|| saved.and_then(|a| a.str("repo")).map(String::from)).filter(|r| !r.is_empty()) else { return Err("a new app needs its repository: --repo me/app".into()) };
    let (method, build) = (kept("method").filter(|m| !m.is_empty()), kept("build").filter(|b| !b.is_empty()));
    let publish = method.as_deref() == Some(PUBLISH);
    let (Some(build), Some(method)) = (build, method) else { return Err(format!("a new environment needs --build and --method{}", if publish { "" } else { ", and --on for its server" })) };
    // Going to a store leaves the server behind.
    let on = last("on").or_else(|| old.str("on").filter(|_| !publish).map(String::from));
    let mut secrets = old.get("secrets").and_then(Json::as_obj).cloned().unwrap_or_default();
    for pair in f.get("secret").into_iter().flatten() {
        match pair.split_once('=').filter(|(k, _)| !k.is_empty()) {
            None => return Err("--secret takes NAME=REF (e.g. API=env:APP_API_TOKEN); got a malformed pair".into()),
            Some(("__proto__", _)) => return Err("secret names are letters, digits and underscore, starting with a letter or underscore".into()),
            Some((k, r)) => secrets.set(k, r),
        }
    }
    let e = obj! { "build" => build, "needs" => kept("needs").unwrap_or_else(|| "linux".into()), "method" => method }
        .maybe("on", on).maybe("with", kept("with")).maybe("branch", kept("branch")).maybe("url", kept("url")).with("secrets", secrets);
    if let Some(why) = check_env(name, &repo, &env, &e, profiles) { return Err(why) }
    let notices = match some(&old, "on") {
        Some(on) if e.str("on") != Some(on) || e.str("method") != old.str("method") => vec![format!("{on} may still run the copy that {} put there. hashstack doesn't remove it.", old.text("method"))],
        _ => vec![],
    };
    let text = format!("{name} {env}: {}", route_of(&e));
    envs.set(env, e);
    Ok(Change { app: obj! { "repo" => repo, "environments" => envs }, notices, text })
}

/// `deploy app list`.
pub fn print_apps(all: &Obj) {
    for (name, app) in sorted(all) {
        out!("{name}  {}", app.text("repo"));
        for (env, e) in sorted(&environments(app)) { out!("  {} {}", js::pad_end(env, 14), route_of(e)) }
    }
}
