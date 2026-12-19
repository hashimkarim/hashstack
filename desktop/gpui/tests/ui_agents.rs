//! Agents and rules, end to end: what is shown comes from the CLI's JSON, and
//! every button shows its steps before anything runs.
mod common;
use common::window::open_page;
use gpui_kit::TestAppContext;
use hashstack_desktop::model::{CatalogAgent, RulesText, Steps};
use hashstack_desktop::words;
use serde_json::{Value, json};

const STATUS: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/status.json");
const INSTALL: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/steps-agent-install.json");
const SET_UP: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/steps-rules-setup.json");

fn agent(id: &str, installed: bool, more: Value) -> Value {
    let mut all = json!({
        "id": id, "label": words::agent(id).unwrap(), "blurb": "A coding agent", "docs": "https://example.com/docs", "featured": false,
        "installed": installed, "path": null, "install": null, "signedIn": null, "signIn": null, "rules": null,
    });
    all.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    all
}

/// `agents --json` finds what is on this machine's PATH, so every test says what it finds.
fn catalog() -> String {
    json!([
        agent("claude", true, json!({ "signedIn": false, "signIn": "claude", "install": "npm i -g claude", "rules": "setUp" })),
        agent("codex", false, json!({ "install": "npm i -g codex" })),
        agent("opencode", true, json!({})),
        agent("amp", false, json!({})),
    ])
    .to_string()
}

#[gpui_kit::test]
fn refresh_rules_previews_before_it_runs(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-agents-refresh");
    for dir in [".claude", ".codex", ".gemini"] {
        std::fs::create_dir(iso.home.join(dir)).unwrap();
    }
    let recorder = common::record(&iso, &[("agents --json", catalog())]);
    let ui = open_page(cx, "agents");
    let set_up = words::rules("setUp").unwrap();
    assert!(ui.labels(cx, "rules-of-").iter().all(|(_, l)| l != set_up), "no agent has the rules yet");

    let before = recorder.args().len();
    ui.press(cx, "rules-refresh");
    let steps = ui.steps(cx);
    for file in ["~/.claude/CLAUDE.md", "~/.codex/AGENTS.md", "~/.gemini/GEMINI.md"] {
        assert!(steps.iter().any(|s| s.contains(file)), "no step for {file}: {steps:?}");
    }
    assert_eq!(recorder.args()[before..], ["rules refresh --dry-run --json"]);
    assert!(!iso.home.join(".codex/AGENTS.md").exists(), "the rules were written before the steps were confirmed");

    ui.confirm(cx);
    assert_eq!(recorder.args()[before + 1], "rules refresh --yes");
    for name in ["claude", "codex", "gemini"] {
        assert_eq!(ui.label(cx, &format!("rules-of-{name}")).as_deref(), Some(set_up), "{name}");
    }
    assert!(iso.home.join(".codex/AGENTS.md").exists());
    common::done(iso);
}

#[gpui_kit::test]
fn rules_text_comes_from_rules_show(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-agents-rules");
    let text = "# Mine\n\n- <b>Shown as text.</b> [a link](https://example.com)\n";
    let overlay = iso.home.join(".config/hashstack/overlay");
    std::fs::create_dir_all(&overlay).unwrap();
    std::fs::write(overlay.join("AGENTS.md"), text).unwrap();
    let recorder = common::record(&iso, &[("agents --json", catalog())]);
    let ui = open_page(cx, "agents");
    assert!(recorder.args().contains(&"rules show personal --json".into()), "{:?}", recorder.args());
    assert_eq!(ui.label(cx, "rules-text-personal"), None, "closed until Read is pressed");
    ui.press(cx, "rules-read-personal");
    assert_eq!(ui.label(cx, "rules-text-personal").as_deref(), Some(text));
    assert!(ui.label(cx, "rules-path-personal").unwrap().ends_with("overlay/AGENTS.md"));
    ui.press(cx, "rules-read-personal");
    assert_eq!(ui.label(cx, "rules-text-personal"), None, "Hide closes it");
    assert!(recorder.args().iter().all(|a| !a.ends_with("--yes")), "reading writes nothing");

    // The model keeps every field the CLI sends.
    let cli = hashstack_desktop::cli::Cli::from_env();
    let show = ["rules", "show", "personal", "--json"].map(String::from);
    let raw: Value = cli.json(&show, None).unwrap();
    assert_eq!(serde_json::to_value(cli.json::<RulesText>(&show, None).unwrap()).unwrap(), raw);
    // The real `agents --json`, with none of this machine's agents on PATH.
    let path = std::env::var_os("PATH").unwrap();
    // SAFETY: `iso` holds the environment's turn.
    unsafe {
        std::env::set_var("HASHSTACK_CLI", common::repo("src/cli.ts"));
        std::env::set_var("PATH", iso.home.parent().unwrap().join("bin"));
    }
    let raw: Result<Value, _> = hashstack_desktop::cli::Cli::from_env().json(&["agents", "--json"].map(String::from), None);
    unsafe { std::env::set_var("PATH", path) };
    let raw = raw.unwrap();
    assert_eq!(serde_json::to_value(serde_json::from_value::<Vec<CatalogAgent>>(raw.clone()).unwrap()).unwrap(), raw);
    common::done(iso);
}

