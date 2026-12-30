//! Self-hosted GitHub Actions runners, one per repository (src/runners.ts,
//! specs/runners/README.md): set up on a Windows machine a deploy profile
//! names, stopped after a week without jobs, started again when one waits.
//! GitHub is asked through `gh`, the machine through ssh and scp; what is
//! online is never stored.

use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::sync::Mutex;
use std::time::Duration;

use crate::fs::{self, R};
use crate::json::{self, Json, Obj};
use crate::path::dirname;
use crate::run::{run, Env, Opts, Ran};
use crate::shipped::Root;
use crate::store::{config_dir, read_json};
use crate::{bail, js, join, obj};

const KIND: &str = "windows-runner";
/// The labels GitHub gives every Windows runner; compared without case, as GitHub does.
const OWN_LABELS: [&str; 3] = ["self-hosted", "windows", "x64"];
/// Folders of hashstack's own beside the runners.
const TAKEN: [&str; 2] = ["hooks", "cache"];
pub const IDLE_DAYS: i64 = 7;
const DAY: i64 = 86_400_000;
const CHECK_EVERY: i64 = 60 * 60_000;

pub struct Port<'a> { pub home: &'a str, pub env: &'a Env, pub root: &'a Root }
pub struct Machine { pub name: String, host: String, user: Option<String>, port: Option<String>, key: Option<String> }
#[derive(Clone)]
pub struct GitHubRunner { pub id: f64, pub name: String, pub os: String, pub status: String, pub busy: bool, pub labels: Vec<String> }
pub struct Repo { pub name: String, owner: String, pub private: bool, pub branch: String }

// ---------------------------------------------------------------- what is stored
fn dir_of(home: &str) -> String { join!(config_dir(home), "runners") }
fn file_of(home: &str) -> String { join!(dir_of(home), "runners.json") }
pub fn load(home: &str) -> R<Obj> {
    let path = file_of(home);
    if fs::exists(&path) && let Json::Obj(o) = read_json(&path)? { return Ok(o) }
    Ok(obj! { "version" => 1usize, "runners" => Json::Arr(vec![]), "repos" => Json::Arr(vec![]) })
}
pub fn save(home: &str, s: &Obj) -> R<()> {
    let path = file_of(home);
    let part = format!("{path}.{}.part", std::process::id());
    fs::mkdirs_private(&dir_of(home))?;
    fs::write_mode(&part, &format!("{}\n", Json::from(s).pretty()), 0o600)?;
    fs::chmod(&part, 0o600)?;
    fs::rename(&part, &path)
}
/// The runners hashstack looks after: { repo, machine, name, labels, branch, since, asleep?, keepOn? }.
pub fn runners(s: &Obj) -> Vec<Obj> { s.get("runners").and_then(Json::as_arr).map_or(vec![], |l| l.iter().filter_map(Json::as_obj).cloned().collect()) }
fn with_runners(s: Obj, list: Vec<Obj>) -> Obj { s.with("runners", Json::Arr(list.into_iter().map(Json::from).collect())) }
pub fn labels(m: &Obj) -> Vec<String> { m.get("labels").and_then(Json::strs).unwrap_or_default() }
fn same(a: &str, b: &str) -> bool { a.to_lowercase() == b.to_lowercase() }
pub fn find(s: &Obj, repo: &str, machine: &str) -> Option<Obj> { runners(s).into_iter().find(|r| same(&r.text("repo"), repo) && r.str("machine") == Some(machine)) }
fn folder_of(repo: &str) -> &str { repo.split('/').nth(1).unwrap_or("") }

/// Holds the runners' lock until it is dropped.
pub struct Held(String);
impl Drop for Held { fn drop(&mut self) { let _ = fs::rm_force(&self.0); } }
/// One process at a time changes runners. Its own lock, not the writer lock: a
/// wake takes seconds over ssh, and the timer must not make other commands
/// wait. A lock whose process is gone is taken over, since the timer can be
/// cut off by a shutdown.
pub fn lock(home: &str) -> R<Option<Held>> {
    let path = join!(dir_of(home), "lock");
    fs::mkdirs_private(&dir_of(home))?;
    for _ in 0..2 {
        match fs::create_new(&path, &std::process::id().to_string()) {
            Ok(()) => return Ok(Some(Held(path))),
            Err(e) if e.code != "EEXIST" => return Err(e),
            Err(_) => {}
        }
        let pid = fs::read(&path).ok().and_then(|t| t.trim().parse::<i32>().ok()).unwrap_or(0);
        if pid == 0 || crate::lock::alive(pid.into()) { return Ok(None) } // 0: being written just now
        fs::rm_force(&path)?;
    }
    Ok(None)
}

