//! The skills CLI (vercel-labs/skills), pinned. Every `npx skills` call, every
//! reading of its output and every edit of its lockfiles lives here
//! (src/skills-cli.ts).

use std::sync::LazyLock;
use regex::Regex;

use crate::fs::{self, R};
use crate::inventory::frontmatter;
use crate::js;
use crate::json::{quote, Json, Map, Obj};
use crate::manifest::folder_of;
use crate::pat;
use crate::readers::{root_dir, CLI_ROOT};
use crate::run::{run, Env, Opts};
use crate::store::parse_json;
use crate::types::Scope;
use crate::{bail, join, obj};

/// Pinned like the skills themselves: src/skills-cli.ts says why.
pub const SKILLS_CLI: &str = "skills@1.11.0";

/// Variables the skills CLI reads to narrow `skills add` to the agent that
/// calls it. Taken out, so running hashstack inside one agent still installs
/// into every agent on this machine.
const AGENT_HOST_ENV: [&str; 19] = [
    "AI_AGENT", "ANTIGRAVITY_AGENT", "AUGMENT_AGENT", "CLAUDECODE", "CLAUDE_CODE", "CLAUDE_CODE_IS_COWORK", "CODEX_CI", "CODEX_SANDBOX", "CODEX_THREAD_ID",
    "COPILOT_ALLOW_ALL", "COPILOT_GITHUB_TOKEN", "COPILOT_MODEL", "CURSOR_AGENT", "CURSOR_EXTENSION_HOST_ROLE", "CURSOR_TRACE_ID", "GEMINI_CLI", "OPENCODE", "OPENCODE_CLIENT", "REPL_ID",
];
pub fn without_host_agent(env: &Env) -> Env { env.clone().without(&AGENT_HOST_ENV) }

/// What `add` takes to install from an exact commit.
pub fn tree_url(repo: &str, pin: &str) -> String { format!("https://github.com/{repo}/tree/{pin}") }

#[derive(Clone, Debug, PartialEq)]
pub struct Listed { pub name: String, pub description: String }

/// The skills in `add <url> -l` output. Names sit four spaces in from the box
/// rule, descriptions six. The CLI's own "Found N skills" line is checked, so
/// a format change fails loudly instead of returning a short list.
pub fn parse_listing(text: &str) -> R<Vec<Listed>> {
    static COLOUR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\x1b\[[0-9;?]*[A-Za-z]").expect("the pattern is fixed"));
    static FOUND: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"Found ([0-9]+) skill").expect("the pattern is fixed"));
    let text = COLOUR.replace_all(text, "");
    let mut out: Vec<Listed> = Vec::new();
    for line in js::lines(&text) {
        let at = |indent: &str| line.strip_prefix('│').and_then(|r| r.strip_prefix(indent)).filter(|r| r.starts_with(|c| !js::is_space(c))).map(js::trim_end).filter(|r| !js::has_line_end(r));
        if let Some(name) = at("    ") { out.push(Listed { name: name.into(), description: String::new() }) } else if let (Some(d), Some(last)) = (at("      "), out.last_mut()) {
            if !last.description.is_empty() { last.description.push(' ') }
            last.description.push_str(d);
        }
    }
    let Some(found) = FOUND.captures(&text) else { bail!("skills listing: no \"Found N skills\" line; has the output format changed?") };
    if found[1].parse() != Ok(out.len()) { bail!("skills listing: the CLI found {} skills but {} were parsed", &found[1], out.len()) }
    Ok(out)
}

// ---------------------------------------------------------------- install

pub struct InstallSpec<'a> { pub repo: &'a str, pub pin: &'a str, pub names: &'a [String], pub scope: &'a Scope }
/// A skill as it landed: its frontmatter name and the folder that appeared.
#[derive(Clone, Debug)]
pub struct Installed { pub name: String, pub dir: String }

/// The folder the skills CLI installs real skill folders into (other agents get links).
pub fn skills_root(home: &str, scope: &Scope) -> String { root_dir(scope.base(home), CLI_ROOT) }
fn folders(root: &str) -> R<Vec<String>> { if fs::exists(root) { fs::read_dir(root) } else { Ok(vec![]) } }

