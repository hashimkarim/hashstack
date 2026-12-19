//! Test isolation shared by the tests that run the real CLI: a throwaway HOME,
//! and the fake skills CLI and `claude` (tests/fixtures/bin at the repo root),
//! so a category or connector installs offline and a health check never starts
//! the real `claude`. The CLI starts npx from beside its own Node, so the fake only wins beside a copy of Node: that copy is what
//! HASHSTACK_NODE points at, as tests/helpers.ts' fakeBin() does for Node.
#![allow(dead_code)]
pub mod window;

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

/// The environment is the process's: tests in one binary take turns.
static ENV: Mutex<()> = Mutex::new(());

pub struct Isolated {
    pub home: PathBuf,
    /// Every call the fake npx received, one JSON line each.
    pub log: PathBuf,
    _turn: MutexGuard<'static, ()>,
}

fn node_on_path() -> PathBuf {
    let path = std::env::var_os("PATH").unwrap_or_default();
    let exe = if cfg!(windows) { "node.exe" } else { "node" };
    std::env::split_paths(&path).map(|d| d.join(exe)).find(|p| p.is_file()).expect("node on PATH")
}

/// A file of this checkout.
pub fn repo(path: &str) -> PathBuf {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(path).canonicalize().unwrap();
    // Node can't import Windows' verbatim paths.
    path.to_str().and_then(|p| p.strip_prefix(r"\\?\")).map(PathBuf::from).unwrap_or(path)
}

/// Sets HOME, USERPROFILE, HASHSTACK_NODE, PATH, HASHSTACK_FAKE_LOG and
/// HASHSTACK_FETCH_BASE for this process; the CLI it runs inherits them. Call first in each test, with a name
/// of its own; the test holds the environment until the returned value drops.
pub fn isolate(name: &str) -> Isolated {
    let turn = ENV.lock().unwrap_or_else(|e| e.into_inner());
    let root = std::env::temp_dir().join(format!("hs-gpui-{name}-{}", std::process::id()));
    let home = root.join("home");
    let bin = root.join("bin");
    std::fs::create_dir_all(&home).unwrap();
    std::fs::create_dir_all(&bin).unwrap();
    let node = bin.join(node_on_path().file_name().unwrap());
    std::fs::copy(node_on_path(), &node).unwrap();
    for name in ["npx", "claude"] {
        let fake = repo(&format!("tests/fixtures/bin/{name}.mjs"));
        if cfg!(windows) {
            std::fs::write(bin.join(format!("{name}.cmd")), format!("@\"%~dp0node.exe\" \"{}\" %*\r\n", fake.display())).unwrap();
        } else {
            let script = bin.join(name);
            std::fs::write(&script, format!("#!/bin/sh\nexec \"$(dirname \"$0\")/node\" \"{}\" \"$@\"\n", fake.display())).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
        }
    }
    let log = root.join("fake.log");
    let path = std::env::join_paths(std::iter::once(bin.clone()).chain(std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()))).unwrap();
    // SAFETY: tests that read the environment hold `turn`, so no other thread reads it while it changes.
    unsafe {
        std::env::set_var("HOME", &home);
        std::env::set_var("USERPROFILE", &home); // what Node's homedir() reads on Windows
        std::env::set_var("HASHSTACK_NODE", &node);
        std::env::set_var("PATH", path);
        std::env::set_var("HASHSTACK_FAKE_LOG", &log);
        std::env::set_var("HASHSTACK_FETCH_BASE", "http://127.0.0.1:9"); // a dead port, as tests/helpers.ts: nothing a page reads reaches the network
        for k in ["XDG_STATE_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "HASHSTACK_CLI"] {
            std::env::remove_var(k);
        }
    }
    Isolated { home, log, _turn: turn }
}

/// How many times the fake npx ran (the fake `claude` logs to the same file).
pub fn npx_calls(log: &Path) -> usize {
    std::fs::read_to_string(log).map(|s| s.lines().filter(|l| !l.contains(r#""argv":["claude""#)).count()).unwrap_or(0)
}

/// The log of every CLI call since `record`.
pub struct Recorder {
    calls: PathBuf,
}

/// One call of the CLI: its arguments, spaces between, and what it read on stdin.
#[derive(Debug, PartialEq)]
pub struct Call {
    pub args: String,
    pub input: Option<serde_json::Value>,
}

/// Puts a recorder in front of the CLI for the rest of the test. It logs each
/// call, then answers from `canned` (arguments, stdout) or else runs the real CLI.
pub fn record(iso: &Isolated, canned: &[(&str, String)]) -> Recorder {
    let root = iso.home.parent().unwrap();
    let (script, calls) = (root.join("recorder.mjs"), root.join("calls.log"));
    let canned: std::collections::BTreeMap<&str, &str> = canned.iter().map(|(a, out)| (*a, out.as_str())).collect();
    std::fs::write(
        &script,
        format!(
            r#"import {{ spawnSync }} from "node:child_process";
import {{ appendFileSync, readFileSync }} from "node:fs";
const args = process.argv.slice(2);
const input = args.includes("-") ? readFileSync(0, "utf8") : undefined;
appendFileSync({calls}, JSON.stringify({{ args: args.join(" "), input: input && JSON.parse(input) }}) + "\n");
const out = {canned}[args.join(" ")];
if (out !== undefined) process.stdout.write(out);
else process.exit(spawnSync(process.execPath, ["--no-warnings", {cli}, ...args], {{ input, stdio: [input === undefined ? "ignore" : "pipe", "inherit", "inherit"] }}).status ?? 1);
"#,
            calls = serde_json::to_string(&calls).unwrap(),
            canned = serde_json::to_string(&canned).unwrap(),
            cli = serde_json::to_string(&repo("src/cli.ts")).unwrap(),
        ),
    )
    .unwrap();
    // SAFETY: as in `isolate`, whose turn `iso` still holds.
    unsafe { std::env::set_var("HASHSTACK_CLI", &script) };
    Recorder { calls }
}

impl Recorder {
    pub fn calls(&self) -> Vec<Call> {
        let log = std::fs::read_to_string(&self.calls).unwrap_or_default();
        let call = |line: &str| {
            let v: serde_json::Value = serde_json::from_str(line).unwrap();
            Call { args: v["args"].as_str().unwrap().into(), input: v.get("input").cloned() }
        };
        log.lines().map(call).collect()
    }

    /// The calls' arguments alone, in order.
    pub fn args(&self) -> Vec<String> {
        self.calls().into_iter().map(|c| c.args).collect()
    }
}

/// Ends a test: its throwaway folder goes.
pub fn done(iso: Isolated) {
    std::fs::remove_dir_all(iso.home.parent().unwrap()).ok();
}
