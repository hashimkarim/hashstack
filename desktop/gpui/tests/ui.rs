//! The window's interactive paths, end to end: a real Shell over the CLI
//! under a throwaway HOME, with the fake skills CLI and `claude` first. Every
//! CLI call is recorded, so each test says what was asked for and in what order.
mod common;
use common::{Call, Isolated, Recorder};
use gpui_kit::test::{TestQueryExt as _, TestWindowExt as _};
use gpui_kit::{AnyWindowHandle, AppContext as _, Bounds, Entity, Point, SharedString, TestAppContext, WindowBounds, WindowOptions, px, size};
use hashstack_desktop::actions::Command;
use hashstack_desktop::category::Draft;
use hashstack_desktop::cli::Cli;
use hashstack_desktop::model::{Intent, Mode, Status, thousands};
use hashstack_desktop::panel::{Ask, Panel};
use hashstack_desktop::theme;
use hashstack_desktop::ui::{Page, Shell};
use hashstack_desktop::words;
use serde_json::{Value, json};

const STATUS: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/status.json");
const HEALTH: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/health.json");
const REFRESH: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/steps-rules-refresh.json");

struct Ui {
    window: AnyWindowHandle,
    shell: Entity<Shell>,
    panel: Entity<Panel>,
}

/// Opens the window as main.rs does. Nothing runs until the test lets it.
fn open(cx: &mut TestAppContext) -> Ui {
    cx.update(|cx| {
        gpui_kit::init(cx);
        theme::init(cx);
        let panel = cx.new(|cx| Panel::new(Cli::from_env(), cx));
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds { origin: Point::default(), size: size(px(1400.), px(2400.)) })),
            ..Default::default()
        };
        let (window, shell) = gpui_kit::open_window(options, cx, |window, cx| cx.new(|cx| Shell::new(panel.clone(), window, cx))).unwrap();
        Ui { window, shell, panel }
    })
}

impl Ui {
    fn click(&self, cx: &mut TestAppContext, id: &str) {
        let id = SharedString::from(id.to_owned());
        cx.update_window(self.window, |_, w, cx| {
            w.render_frame(cx);
            w.click(id, cx);
        })
        .unwrap();
    }

    /// The accessible name of the element with this id, or None when it isn't shown.
    fn label(&self, cx: &mut TestAppContext, id: &str) -> Option<String> {
        let id = SharedString::from(id.to_owned());
        cx.update_window(self.window, |_, w, cx| {
            w.render_frame(cx);
            w.try_find(id).map(|e| e.label().unwrap_or_default().to_owned())
        })
        .unwrap()
    }

    /// The ids shown that start with `prefix`, top to bottom, then left to right, without it.
    fn ids(&self, cx: &mut TestAppContext, prefix: &str) -> Vec<String> {
        cx.update_window(self.window, |_, w, cx| {
            w.render_frame(cx);
            w.elements().iter().filter_map(|e| e.path().last()?.to_string().strip_prefix(prefix).map(String::from)).collect()
        })
        .unwrap()
    }

    /// Waits until the CLI has answered everything that was asked. It runs as a real child process on a background task.
    fn settle(&self, cx: &mut TestAppContext) {
        cx.run_until_parked();
        let (read, checking, output) = self.panel.read_with(cx, |p, _| (p.status().is_some(), p.checking(), p.output().is_none_or(|o| o.code.is_some())));
        assert!(read && output, "the CLI never answered");
        let home = self.shell.read_with(cx, |s, _| matches!(s.page(), Page::Home(_)));
        assert!(!home || !checking, "health never answered");
    }
}

/// `health --json` with this attention list.
fn health(attention: Value) -> String {
    let mut health: Value = serde_json::from_str(HEALTH).unwrap();
    health["attention"] = attention;
    health.to_string()
}

/// What the populated scenario's Claude plugins cost.
fn plugin_tokens() -> u64 {
    let health: Value = serde_json::from_str(HEALTH).unwrap();
    health["plugins"]["cost"].as_array().unwrap().iter().map(|p| p["tokens"].as_u64().unwrap()).sum()
}