/// The machine a deploy profile describes; refuses with what is missing.
pub fn machine_of(profiles: &Obj, name: &str, home: &str) -> R<Machine> {
    let Some(p) = profiles.get(name).and_then(Json::as_obj) else {
        let mut able: Vec<String> = profiles.iter().filter(|(_, p)| p.get("kind").and_then(Json::as_str) == Some(KIND)).map(|(n, _)| n.clone()).collect();
        js::sort(&mut able);
        bail!("no deploy target named {name}. {}", if able.is_empty() { format!("Add one with hashstack deploy add {name} --kind {KIND} --host H --user U") } else { format!("Windows runner machines: {}", able.join(", ")) })
    };
    if p.str("kind") != Some(KIND) { bail!("{name} isn't of kind {KIND}, the only kind runners can be added to so far") }
    let some = |key: &str| p.str(key).filter(|v| !v.is_empty()).map(String::from);
    let Some(host) = some("host") else { bail!("{name} has no host: hashstack deploy add {name} --host H --user U") };
    let user = some("user");
    if host.starts_with('-') || user.as_ref().is_some_and(|u| u.starts_with('-')) { bail!("{name}'s host or user can't start with a dash") }
    let key = p.get("secrets").and_then(|s| s.get("SSH_KEY")).and_then(Json::as_str).and_then(|k| k.strip_prefix("file:")).map(|k| k.strip_prefix("~/").map_or(k.to_string(), |rest| format!("{home}/{rest}")));
    Ok(Machine { name: name.into(), host, user, port: p.get("port").and_then(Json::as_num).map(json::number), key })
}

