//! The rail's Upkeep pages (Updates, Health check, Setup), end to end like
//! tests/ui.rs: a real Shell over the CLI under a throwaway HOME, every CLI
//! call recorded.
mod common;
use common::{Isolated, Recorder, done};
use gpui_kit::test::{TestQueryExt as _, TestWindowExt as _};
use gpui_kit::{AnyWindowHandle, AppContext as _, Bounds, Entity, Point, ScrollDelta, SharedString, TestAppContext, WindowBounds, WindowOptions, point, px, size};
use hashstack_desktop::cli::Cli;
use hashstack_desktop::model::Health;
use hashstack_desktop::panel::Panel;
use hashstack_desktop::theme;
use hashstack_desktop::ui::Shell;
use hashstack_desktop::words;
use serde_json::{Value, json};

struct Ui {
    window: AnyWindowHandle,
    panel: Entity<Panel>,
}

/// Opens the window as main.rs does. Nothing runs until the test lets it.
fn open(cx: &mut TestAppContext) -> Ui {
    open_at(cx, 2400.)
}

fn open_at(cx: &mut TestAppContext, height: f32) -> Ui {
    cx.update(|cx| {
        gpui_kit::init(cx);
        theme::init(cx);
        let panel = cx.new(|cx| Panel::new(Cli::from_env(), cx));
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds { origin: Point::default(), size: size(px(1400.), px(height)) })),
            ..Default::default()
        };
        let (window, _) = gpui_kit::open_window(options, cx, |window, cx| cx.new(|cx| Shell::new(panel.clone(), window, cx))).unwrap();
        Ui { window, panel }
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

    /// Presses it, then waits for what that asked the CLI.
    fn press(&self, cx: &mut TestAppContext, id: &str) {
        self.click(cx, id);
        self.settle(cx);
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

    /// The steps the open confirm shows.
    fn steps(&self, cx: &mut TestAppContext) -> Vec<String> {
        cx.update_window(self.window, |_, w, cx| {
            w.render_frame(cx);
            (0..).map_while(|i| w.try_find(("step", i as usize)).map(|e| e.label().unwrap().to_owned())).collect()
        })
        .unwrap()
    }

    /// Waits until the CLI has answered everything that was asked.
    fn settle(&self, cx: &mut TestAppContext) {
        cx.run_until_parked();
        assert!(self.panel.read_with(cx, |p, _| p.status().is_some() && p.output().is_none_or(|o| o.code.is_some())), "the CLI never answered");
    }
}

fn golden(file: &str) -> String {
    std::fs::read_to_string(common::repo(&format!("tests/fixtures/panel/scenarios/{file}.json"))).unwrap()
}

/// The populated scenario from its goldens, with these answers too.
fn populated(iso: &Isolated, more: &[(&str, String)]) -> Recorder {
    let mut canned = vec![("status --json", golden("populated/status")), ("health --json", golden("populated/health")), ("skills --scope global --json", golden("populated/skills"))];
    canned.extend(more.iter().cloned());
    common::record(iso, &canned)
}

// ---------------------------------------------------------------- Updates

const HAVE: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NEWEST: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

/// The answer of `update --check --json`: canned in every test, since the real one asks a remote.
fn check(install: &str, have: &str, latest: Option<&str>, newer: bool, why: Option<&str>) -> String {
    json!({ "install": install, "have": have, "latest": latest, "newer": newer, "why": why }).to_string()
}

fn updates(key: &str) -> String {
    words::updates(key).unwrap().into()
}

