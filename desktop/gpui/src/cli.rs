//! Runs the hashstack CLI. The window never edits config or rule files
//! itself: every action is the same command a person would type, previewed
//! with `--dry-run --json` before it runs, as the web panel's server does.

use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde::de::DeserializeOwned;

use crate::actions::saved_target;
use crate::model::{Health, Status, Steps};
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

/// Why a `--json` command gave no value: what it printed on stderr when it
/// failed, why it couldn't start, or why its stdout didn't parse.
#[derive(Clone, Debug, PartialEq)]
pub struct CliError(pub String);

impl std::fmt::Display for CliError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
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

    /// Runs the CLI with `args`, writing `input` to its stdin when given.
    fn exec(&self, args: &[String], input: Option<&str>) -> Result<std::process::Output, String> {
        if !Path::new(&self.script).is_file() {
            return Err(format!("This install is missing its copy of the hashstack CLI ({}). Reinstall the app, or set HASHSTACK_CLI.", self.script.display()));
        }
        let node = self.node.as_ref().map_err(Clone::clone)?;
        let mut cmd = node::command(&node.bin);
        if let Some(path) = &node.path {
            cmd.env("PATH", path);
        }
        cmd.arg("--no-warnings").arg(&self.script).args(args);
        let fail = |e: std::io::Error| format!("could not run {}: {e}", node.bin.display());
        let Some(input) = input else { return cmd.output().map_err(fail) };
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = cmd.spawn().map_err(fail)?;
        // Dropping stdin after the write closes it, so the CLI sees the end of the batch.
        child.stdin.take().expect("piped stdin").write_all(input.as_bytes()).map_err(fail)?;
        child.wait_with_output().map_err(fail)
    }

    /// Runs an action and keeps everything it printed, for the output panel.
    pub fn run(&self, args: &[String], input: Option<&str>) -> Ran {
        match self.exec(args, input) {
            Ok(out) => Ran {
                code: out.status.code().unwrap_or(1),
                output: format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)),
            },
            Err(output) => Ran { code: 127, output },
        }
    }

    /// Runs a `--json` command and parses its stdout only; on a non-zero exit
    /// the error is what it printed on stderr.
    pub fn json<T: DeserializeOwned>(&self, args: &[String], input: Option<&str>) -> Result<T, CliError> {
        let out = self.exec(args, input).map_err(CliError)?;
        if !out.status.success() {
            return Err(CliError(String::from_utf8_lossy(&out.stderr).trim_end().to_owned()));
        }
        serde_json::from_slice(&out.stdout).map_err(|e| {
            CliError(match saved_target(args) {
                // Neither its fields nor what the parser quotes of the answer, which repeats them.
                Some(name) => format!("hashstack deploy add {name} printed something unreadable"),
                None => format!("hashstack {} printed something unreadable: {e}", args.join(" ")),
            })
        })
    }

    /// The steps an action would take, with nothing written: the action's
    /// arguments and input with `--dry-run --json`. `run` takes the same with `--yes`.
    pub fn preview(&self, args: &[String], input: Option<&str>) -> Result<Steps, CliError> {
        self.json(&[args, &["--dry-run".into(), "--json".into()]].concat(), input)
    }

    pub fn status(&self) -> Result<Status, CliError> {
        self.json(&["status".into(), "--json".into()], None)
    }

    pub fn health(&self) -> Result<Health, CliError> {
        self.json(&["health".into(), "--json".into()], None)
    }
}