#[gpui_kit::test]
fn every_agent_is_listed_once_with_what_it_needs(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-agents-list");
    let recorder = common::record(
        &iso,
        &[
            ("status --json", STATUS.into()),
            ("agents --json", catalog()),
            ("agents install codex --dry-run --json", INSTALL.into()),
            ("rules setup --backup --dry-run --json", SET_UP.into()),
        ],
    );
    let ui = open_page(cx, "agents");
    let ids = |list: Vec<(String, String)>| list.into_iter().map(|(id, _)| id).collect::<Vec<_>>();
    // Found by hashstack first, then the other installed ones, then the one with an installer.
    assert_eq!(ids(ui.labels(cx, "agent-")), ["claude", "opencode", "codex"]);
    assert_eq!(ui.label(cx, "rules-of-claude").as_deref(), words::rules("setUp"));
    assert_eq!(ui.label(cx, "rules-of-opencode").as_deref(), words::agents("noRulesFile"));
    assert_eq!(ids(ui.labels(cx, "install-")), ["codex"], "an installed agent has no Install");
    ui.press(cx, "guided-agents");
    assert_eq!(ids(ui.labels(cx, "guide-")), ["amp"]);
    ui.press(cx, "guide-amp");
    assert_eq!(cx.opened_url().as_deref(), Some("https://example.com/docs"));

    for (button, golden) in [("install-codex", INSTALL), ("rules-setup", SET_UP)] {
        ui.press(cx, button);
        let golden: Steps = serde_json::from_str(golden).unwrap();
        assert_eq!(ui.steps(cx), golden.steps.iter().map(|s| s.text.clone()).collect::<Vec<_>>());
        ui.press(cx, "confirm-cancel");
    }
    assert!(recorder.args().iter().all(|a| !a.ends_with("--yes")));
    common::done(iso);
}

#[gpui_kit::test]
fn a_refused_action_says_why(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-agents-refused");
    // Your own rules, not hashstack's, and no profile: the one time Make profiles is offered.
    std::fs::create_dir(iso.home.join(".claude")).unwrap();
    std::fs::write(iso.home.join(".claude/CLAUDE.md"), "Mine.\n").unwrap();
    // An installer the CLI's own catalog doesn't have: it refuses.
    let recorder = common::record(&iso, &[("agents --json", json!([agent("amp", false, json!({ "install": "x" }))]).to_string())]);
    let ui = open_page(cx, "agents");
    ui.press(cx, "install-amp");
    assert!(ui.label(cx, "refused").is_some_and(|why| !why.is_empty()));
    ui.press(cx, "rules-profiles");
    assert_eq!(ui.label(cx, "refused"), None, "the next action clears it");
    assert!(!ui.steps(cx).is_empty());
    ui.press(cx, "confirm-cancel");
    assert_eq!(recorder.args().last().unwrap(), "profile split --dry-run --json");
    common::done(iso);
}