fn refused(name: &str) -> fs::Error { format!("refusing skill name {}: not a name the skills CLI accepts", quote(name)).into() }
/// Checked before anything is spawned: these values reach a shell on Windows.
fn check_source(repo: &str, pin: &str, names: &[String]) -> R<()> {
    if !pat::repo(repo) { bail!("not a GitHub repo: {}", quote(repo)) }
    if !pat::commit(pin) { bail!("not a 40-hex commit: {}", quote(pin)) }
    names.iter().find(|n| !pat::skill_name(n)).map_or(Ok(()), |n| Err(refused(n)))
}
fn said(stderr: &str) -> String { let s = js::trim(stderr); if s.is_empty() { String::new() } else { format!(": {s}") } }

/// Installs exact skills at a pin, `-g` for the user or `-p` with the project
/// as the working directory. The CLI sanitises names into folders, so the
/// folder is learned from the disk, never assumed; a skill that didn't land,
/// or a folder nobody asked for, fails loudly.
pub fn install(home: &str, spec: &InstallSpec, env: &Env, stream: bool) -> R<Vec<Installed>> {
    let InstallSpec { repo, pin, names, scope } = *spec;
    if names.is_empty() { bail!("install needs skill names: an unfiltered add pulls the whole repo") }
    check_source(repo, pin, names)?;
    let project = if let Scope::Project(p) = scope { Some(p.as_str()) } else { None };
    if let Some(p) = project && (!crate::path::is_absolute(p) || !fs::is_dir(p)) { bail!("not a project folder: {p}") }
    let root = skills_root(home, scope);
    let before = folders(&root)?;
    if crate::installer::chosen(env)? {
        crate::installer::add(home, env, repo, pin, names, project, stream)?;
    } else {
        let url = tree_url(repo, pin);
        let mut args = vec!["-y", SKILLS_CLI, "add", &url, if project.is_some() { "-p" } else { "-g" }];
        for n in names { args.extend(["-s", n]) }
        if project.is_some() { args.push("--no-gitignore") }
        args.push("-y");
        let r = run("npx", &args, &Opts { cwd: project, env: Some(&without_host_agent(env)), stream, timeout: None });
        if r.code != 0 { bail!("skills add exited {}{}", r.code, said(&r.stderr)) }
    }

    let fresh: Vec<String> = folders(&root)?.into_iter().filter(|d| !before.contains(d)).collect();
    let lock = lock_of(home, scope, env);
    let mut out: Vec<Installed> = Vec::new();
    let mut missing: Vec<&str> = Vec::new();
    for name in names {
        // The CLI's own folder rule first, then a new folder whose SKILL.md names it. A folder that was
        // already there counts only if the lockfile now says this repo and commit installed it (a reinstall).
        let predicted = folder_of(name);
        let locked = read_lock_entry(&lock, name)?;
        let says = |k: &str, want: &str| locked.as_ref().and_then(|e| e.get(k)).and_then(Json::as_str) == Some(want);
        let reinstalled = before.contains(&predicted) && says("source", repo) && says("ref", pin);
        let mut by_name: Vec<&String> = Vec::new();
        for d in &fresh {
            let f = join!(root, d, "SKILL.md");
            if fs::exists(&f) && frontmatter(&fs::read(&f)?).name.as_ref() == Some(name) { by_name.push(d) }
        }
        let dir = if fs::exists(&join!(root, predicted, "SKILL.md")) && (fresh.contains(&predicted) || reinstalled) { Some(predicted) } else if by_name.len() == 1 { Some(by_name[0].clone()) } else { None };
        match dir { Some(dir) => out.push(Installed { name: name.clone(), dir }), None => missing.push(name) }
    }
    if !missing.is_empty() { bail!("missing after install (renamed upstream?): {}", missing.join(", ")) }
    let extra: Vec<String> = fresh.into_iter().filter(|d| !out.iter().any(|o| o.dir == *d)).collect();
    if !extra.is_empty() { bail!("unexpected folders appeared in {root}: {}", extra.join(", ")) }
    Ok(out)
}