fn act(key: &str, fix: Value) -> Value {
    json!({ "kind": "needMissing", "key": key, "title": format!("{key} needs you"), "detail": "Why.", "severity": "act", "fix": fix })
}

fn refresh_rules() -> Value {
    json!({ "action": "rules-refresh", "body": {}, "label": "Set up rules" })
}

/// The populated scenario, answered from its goldens, with this attention list.
fn populated(iso: &Isolated, attention: Value) -> Recorder {
    common::record(
        iso,
        &[
            ("status --json", STATUS.into()),
            ("health --json", health(attention)),
            ("rules refresh --dry-run --json", REFRESH.into()),
            ("rules refresh --yes", "Refreshed.\n".into()),
        ],
    )
}

fn done(iso: Isolated) {
    std::fs::remove_dir_all(iso.home.parent().unwrap()).ok();
}

#[gpui_kit::test]
fn home_renders_the_ruler_by_owner(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-ruler");
    populated(&iso, json!([]));
    let ui = open(cx);
    ui.settle(cx);

    let status: Status = serde_json::from_str(STATUS).unwrap();
    // The CLI's layers in its order, then one part for the Claude plugins health costs.
    let mut parts: Vec<(String, u64)> = status.layers.iter().map(|l| (l.label.clone(), l.tokens)).collect();
    parts.push((words::page("plugins").unwrap().into(), plugin_tokens()));
    let total: u64 = parts.iter().map(|(_, n)| n).sum();
    assert_eq!(ui.label(cx, "ruler").unwrap(), format!("Loaded into every session: {} tokens", thousands(total)));

    let (ruler, segments) = cx
        .update_window(ui.window, |_, w, _| {
            let segments: Vec<_> = w.elements().into_iter().filter(|e| e.path().last().unwrap().to_string().starts_with("segment-")).collect();
            (w.find("ruler").bounds(), segments)
        })
        .unwrap();
    assert_eq!(segments.iter().map(|s| s.label().unwrap().to_owned()).collect::<Vec<_>>(), parts.iter().map(|(l, n)| format!("{l}: {} tokens", thousands(*n))).collect::<Vec<_>>());
    // Each is as wide as its share of the scale, which ends at 2,000 here.
    for (s, (label, tokens)) in segments.iter().zip(&parts) {
        let share = s.bounds().size.width / ruler.size.width;
        assert!((share - *tokens as f32 / 2000.).abs() < 0.002, "{label} is {share} of the ruler");
    }
    assert_eq!(ui.ids(cx, "legend-").len(), parts.len());
    done(iso);
}

#[gpui_kit::test]
fn the_rail_opens_every_page(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-rail");
    let recorder = populated(&iso, json!([]));
    let ui = open(cx);
    ui.settle(cx);

    let status: Status = serde_json::from_str(STATUS).unwrap();
    let categories: Vec<String> = status.stack.categories.iter().map(|c| format!("cat-{}", c.id)).collect();
    let rail: Vec<String> = ["home", "agents"]
        .map(String::from)
        .into_iter()
        .chain(categories.clone())
        .chain(["skills", "plugins", "connectors", "profiles", "deploy", "updates", "health", "setup"].map(String::from))
        .collect();
    assert_eq!(ui.ids(cx, "nav-"), rail, "the web panel's order");

    for route in rail.iter().rev() {
        ui.click(cx, &format!("nav-{route}"));
        assert_eq!(ui.panel.read_with(cx, |p, _| p.route().to_string()), *route);
        let built = route == "home" || categories.contains(route);
        // A page a later slice builds says so in one line.
        assert_eq!(ui.label(cx, "not-built").as_deref(), (!built).then(|| words::window("notBuilt").unwrap()), "{route}");
    }
    ui.click(cx, "tile-coding");
    assert!(ui.shell.read_with(cx, |s, _| matches!(s.page(), Page::Category(_))), "a tile opens its category");
    ui.click(cx, "nav-home");
    ui.click(cx, "legend-plugins");
    assert_eq!(ui.panel.read_with(cx, |p, _| p.route().to_string()), "plugins", "a part of the ruler opens its page");
    assert_eq!(recorder.args(), ["status --json", "health --json"], "opening pages asks for nothing again");
    done(iso);
}