#[gpui_kit::test]
fn check_for_updates_runs_only_on_click(cx: &mut TestAppContext) {
    const CHECK: &str = "update --check --json";
    let iso = common::isolate("ui-update-check");
    let answers = |latest| {
        [(CHECK, check("clone", HAVE, latest, latest.is_some(), Some("git said no"))), ("update --dry-run --json", golden("populated/steps-hashstack-update")), ("update --yes", "Updated.\n".into())]
    };
    let recorder = populated(&iso, &answers(Some(NEWEST)));
    let ui = open(cx);
    ui.settle(cx);
    ui.press(cx, "nav-updates");
    assert_eq!(recorder.args(), ["status --json", "health --json", "skills --scope global --json"], "opening the page asks no remote");
    assert_eq!(ui.label(cx, "update-state"), Some(updates("unchecked")));
    assert_eq!(ui.label(cx, "updates-none"), Some(updates("none")));
    assert_eq!((ui.label(cx, "hashstack-update"), ui.label(cx, "skill-update-all")), (None, None), "nothing to update");

    ui.click(cx, "check-updates");
    assert_eq!(ui.label(cx, "update-state"), Some(updates("asking")));
    ui.click(cx, "check-updates");
    ui.settle(cx);
    assert_eq!(recorder.args()[3..], [CHECK], "one press, one question");
    let newer = format!("{} Installed aaaaaaa, newest bbbbbbb", updates("newer"));
    assert_eq!(ui.label(cx, "update-state"), Some(newer.clone()));
    assert_eq!(ui.label(cx, "check-updates"), None, "its button became Update");

    // Update shows its steps; a no runs nothing and keeps the answer.
    ui.press(cx, "hashstack-update");
    assert!(ui.steps(cx)[0].contains("git pull --ff-only"));
    ui.press(cx, "confirm-cancel");
    assert_eq!(recorder.args()[4..], ["update --dry-run --json"]);
    assert_eq!(ui.label(cx, "update-state"), Some(newer));
    ui.press(cx, "hashstack-update");
    ui.press(cx, "confirm-ok");
    assert!(recorder.args().contains(&"update --yes".into()));
    assert_eq!(ui.label(cx, "update-state"), Some(updates("unchecked")), "what is newest has to be asked again");
    assert_eq!(recorder.args().iter().filter(|a| *a == CHECK).count(), 1);

    // The answer isn't kept when you leave the page.
    ui.press(cx, "check-updates");
    ui.press(cx, "nav-home");
    ui.press(cx, "nav-updates");
    assert_eq!(ui.label(cx, "update-state"), Some(updates("unchecked")));

    // A check that couldn't run says why.
    populated(&iso, &answers(None));
    ui.press(cx, "check-updates");
    assert_eq!(ui.label(cx, "update-state").as_deref(), Some("Couldn't check: git said no"));
    assert!(ui.label(cx, "check-updates").is_some());

    // A package updates the way it was installed: no Update button here.
    populated(&iso, &[(CHECK, check("package", "0.1.0", Some("0.2.0"), true, None))]);
    ui.press(cx, "check-updates");
    assert_eq!(ui.label(cx, "update-state"), Some(format!("{} Installed 0.1.0, newest 0.2.0", updates("newerPackage"))));
    assert_eq!(ui.label(cx, "hashstack-update"), None);
    done(iso);
}