/// Every skill the CLI would install from a repo at a commit (`add <url> -l`).
pub fn list_available(repo: &str, pin: &str) -> R<Vec<Listed>> {
    check_source(repo, pin, &[])?;
    let env = Env::of_process();
    if crate::installer::chosen(&env)? { return crate::installer::list(&env, repo, pin) }
    let r = run("npx", &["-y", SKILLS_CLI, "add", &tree_url(repo, pin), "-l"], &Opts::default());
    if r.code != 0 { bail!("skills add -l exited {}{}", r.code, said(&r.stderr)) }
    parse_listing(&r.stdout)
}

/// `update -g <name> -y` for one skill of the user's own: the CLI moves it to
/// whatever its lockfile entry's `ref` names, so it is unpinned by hashstack.
/// Exactly one name, always: a bare `update -g` updates every tracked skill.
pub fn update_tracked(name: &str, env: &Env, stream: bool) -> R<()> {
    if !pat::skill_name(name) { return Err(refused(name)) }
    if crate::installer::chosen(env)? {
        let Some(home) = env.some("HOME").or_else(|| env.some("USERPROFILE")) else { bail!("no home folder: neither HOME nor USERPROFILE is set") };
        return crate::installer::update(home, env, name, stream);
    }
    let r = run("npx", &["-y", SKILLS_CLI, "update", "-g", name, "-y"], &Opts { env: Some(&without_host_agent(env)), stream, ..Default::default() });
    if r.code != 0 { bail!("skills update exited {}{}", r.code, said(&r.stderr)) }
    Ok(())
}

// ---------------------------------------------------------------- lockfiles

/// One of the skills CLI's lockfiles, edited only in the format the probes
/// recorded: without its entry, `skills update` leaves a disabled skill
/// disabled; `skills remove` is never called, because it deletes same-name
/// folders in other agents' roots.
pub struct Lock { pub project: bool, pub path: String }
impl Lock {
    pub fn kind(&self) -> &'static str { if self.project { "project" } else { "global" } }
    fn version(&self) -> usize { if self.project { 2 } else { 3 } }
    fn keys(&self) -> &'static [&'static str] {
        if self.project { &["source", "sourceType", "ref", "commit", "skillPath", "computedHash"] } else { &["source", "sourceType", "sourceUrl", "ref", "commit", "skillPath", "skillFolderHash", "installedAt", "updatedAt"] }
    }
}
/// An entry exactly as the lockfile held it, and its position among the lock's skills.
#[derive(Clone, Debug)]
pub struct LockHit { pub name: String, pub entry: Json, pub index: usize }

/// The global lock sits under $XDG_STATE_HOME/skills/ when that is set, as the real CLI does.
pub fn lock_of(home: &str, scope: &Scope, env: &Env) -> Lock {
    match scope {
        Scope::Project(p) => Lock { project: true, path: join!(p, "skills-lock.json") },
        Scope::Global => Lock { project: false, path: env.some("XDG_STATE_HOME").map_or_else(|| join!(home, ".agents", ".skill-lock.json"), |x| join!(x, "skills", ".skill-lock.json")) },
    }
}

struct LockFile { json: Obj, text: String }
impl LockFile { fn skills(&self) -> &Obj { self.json.get("skills").and_then(Json::as_obj).expect("read_lock checked it") } }

fn read_lock(lock: &Lock) -> R<Option<LockFile>> {
    if !fs::exists(&lock.path) { return Ok(None) }
    let text = fs::read(&lock.path)?;
    let json = parse_json(&text, &lock.path)?;
    let want = lock.version();
    let good = json.get("version").is_some_and(|v| v.is(want as f64)) && json.get("skills").is_some_and(|s| s.as_obj().is_some());
    match json {
        Json::Obj(json) if good => Ok(Some(LockFile { json, text })),
        json => bail!("{}: expected a version {want} skills lockfile, found {}; hashstack won't edit a format it hasn't seen", lock.path, json.as_obj().map_or("something else".into(), |o| format!("version {}", o.get("version").map_or("undefined".into(), Json::compact)))),
    }
}

fn check_entry(lock: &Lock, name: &str, entry: &Json) -> R<()> {
    let ok = entry.as_obj().is_some_and(|e| ["source", "sourceType", "skillPath"].iter().all(|k| e.str(k).is_some()) && e.keys().all(|k| lock.keys().contains(&k.as_str())));
    if !ok { bail!("{}: the entry for {name} isn't in the recorded format; hashstack won't edit it", lock.path) }
    Ok(())
}