// ---------------------------------------------------------------- GitHub
fn said(r: &Ran) -> String { r.said().split('\n').next().unwrap_or("").to_string() }
fn or<'a>(a: &'a str, b: &'a str) -> &'a str { if a.is_empty() { b } else { a } }
impl Port<'_> {
    fn run(&self, cmd: &str, args: &[&str], secs: u64) -> Ran { run(cmd, args, &Opts { env: Some(self.env), timeout: Some(Duration::from_secs(secs)), ..Default::default() }) }
    fn api(&self, path: &str, method: &str) -> R<Json> {
        let mut args = vec!["api"];
        if method != "GET" { args.extend(["-X", method]) }
        args.push(path);
        let r = self.run("gh", &args, 30);
        if r.code == 127 { bail!("GitHub's own command line, gh, isn't installed: https://cli.github.com") }
        if r.code != 0 { bail!("GitHub didn't answer for {path}: {}", or(&said(&r), &format!("gh exited with {}", r.code))) }
        if js::trim(&r.stdout).is_empty() { return Ok(Json::Null) }
        json::parse(&r.stdout).ok_or_else(|| format!("GitHub's answer for {path} can't be read").into())
    }
    pub fn repo(&self, repo: &str) -> R<Repo> {
        let r = self.api(&format!("repos/{repo}"), "GET")?;
        let text = |v: Option<&Json>| v.and_then(Json::as_str).unwrap_or("").to_string();
        // Only a plain "private" counts: an answer without it is treated as public.
        Ok(Repo { name: text(r.get("full_name")), owner: text(r.get("owner").and_then(|o| o.get("login"))), private: r.get("private").and_then(Json::as_bool) == Some(true), branch: text(r.get("default_branch")) })
    }
    pub fn runners_of(&self, repo: &str) -> R<Vec<GitHubRunner>> { runners_in(&self.api(&runners_path(repo), "GET")?) }
    fn token(&self, repo: &str) -> R<String> {
        let t = self.api(&format!("repos/{repo}/actions/runners/registration-token"), "POST")?;
        t.get("token").and_then(Json::as_str).map(String::from).ok_or_else(|| "GitHub gave no registration token".into())
    }
    fn forget(&self, repo: &str, name: &str) -> R<()> {
        if let Some(r) = self.runners_of(repo)?.into_iter().find(|r| r.name == name) { self.api(&format!("repos/{repo}/actions/runners/{}", json::number(r.id)), "DELETE")?; }
        Ok(())
    }
    /// Every repository you own that has a runner. Eight at a time: there is no one question for them all.
    pub fn repos_with_runners(&self) -> R<Vec<String>> {
        let r = self.run("gh", &["repo", "list", "--limit", "1000", "--no-archived", "--json", "nameWithOwner"], 60);
        if r.code != 0 { bail!("GitHub didn't list your repositories: {}", said(&r)) }
        let names: Vec<String> = json::parse(&r.stdout).and_then(|l| Some(l.as_arr()?.iter().filter_map(|x| Some(x.get("nameWithOwner")?.as_str()?.to_string())).collect())).unwrap_or_default();
        let (next, found, failed) = (AtomicUsize::new(0), Mutex::new(Vec::new()), Mutex::new(Vec::new()));
        std::thread::scope(|s| {
            for _ in 0..8 {
                s.spawn(|| while let Some(name) = names.get(next.fetch_add(1, Relaxed)) {
                    match self.runners_of(name) {
                        Ok(l) if l.is_empty() => {}
                        Ok(_) => found.lock().unwrap().push(name.clone()),
                        Err(_) => failed.lock().unwrap().push(name.clone()),
                    }
                });
            }
        });
        let (mut found, mut failed) = (found.into_inner().unwrap(), failed.into_inner().unwrap());
        js::sort(&mut failed);
        if !failed.is_empty() { bail!("GitHub didn't answer for {} of {} repositories, so this would be incomplete: {}", failed.len(), names.len(), failed.iter().take(5).cloned().collect::<Vec<_>>().join(", ")) }
        js::sort(&mut found);
        Ok(found)
    }
    /// The jobs waiting in `repo` that a hashstack runner may take, as their labels (R4, R9).
    fn waiting(&self, repo: &str, branch: &str) -> R<Vec<Vec<String>>> {
        let mut jobs = Vec::new();
        // A run that has started can still hold jobs that wait.
        for status in ["queued", "in_progress"] {
            let a = self.api(&format!("repos/{repo}/actions/runs?status={status}&per_page=50"), "GET")?;
            for r in a.get("workflow_runs").and_then(Json::as_arr).unwrap_or_default() {
                let text = |key: &str| r.get(key).and_then(Json::as_str).unwrap_or("");
                let head = text("head_branch");
                if !["push", "workflow_dispatch", "schedule"].contains(&text("event")) || !(head == branch || head.starts_with('v')) { continue }
                let Some(id) = r.get("id").and_then(Json::as_num) else { continue };
                let a = self.api(&format!("repos/{repo}/actions/runs/{}/jobs?per_page=100", json::number(id)), "GET")?;
                for j in a.get("jobs").and_then(Json::as_arr).unwrap_or_default() {
                    let labels = j.get("labels").and_then(Json::strs).unwrap_or_default();
                    if j.get("status").and_then(Json::as_str) == Some("queued") && !labels.is_empty() { jobs.push(labels) }
                }
            }
        }
        Ok(jobs)
    }
}
fn runners_path(repo: &str) -> String { format!("repos/{repo}/actions/runners?per_page=100") }
fn runners_in(answer: &Json) -> R<Vec<GitHubRunner>> {
    let Some(l) = answer.get("runners").and_then(Json::as_arr) else { bail!("GitHub's list of runners can't be read") };
    let text = |r: &Json, key: &str| r.get(key).and_then(Json::as_str).unwrap_or("").to_string();
    Ok(l.iter().map(|r| GitHubRunner {
        id: r.get("id").and_then(Json::as_num).unwrap_or(0.0), name: text(r, "name"), os: text(r, "os"), status: text(r, "status"), busy: r.get("busy").and_then(Json::as_bool) == Some(true),
        labels: r.get("labels").and_then(Json::as_arr).unwrap_or_default().iter().map(|l| text(l, "name")).collect(),
    }).collect())
}
fn takes(m: &Obj, job: &[String]) -> bool {
    let own: Vec<String> = OWN_LABELS.iter().map(|l| l.to_string()).chain(labels(m).iter().map(|l| l.to_lowercase())).collect();
    job.iter().all(|l| own.contains(&l.to_lowercase()))
}