#[gpui_kit::test]
fn update_all_previews_each_skill(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-update-all");
    std::fs::create_dir_all(iso.home.join(".claude")).unwrap();
    let set = Cli::from_env().run(&["stack", "set", "design", "frontend-design-unslop", "--yes"].map(String::from), None);
    assert_eq!(set.code, 0, "{}", set.output);
    // Both recorded at an older commit than the one hashstack tested.
    let record = iso.home.join(".config/hashstack/installed.json");
    let refs = || -> Vec<String> {
        let installed: Value = serde_json::from_str(&std::fs::read_to_string(&record).unwrap()).unwrap();
        installed["skills"].as_object().unwrap().values().map(|s| s["ref"].as_str().unwrap().to_owned()).collect()
    };
    let tested = refs();
    let mut installed: Value = serde_json::from_str(&std::fs::read_to_string(&record).unwrap()).unwrap();
    for s in installed["skills"].as_object_mut().unwrap().values_mut() {
        s["ref"] = "0123456789abcdef0123456789abcdef01234567".into();
    }
    std::fs::write(&record, installed.to_string()).unwrap();
    let recorder = common::record(&iso, &[]);
    let ui = open(cx);
    ui.settle(cx);
    ui.press(cx, "nav-updates");
    assert_eq!(ui.ids(cx, "behind-"), ["frontend-design", "unslop"]);

    // One skill's Update previews that skill alone.
    let id = ui.ids(cx, "update-").into_iter().find(|id| id.len() == 12).unwrap();
    ui.press(cx, &format!("update-{id}"));
    assert_eq!(recorder.args().last().unwrap(), &format!("skill update {id} --dry-run --json"));
    let one = ui.steps(cx);
    ui.press(cx, "confirm-cancel");

    let installs = common::npx_calls(&iso.log);
    ui.press(cx, "skill-update-all");
    assert_eq!(recorder.args().last().unwrap(), "skill update --all --dry-run --json");
    let steps = ui.steps(cx);
    assert!(steps.len() > one.len() && ["frontend-design", "unslop"].iter().all(|name| steps.iter().any(|s| s.contains(name))), "{steps:?}");
    assert_eq!(ui.label(cx, "confirm-ok"), Some(updates("updateAll")));
    assert_eq!((common::npx_calls(&iso.log), refs()[0] == tested[0]), (installs, false), "nothing moves before the yes");
    let before = recorder.args().len();
    ui.press(cx, "confirm-ok");
    assert_eq!(recorder.args()[before], "skill update --all --yes");
    assert_eq!(refs(), tested);
    assert_eq!(ui.label(cx, "updates-none"), Some(updates("none")), "the list is read again");
    done(iso);
}

// ---------------------------------------------------------------- Health check

#[gpui_kit::test]
fn the_health_check_page_lists_checks_and_needs(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-health-page");
    // One missing need matters: health raised it.
    let mut health: Value = serde_json::from_str(&golden("populated/health")).unwrap();
    health["attention"] = json!([{ "kind": "needMissing", "key": "needMissing:astryx:The Astryx CLI", "title": "t", "detail": "d", "severity": "act", "fix": null }]);
    let recorder = populated(&iso, &[("health --json", health.to_string())]);
    let ui = open(cx);
    ui.panel.update(cx, |p, cx| p.go("updates", cx));
    ui.settle(cx);
    assert!(!recorder.args().contains(&"health --json".into()), "Updates shows nothing of it");
    ui.press(cx, "nav-health");
    assert_eq!(recorder.args().last().unwrap(), "health --json", "the page asks for it");

    let health: Health = serde_json::from_value(health).unwrap();
    assert_eq!(ui.ids(cx, "check-").into_iter().filter(|x| x != "health").collect::<Vec<_>>(), health.checks.iter().map(|c| c.label.clone()).collect::<Vec<_>>());
    assert_eq!(ui.ids(cx, "need-"), health.needs.iter().map(|n| format!("{}:{}", n.source, n.label)).collect::<Vec<_>>());
    let bad: Vec<String> = health.checks.iter().filter(|c| !c.ok).map(|c| c.label.clone()).collect();
    let amber: Vec<String> = bad.iter().cloned().chain(["astryx:The Astryx CLI".into()]).collect();
    assert_eq!(ui.ids(cx, "mark-warn-"), amber, "a missing need is amber only when health raised it");
    for c in &health.checks {
        let mark = format!("mark-{}-{}", if c.ok { "ok" } else { "warn" }, c.label);
        assert_eq!(ui.label(cx, &mark).as_deref(), words::health(if c.ok { "ok" } else { "notOk" }));
    }
    assert_eq!(ui.label(cx, "need-astryx:The Astryx CLI").as_deref(), Some("The Astryx CLI, which isn't installed"));
    let old = health.needs.iter().find(|n| n.state == "notFound" && n.found.is_some()).expect("a program too old");
    assert_eq!(ui.label(cx, &format!("need-{}:{}", old.source, old.label)), Some(old.label.clone()), "too old isn't said to be missing");

    // Check again reads the status, then health, and nothing on the page writes.
    let before = recorder.args().len();
    ui.press(cx, "check-health");
    assert_eq!(recorder.args()[before..], ["status --json", "health --json"]);
    ui.press(cx, "health-home");
    assert_eq!(ui.panel.read_with(cx, |p, _| p.route().to_string()), "home");
    done(iso);
}