/// The fixture's `interrupted` scenario: an apply killed after its first install.
fn interrupted(iso: &Isolated) {
    std::fs::create_dir_all(iso.home.join(".claude")).unwrap();
    // SAFETY: `iso` holds the environment's turn.
    unsafe { std::env::set_var("HASHSTACK_FAKE_KILL_PARENT", "1") };
    let killed = Cli::from_env().run(&["stack", "set", "design", "frontend-design-unslop", "--yes"].map(String::from), None);
    unsafe { std::env::remove_var("HASHSTACK_FAKE_KILL_PARENT") };
    assert_ne!(killed.code, 0, "the apply wasn't killed: {}", killed.output);
    std::fs::remove_file(iso.home.join(".config/hashstack/writer.lock")).expect("the killed apply's lock");
}

#[gpui_kit::test]
fn a_fix_previews_before_it_runs(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-fix");
    interrupted(&iso);
    let apply = ["stack", "apply"].map(String::from);
    let steps = Cli::from_env().preview(&apply, None).unwrap();
    assert!(!steps.steps.is_empty());
    let installs = common::npx_calls(&iso.log);
    let recorder = common::record(&iso, &[]);
    let ui = open(cx);
    ui.settle(cx);
    assert_eq!(recorder.args(), ["status --json", "health --json"]);

    // Pressed again while the steps are being read: one preview, one confirm.
    ui.click(cx, "fix-unfinishedApply");
    ui.click(cx, "fix-unfinishedApply");
    let again = Command::of("rules-refresh", &Default::default()).unwrap();
    ui.panel.update(cx, |p, cx| p.act(again, Ask { ok: "".into(), empty: "".into(), ended: Box::new(|_, _| {}) }, cx));
    ui.settle(cx);
    assert_eq!(recorder.args()[2..], ["stack apply --dry-run --json"]);
    assert_eq!(ui.panel.read_with(cx, |p, _| p.pending().map(|x| x.steps.clone())), Some(steps.clone()), "the CLI's steps, as it gave them");
    let shown: Vec<_> = (0..=steps.steps.len()).map(|i| cx.update_window(ui.window, |_, w, cx| { w.render_frame(cx); w.try_find(("step", i)).map(|e| e.label().unwrap().to_owned()) }).unwrap()).collect();
    assert_eq!(shown, steps.steps.iter().map(|s| Some(s.text.clone())).chain([None]).collect::<Vec<_>>());
    assert_eq!(ui.label(cx, "confirm-ok").as_deref(), Some("Finish it"), "the button carries the fix's label");

    // Escape and Cancel both answer no: nothing runs, and the next press counts.
    cx.simulate_keystrokes(ui.window, "escape");
    ui.settle(cx);
    assert!(ui.panel.read_with(cx, |p, _| p.pending().is_none() && !p.acting()), "Escape left the action open");
    assert_eq!(ui.label(cx, "confirm-ok"), None);
    ui.click(cx, "fix-unfinishedApply");
    ui.settle(cx);
    ui.click(cx, "confirm-cancel");
    ui.settle(cx);
    assert!(ui.panel.read_with(cx, |p, _| p.pending().is_none() && !p.acting()), "Cancel left the action open");
    assert_eq!(ui.label(cx, "confirm-ok"), None);
    assert_eq!(recorder.args()[2..], ["stack apply --dry-run --json"; 2]);
    assert_eq!(common::npx_calls(&iso.log), installs, "nothing is installed before the yes");

    ui.click(cx, "fix-unfinishedApply");
    ui.settle(cx);
    ui.click(cx, "confirm-ok");
    ui.settle(cx);
    assert_eq!(recorder.args()[4..], ["stack apply --dry-run --json", "stack apply --yes", "status --json", "health --json"]);
    assert_eq!(common::npx_calls(&iso.log), installs + 1, "the install ran through the fake skills CLI");
    assert_eq!(ui.label(cx, "activity").as_deref(), words::activity("finished"));
    assert!(!ui.ids(cx, "attention-").contains(&"unfinishedApply".into()), "the fixed item leaves the list");
    done(iso);
}

