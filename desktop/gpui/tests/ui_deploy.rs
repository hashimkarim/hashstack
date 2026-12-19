//! Deploy targets, end to end over the real CLI in a throwaway HOME: what is
//! refused never reaches it, and what is saved shows its steps first.
mod common;
use common::window::{Ui, open_page};
use common::{done, isolate, record};
use gpui_kit::TestAppContext;
use hashstack_desktop::cli::Cli;
use hashstack_desktop::model::DeployShown;
use hashstack_desktop::words;
use serde_json::Value;

/// Puts `text` in the input with this id, in place of what it held.
fn fill(ui: &Ui, cx: &mut TestAppContext, id: &str, text: &str) {
    ui.press(cx, id);
    ui.key(cx, "ctrl-a");
    ui.input(cx, text);
}

#[gpui_kit::test]
fn a_secret_shaped_value_is_refused(cx: &mut TestAppContext) {
    let iso = isolate("ui-deploy-refused");
    let recorder = record(&iso, &[]);
    let ui = open_page(cx, "deploy");
    // Made up, only shaped like one. It is also a valid variable name.
    let token = format!("ghp_{}", "a1B2".repeat(6));
    let before = recorder.args();
    ui.press(cx, "deploy-add");
    ui.input(cx, "site"); // the name has the focus
    ui.press(cx, "secret-add");
    fill(&ui, cx, "secret-name-1", "TOKEN");
    fill(&ui, cx, "secret-at-1", &token);
    ui.press(cx, "target-save");
    assert_eq!(ui.label(cx, "target-error").as_deref(), words::deploy("badSecretAt"));
    // The refused input has the focus: typing there replaces it, and what was said goes.
    ui.key(cx, "ctrl-a");
    ui.input(cx, "DEPLOY_TOKEN");
    assert_eq!(ui.label(cx, "target-error"), None);
    fill(&ui, cx, "target-field-host", &token);
    ui.key(cx, "enter");
    assert_eq!(ui.label(cx, "target-error").as_deref(), words::deploy("looksSecret"));

    assert_eq!(recorder.args(), before, "nothing was sent");
    assert!(!recorder.args().iter().any(|a| a.contains(&token)));
    ui.press(cx, "target-cancel");
    assert_eq!(ui.label(cx, "target-save"), None);
    done(iso);
}

