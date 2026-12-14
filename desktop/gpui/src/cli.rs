//! Runs the hashstack CLI. The window never edits config or rule files
//! itself: every action is the same command a person would type.

use std::path::{Path, PathBuf};

use crate::model::{self, State};
use crate::node::{self, Node};

#[derive(Clone, Debug)]
pub struct Cli {
    /// The Node to run it with, or why none would do.
    pub node: Result<Node, String>,
    pub script: PathBuf,
}

pub struct Ran {
    pub code: i32,
    pub output: String,
}

/// The CLI an installer put beside the app: next to the exe on Windows, in
/// `Contents/Resources` on macOS, in `usr/lib/<exe>` for deb, pacman and AppImage.
fn bundled() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    let lib = dir.join("../lib").join(exe.file_name()?);
    [dir.to_path_buf(), dir.join("../Resources"), lib]
        .into_iter()
        .map(|d| d.join("hashstack/dist/cli.js"))
        .find(|p| p.is_file())
}

impl Cli {
    /// `HASHSTACK_CLI` if set, else the copy installed with the app; a debug
    /// build run from a checkout falls back to its `src/cli.ts`. Node is found
    /// the way the Tauri app finds it (`HASHSTACK_NODE`, PATH, login shell).
    pub fn from_env() -> Self {
        let script = std::env::var_os("HASHSTACK_CLI").map(PathBuf::from).or_else(bundled);
        #[cfg(debug_assertions)]
        let script = script.or_else(|| Some(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src/cli.ts")));
        let script = script.unwrap_or_else(|| PathBuf::from("hashstack/dist/cli.js"));
        Self { node: node::find(), script }
    }

    pub fn run(&self, args: &[String]) -> Ran {
        let fail = |output: String| Ran { code: 127, output };
        if !Path::new(&self.script).is_file() {
            return fail(format!("This install is missing its copy of the hashstack CLI ({}). Reinstall the app, or set HASHSTACK_CLI.", self.script.display()));
        }
        let node = match &self.node {
            Ok(n) => n,
            Err(e) => return fail(e.clone()),
        };
        let mut cmd = node::command(&node.bin);
        if let Some(path) = &node.path {
            cmd.env("PATH", path);
        }
        match cmd.arg("--no-warnings").arg(&self.script).args(args).output() {
            Ok(out) => Ran {
                code: out.status.code().unwrap_or(1),
                output: format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)),
            },
            Err(e) => fail(format!("could not run {}: {e}", node.bin.display())),
        }
    }

    pub fn state(&self) -> Result<State, String> {
        let ran = self.run(&["status".into(), "--json".into()]);
        if ran.code != 0 {
            return Err(ran.output);
        }
        model::parse(&ran.output)
    }
}
