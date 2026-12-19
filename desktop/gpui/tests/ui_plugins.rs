//! Claude plugins and Connected apps, end to end: the real window over the
//! goldens the CLI wrote. Every call to the CLI is recorded.
mod common;
#[path = "common/window.rs"]
mod window;

use common::{Isolated, Recorder};
use gpui_kit::TestAppContext;
use hashstack_desktop::words;
use serde_json::{Value, json};
use window::{Ui, open};

const STATUS: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/status.json");
const HEALTH: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/health.json");
const PLUGINS: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/plugins.json");
const UPDATE: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/steps-plugin-update.json");
const CONFLICTS_STATUS: &str = include_str!("../../../tests/fixtures/panel/scenarios/conflicts/status.json");
const CONFLICTS_HEALTH: &str = include_str!("../../../tests/fixtures/panel/scenarios/conflicts/health.json");
const CONFLICTS_PLUGINS: &str = include_str!("../../../tests/fixtures/panel/scenarios/conflicts/plugins.json");

const LIST: &str = "plugin list --json";
const OPEN: [&str; 3] = ["status --json", "health --json", LIST];
const FIXTURE: &str = "fixture-plugin@fixture-mkt";
const INLINE: &str = "inline-plugin@fixture-mkt";
const TWICE: &str = "frontend-design@claude-plugins-official";
const LAB: &str = "android-agent-lab";

/// A page of the rail, open and answered, over these answers.
fn page(iso: &Isolated, cx: &mut TestAppContext, route: &str, canned: &[(&str, String)]) -> (Ui, Recorder) {
    let recorder = common::record(iso, canned);
    let ui = open(cx);
    cx.run_until_parked();
    ui.click(cx, &format!("nav-{route}"));
    cx.run_until_parked();
    (ui, recorder)
}

fn done(iso: Isolated) {
    std::fs::remove_dir_all(iso.home.parent().unwrap()).ok();
}

fn changed(golden: &str, change: impl FnOnce(&mut Value)) -> String {
    let mut value: Value = serde_json::from_str(golden).unwrap();
    change(&mut value);
    value.to_string()
}

#[gpui_kit::test]
fn a_plugin_switch_adds_a_plugin_intent(cx: &mut TestAppContext) {
    let iso = common::isolate("plugins-switch");
    let (ui, recorder) = page(&iso, cx, "plugins", &[("status --json", CONFLICTS_STATUS.into()), ("health --json", CONFLICTS_HEALTH.into()), (LIST, CONFLICTS_PLUGINS.into())]);
    assert_eq!(recorder.args(), OPEN);
    assert_eq!(ui.ids(cx, "plugin-"), [FIXTURE, INLINE, TWICE], "the CLI's order");
    let toggle = format!("toggle-{FIXTURE}");
    assert!(ui.on(cx, &toggle));
    ui.click(cx, &toggle);
    assert_eq!(ui.unsaved(cx), json!([{ "kind": "plugin", "id": FIXTURE, "on": false }]));
    assert!(!ui.on(cx, &toggle));
    assert_eq!(ui.label(cx, &format!("added-{FIXTURE}")).as_deref(), words::details("added"));
    ui.click(cx, &toggle);
    assert_eq!(ui.unsaved(cx), json!([]), "switched back it leaves nothing");

    // Only a plugin whose skills can't be switched one by one says why, in the CLI's words.
    let refused = serde_json::from_str::<Value>(CONFLICTS_PLUGINS).unwrap()[1]["disableRefused"].as_str().unwrap().to_owned();
    assert_eq!(ui.label(cx, &format!("note-{INLINE}")), Some(format!("{} {refused}", words::plugins("oneByOne").unwrap())));
    assert_eq!(ui.label(cx, &format!("note-{FIXTURE}")), None);

    // One loaded twice: the fix is its own switch, and once pressed there is nothing left to say.
    assert!(ui.label(cx, &format!("conflict-{TWICE}")).unwrap().contains("loaded twice"));
    assert_eq!(ui.label(cx, &format!("conflict-{FIXTURE}")), None);
    ui.click(cx, &format!("fix-{TWICE}"));
    assert_eq!(ui.unsaved(cx), json!([{ "kind": "plugin", "id": TWICE, "on": false }]));
    assert!(!ui.on(cx, &format!("toggle-{TWICE}")));
    assert_eq!(ui.label(cx, &format!("conflict-{TWICE}")), None);
    assert_eq!(recorder.args().len(), 3, "a switch runs nothing");
    done(iso);
}

