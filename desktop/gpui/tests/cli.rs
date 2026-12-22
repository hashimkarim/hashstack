//! The window's only data source is the real CLI. Run it under a throwaway
//! HOME, with the fake skills CLI first, so nothing touches the real config,
//! skills or rule files and nothing reaches the network.
mod common;
use hashstack_desktop::actions::Command;
use hashstack_desktop::cli::Cli;
use hashstack_desktop::model::{CardSource, Category, Mode};
use serde_json::{Value, json};

#[test]
fn reads_state_and_runs_commands_through_the_real_cli() {
    let iso = common::isolate("cli");
    let cli = Cli::from_env();

    let categories = || cli.status().expect("status --json parses").stack.categories;
    let off = |c: &Category| c.mode == Mode::Off;
    assert!(categories().iter().any(|c| c.id == "coding"));
    assert!(categories().iter().all(off), "a fresh HOME has nothing on");

    let on = cli.run(&["stack".into(), "set".into(), "academic".into(), "thesis-skills".into(), "--yes".into()], None, |_| {});
    assert_eq!(on.code, 0, "{}", on.output);
    assert_eq!(common::npx_calls(&iso.log), 1, "the install ran through the fake skills CLI: {}", on.output);
    let academic = categories().into_iter().find(|c| c.id == "academic").unwrap();
    assert_eq!((&academic.mode, academic.mode_title.as_str()), (&Mode::Preset("thesis-skills".into()), "thesis-skills"));
    let states: Vec<&str> = academic.sources.iter().flat_map(|x| if let CardSource::SkillsCli { skills, .. } = x { skills.as_slice() } else { &[] }).filter(|k| academic.picks.contains(&k.skill)).map(|k| k.state.as_str()).collect();
    assert_eq!(states, ["enabled"; 6]);
    let turned_off = cli.run(&["stack".into(), "set".into(), "academic".into(), "off".into(), "--yes".into()], None, |_| {});
    assert_eq!(turned_off.code, 0, "{}", turned_off.output);
    assert!(turned_off.output.contains("\nDisable "), "turning it off disables: {}", turned_off.output);
    assert!(categories().iter().all(off));

    let missing = Cli::at("/nonexistent/hashstack");
    let err = missing.status().unwrap_err().0;
    assert!(err.contains("HASHSTACK_CLI"), "the error says how to fix it: {err}");
    std::fs::remove_dir_all(iso.home.parent().unwrap()).ok();
}