// ---------------------------------------------------------------- the machine
impl Port<'_> {
    /// Where ssh and scp connect, and with which options. When your own ssh config
    /// has the profile's name for the same host and user, that name is used, so
    /// its key, jump host and saved host key apply; the host key is always checked.
    fn reach(&self, m: &Machine) -> (String, impl Fn(&str) -> Vec<String>) {
        let r = self.run("ssh", &["-G", &m.name], 10);
        let own = |key: &str| r.stdout.lines().filter_map(|l| l.split_once(' ')).find(|(k, _)| *k == key).map(|(_, v)| v.trim().to_string());
        let named = own("hostname").as_ref() == Some(&m.host) && (m.user.is_none() || own("user") == m.user) && (m.port.is_none() || own("port") == m.port);
        let to = if named { m.name.clone() } else { format!("{}{}", m.user.as_ref().map_or(String::new(), |u| format!("{u}@")), m.host) };
        let (key, port) = if named { (None, None) } else { (m.key.clone(), m.port.clone()) };
        (to, move |flag: &str| {
            let mut a: Vec<String> = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10"].map(String::from).into();
            if let Some(k) = &key { a.extend(["-i".into(), k.clone()]) }
            if let Some(p) = &port { a.extend([flag.into(), p.clone()]) }
            a
        })
    }
    /// Runs runner.ps1 there with one request file, which it deletes as soon as it has read it.
    fn ask(&self, m: &Machine, request: Obj) -> R<Json> {
        let mut tag = [0u8; 8];
        getrandom::fill(&mut tag).map_err(|e| fs::Error::from(format!("no random name for a temp folder: {e}")))?;
        let name = format!("hs-{}", js::hex(&tag));
        let dir = join!(std::env::temp_dir().to_string_lossy(), format!("hs-runner-{}", js::hex(&tag)));
        fs::mkdirs_private(&dir)?;
        let answer = self.ask_from(m, request, &name, &dir);
        fs::rm_force(&dir)?;
        answer
    }
    fn ask_from(&self, m: &Machine, request: Obj, name: &str, dir: &str) -> R<Json> {
        let (to, how) = self.reach(m);
        let (script, file) = (join!(dir, format!("{name}.ps1")), join!(dir, format!("{name}.json")));
        fs::write(&script, &self.root.read("stack/runners/runner.ps1")?)?;
        fs::write_mode(&file, &Json::from(request).compact(), 0o600)?;
        let call = |cmd: &str, flag: &str, rest: &[&str], secs| {
            let opts = how(flag);
            self.run(cmd, &opts.iter().map(String::as_str).chain(rest.iter().copied()).collect::<Vec<_>>(), secs)
        };
        let sent = call("scp", "-P", &[&script, &file, &format!("{to}:")], 60);
        if sent.code != 0 { bail!("{} can't be reached: {}", m.name, or(&said(&sent), "scp failed")) }
        // Whether that shell is cmd or PowerShell, this is one plain command.
        let r = call("ssh", "-p", &[&to, &format!("powershell -NoProfile -ExecutionPolicy Bypass -File {name}.ps1 -Request {name}.json")], 300);
        call("ssh", "-p", &[&to, &format!("powershell -NoProfile -Command Remove-Item {name}.*")], 30);
        if r.code != 0 { bail!("{}: {}", m.name, or(&said(&r), "the connection was lost")) }
        json::parse(js::trim(&r.stdout).split('\n').next_back().unwrap_or("")).ok_or_else(|| format!("{}'s answer can't be read", m.name).into())
    }
    fn hook_for(&self, m: &Obj) -> R<String> {
        Ok(self.root.read("stack/runners/hook.ps1")?.replacen("@REPO@", &m.text("repo"), 1).replacen("@BRANCH@", &m.text("branch").replace('\'', "''"), 1))
    }
    fn online(&self, m: &Obj) -> R<()> {
        for _ in 0..20 {
            if self.runners_of(&m.text("repo"))?.iter().any(|r| r.name == m.text("name") && r.status == "online") { return Ok(()) }
            std::thread::sleep(Duration::from_secs(3));
        }
        bail!("{} is set up on {}, but GitHub doesn't show it online yet", m.text("name"), m.text("machine"))
    }
}
fn request(what: &str, m: &Obj) -> Obj {
    let repo = m.text("repo");
    obj! { "do" => what, "repo" => &repo, "folder" => folder_of(&repo), "name" => m.text("name"), "labels" => &labels(m) }
}