#[gpui_kit::test]
fn plugin_cost_comes_from_health(cx: &mut TestAppContext) {
    let iso = common::isolate("plugins-cost");
    // Not what the plugin holds: what health says it costs.
    let health = changed(HEALTH, |h| {
        (h["plugins"]["cost"][0]["skills"], h["plugins"]["cost"][0]["tokens"]) = (json!(3), json!(1234));
        h["plugins"]["cost"][1]["skills"] = json!(0);
    });
    let (ui, _) = page(&iso, cx, "plugins", &[("status --json", STATUS.into()), ("health --json", health), (LIST, PLUGINS.into())]);
    assert_eq!(ui.label(cx, &format!("facts-{FIXTURE}")).as_deref(), Some("3 skills, 1,234 tokens · Version 1.0.0"));
    assert_eq!(ui.label(cx, &format!("facts-{INLINE}")).as_deref(), Some("No skills · Version 1.0.0"));
    done(iso);
}

/// Claude can't be asked: the page says why once, and a plugin it knows nothing of can't be switched.
#[gpui_kit::test]
fn with_claude_silent_no_plugin_can_be_switched(cx: &mut TestAppContext) {
    let iso = common::isolate("plugins-silent");
    let health = changed(HEALTH, |h| h["plugins"] = json!({ "state": "unavailable", "reason": "claude didn't answer" }));
    let plugins = changed(PLUGINS, |list| list.as_array_mut().unwrap().iter_mut().for_each(|p| p["enabled"] = json!("unknown")));
    let (ui, _) = page(&iso, cx, "plugins", &[("status --json", STATUS.into()), ("health --json", health), (LIST, plugins)]);
    assert_eq!(ui.label(cx, "plugins-silent").as_deref(), Some("claude didn't answer"));
    for id in [FIXTURE, INLINE] {
        assert_eq!(ui.label(cx, &format!("facts-{id}")).as_deref(), Some("Version 1.0.0"));
        assert_eq!(ui.label(cx, &format!("note-{id}")).as_deref(), words::plugins("unknown"));
        assert_eq!(ui.label(cx, &format!("toggle-{id}")), None);
        assert_eq!(ui.label(cx, &format!("update-{id}")), None);
    }
    done(iso);
}

#[gpui_kit::test]
fn update_previews_before_it_runs(cx: &mut TestAppContext) {
    let iso = common::isolate("plugins-update");
    let (dry, run) = (format!("plugin update {FIXTURE} --dry-run --json"), format!("plugin update {FIXTURE} --yes"));
    let plugins = changed(PLUGINS, |list| list.as_array_mut().unwrap().push(json!({ "id": "gone@nowhere", "version": "1.0.0", "enabled": true })));
    let canned = [("status --json", STATUS.into()), ("health --json", HEALTH.into()), (LIST, plugins), (&dry, UPDATE.into()), (&run, "updated\n".into())];
    let (ui, recorder) = page(&iso, cx, "plugins", &canned);
    let update = format!("update-{FIXTURE}");
    ui.click(cx, &update);
    cx.run_until_parked();
    assert_eq!(recorder.args()[3..], [dry.clone()], "Update only previews");
    assert_eq!(ui.label(cx, "confirm-ok").as_deref(), words::details("update"));
    ui.click(cx, "confirm-cancel");
    cx.run_until_parked();
    assert_eq!(recorder.args().len(), 4);
    ui.click(cx, &update);
    cx.run_until_parked();
    ui.click(cx, "confirm-ok");
    cx.run_until_parked();
    let mut after = recorder.args()[4..].to_vec();
    after[3..].sort();
    assert_eq!(after, [dry, run, "status --json".into(), "health --json".into(), LIST.into()], "then the list is read again");

    // One the CLI refuses: it says why, over the list.
    ui.click(cx, "update-gone@nowhere");
    cx.run_until_parked();
    assert_eq!(ui.label(cx, "confirm-ok"), None);
    assert!(ui.label(cx, "plugins-refused").is_some_and(|why| !why.is_empty()));
    done(iso);
}

