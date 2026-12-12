//! Runs the hashstack CLI. The window never edits config or rule files
//! itself: every action is the same command a person would type.

use std::path::PathBuf;
use std::process::Command;

use crate::model::{self, State};

#[derive(Clone, Debug)]
pub struct Cli {
    pub node: String,
    pub script: PathBuf,
}

pub struct Ran {
    pub code: i32,
    pub output: String,
}

impl Cli {
    /// `HASHSTACK_CLI` points at an installed package's `dist/cli.js`;
    /// otherwise this checkout's `src/cli.ts`. `HASHSTACK_NODE` picks the Node.
    pub fn from_env() -> Self {
        let script = std::env::var_os("HASHSTACK_CLI")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../src/cli.ts"));
        Self { node: std::env::var("HASHSTACK_NODE").unwrap_or_else(|_| "node".into()), script }
    }

    pub fn run(&self, args: &[String]) -> Ran {
        if !self.script.exists() {
            return Ran { code: 127, output: format!("hashstack CLI not found at {}. Set HASHSTACK_CLI.", self.script.display()) };
        }
        match Command::new(&self.node).arg("--no-warnings").arg(&self.script).args(args).output() {
            Ok(out) => Ran {
                code: out.status.code().unwrap_or(1),
                output: format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)),
            },
            Err(e) => Ran { code: 127, output: format!("could not run {}: {e}. Install Node 22.18+ or set HASHSTACK_NODE.", self.node) },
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