// ---------------------------------------------------------------- Setup

fn setup(key: &str) -> Option<String> {
    words::setup(key).map(String::from)
}

/// Nothing is set up here but Claude Code, with the real CLI behind the window.
fn first_run(name: &str) -> (Isolated, Recorder) {
    let iso = common::isolate(name);
    std::fs::create_dir_all(iso.home.join(".claude")).unwrap();
    // The machine's own programs aren't part of the test.
    let recorder = common::record(&iso, &[("agents --json", "[]".into())]);
    (iso, recorder)
}

/// What was asked of the CLI other than reads, in order: each preview, then each run.
fn writes(recorder: &Recorder) -> Vec<String> {
    recorder.args().into_iter().filter(|a| a.contains("--dry-run") || a.contains("--yes") || a.starts_with("init")).collect()
}

impl Ui {
    fn route(&self, cx: &mut TestAppContext) -> String {
        self.panel.read_with(cx, |p, _| p.route().to_string())
    }

    fn setup_done(&self, cx: &mut TestAppContext) -> bool {
        self.panel.read_with(cx, |p, _| p.status().unwrap().setup.done)
    }
}

#[gpui_kit::test]
fn setup_categories_send_one_changes_apply(cx: &mut TestAppContext) {
    let (iso, recorder) = first_run("ui-setup-apply");
    let ui = open(cx);
    ui.settle(cx);
    assert_eq!(ui.route(cx), "setup", "a machine that isn't set up starts here");
    assert_eq!(ui.label(cx, "setup-title"), setup("agents"));
    assert_eq!(ui.label(cx, "setup-back"), None, "nothing before the first step");
    ui.press(cx, "setup-next");

    // Rules are written at once, after their own yes; setup stays open after that first write.
    assert_eq!(ui.label(cx, "setup-title"), setup("rules"));
    ui.press(cx, "rules-setup");
    assert!(!ui.steps(cx).is_empty());
    ui.press(cx, "confirm-cancel");
    assert_eq!(writes(&recorder), ["rules setup --backup --dry-run --json"], "a no writes nothing");
    assert!(!iso.home.join(".claude/CLAUDE.md").exists());
    ui.press(cx, "rules-setup");
    ui.press(cx, "confirm-ok");
    assert!(iso.home.join(".claude/CLAUDE.md").exists());
    assert!(ui.setup_done(cx), "the first write counts as set up");
    assert_eq!((ui.route(cx).as_str(), ui.label(cx, "setup-title")), ("setup", setup("rules")), "and setup stays open on its step");
    ui.press(cx, "setup-next");

    // Switches only collect changes.
    let before = recorder.args().len();
    assert_eq!(ui.label(cx, "setup-title"), setup("categories"));
    ui.press(cx, "ask-design");
    ui.press(cx, "ask-coding");
    ui.press(cx, "ask-coding");
    ui.press(cx, "other-design");
    let other = ui.ids(cx, "choice-preset-").remove(1);
    ui.press(cx, &format!("choice-preset-{other}"));
    ui.press(cx, "setup-next");
    assert_eq!(ui.label(cx, "setup-title"), setup("apps"));
    ui.press(cx, "app-switch-android-agent-lab");
    // Looking at another page keeps the step and the changes.
    ui.press(cx, "nav-updates");
    ui.press(cx, "nav-setup");
    assert_eq!(ui.label(cx, "setup-title"), setup("apps"));
    ui.press(cx, "setup-next");
    assert_eq!(ui.label(cx, "setup-title"), setup("ready"));
    assert!(recorder.args()[before..].iter().all(|a| !a.contains("--yes") && !a.contains("--dry-run")), "{:?}", &recorder.args()[before..]);

    // Finish asks about them once and sends them together.
    let seen = recorder.calls().len();
    ui.press(cx, "setup-finish");
    let sent = json!({ "version": 1, "intents": [{ "kind": "choose", "category": "design", "to": { "preset": other } }, { "kind": "connector", "id": "android-agent-lab", "on": true }] });
    let calls = || recorder.calls().into_iter().skip(seen).filter(|c| c.input.is_some()).map(|c| (c.args, c.input.unwrap())).collect::<Vec<_>>();
    assert_eq!(calls(), [("stack apply --changes - --dry-run --json".to_owned(), sent.clone())]);
    ui.press(cx, "confirm-ok");
    assert_eq!(calls()[1..], [("stack apply --changes - --yes".to_owned(), sent)], "one apply");
    assert_eq!(ui.route(cx), "home");
    assert!(ui.panel.read_with(cx, |p, _| p.unsaved.intents().is_empty()));

    // Opened again it starts over, and with nothing left to write Finish just leaves.
    ui.press(cx, "nav-setup");
    assert_eq!(ui.label(cx, "setup-title"), setup("agents"));
    ui.press(cx, "setup-step-4");
    let before = writes(&recorder);
    ui.press(cx, "setup-finish");
    assert_eq!((ui.route(cx), writes(&recorder)), ("home".into(), before));
    done(iso);
}