#[gpui_kit::test]
fn a_connector_switch_adds_a_connector_intent(cx: &mut TestAppContext) {
    let iso = common::isolate("apps-switch");
    // Cached, so nothing is read; one of the app's skills was disabled by hand.
    let status = changed(STATUS, |s| {
        let lab = &mut s["connectors"][0]["source"];
        lab["listing"] = json!("cached");
        lab["skills"][1]["state"] = json!("disabled");
    });
    let (ui, recorder) = page(&iso, cx, "connectors", &[("status --json", status), ("health --json", HEALTH.into())]);
    let switches = ui.ids(cx, "app-switch-");
    assert_eq!(switches, [LAB, "themespace", "agenticdriver"], "one switch each, in the CLI's order");
    let toggle = format!("app-switch-{LAB}");
    assert!(ui.on(cx, &toggle) && !ui.on(cx, "app-switch-themespace"));
    ui.click(cx, &toggle);
    ui.click(cx, "app-switch-themespace");
    assert_eq!(ui.unsaved(cx), json!([{ "kind": "connector", "id": LAB, "on": false }, { "kind": "connector", "id": "themespace", "on": true }]));
    assert_eq!(ui.label(cx, &format!("app-unsaved-{LAB}")).as_deref(), words::category("unsaved"));
    ui.click(cx, &toggle);
    assert_eq!(ui.unsaved(cx), json!([{ "kind": "connector", "id": "themespace", "on": true }]), "switched back it leaves nothing");
    assert_eq!(ui.label(cx, &format!("app-unsaved-{LAB}")), None);

    // Its skills are listed with what they cost, without a switch.
    let skills = ui.ids(cx, "row-");
    assert_eq!(skills, ["c38955753c18", "1cd3727da2b2"]);
    assert_eq!(ui.ids(cx, "toggle-"), [String::new(); 0]);
    assert_eq!(ui.label(cx, &format!("say-{}-0", skills[0])).as_deref(), Some("28 tokens"));
    assert_eq!(ui.label(cx, &format!("say-{}-1", skills[0])), None);
    assert_eq!(ui.label(cx, &format!("say-{}-1", skills[1])).as_deref(), words::row("disabledByHand"));
    assert_eq!(recorder.args(), OPEN[..2], "a switch runs nothing");

    // A skill's name opens its details over the page.
    ui.click(cx, &format!("skill-{}", skills[0]));
    ui.panel.read_with(cx, |p, _| assert_eq!((p.route().as_ref(), p.skill().map(|s| s.as_ref())), ("connectors", Some(skills[0].as_str()))));
    done(iso);
}

/// An app whose listing isn't cached yet is read once, then the status it filled in.
#[gpui_kit::test]
fn an_apps_listing_is_read_once(cx: &mut TestAppContext) {
    let iso = common::isolate("apps-listing");
    let read = format!("sources {LAB} --all --json");
    let listing = json!({ "id": LAB, "repo": "hashimkarim/android-agent-lab", "ref": "79b6d844096e2666d8f4c255df14543081259c5c", "state": "cached", "skills": [] }).to_string();
    let recorder = common::record(&iso, &[("status --json", STATUS.into()), ("health --json", HEALTH.into()), (&read, listing)]);
    let ui = open(cx);
    cx.run_until_parked();
    ui.click(cx, "nav-connectors");
    assert_eq!(ui.label(cx, &format!("reading-{LAB}")).as_deref(), words::category("reading"));
    cx.run_until_parked();
    assert_eq!(recorder.args(), ["status --json", "health --json", &read, "status --json", "health --json"]);
    // The golden still says it isn't cached: the page says so, and doesn't ask again.
    assert_eq!(ui.label(cx, &format!("reading-{LAB}")), None);
    assert_eq!(ui.label(cx, &format!("unread-{LAB}")).as_deref(), words::category("unread"));
    assert_eq!(ui.label(cx, "unread-themespace"), None);
    ui.click(cx, "nav-home");
    ui.click(cx, "nav-connectors");
    cx.run_until_parked();
    assert_eq!(recorder.args().len(), 5);
    done(iso);
}