/// The file's own indent: the white space before its first key, else two spaces.
fn indent_of(text: &str) -> &str {
    let Some(rest) = text.strip_prefix('{').and_then(|r| r.strip_prefix("\r\n").or_else(|| r.strip_prefix('\n'))) else { return "  " };
    let body = rest.trim_start_matches([' ', '\t']);
    let indent = &rest[..rest.len() - body.len()];
    if body.starts_with('"') && !indent.is_empty() { indent } else { "  " }
}

fn write_lock(lock: &Lock, file: Option<&LockFile>, skills: Obj) -> R<()> {
    let json = file.map_or_else(|| obj! { "version" => lock.version() }, |f| f.json.clone()).with("skills", skills);
    // Keep the file's own indent and final newline, so a disable and enable round-trip it byte for byte.
    let text = Json::from(json).stringify(file.map_or("  ", |f| indent_of(&f.text)));
    let end = if file.is_none_or(|f| f.text.ends_with('\n')) { "\n" } else { "" };
    fs::mkdirs_for(&lock.path)?;
    let part = format!("{}.hashstack-part", lock.path);
    fs::write(&part, &format!("{text}{end}"))?;
    fs::rename(&part, &lock.path)
}

/// The entry for the skill installed into folder `dir`, checked against the recorded format. Refuses if two names share the folder.
pub fn find_lock_entry(lock: &Lock, dir: &str) -> R<Option<LockHit>> {
    let Some(file) = read_lock(lock)? else { return Ok(None) };
    let mut hits: Vec<LockHit> = file.skills().iter().enumerate().filter(|(_, (name, _))| folder_of(name) == dir).map(|(index, (name, entry))| LockHit { name: name.clone(), entry: entry.clone(), index }).collect();
    if hits.len() > 1 { bail!("{}: {} both install into {dir}", lock.path, hits.iter().map(|h| h.name.as_str()).collect::<Vec<_>>().join(" and ")) }
    if let Some(h) = hits.first() { check_entry(lock, &h.name, &h.entry)? }
    Ok(hits.pop())
}

/// Each folder whose lockfile entry names a source, mapped to that source, for
/// listing. A lockfile in a format hashstack hasn't seen lists nothing rather
/// than breaking read-only commands; disable reports it when it matters.
pub fn lock_sources(lock: &Lock) -> Map<String> {
    let Ok(Some(file)) = read_lock(lock) else { return Map::new() };
    file.skills().iter().filter_map(|(name, e)| e.get("source").and_then(Json::as_str).filter(|s| !s.is_empty()).map(|s| (folder_of(name), s.to_string()))).collect()
}

/// The entry for `name`, if the lock has one.
pub fn read_lock_entry(lock: &Lock, name: &str) -> R<Option<Json>> { Ok(read_lock(lock)?.and_then(|f| f.skills().get(name).cloned())) }

/// Takes `name`'s entry out of the lockfile; whether it was there.
pub fn take_lock_entry(lock: &Lock, name: &str) -> R<bool> {
    let Some(file) = read_lock(lock)? else { return Ok(false) };
    let mut skills = file.skills().clone();
    let Some(entry) = skills.remove(name) else { return Ok(false) };
    check_entry(lock, name, &entry)?;
    write_lock(lock, Some(&file), skills)?;
    Ok(true)
}

/// Puts an entry back verbatim at its old position. A different entry under the same name is refused.
pub fn put_lock_entry(lock: &Lock, hit: &LockHit) -> R<()> {
    let name = &hit.name;
    check_entry(lock, name, &hit.entry)?;
    let file = read_lock(lock)?;
    let mut entries: Vec<(String, Json)> = file.iter().flat_map(|f| f.skills().iter().map(|(k, v)| (k.clone(), v.clone()))).collect();
    if let Some((_, have)) = entries.iter().find(|(n, _)| n == name) {
        if have.compact() == hit.entry.compact() { return Ok(()) }
        bail!("{}: {name} has a different entry now; not replacing it", lock.path)
    }
    entries.insert(hit.index.min(entries.len()), (name.clone(), hit.entry.clone()));
    write_lock(lock, file.as_ref(), entries.into_iter().collect())
}
