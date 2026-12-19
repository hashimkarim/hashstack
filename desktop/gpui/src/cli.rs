//! Runs the hashstack CLI. The window never edits config or rule files
//! itself: every action is the same command a person would type, previewed
//! with `--dry-run --json` before it runs, as the web panel's server does.

use std::io::{BufRead as _, BufReader, Read, Write as _};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, mpsc};

use serde::de::DeserializeOwned;

use crate::actions::saved_target;
use crate::model::{Health, Status, Steps};
use crate::node::{self, Node};

#[derive(Clone, Debug)]
pub struct Cli {
    pub script: PathBuf,
    /// The Node to run it with, once one was found. Looked for by the first
    /// command, off the main thread: asking a login shell takes seconds.
    /// While none is found each command looks again, so installing one is enough.
    node: Arc<Mutex<Option<Node>>>,
}

pub struct Ran {
    pub code: i32,
    pub output: String,
}

struct Said {
    code: i32,
    stdout: String,
    stderr: String,
}

/// Reads to the end, telling `said` each line as it comes.
fn lines(from: impl Read, said: mpsc::Sender<String>) -> String {
    let (mut from, mut all, mut line) = (BufReader::new(from), String::new(), Vec::new());
    while from.read_until(b'\n', &mut line).is_ok_and(|n| n > 0) {
        let text = String::from_utf8_lossy(&line).into_owned();
        all.push_str(&text);
        let _ = said.send(text);
        line.clear();
    }
    all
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
        Self::at(script)
    }

    /// The CLI at this path.
    pub fn at(script: impl Into<PathBuf>) -> Self {
        Self { script: script.into(), node: Arc::default() }
    }

    fn node(&self) -> Result<Node, String> {
        let mut known = self.node.lock().unwrap_or_else(|e| e.into_inner());
        if known.is_none() {
            *known = Some(node::find()?);
        }
        Ok(known.clone().expect("just found"))
    }

    /// Runs the CLI with `args`, writing `input` to its stdin when given. `heard` gets each line as it comes, from either stream, on this thread.
    fn exec(&self, args: &[String], input: Option<&str>, mut heard: impl FnMut(&str)) -> Result<Said, String> {
        if !Path::new(&self.script).is_file() {
            return Err(format!("This install is missing its copy of the hashstack CLI ({}). Reinstall the app, or set HASHSTACK_CLI.", self.script.display()));
        }
        let node = self.node()?;
        let mut cmd = node::command(&node.bin);
        if let Some(path) = &node.path {
            cmd.env("PATH", path);
        }
        cmd.arg("--no-warnings").arg(&self.script).args(args);
        let fail = |e: std::io::Error| format!("could not run {}: {e}", node.bin.display());
        cmd.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = cmd.spawn().map_err(fail)?;
        let (stdout, stderr) = (child.stdout.take().expect("piped stdout"), child.stderr.take().expect("piped stderr"));
        let (stdout, stderr, wrote) = std::thread::scope(|s| {
            let (said, lines_said) = mpsc::channel();
            let also = said.clone();
            let out = s.spawn(move || lines(stdout, said));
            let err = s.spawn(move || lines(stderr, also));
            // Dropping stdin after the write closes it, so the CLI sees the end of the batch.
            let stdin = child.stdin.take().zip(input);
            let write = s.spawn(move || stdin.map_or(Ok(()), |(mut stdin, input)| stdin.write_all(input.as_bytes())));
            lines_said.iter().for_each(|line| heard(&line));
            (out.join().expect("reads stdout"), err.join().expect("reads stderr"), write.join().expect("writes stdin"))
        });
        let code = child.wait().map_err(fail)?.code().unwrap_or(1);
        wrote.map_err(fail)?;
        Ok(Said { code, stdout, stderr })
    }

    /// Runs an action and keeps everything it printed, for the output panel; `heard` gets each line as it comes.
    pub fn run(&self, args: &[String], input: Option<&str>, mut heard: impl FnMut(&str)) -> Ran {
        let mut output = String::new();
        let ran = self.exec(args, input, |text| {
            output.push_str(text);
            heard(text);
        });
        match ran {
            Ok(said) => Ran { code: said.code, output },
            Err(why) => Ran { code: 127, output: output + &why },
        }
    }

    /// Runs a `--json` command and parses its stdout only; on a non-zero exit
    /// the error is what it printed on stderr.
    pub fn json<T: DeserializeOwned>(&self, args: &[String], input: Option<&str>) -> Result<T, CliError> {
        let out = self.exec(args, input, |_| {}).map_err(CliError)?;
        if out.code != 0 {
            return Err(CliError(out.stderr.trim_end().to_owned()));
        }
        serde_json::from_str(&out.stdout).map_err(|e| {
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