#[gpui_kit::test]
fn a_fix_works_again_before_the_status_is_reread(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-again");
    let recorder = populated(&iso, json!([act("one", refresh_rules())]));
    let ui = open(cx);
    ui.settle(cx);
    ui.click(cx, "fix-one");
    ui.settle(cx);
    ui.click(cx, "confirm-ok");
    // One task at a time, up to the moment the action ends.
    while ui.panel.read_with(cx, |p, _| p.acting()) {
        assert!(cx.executor().tick(), "the action never ended");
    }
    assert_eq!(recorder.args().last().unwrap(), "rules refresh --yes", "the status isn't read yet");
    ui.click(cx, "fix-one");
    ui.settle(cx);
    assert_eq!(recorder.args().iter().filter(|a| *a == "rules refresh --dry-run --json").count(), 2, "the press was ignored: {:?}", recorder.args());
    assert!(ui.panel.read_with(cx, |p, _| p.pending().is_some()));
    done(iso);
}

#[gpui_kit::test]
fn a_refused_fix_says_why_under_the_list(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-refused");
    let remove = json!({ "action": "skill-remove", "body": { "id": "abcdefabcdef" }, "label": "Remove" });
    let recorder = populated(&iso, json!([act("gone", remove)]));
    let ui = open(cx);
    ui.settle(cx);
    ui.click(cx, "fix-gone");
    ui.settle(cx);
    let why = Cli::from_env().preview(&["remove", "abcdefabcdef"].map(String::from), None).unwrap_err().0;
    assert!(!why.is_empty());
    assert_eq!(ui.label(cx, "refused"), Some(why));
    assert_eq!(ui.label(cx, "confirm-ok"), None, "nothing to say yes to");
    assert!(recorder.args().iter().all(|a| !a.ends_with("--yes")), "nothing ran");
    done(iso);
}

#[gpui_kit::test]
fn health_arrives_after_first_paint(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-health");
    let recorder = populated(&iso, json!([]));
    let ui = open(cx);
    // One task at a time, up to the moment the status is known.
    while ui.panel.read_with(cx, |p, _| p.status().is_none()) {
        assert!(cx.executor().tick(), "the status never arrived");
    }
    assert_eq!(recorder.args(), ["status --json"]);
    let status: Status = serde_json::from_str(STATUS).unwrap();
    let layers: u64 = status.layers.iter().map(|l| l.tokens).sum();
    assert_eq!(ui.label(cx, "ruler").unwrap(), format!("Loaded into every session: {} tokens", thousands(layers)), "the ruler doesn't wait for health");
    assert_eq!(ui.label(cx, "attention-state").as_deref(), words::home("checking"));

    ui.settle(cx);
    assert_eq!(recorder.args(), ["status --json", "health --json"]);
    assert_eq!(ui.label(cx, "ruler").unwrap(), format!("Loaded into every session: {} tokens", thousands(layers + plugin_tokens())), "the plugins' cost joins the figure");
    assert_eq!(ui.label(cx, "attention-state").as_deref(), words::home("nothing"));
    done(iso);
}

#[gpui_kit::test]
fn the_unsaved_count_shows_in_the_top_bar(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-unsaved");
    let recorder = populated(&iso, json!([]));
    let ui = open(cx);
    ui.settle(cx);
    assert_eq!(ui.label(cx, "unsaved-count").as_deref(), Some("0"));
    ui.panel.update(cx, |p, cx| {
        p.unsaved.add(Intent::Connector { id: "themespace".into(), on: true });
        p.unsaved.add(Intent::Choose { category: "design".into(), to: Mode::Off });
        cx.notify();
    });
    assert_eq!(ui.label(cx, "unsaved-count").as_deref(), Some("2"));
    ui.click(cx, "nav-agents");
    assert_eq!(ui.label(cx, "unsaved-count").as_deref(), Some("2"), "on every page");
    assert_eq!(recorder.args(), ["status --json", "health --json"], "collecting changes runs nothing");
    done(iso);
}

