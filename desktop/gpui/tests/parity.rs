//! The native app's part in tests/panel-parity.test.ts. Started by cargo, it
//! runs that suite and names itself as the native app. Started by the suite
//! (`HASHSTACK_PARITY`), it reads one action's request on stdin and does what
//! the window does with it: `preview` prints the steps it would show, `run`
//! runs the command its confirm button runs.

mod common;
use std::io::Read as _;
use std::process::{Command as Process, exit};

use hashstack_desktop::{actions::Command, cli::Cli};
use serde_json::{Map, Value};

fn main() {
    let Ok(what) = std::env::var("HASHSTACK_PARITY") else {
        let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../..");
        let suite = Process::new("node")
            .args(["--test", "tests/panel-parity.test.ts"])
            .current_dir(root)
            .env("HASHSTACK_PARITY_NATIVE", std::env::current_exe().unwrap())
            .env("HASHSTACK_PARITY_CLI", common::cli())
            .status()
            .expect("node on PATH");
        exit(suite.code().unwrap_or(1));
    };
    let mut request = String::new();
    std::io::stdin().read_to_string(&mut request).unwrap();
    let body: Map<String, Value> = serde_json::from_str(&request).unwrap();
    let action = body["action"].as_str().unwrap();
    let command = Command::of(action, &body).unwrap_or_else(|| panic!("no command for {action}"));
    let cli = Cli::from_env();
    if what == "run" {
        let ran = cli.run(&command.confirmed_args(), command.input.as_deref(), |_| {});
        print!("{}", ran.output);
        exit(ran.code);
    }
    match cli.preview(&command.args, command.input.as_deref()) {
        Ok(steps) => println!("{}", serde_json::to_string(&steps).unwrap()),
        Err(why) => {
            print!("{why}");
            exit(1);
        }
    }
}
