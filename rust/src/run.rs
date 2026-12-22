//! Starting other programs: npx, claude, git, npm, uv and version probes.
//! Arguments are always a list, never a shell's line.

use std::collections::BTreeMap;
use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[path = "../../desktop/common/node.rs"]
#[allow(dead_code)]
mod node;

use crate::fs::{named, text_of};
use crate::path::{dirname, DELIMITER, WIN};

/// An environment, by name. Windows names ignore case.
#[derive(Clone, Debug, Default)]
pub struct Env(BTreeMap<String, String>);

impl Env {
    pub fn of_process() -> Self { Env(std::env::vars_os().map(|(k, v)| (k.to_string_lossy().into_owned(), v.to_string_lossy().into_owned())).collect()) }
    fn key(&self, name: &str) -> String {
        if WIN { self.0.keys().find(|k| k.eq_ignore_ascii_case(name)).cloned().unwrap_or(name.into()) } else { name.into() }
    }
    pub fn get(&self, name: &str) -> Option<&str> { self.0.get(&self.key(name)).map(String::as_str) }
    /// The value when it is set and isn't empty.
    pub fn some(&self, name: &str) -> Option<&str> { self.get(name).filter(|v| !v.is_empty()) }
    pub fn with(mut self, name: &str, value: impl Into<String>) -> Self { let k = self.key(name); self.0.insert(k, value.into()); self }
    pub fn without(mut self, names: &[&str]) -> Self { for n in names { let k = self.key(n); self.0.remove(&k); } self }
    /// Only the variables whose name `keep` accepts.
    pub fn only(mut self, keep: impl Fn(&str) -> bool) -> Self { self.0.retain(|k, _| keep(k)); self }
    /// PATH, whatever its name's case, as Node's `pathOf` finds it.
    pub fn path(&self) -> &str { self.0.iter().find(|(k, _)| k.eq_ignore_ascii_case("PATH")).map_or("", |(_, v)| v) }
    fn path_first(self, dir: &str) -> Self {
        let key = self.0.keys().find(|k| k.eq_ignore_ascii_case("PATH")).cloned().unwrap_or("PATH".into());
        let path = format!("{dir}{DELIMITER}{}", self.0.get(&key).map_or("", String::as_str));
        let mut e = self;
        e.0.insert(key, path);
        e
    }
}

pub struct Ran { pub code: i32, pub stdout: String, pub stderr: String }
impl Ran {
    fn failed(why: String) -> Self { Ran { code: 127, stdout: String::new(), stderr: why } }
    /// What it printed on stderr, else on stdout, trimmed.
    pub fn said(&self) -> &str { crate::js::trim(if self.stderr.is_empty() { &self.stdout } else { &self.stderr }) }
}
/// `stream`: the child writes straight to this terminal, and nothing is captured.
#[derive(Default)]
pub struct Opts<'a> { pub cwd: Option<&'a str>, pub env: Option<&'a Env>, pub stream: bool, pub timeout: Option<Duration> }

/// The environment a child gets: the Node that runs hashstack's tools first
/// on PATH. That is `HASHSTACK_NODE` when an app or a test names it; for npx
/// with no such name, one new enough for the skills CLI.
fn with_node(env: &Env, cmd: &str) -> Result<Env, String> {
    if let Some(node) = env.some("HASHSTACK_NODE") { return Ok(env.clone().path_first(&dirname(node))) }
    if cmd != "npx" { return Ok(env.clone()) }
    let found = node::find()?;
    let env = found.path.map_or_else(|| env.clone(), |p| env.clone().with("PATH", p.to_string_lossy()));
    Ok(env.path_first(&dirname(&found.bin.to_string_lossy())))
}

/// Whether a Node new enough for the skills CLI can be found (HASHSTACK_NODE, PATH, the login shell's PATH).
pub fn node_found() -> bool { node::find().is_ok() }

pub fn run(cmd: &str, args: &[&str], opts: &Opts) -> Ran {
    let own;
    let env = match opts.env { Some(e) => e, None => { own = Env::of_process(); &own } };
    let env = match with_node(env, cmd) { Ok(e) => e, Err(why) => return Ran::failed(why) };
    // Windows finds a `.cmd` shim only by its whole name.
    let program = if WIN { crate::needs::locate(cmd, env.path()).unwrap_or(cmd.into()) } else { cmd.into() };
    let mut c = Command::new(&program);
    c.args(args).env_clear().envs(&env.0);
    if let Some(d) = opts.cwd { c.current_dir(d); }
    if !opts.stream { c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()); }
    let mut child = match c.spawn() { Ok(c) => c, Err(e) => return Ran::failed(format!("spawnSync {cmd} {}", named(&e).0)) };
    let reader = |from: Option<Box<dyn Read + Send>>| std::thread::spawn(move || {
        let mut all = Vec::new();
        if let Some(mut f) = from { let _ = f.read_to_end(&mut all); }
        text_of(all)
    });
    let out = reader(child.stdout.take().map(|s| Box::new(s) as _));
    let err = reader(child.stderr.take().map(|s| Box::new(s) as _));
    let status = match opts.timeout {
        None => child.wait(),
        Some(limit) => {
            let start = Instant::now();
            loop {
                match child.try_wait() {
                    Ok(None) if start.elapsed() > limit => {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Ran::failed(format!("spawnSync {cmd} ETIMEDOUT"));
                    }
                    Ok(None) => std::thread::sleep(Duration::from_millis(3)),
                    Ok(Some(s)) => break Ok(s),
                    Err(e) => break Err(e),
                }
            }
        }
    };
    let code = status.ok().and_then(|s| s.code()).unwrap_or(1);
    Ran { code, stdout: out.join().unwrap_or_default(), stderr: err.join().unwrap_or_default() }
}

/// Runs a program for its exit code alone, with no stdin. `shown`: what it
/// prints goes to this terminal, else nowhere. None: it couldn't start, or
/// ran past `limit`, or a signal ended it.
pub fn status(cmd: &str, args: &[&str], env: &Env, shown: bool, limit: Duration) -> Option<i32> {
    let env = with_node(env, cmd).ok()?;
    let to = || if shown { Stdio::inherit() } else { Stdio::null() };
    let mut child = Command::new(cmd).args(args).env_clear().envs(&env.0).stdin(Stdio::null()).stdout(to()).stderr(to()).spawn().ok()?;
    let start = Instant::now();
    loop {
        if let Some(s) = child.try_wait().ok()? { return s.code() }
        if start.elapsed() > limit { let _ = child.kill(); let _ = child.wait(); return None }
        std::thread::sleep(Duration::from_millis(5));
    }
}