// ---------------------------------------------------------------- the changes
pub fn repo_name(s: &str) -> bool {
    let word = |b: u8| b.is_ascii_alphanumeric();
    s.split_once('/').is_some_and(|(o, n)| o.bytes().next().is_some_and(word) && o.bytes().all(|b| word(b) || b == b'-') && label(n))
}
pub fn label(s: &str) -> bool { s.bytes().next().is_some_and(|b| b.is_ascii_alphanumeric() || b == b'_') && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)) }

impl Port<'_> {
    /// Why `add` can't go on, checked before anything is asked. Gives what it will write down, and whether the repository is your own.
    pub fn plan_add(&self, s: &Obj, repo: &str, machine: &Machine, labels: &[String], keep_on: bool) -> R<(Obj, bool)> {
        if !repo_name(repo) { bail!("name the repository as owner/name") }
        if !labels.iter().all(|l| label(l)) { bail!("labels are letters, digits, dots, dashes and underscores") }
        let r = self.repo(repo)?;
        let on = &machine.name;
        if !r.private { bail!("{} is public. A stranger's pull request could run code on {on}, so runners are for private repositories only.", r.name) }
        if find(s, &r.name, on).is_some() { bail!("{} already has a runner on {on}", r.name) }
        let folder = folder_of(&r.name);
        let clash = runners(s).into_iter().find(|x| x.str("machine") == Some(on) && same(folder_of(&x.text("repo")), folder));
        if clash.is_some() || TAKEN.contains(&folder.to_lowercase().as_str()) { bail!("{on} already has a folder named {folder}{}", clash.map_or(String::new(), |c| format!(", for {}", c.text("repo")))) }
        let name = format!("{on}-{folder}");
        if self.runners_of(&r.name)?.iter().any(|x| same(&x.name, &name)) { bail!("{} already has a runner named {name} that hashstack didn't add", r.name) }
        let me = self.api("user", "GET")?;
        let mine = same(&r.owner, me.get("login").and_then(Json::as_str).unwrap_or(""));
        let m = obj! { "repo" => &r.name, "machine" => on, "name" => name, "labels" => labels, "branch" => &r.branch, "since" => js::now() };
        Ok((m.maybe("keepOn", keep_on.then_some(true)), mine))
    }
    pub fn add(&self, machine: &Machine, m: &Obj) -> R<()> {
        let (repo, name) = (m.text("repo"), m.text("name"));
        let all = self.api(&format!("repos/{repo}/actions/runners/downloads"), "GET")?;
        let text = |d: &Json, key: &str| d.get(key).and_then(Json::as_str).unwrap_or("").to_string();
        let zip = all.as_arr().unwrap_or_default().iter().find(|d| text(d, "os") == "win" && text(d, "architecture") == "x64").map(|d| (text(d, "download_url"), text(d, "sha256_checksum")));
        let Some((url, sum)) = zip.filter(|z| !z.1.is_empty()) else { bail!("GitHub didn't name a Windows runner with its checksum") };
        let installed = (|| self.ask(machine, request("install", m).with("hook", self.hook_for(m)?).with("token", self.token(&repo)?).with("download", url).with("sha256", sum)))();
        if let Err(e) = installed {
            // The machine cleans up after itself; GitHub may already have the registration.
            let _ = self.forget(&repo, &name);
            return Err(e);
        }
        let s = load(self.home)?;
        let mut list = runners(&s);
        list.push(m.clone());
        save(self.home, &with_runners(s, list))?;
        self.online(m)
    }
    fn update(&self, m: &Obj, change: impl Fn(Obj) -> Option<Obj>) -> R<()> {
        let s = load(self.home)?;
        let list = runners(&s).into_iter().filter_map(|r| if same(&r.text("repo"), &m.text("repo")) && r.str("machine") == m.str("machine") { change(r) } else { Some(r) }).collect();
        save(self.home, &with_runners(s, list))
    }
    pub fn remove(&self, machine: &Machine, m: &Obj) -> R<()> {
        self.ask(machine, request("remove", m))?;
        self.forget(&m.text("repo"), &m.text("name"))?;
        self.update(m, |_| None)
    }
    pub fn sleep(&self, machine: &Machine, m: &Obj) -> R<()> {
        self.ask(machine, request("stop", m))?;
        self.update(m, |r| Some(r.with("asleep", js::now())))
    }
    /// Starts it, registering it again when GitHub no longer has it. Gives whether it had to.
    pub fn wake(&self, machine: &Machine, m: &Obj) -> R<bool> {
        let repo = m.text("repo");
        let r = self.repo(&repo)?;
        if !r.private { bail!("{repo} is public now, so its runner stays off") }
        let known = m.str("branch") == Some(&r.branch) && self.runners_of(&repo)?.iter().any(|x| x.name == m.text("name"));
        let now = m.clone().with("branch", &r.branch);
        self.ask(machine, if known { request("start", &now) } else { request("register", &now).with("hook", self.hook_for(&now)?).with("token", self.token(&repo)?) })?;
        self.update(m, |mut x| { x.remove("asleep"); Some(x.with("branch", &r.branch).with("since", js::now())) })?;
        self.online(m)?;
        Ok(!known)
    }
    pub fn keep_on(&self, m: &Obj, on: bool) -> R<()> { self.update(m, |mut r| { r.remove("keepOn"); Some(r.maybe("keepOn", on.then_some(true))) }) }

    /// What the timer runs: wakes what a waiting job needs, and once an hour puts to sleep what is idle. One runner's trouble never stops the others.
    pub fn tick(&self, profiles: &Obj, log: &dyn Fn(String)) -> R<Vec<String>> {
        let s = load(self.home)?;
        let mut problems = Vec::new();
        let mut jobs: Vec<(String, Vec<Vec<String>>)> = Vec::new();
        for m in runners(&s).iter().filter(|r| r.has("asleep")) {
            let (repo, name) = (m.text("repo"), m.text("name"));
            let done = (|| -> R<()> {
                if !jobs.iter().any(|(r, _)| *r == repo) { jobs.push((repo.clone(), self.waiting(&repo, &m.text("branch"))?)) }
                let left = &mut jobs.iter_mut().find(|(r, _)| *r == repo).expect("just added").1;
                let Some(i) = left.iter().position(|j| takes(m, j)) else { return Ok(()) };
                left.remove(i);
                let again = self.wake(&machine_of(profiles, &m.text("machine"), self.home)?, m)?;
                log(format!("woke {name}: a job was waiting{}", if again { "; registered it again" } else { "" }));
                Ok(())
            })();
            if let Err(e) = done { problems.push(format!("{name}: {e}")) }
        }
        let now = js::now_ms();
        // Every time here is ISO text in UTC, so its order is time's order.
        if s.str("checked").is_some_and(|c| c > js::iso(now - CHECK_EVERY).as_str()) { return Ok(problems) }
        let awake: Vec<Obj> = runners(&s).into_iter().filter(|r| !r.has("asleep")).collect();
        let mut machines: Vec<String> = Vec::new();
        for m in &awake { if !machines.contains(&m.text("machine")) { machines.push(m.text("machine")) } }
        for on in machines {
            let here: Vec<&Obj> = awake.iter().filter(|r| r.text("machine") == on).collect();
            let looked = (|| -> R<(Machine, Json)> {
                let machine = machine_of(profiles, &on, self.home)?;
                let folders: Vec<String> = here.iter().map(|m| folder_of(&m.text("repo")).to_string()).collect();
                let states = self.ask(&machine, obj! { "do" => "status", "folders" => &folders })?;
                Ok((machine, states))
            })();
            let (machine, states) = match looked { Ok(x) => x, Err(e) => { problems.push(format!("{on}: {e}")); continue } };
            for m in here { if let Err(e) = self.look(&machine, &states, m, now, log) { problems.push(format!("{}: {e}", m.text("name"))) } }
        }
        save(self.home, &load(self.home)?.with("checked", js::iso(now)))?;
        Ok(problems)
    }
    /// One awake runner, with what its machine said.
    fn look(&self, machine: &Machine, states: &Json, m: &Obj, now: i64, log: &dyn Fn(String)) -> R<()> {
        let (repo, name) = (m.text("repo"), m.text("name"));
        let Some(st) = states.as_arr().unwrap_or_default().iter().find(|x| x.get("folder").and_then(Json::as_str) == Some(folder_of(&repo))) else { return Ok(()) };
        let is = |key: &str| st.get(key).and_then(Json::as_bool) == Some(true);
        if is("busy") { return Ok(()) }
        if !self.repo(&repo)?.private { self.sleep(machine, m)?; bail!("{repo} is public now, so its runner was turned off") }
        let last = st.get("lastJob").and_then(Json::as_str).unwrap_or("");
        let since = m.text("since");
        let used = if last > since.as_str() { last } else { &since };
        if !m.has("keepOn") && used <= js::iso(now - IDLE_DAYS * DAY).as_str() {
            self.sleep(machine, m)?;
            log(format!("put {name} to sleep: no job for {IDLE_DAYS} days"));
            return Ok(());
        }
        if !is("there") { bail!("its folder on {} is gone; remove it and add it again", machine.name) }
        if !self.runners_of(&repo)?.iter().any(|x| x.name == name) { self.wake(machine, m)?; log(format!("registered {name} again: GitHub no longer had it")) }
        else if !is("running") { self.wake(machine, m)?; log(format!("started {name}: it had stopped")) }
        Ok(())
    }
}

