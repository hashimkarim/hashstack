//! The window's only data source is the real CLI. Run it under a throwaway
//! HOME, with the fake skills CLI first, so nothing touches the real config,
//! skills or rule files and nothing reaches the network.
mod common;
use std::path::PathBuf;

use hashstack_desktop::cli::Cli;

#[test]
fn reads_state_and_runs_commands_through_the_real_cli() {
    let iso = common::isolate("cli");
    let cli = Cli::from_env();

    let state = cli.state().expect("status --json parses");
    assert!(state.categories.iter().any(|c| c.name == "coding"));
    assert!(state.categories.iter().all(|c| !c.on), "a fresh HOME has nothing on");

    let on = cli.run(&["stack".into(), "set".into(), "academic".into(), "thesis-skills".into(), "--yes".into()], None);
    assert_eq!(on.code, 0, "{}", on.output);
    assert_eq!(common::npx_calls(&iso.log), 1, "the install ran through the fake skills CLI: {}", on.output);
    let academic = cli.state().unwrap().categories.into_iter().find(|c| c.name == "academic").unwrap();
    assert!(academic.on);
    assert_eq!(academic.mode, "thesis-skills");
    assert!(academic.skills.len() == 6 && academic.skills.iter().all(|(_, installed)| *installed), "{:?}", academic.skills);
    let off = cli.run(&["stack".into(), "set".into(), "academic".into(), "off".into(), "--yes".into()], None);
    assert_eq!(off.code, 0, "{}", off.output);
    assert!(off.output.contains("\nDisable "), "turning it off disables: {}", off.output);
    assert!(cli.state().unwrap().categories.iter().all(|c| !c.on));

    let missing = Cli { node: cli.node.clone(), script: PathBuf::from("/nonexistent/cli.ts") };
    let err = missing.state().unwrap_err();
    assert!(err.contains("HASHSTACK_CLI"), "the error says how to fix it: {err}");
    std::fs::remove_dir_all(iso.home.parent().unwrap()).ok();
}

#[test]
fn stderr_never_reaches_the_json_parser() {
    let iso = common::isolate("cli-stderr");
    // A stand-in CLI that warns on stderr around its JSON, and fails with half a JSON on stdout.
    let script = iso.home.join("noisy-cli.mjs");
    std::fs::write(
        &script,
        r#"process.stderr.write("(node:1) ExperimentalWarning: {not json\n");
if (process.argv.includes("fail")) {
  process.stdout.write('{"half":');
  process.stderr.write("unknown category: nope\n");
  process.exit(1);
}
process.stdout.write(JSON.stringify(process.argv.slice(2)));
process.stderr.write("trailing noise ]\n");
"#,
    )
    .unwrap();
    let cli = Cli { script, ..Cli::from_env() };

    let args: Vec<String> = cli.json(&["status".into(), "--json".into()], None).expect("stdout parses although stderr has text");
    assert_eq!(args, ["status", "--json"]);
    let err = cli.json::<serde_json::Value>(&["fail".into()], None).unwrap_err();
    assert!(err.0.contains("unknown category: nope"), "the error is what stderr said: {err}");
    assert!(!err.0.contains("\"half\""), "stdout isn't the error: {err}");
    // A preview is the same arguments with --dry-run --json, read the same way.
    let not_steps = cli.preview(&["stack".into(), "set".into(), "design".into(), "off".into()], None).unwrap_err();
    assert!(not_steps.0.contains("stack set design off --dry-run --json"), "{not_steps}");
    std::fs::remove_dir_all(iso.home.parent().unwrap()).ok();
}
