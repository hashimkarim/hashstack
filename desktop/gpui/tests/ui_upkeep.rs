//! The rail's Upkeep pages (Updates, Health check, Setup), end to end like
//! tests/ui.rs: a real Shell over the CLI under a throwaway HOME, every CLI
//! call recorded.
mod common;
use common::{Isolated, Recorder};
use gpui_kit::test::{TestQueryExt as _, TestWindowExt as _};
use gpui_kit::{AnyWindowHandle, AppContext as _, Bounds, Entity, Point, SharedString, TestAppContext, WindowBounds, WindowOptions, px, size};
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
    cx.update(|cx| {
        gpui_kit::init(cx);
        theme::init(cx);
        let panel = cx.new(|cx| Panel::new(Cli::from_env(), cx));
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds { origin: Point::default(), size: size(px(1400.), px(2400.)) })),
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

fn done(iso: Isolated) {
    std::fs::remove_dir_all(iso.home.parent().unwrap()).ok();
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