// ---------------------------------------------------------------- the timer
const UNIT: &str = "hashstack-runners";
const MARK: &str = "# Written by hashstack runners; the last `runners remove` takes it out.";
fn timer_texts(command: &[&str], path: &str) -> [String; 2] {
    // systemd reads %, $, \ and " in a command line; a quoted word keeps everything else.
    let word = |w: &str| format!("\"{}\"", w.replace('\\', "\\\\").replace('"', "\\\"").replace('%', "%%"));
    let start = command.iter().map(|w| word(w).replace('$', "$$")).collect::<Vec<_>>().join(" ");
    [
        format!("{MARK}\n[Unit]\nDescription=Wake and rest GitHub Actions runners (hashstack)\n\n[Service]\nType=oneshot\nEnvironment={}\nExecStart={start}\nTimeoutStartSec=10min\n", word(&format!("PATH={path}"))),
        format!("{MARK}\n[Unit]\nDescription=Look for waiting GitHub Actions jobs (hashstack)\n\n[Timer]\nOnBootSec=1min\nOnUnitInactiveSec=2min\n\n[Install]\nWantedBy=timers.target\n"),
    ]
}
impl Port<'_> {
    /// systemd's own folder: an app can give its children another XDG_CONFIG_HOME, where systemd never looks.
    fn timer_files(&self) -> [String; 2] {
        let said = self.run("systemctl", &["--user", "show-environment"], 30).stdout;
        let theirs = said.lines().find_map(|l| l.strip_prefix("XDG_CONFIG_HOME=")).filter(|p| p.starts_with('/')).map(String::from);
        let base = theirs.unwrap_or_else(|| join!(self.home, ".config"));
        ["service", "timer"].map(|x| join!(base, "systemd", "user", format!("{UNIT}.{x}")))
    }
    pub fn timer_on(&self) -> R<bool> {
        let files = self.timer_files();
        let there: Vec<&String> = files.iter().filter(|f| fs::exists(f)).collect();
        for f in &there { if !fs::read(f)?.starts_with(MARK) { bail!("{f} isn't hashstack's, so it stays as it is") } }
        Ok(there.len() == 2)
    }
    fn systemctl(&self, args: &[&str]) -> R<()> {
        let r = self.run("systemctl", &[&["--user"], args].concat(), 30);
        if r.code != 0 { bail!("systemctl --user {} failed: {}", args.join(" "), or(&said(&r), &format!("exit {}", r.code))) }
        Ok(())
    }
    pub fn start_timer(&self, command: &[&str]) -> R<()> {
        self.timer_on()?; // refuses someone else's file
        let files = self.timer_files();
        fs::mkdirs(&dirname(&files[0]))?;
        for (f, text) in files.iter().zip(timer_texts(command, self.env.path())) { fs::write(f, &text)? }
        let on = self.systemctl(&["daemon-reload"]).and_then(|()| self.systemctl(&["enable", "--now", &format!("{UNIT}.timer")]));
        if on.is_err() { for f in &files { fs::rm_force(f)? } }
        on
    }
    pub fn stop_timer(&self) -> R<()> {
        if !self.timer_on()? { return Ok(()) }
        self.systemctl(&["disable", "--now", &format!("{UNIT}.timer")])?;
        for f in self.timer_files() { fs::rm_force(&f)? }
        self.systemctl(&["daemon-reload"])
    }
}