#[gpui_kit::test]
fn skip_works_at_every_step(cx: &mut TestAppContext) {
    let (iso, recorder) = first_run("ui-setup-skip");
    let ui = open(cx);
    ui.settle(cx);

    // Every step can be passed without doing anything, and gone back to.
    for (i, step) in ["agents", "rules", "categories", "apps"].into_iter().enumerate() {
        assert_eq!(ui.label(cx, "setup-title"), setup(step));
        assert_eq!(ui.label(cx, "setup-skip-step").is_some(), step == "rules", "{step}: only Rules has something to skip");
        ui.press(cx, if step == "rules" { "setup-skip-step" } else { "setup-next" });
        assert_eq!(ui.panel.read_with(cx, |p, _| p.setup_step), i + 1);
    }
    for step in ["apps", "categories", "rules", "agents"] {
        ui.press(cx, "setup-back");
        assert_eq!(ui.label(cx, "setup-title"), setup(step));
    }
    assert_eq!(writes(&recorder), Vec::<String>::new(), "nothing is written by looking");

    // Skip setup is there on each step, and says what it writes.
    for i in 0..5 {
        if i > 0 {
            ui.press(cx, &format!("setup-step-{i}"));
        }
        ui.press(cx, "setup-skip");
        assert_eq!(ui.label(cx, "confirm-ok"), setup("skipAll"), "step {i}");
        assert!(!ui.steps(cx).is_empty());
        assert_eq!(ui.label(cx, "confirm-body"), None, "no changes to keep");
        ui.press(cx, "confirm-cancel");
        assert_eq!((ui.route(cx).as_str(), ui.setup_done(cx)), ("setup", false));
    }
    assert!(writes(&recorder).iter().all(|a| a == "init --done --dry-run --json"));

    // With a change collected, it says the change is kept, and keeps it.
    ui.press(cx, "setup-step-2");
    ui.press(cx, "ask-design");
    ui.press(cx, "setup-skip");
    assert_eq!(ui.label(cx, "confirm-body"), setup("keeps"));
    ui.press(cx, "confirm-ok");
    assert_eq!(writes(&recorder).last().unwrap(), "init --done");
    assert_eq!((ui.route(cx).as_str(), ui.setup_done(cx)), ("home", true));
    assert_eq!(ui.panel.read_with(cx, |p, _| p.unsaved.intents().len()), 1);
    assert!(!iso.home.join(".claude/CLAUDE.md").exists());
    done(iso);
}