#[gpui_kit::test]
fn save_previews_the_personal_rules_line(cx: &mut TestAppContext) {
    let iso = isolate("ui-deploy-save");
    std::fs::create_dir(iso.home.join(".claude")).unwrap();
    let recorder = record(&iso, &[]);
    let ui = open_page(cx, "deploy");
    assert_eq!(ui.label(cx, "no-targets").as_deref(), words::deploy("none"));
    let before = recorder.args().len();
    ui.press(cx, "deploy-add");
    ui.input(cx, "docs-site");
    fill(&ui, cx, "target-field-host", "docs.example.com");
    fill(&ui, cx, "target-field-port", "2222");
    ui.press(cx, "secret-add");
    fill(&ui, cx, "secret-name-1", "SSH_KEY");
    // A key file, the kinds' last entry.
    ui.press(cx, "secret-kind-1");
    ui.key(cx, "up");
    ui.key(cx, "enter");
    fill(&ui, cx, "secret-at-1", "~/.ssh/docs-site");
    ui.press(cx, "target-save");
    let save = "deploy add docs-site --replace --host docs.example.com --port 2222 --secret SSH_KEY=file:~/.ssh/docs-site";
    assert_eq!(recorder.args()[before..], [format!("{save} --dry-run --json")]);
    let steps = ui.steps(cx);
    let overlay = iso.home.join(".config/hashstack/overlay/AGENTS.md");
    assert!(steps.len() > 1 && steps[1].contains("~/.config/hashstack/overlay/AGENTS.md"), "the line in the personal rules has its own step: {steps:?}");
    assert!(!overlay.exists());
    ui.press(cx, "confirm-cancel");
    assert!(ui.label(cx, "target-save").is_some(), "cancelling the steps leaves the form");

    ui.press(cx, "target-save");
    ui.press(cx, "confirm-ok");
    let out = ui.panel.read_with(cx, |p, _| p.output().cloned()).unwrap();
    assert_eq!((out.code, out.command.as_str()), (Some(0), "hashstack deploy add docs-site"), "its fields aren't echoed: {}", out.text);
    ui.press(cx, "activity-close");
    assert!(recorder.args().contains(&format!("{save} --yes")));
    assert!(std::fs::read_to_string(&overlay).unwrap().contains("deploy/DEPLOY.md"));
    assert_eq!(ui.label(cx, "target-save"), None, "a yes closes the form");
    assert_eq!(ui.label(cx, "target-secrets-docs-site").as_deref(), Some("Secrets: SSH_KEY (key file)"));

    // Read asks for the text agents read, only when it is pressed.
    let show = "deploy show docs-site --json";
    assert!(!recorder.args().contains(&show.into()));
    ui.press(cx, "target-read-docs-site");
    let cli = Cli::from_env();
    let raw: Value = cli.json(&["deploy", "show", "docs-site", "--json"].map(String::from), None).unwrap();
    assert_eq!(ui.label(cx, "target-text-docs-site").as_deref(), raw["text"].as_str());
    assert_eq!(serde_json::to_value(serde_json::from_value::<DeployShown>(raw.clone()).unwrap()).unwrap(), raw);

    // Edit starts from every field the target has, so saving it again loses nothing.
    ui.press(cx, "target-edit-docs-site");
    assert_eq!(ui.label(cx, "target-title").as_deref(), Some("Edit docs-site"));
    ui.input(cx, "static"); // the kind has the focus
    let before = recorder.args().len();
    ui.press(cx, "target-save");
    assert_eq!(recorder.args()[before..], [format!("{} --dry-run --json", save.replace("--host", "--kind static --host"))]);
    assert_eq!(ui.steps(cx).len(), 1, "the personal rules already have the line");
    ui.confirm(cx);
    assert!(ui.label(cx, "target-text-docs-site").unwrap().contains("- kind: static"), "what is open is read again");

    // Another target can't take its name.
    ui.press(cx, "deploy-add");
    ui.input(cx, "docs-site");
    ui.key(cx, "enter");
    assert_eq!(ui.label(cx, "target-error").as_deref(), words::deploy("taken"));
    ui.press(cx, "target-cancel");

    ui.press(cx, "target-remove-docs-site");
    assert_eq!(ui.label(cx, "confirm-body").as_deref(), words::deploy("removeNote"));
    assert_eq!(recorder.args().last().unwrap(), "deploy remove docs-site --dry-run --json");
    ui.confirm(cx);
    assert_eq!(ui.label(cx, "target-docs-site"), None);
    done(iso);
}

#[gpui_kit::test]
fn what_the_cli_refuses_shows_in_the_form(cx: &mut TestAppContext) {
    let iso = isolate("ui-deploy-cli-refuses");
    // A CLI whose rules say no to what the form let through.
    let script = iso.home.join("refusing-cli.mjs");
    let real = serde_json::to_string(&common::repo("src/cli.ts")).unwrap();
    std::fs::write(
        &script,
        format!(
            r#"import {{ spawnSync }} from "node:child_process";
const args = process.argv.slice(2);
if (args[1] === "add") {{ process.stderr.write("refusing: the CLI's own words\n"); process.exit(1); }}
process.exit(spawnSync(process.execPath, ["--no-warnings", {real}, ...args], {{ stdio: ["ignore", "inherit", "inherit"] }}).status ?? 1);
"#
        ),
    )
    .unwrap();
    // SAFETY: `iso` holds the environment's turn.
    unsafe { std::env::set_var("HASHSTACK_CLI", &script) };
    let ui = open_page(cx, "deploy");
    ui.press(cx, "deploy-add");
    ui.input(cx, "site");
    ui.press(cx, "target-save");
    assert_eq!(ui.label(cx, "target-error").as_deref(), Some("refusing: the CLI's own words"));
    assert_eq!(ui.label(cx, "refused"), None, "only in the form");
    assert!(ui.panel.read_with(cx, |p, _| p.output().is_none() && p.pending().is_none()), "nothing ran");
    done(iso);
}
