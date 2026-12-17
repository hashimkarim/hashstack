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

    let on = cli.run(&["stack".into(), "set".into(), "academic".into(), "thesis-skills".into(), "--yes".into()]);
    assert_eq!(on.code, 0, "{}", on.output);
    assert_eq!(common::npx_calls(&iso.log), 1, "the install ran through the fake skills CLI: {}", on.output);
    let academic = cli.state().unwrap().categories.into_iter().find(|c| c.name == "academic").unwrap();
    assert!(academic.on);
    assert_eq!(academic.mode, "thesis-skills");
    assert!(academic.skills.len() == 7 && academic.skills.iter().all(|(_, installed)| *installed), "{:?}", academic.skills);
    let off = cli.run(&["stack".into(), "set".into(), "academic".into(), "off".into(), "--yes".into()]);
    assert_eq!(off.code, 0, "{}", off.output);
    assert!(off.output.contains("\nDisable "), "turning it off disables: {}", off.output);
    assert!(cli.state().unwrap().categories.iter().all(|c| !c.on));

    let missing = Cli { node: cli.node.clone(), script: PathBuf::from("/nonexistent/cli.ts") };
    let err = missing.state().unwrap_err();
    assert!(err.contains("HASHSTACK_CLI"), "the error says how to fix it: {err}");
    std::fs::remove_dir_all(iso.home.parent().unwrap()).ok();
}