#[gpui_kit::test]
fn finish_stops_at_the_first_action_that_fails(cx: &mut TestAppContext) {
    let (iso, recorder) = first_run("ui-setup-fails");
    let ui = open(cx);
    ui.settle(cx);
    let choose = |ui: &Ui, cx: &mut TestAppContext| {
        ui.press(cx, "setup-step-2");
        ui.press(cx, "ask-design");
        ui.press(cx, "setup-step-4");
    };
    choose(&ui, cx);
    ui.press(cx, "setup-finish");
    let steps = ui.steps(cx);
    let alone = |args: &[&str], input: Option<String>| Cli::from_env().preview(&args.iter().map(|a| a.to_string()).collect::<Vec<_>>(), input.as_deref()).unwrap().steps.len();
    let intents = ui.panel.read_with(cx, |p, _| json!({ "version": 1, "intents": p.unsaved.intents() }).to_string());
    assert_eq!(steps.len(), alone(&["stack", "apply", "--changes", "-"], Some(intents)) + alone(&["init", "--done"], None), "one question lists the steps of both: {steps:?}");

    // Another process holds hashstack's lock, so the changes can't be applied.
    let lock = iso.home.join(".config/hashstack/writer.lock");
    std::fs::create_dir_all(lock.parent().unwrap()).unwrap();
    std::fs::write(&lock, json!({ "pid": std::process::id(), "command": "test", "startedAt": "2026-01-01T00:00:00Z" }).to_string()).unwrap();
    let before = recorder.args().len();
    ui.press(cx, "confirm-ok");
    let after = recorder.args()[before..].to_vec();
    assert_eq!(after[0], "stack apply --changes - --yes");
    assert!(!after.contains(&"init --done".into()), "nothing runs after a failure: {after:?}");
    assert_eq!((ui.route(cx).as_str(), ui.setup_done(cx)), ("setup", false));
    assert_eq!(ui.panel.read_with(cx, |p, _| (p.unsaved.intents().len(), p.acting())), (1, false), "the change is kept, and the buttons answer again");

    // Once it can, both run in order, and the buttons are free before the reread.
    std::fs::remove_file(&lock).unwrap();
    let before = recorder.args().len();
    ui.press(cx, "setup-finish");
    ui.press(cx, "confirm-ok");
    let after = recorder.args()[before..].to_vec();
    assert_eq!(after[..5], ["stack apply --changes - --dry-run --json", "init --done --dry-run --json", "stack apply --changes - --yes", "init --done", "status --json"], "{after:?}");
    assert_eq!((ui.route(cx).as_str(), ui.setup_done(cx)), ("home", true));
    done(iso);
}

#[gpui_kit::test]
fn a_new_step_starts_at_its_title(cx: &mut TestAppContext) {
    let (iso, _) = first_run("ui-setup-title");
    let ui = open_at(cx, 500.);
    ui.settle(cx);
    let title = |cx: &mut TestAppContext| {
        cx.update_window(ui.window, |_, w, cx| {
            w.render_frame(cx);
            w.render_frame(cx);
            let title = w.find("setup-title");
            (f32::from(title.bounds().top()), title.focused() == Some(true))
        })
        .unwrap()
    };
    ui.panel.update(cx, |p, cx| {
        p.setup_step = 2;
        cx.notify();
    });
    cx.update_window(ui.window, |_, w, cx| {
        w.render_frame(cx);
        w.scroll("setup-step-0", ScrollDelta::Pixels(point(px(0.), px(-9000.))), cx);
    })
    .unwrap();
    assert!(title(cx).0 < 0., "scrolled past the title");
    ui.press(cx, "setup-back");
    assert_eq!(ui.label(cx, "setup-title"), setup("rules"));
    let (top, focused) = title(cx);
    assert!((56. ..400.).contains(&top), "back in view: {top}");
    assert!(focused, "the keyboard goes there too");
    done(iso);
}