#[gpui_kit::test]
fn attention_shows_four_act_items_and_folds_the_rest(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-attention");
    let info = |key: &str| json!({ "kind": "installedTwice", "key": key, "title": key, "detail": "Why.", "severity": "info", "fix": null });
    let docs = json!({ "docs": "https://example.com/install", "label": "How to install" });
    let recorder = populated(&iso, json!([act("a", docs), act("b", refresh_rules()), act("c", refresh_rules()), act("d", refresh_rules()), act("e", refresh_rules()), info("f"), info("g")]));
    let ui = open(cx);
    ui.settle(cx);
    let items = |cx: &mut TestAppContext| ui.ids(cx, "attention-").into_iter().filter(|k| k != "more").collect::<Vec<_>>();
    assert_eq!(items(cx), ["a", "b", "c", "d"], "the first four, in the CLI's order");
    assert_eq!(ui.label(cx, "attention-more").as_deref(), Some("3 more"));
    ui.click(cx, "attention-more");
    assert_eq!(items(cx), ["a", "b", "c", "d", "e", "f", "g"]);
    assert_eq!(ui.ids(cx, "fix-"), ["a", "b", "c", "d", "e"], "an item with no fix has no button");

    ui.click(cx, "fix-a");
    ui.settle(cx);
    assert_eq!(cx.opened_url().as_deref(), Some("https://example.com/install"));
    assert_eq!(recorder.args(), ["status --json", "health --json"], "a docs link runs nothing");
    done(iso);
}

#[gpui_kit::test]
fn the_design_page_previews_before_it_applies(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-design");
    let cli = Cli::from_env();
    let recorder = common::record(&iso, &[]);
    let ui = open(cx);
    let design_mode = || cli.status().unwrap().stack.categories.into_iter().find(|c| c.id == "design").unwrap().mode;
    ui.settle(cx);

    ui.click(cx, "nav-cat-design");
    let page = ui.shell.read_with(cx, |s, _| match s.page() {
        Page::Category(page) => page.clone(),
        _ => panic!("the Design page opens"),
    });
    ui.click(cx, "choice-frontend-design-unslop");
    assert_eq!(page.read_with(cx, |p, _| p.draft().clone()), Draft::Choose("frontend-design-unslop".into()));
    let before = recorder.calls().len();
    ui.click(cx, "apply-changes");
    ui.settle(cx);
    let preview = ui.panel.read_with(cx, |p, _| p.pending().map(|x| x.steps.clone())).expect("the steps");
    assert_eq!(preview.intents.unwrap()[0].label, "Design: frontend-design + unslop", "one choose intent, in the CLI's words");
    let steps = preview.steps;
    assert!(!steps.is_empty() && steps.iter().all(|s| s.kind == "install"), "{steps:?}");
    assert_eq!(common::npx_calls(&iso.log), 0, "the preview installs nothing");
    assert_eq!(design_mode(), Mode::Off, "the preview saves nothing");

    ui.click(cx, "confirm-ok");
    ui.settle(cx);
    let out = ui.panel.read_with(cx, |p, _| p.output().cloned().unwrap());
    assert_eq!(out.code, Some(0), "{}", out.text);
    assert_eq!(out.command, "hashstack stack apply --changes - --yes");
    assert!(common::npx_calls(&iso.log) > 0, "the install ran through the fake skills CLI");
    assert_eq!(design_mode(), Mode::Preset("frontend-design-unslop".into()));
    assert_eq!(page.read_with(cx, |p, _| p.draft().clone()), Draft::None, "an applied change is no longer unsaved");
    // The same batch, previewed and then run.
    let batch = Some(json!({ "version": 1, "intents": [{ "kind": "choose", "category": "design", "to": { "preset": "frontend-design-unslop" } }] }));
    let sent = recorder.calls();
    assert_eq!(
        sent[before..before + 2],
        [Call { args: "stack apply --changes - --dry-run --json".into(), input: batch.clone() }, Call { args: "stack apply --changes - --yes".into(), input: batch }]
    );
    done(iso);
}
