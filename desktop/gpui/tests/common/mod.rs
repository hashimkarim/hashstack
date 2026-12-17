//! Test isolation shared by the tests that run the real CLI: a throwaway HOME,
//! and the fake skills CLI (tests/fixtures/bin/npx.mjs at the repo root), so a
//! category or connector installs offline. The CLI starts npx from beside its
//! own Node, so the fake only wins beside a copy of Node: that copy is what
//! HASHSTACK_NODE points at, as tests/helpers.ts' fakeBin() does for Node.
#![allow(dead_code)]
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

/// Sets HOME, USERPROFILE, HASHSTACK_NODE, PATH and HASHSTACK_FAKE_LOG for this
/// process; the CLI it runs inherits them. Call first in each test, with a name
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
    let fake = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/bin/npx.mjs").canonicalize().unwrap();
    if cfg!(windows) {
        std::fs::write(bin.join("npx.cmd"), format!("@\"%~dp0node.exe\" \"{}\" %*\r\n", fake.display())).unwrap();
    } else {
        let script = bin.join("npx");
        std::fs::write(&script, format!("#!/bin/sh\nexec \"$(dirname \"$0\")/node\" \"{}\" \"$@\"\n", fake.display())).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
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
        for k in ["XDG_STATE_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME"] {
            std::env::remove_var(k);
        }
    }
    Isolated { home, log, _turn: turn }
}

/// How many times the fake npx ran.
pub fn npx_calls(log: &Path) -> usize {
    std::fs::read_to_string(log).map(|s| s.lines().count()).unwrap_or(0)
}
