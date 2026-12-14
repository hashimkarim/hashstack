//! The window's only data source is the real CLI. Run it under a throwaway
//! HOME so nothing touches the real config, skills or rule files.
use std::path::PathBuf;

use hashstack_desktop::cli::Cli;

#[test]
fn reads_state_and_runs_commands_through_the_real_cli() {
    let home = std::env::temp_dir().join(format!("hs-gpui-{}", std::process::id()));
    std::fs::create_dir_all(&home).unwrap();
    // SAFETY: this test binary has a single test, so nothing reads the environment concurrently.
    unsafe {
        std::env::set_var("HOME", &home);
        std::env::set_var("USERPROFILE", &home); // what Node's homedir() reads on Windows
    }
    let cli = Cli::from_env();

    let state = cli.state().expect("status --json parses");
    assert!(state.bundles.iter().any(|b| b.name == "coding"));
    assert!(state.bundles.iter().all(|b| !b.on), "a fresh HOME has nothing on");

    // academic is manual-only, so this never reaches npx.
    let on = cli.run(&["enable".into(), "academic".into(), "--yes".into()]);
    assert_eq!(on.code, 0, "{}", on.output);
    assert!(cli.state().unwrap().bundles.iter().any(|b| b.name == "academic" && b.on));
    let off = cli.run(&["disable".into(), "academic".into(), "--yes".into()]);
    assert_eq!(off.code, 0, "{}", off.output);

    let missing = Cli { node: cli.node.clone(), script: PathBuf::from("/nonexistent/cli.ts") };
    let err = missing.state().unwrap_err();
    assert!(err.contains("HASHSTACK_CLI"), "the error says how to fix it: {err}");
    std::fs::remove_dir_all(&home).ok();
}