#[test]
fn stderr_never_reaches_the_json_parser() {
    let iso = common::isolate("cli-stderr");
    // A stand-in CLI that warns on stderr around its JSON, and fails with half a JSON on stdout.
    let script = common::program(
        &iso.home,
        "noisy-cli",
        r#"process.stderr.write("(node:1) ExperimentalWarning: {not json\n");
if (process.argv.includes("fail")) {
  process.stdout.write('{"half":');
  process.stderr.write("unknown category: nope\n");
  process.exit(1);
}
process.stdout.write(JSON.stringify(process.argv.slice(2)));
process.stderr.write("trailing noise ]\n");
"#,
    );
    let cli = Cli::at(script);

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

/// The stand-in waits for a file that only appears once its first line was heard.
#[test]
fn output_is_heard_while_the_command_runs() {
    let iso = common::isolate("cli-heard");
    let heard = iso.home.join("heard");
    let script = common::program(
        &iso.home,
        "slow",
        r#"import { existsSync } from "node:fs";
console.log("one");
for (let i = 0; i < 500 && !existsSync(process.argv[2]); i++) await new Promise((r) => setTimeout(r, 10));
console.error(existsSync(process.argv[2]) ? "two" : "nobody heard it");
process.exit(3);
"#,
    );
    let ran = Cli::at(script).run(&[heard.display().to_string()], None, |line| {
        if line.trim_end() == "one" {
            std::fs::write(&heard, "").unwrap();
        }
    });
    assert_eq!((ran.code, ran.output.as_str()), (3, "one\ntwo\n"));
    std::fs::remove_dir_all(iso.home.parent().unwrap()).ok();
}

/// With no Node, everything works and skills install through the built-in
/// installer (offline here, so it fails reaching GitHub, never asking for
/// Node); a Node installed later is found by the next install, which uses it.
#[test]
#[cfg(unix)]
fn the_app_installs_without_node_through_the_built_in_installer() {
    let iso = common::isolate("cli-no-node");
    let (node, path, shell) = (std::env::var_os("HASHSTACK_NODE").unwrap(), std::env::var_os("PATH").unwrap(), std::env::var_os("SHELL"));
    // SAFETY: `iso` holds the environment's turn.
    unsafe {
        std::env::remove_var("HASHSTACK_NODE");
        std::env::set_var("PATH", iso.home.join("nothing"));
        std::env::set_var("SHELL", "/bin/false");
    }
    let cli = Cli::from_env();
    cli.status().expect("status runs");
    cli.health().expect("health runs");
    let on = ["stack", "set", "academic", "thesis-skills"].map(String::from);
    assert_eq!(cli.preview(&on, None).expect("a preview runs").steps.len(), 1);
    let on = [&on[..], &["--yes".into()]].concat();
    let ran = cli.run(&on, None, |_| {});
    assert_eq!(ran.code, 1, "{}", ran.output);
    assert!(ran.output.contains("Failed to download https://github.com/hashimkarim/thesis-skills") && ran.output.contains("GitHub could not be reached"), "{}", ran.output);
    assert!(!ran.output.contains("Node"), "{}", ran.output);
    unsafe {
        std::env::set_var("PATH", path);
        std::env::set_var("HASHSTACK_NODE", node);
        match shell {
            Some(s) => std::env::set_var("SHELL", s),
            None => std::env::remove_var("SHELL"),
        }
    }
    let ran = cli.run(&on, None, |_| {});
    assert_eq!(ran.code, 0, "the next command looks again: {}", ran.output);
    std::fs::remove_dir_all(iso.home.parent().unwrap()).ok();
}

/// What the CLI printed and what it was given both repeat a saved target's fields.
#[test]
fn an_unreadable_preview_never_shows_a_targets_fields() {
    let iso = common::isolate("cli-unreadable");
    let script = common::program(&iso.home, "broken", "process.stdout.write(JSON.stringify({ title: 1, steps: process.argv.slice(2).join(' ') }));");
    let cli = Cli::at(script);
    let target = json!({ "target": { "name": "web", "kind": "vps", "host": "example.com", "user": "deploy", "port": "", "url": "", "notes": "Two\nlines", "secrets": [{ "key": "SSH_KEY", "ref": "file:~/.ssh/id" }] } });
    let save = Command::send("deploy-save", target);
    let why = cli.preview(&save.args, None).unwrap_err().0;
    assert_eq!(why, "hashstack deploy add web printed something unreadable");
    let why = cli.preview(&["backup".into()], None).unwrap_err().0;
    assert!(why.starts_with("hashstack backup --dry-run --json printed something unreadable: "), "{why}");
    std::fs::remove_dir_all(iso.home.parent().unwrap()).ok();
}

#[test]
fn every_action_runs_what_the_web_panels_server_runs() {
    let iso = common::isolate("cli-actions");
    let project = iso.home.join("work").to_str().unwrap().to_owned();
    let actions = [
        ("stack-apply", json!({})),
        ("rules-refresh", json!({})),
        ("rules-setup", json!({})),
        ("rules-profiles", json!({})),
        ("agent-install", json!({ "name": "codex" })),
        ("backup", json!({})),
        ("backup-restore", json!({ "backup": "2026-01-01T00-00-00-000Z" })),
        ("profile-use", json!({ "name": "work" })),
        ("profile-save", json!({ "name": "work" })),
        ("profile-new", json!({ "name": "work" })),
        ("profile-remove", json!({ "name": "work" })),
        ("projects-add", json!({ "dir": project })),
        ("projects-remove", json!({ "dir": project })),
        ("folder-add", json!({ "dir": project, "profile": "work", "agent": "claude", "with": ["own", "plugins"], "follow": true })),
        ("folder-add", json!({ "dir": project, "profile": "work", "with": [] })),
        ("folder-apply", json!({ "dir": project })),
        ("folder-follow", json!({ "dir": project, "on": true })),
        ("folder-follow", json!({ "dir": project, "on": false })),
        ("folder-remove", json!({ "dir": project })),
        ("try", json!({ "category": "design", "preset": "astryx", "project": project })),
        ("try", json!({ "category": "design", "picks": ["unslop:unslop", "astryx:astryx"], "project": project })),
        ("deploy-save", json!({ "target": { "name": "web", "kind": "vps", "host": "example.com", "user": "deploy", "port": "22", "url": "https://example.com", "notes": "Two\nlines", "secrets": [{ "key": "SSH_KEY", "ref": "file:~/.ssh/id" }, { "key": "TOKEN", "ref": "env:TOKEN" }] } })),
        ("deploy-save", json!({ "target": { "name": "bare", "kind": "", "host": "", "user": "", "port": "", "url": "", "notes": "", "secrets": [] } })),
        ("deploy-remove", json!({ "name": "web" })),
        ("skill-update-all", json!({})),
        ("skill-update", json!({ "id": "abcdefabcdef" })),
        ("hashstack-update", json!({})),
        ("setup-done", json!({})),
        ("stack-manage", json!({ "id": "abcdefabcdef" })),
        ("skill-remove", json!({ "id": "abcdefabcdef" })),
        ("skill-restore", json!({ "backup": "2026-01-01T00-00-00-000Z-35de1bb4a963" })),
        ("plugin-update", json!({ "id": "fixture-plugin@fixture-mkt" })),
        ("changes-apply", json!({ "intents": [{ "kind": "plugin", "id": "a@b", "on": false }, { "kind": "disk", "id": "abcdefabcdef", "on": true }] })),
    ];
    // src/actions.ts, asked for the same bodies: the command and its stdin.
    let module = format!("file:///{}", common::repo("src/actions.ts").to_str().unwrap().replace('\\', "/").trim_start_matches('/'));
    let script = common::program(
        &iso.home,
        "actions",
        &format!(
            "import {{ ACTIONS }} from {module:?};\nconst asked = {};\nconsole.log(JSON.stringify(asked.map(([id, body]) => ({{ run: ACTIONS[id].args(body), preview: ACTIONS[id].preview(body), input: ACTIONS[id].input ? JSON.parse(ACTIONS[id].input(body)) : null }}))));",
            serde_json::to_string(&actions[..]).unwrap()
        ),
    );
    let theirs: Vec<Value> = Cli::at(script).json(&[], None).unwrap();
    for ((id, body), theirs) in actions.iter().zip(theirs) {
        let ours = Command::of(id, body.as_object().unwrap()).unwrap_or_else(|| panic!("{id} has no command"));
        let with = |more: &[&str]| json!(ours.args.iter().map(String::as_str).chain(more.iter().copied()).collect::<Vec<_>>());
        let input: Value = ours.input.as_deref().map_or(Value::Null, |x| serde_json::from_str(x).unwrap());
        assert_eq!(json!({ "run": ours.confirmed_args(), "preview": with(&["--dry-run", "--json"]), "input": input }), theirs, "{id}");
    }
    assert_eq!(Command::of("hook-install", &Default::default()), None, "an action this app doesn't send");
    std::fs::remove_dir_all(iso.home.parent().unwrap()).ok();
}

/// Every action health's fixes name today (src/health.ts, src/stack-state.ts) has a command here.
#[test]
fn every_fix_the_cli_offers_has_a_command() {
    let offered: std::collections::BTreeSet<String> = ["src/health.ts", "src/stack-state.ts"]
        .iter()
        .flat_map(|f| {
            let text = std::fs::read_to_string(common::repo(f)).unwrap();
            [r#"action(""#, r#"action: ""#].iter().flat_map(|at| text.split(at).skip(1).map(|x| x[..x.find('"').unwrap()].to_owned()).collect::<Vec<_>>()).collect::<Vec<_>>()
        })
        .collect();
    assert!(offered.len() >= 4, "{offered:?}");
    let body = json!({ "id": "abcdefabcdef", "intents": [] });
    for id in offered {
        assert!(Command::of(&id, body.as_object().unwrap()).is_some(), "{id} has no command");
    }
}
