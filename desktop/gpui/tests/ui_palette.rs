//! The search palette, end to end: the real window over the goldens the CLI
//! wrote. Every call is recorded.
mod common;

use std::time::Duration;

use common::window::{Ui, open, open_at};
use common::{Isolated, Recorder, done};
use gpui_kit::TestAppContext;
use gpui_kit::test::TestQueryExt as _;
use hashstack_desktop::words;
use serde_json::{Value, json};

const STATUS: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/status.json");
const HEALTH: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/health.json");
const SKILLS: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/skills.json");
const BACKUP: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/steps-backup.json");

const FRONTEND: &str = "69f98f967ec2";
const OWN: &str = "eb84c511a842";
const DISABLED: &str = "29c104deca02";
/// Ctrl K, or Cmd K on macOS.
const KEY: &str = "secondary-k";

/// The golden's rows with these ids, as the CLI would print them.
fn rows(ids: &[&str]) -> String {
    let all: Vec<Value> = serde_json::from_str(SKILLS).unwrap();
    let found: Vec<&Value> = ids.iter().map(|id| all.iter().find(|r| r["id"] == *id).unwrap()).collect();
    json!(found).to_string()
}

fn recorded(iso: &Isolated, more: &[(&str, String)]) -> Recorder {
    let mut canned = vec![("status --json", STATUS.to_owned()), ("health --json", HEALTH.into())];
    canned.extend(more.iter().cloned());
    common::record(iso, &canned)
}

/// Home, read, over these answers.
fn home(iso: &Isolated, cx: &mut TestAppContext, more: &[(&str, String)]) -> (Ui, Recorder) {
    let recorder = recorded(iso, more);
    let ui = open(cx);
    ui.settle(cx);
    (ui, recorder)
}

fn shown(ui: &Ui, cx: &mut TestAppContext) -> bool {
    ui.label(cx, "palette").is_some()
}

/// The highlighted line.
fn at(ui: &Ui, cx: &mut TestAppContext) -> String {
    let lines = ui.with(cx, |w, _| w.elements().iter().filter(|e| e.selected() == Some(true)).filter_map(|e| Some(e.path().last()?.to_string().strip_prefix("found-")?.to_owned())).collect::<Vec<_>>());
    assert_eq!(lines.len(), 1, "{lines:?}");
    lines.into_iter().next().unwrap()
}

#[gpui_kit::test]
fn ctrl_k_opens_the_palette(cx: &mut TestAppContext) {
    let iso = common::isolate("palette-opens");
    let (ui, recorder) = home(&iso, cx, &[]);
    let read = recorder.args();
    ui.key(cx, KEY);
    assert!(shown(&ui, cx));

    // Every page as the rail lists them, the categories, the actions; no skill before something is typed.
    let lines = ui.labels(cx, "found-");
    let pages = ["home", "agents", "skills", "plugins", "connectors", "profiles", "deploy", "updates", "health", "setup"];
    let categories = [("design", "Design"), ("coding", "Coding workflow"), ("hardware", "Hardware / PCB"), ("academic", "Academic / thesis"), ("documents", "Documents"), ("scraping", "Web scraping & data"), ("release", "Release & deploy")];
    let expected: Vec<(String, String)> = (pages.iter().map(|p| (format!("page-{p}"), words::page(p).unwrap().to_owned())))
        .chain(categories.iter().map(|(id, title)| (format!("cat-{id}"), title.to_string())))
        .chain([("action-rules-refresh".to_owned(), words::agents("refresh").unwrap().to_owned()), ("action-backup".to_owned(), words::profiles("backUp").unwrap().to_owned())])
        .collect();
    assert_eq!(lines, expected);

    // The arrows go around, and Enter opens.
    assert_eq!(at(&ui, cx), "page-home");
    ui.key(cx, "up");
    assert_eq!(at(&ui, cx), "action-backup");
    ui.key(cx, "down");
    ui.key(cx, "down");
    assert_eq!(at(&ui, cx), "page-agents");
    ui.key(cx, "up");
    ui.input(cx, "deploy t");
    assert_eq!(at(&ui, cx), "page-deploy", "typing starts at the first line again");
    ui.key(cx, "enter");
    assert_eq!(ui.route(cx), "deploy");
    assert!(!shown(&ui, cx));

    // The box in the top bar opens it too, with nothing typed. The key closes it, as Escape does with a search in it.
    ui.press(cx, "search");
    assert_eq!(ui.labels(cx, "found-").len(), expected.len());
    ui.key(cx, KEY);
    assert!(!shown(&ui, cx));
    ui.key(cx, KEY);
    ui.input(cx, "x");
    ui.key(cx, "escape");
    assert!(!shown(&ui, cx));
    assert_eq!(recorder.args(), read, "none of it ran anything");
    done(iso);
}

#[gpui_kit::test]
fn search_runs_skills_search(cx: &mut TestAppContext) {
    let iso = common::isolate("palette-search");
    let show = format!("skills show {FRONTEND} --json");
    // What the CLI answers is shown, whether or not a name matches what was typed.
    let answers = [
        ("skills --search Design --sort name --json", rows(&[FRONTEND, OWN, DISABLED])),
        ("skills --search frontend- --sort name --json", rows(&[FRONTEND])),
        ("skills --search zzz --sort name --json", "[]".into()),
        ("skills --search broken --sort name --json", "not JSON".into()),
        (show.as_str(), include_str!("../../../tests/fixtures/panel/scenarios/populated/show-installed.json").into()),
    ];
    let (ui, recorder) = home(&iso, cx, &answers);
    let read = recorder.args().len();
    ui.key(cx, KEY);
    ui.input(cx, " Des");
    ui.wait(cx, 200);
    ui.input(cx, "ign");
    ui.wait(cx, 200);
    assert_eq!(recorder.args().len(), read, "nothing is asked while typing goes on");
    assert_eq!(ui.label(cx, "palette-searching").as_deref(), words::palette("searching"));
    // Design by its title, Academic by its description; the skills that are only offered are known already.
    let before = ui.ids(cx, "found-");
    assert_eq!(before[..3], ["cat-design", "cat-academic", "open-design:design-brief"]);
    for _ in 0..2 {
        ui.key(cx, "down");
    }
    ui.wait(cx, 50);
    assert_eq!(recorder.args()[read..], ["skills --search Design --sort name --json"]);
    assert_eq!(ui.label(cx, "palette-searching"), None);
    let lines = ui.ids(cx, "found-");
    assert_eq!(lines[..6], ["cat-design", "cat-academic", FRONTEND, OWN, DISABLED, "open-design:design-brief"]);
    assert_eq!(lines.len(), before.len() + 3);
    assert_eq!(at(&ui, cx), "open-design:design-brief", "the highlight stays on its line");
    let mut said = |what: &str, id: &str| ui.label(cx, &format!("{what}-{id}"));
    let said = [("cat-design", said("note", "cat-design"), said("text", "cat-design")), ("cat-academic", said("note", "cat-academic"), said("text", "cat-academic"))]
        .into_iter()
        .chain([FRONTEND, DISABLED, "open-design:design-brief"].map(|id| (id, said("note", id), said("text", id))))
        .collect::<Vec<_>>();
    let some = |s: &str| Some(s.to_owned());
    assert_eq!(
        said,
        [
            ("cat-design", some("frontend-design + unslop"), None),
            ("cat-academic", some("Off"), some("Thesis writing, literature review, research design, citations, LaTeX and presentations.")),
            (FRONTEND, some("Design"), some("Synthetic stand-in for a design-judgment skill, for tests.")),
            (DISABLED, some("Disabled by hand"), some("~/.agents/skills/release-notes")), // one of two copies: where it is
            ("open-design:design-brief", words::card("notInstalled").map(String::from), None),
        ]
    );

    // A skill that isn't installed opens on its category's page.
    ui.click(cx, "found-open-design:design-brief");
    let opened = |ui: &Ui, cx: &mut TestAppContext| (ui.route(cx), ui.panel.read_with(cx, |p, _| p.skill().map(|s| s.to_string())));
    assert_eq!(opened(&ui, cx), ("cat-design".into(), Some("open-design:design-brief".into())));
    assert!(!shown(&ui, cx));
    ui.settle(cx);
    ui.press(cx, "skill-close");

    // One on disk opens on All skills. With no page or category before it, it is highlighted once it is found.
    ui.key(cx, KEY);
    ui.input(cx, "frontend-");
    ui.wait(cx, 250);
    assert_eq!(at(&ui, cx), FRONTEND);
    ui.key(cx, "enter");
    assert_eq!(opened(&ui, cx), ("skills".into(), Some(FRONTEND.into())));
    ui.press(cx, "skill-close");

    ui.key(cx, KEY);
    ui.input(cx, "zzz");
    assert_eq!(ui.label(cx, "palette-none"), None, "not before the CLI answered");
    ui.wait(cx, 250);
    assert_eq!(ui.label(cx, "palette-none").as_deref(), words::palette("none"));
    ui.key(cx, KEY);
    ui.key(cx, KEY);
    ui.input(cx, "broken");
    ui.wait(cx, 250);
    assert!(ui.label(cx, "palette-error").unwrap().starts_with(words::skills("failed").unwrap()));
    assert_eq!(ui.label(cx, "palette-none"), None);
    done(iso);
}

/// That `Read` drops an overtaken answer is ui_skills.rs' test of the same name; here typing goes on while the CLI answers.
#[gpui_kit::test]
fn a_late_answer_never_replaces_a_newer_one(cx: &mut TestAppContext) {
    let iso = common::isolate("palette-late");
    let (ui, recorder) = home(&iso, cx, &[("skills --search re --sort name --json", rows(&[FRONTEND])), ("skills --search review --sort name --json", rows(&[OWN]))]);
    let read = recorder.args().len();
    ui.key(cx, KEY);
    ui.input(cx, "re");
    let scheduler = cx.dispatcher.scheduler().clone();
    scheduler.clock().advance(Duration::from_millis(250));
    // Until the CLI has answered; the palette hasn't heard yet.
    while recorder.args().len() == read {
        assert!(scheduler.tick(), "nothing was asked");
    }
    ui.input(cx, "view");
    assert_eq!(recorder.args()[read..], ["skills --search re --sort name --json"]);
    assert!(!ui.ids(cx, "found-").contains(&FRONTEND.to_owned()), "the answer is about what was typed before");
    assert_eq!(ui.label(cx, "palette-searching").as_deref(), words::palette("searching"));
    ui.wait(cx, 250);
    assert_eq!(recorder.args()[read + 1..], ["skills --search review --sort name --json"]);
    let lines = ui.ids(cx, "found-");
    assert!(lines.contains(&OWN.to_owned()) && !lines.contains(&FRONTEND.to_owned()), "{lines:?}");
    assert_eq!(ui.label(cx, "palette-searching"), None);
    done(iso);
}

#[gpui_kit::test]
fn an_action_opens_confirm_steps_first(cx: &mut TestAppContext) {
    let iso = common::isolate("palette-action");
    let (ui, recorder) = home(&iso, cx, &[("backup --dry-run --json", BACKUP.into()), ("rules refresh --dry-run --json", "not JSON".into())]);
    let read = recorder.args().len();
    ui.key(cx, KEY);
    ui.input(cx, "back up");
    assert_eq!(ui.ids(cx, "found-"), ["action-backup"]);
    ui.key(cx, "enter");
    assert!(!shown(&ui, cx));
    let steps: Value = serde_json::from_str(BACKUP).unwrap();
    assert_eq!(ui.steps(cx).len(), steps["steps"].as_array().unwrap().len());
    assert_eq!(recorder.args()[read..], ["backup --dry-run --json"], "nothing ran before the yes");

    // The key leaves the confirm alone.
    ui.key(cx, KEY);
    assert!(!shown(&ui, cx));
    ui.press(cx, "confirm-cancel");
    assert_eq!(recorder.args().len(), read + 1);

    // One whose steps can't be read says why, above the page, until the palette is opened again.
    ui.key(cx, KEY);
    ui.input(cx, "refresh");
    ui.key(cx, "enter");
    assert_eq!(recorder.args()[read + 1..], ["rules refresh --dry-run --json"]);
    assert!(ui.label(cx, "palette-refused").is_some());
    ui.key(cx, KEY);
    assert_eq!(ui.label(cx, "palette-refused"), None);
    done(iso);
}

#[gpui_kit::test]
fn the_key_waits_for_an_open_dialog(cx: &mut TestAppContext) {
    let iso = common::isolate("palette-waits");
    let (ui, _) = home(&iso, cx, &[]);
    ui.panel.update(cx, |p, cx| p.open_details(FRONTEND, cx));
    ui.settle(cx);
    ui.key(cx, KEY);
    assert!(!shown(&ui, cx));
    assert!(ui.label(cx, "skill-close").is_some());
    ui.press(cx, "skill-close");

    ui.press(cx, "switch-academic");
    ui.press(cx, "unsaved");
    assert!(ui.panel.read_with(cx, |p, _| p.drawer()));
    ui.key(cx, KEY);
    assert!(!shown(&ui, cx), "nor over the unsaved changes");
    done(iso);
}

#[gpui_kit::test]
fn the_highlight_stays_in_sight(cx: &mut TestAppContext) {
    let iso = common::isolate("palette-scroll");
    recorded(&iso, &[]);
    let ui = open_at(cx, 600.);
    ui.settle(cx);
    ui.key(cx, KEY);
    ui.key(cx, "up");
    assert_eq!(at(&ui, cx), "action-backup");
    ui.key(cx, "down");
    // `click` refuses what isn't in sight.
    ui.click(cx, "found-page-agents");
    assert_eq!(ui.route(cx), "agents");
    ui.key(cx, KEY);
    ui.key(cx, "up");
    ui.press(cx, "found-action-backup");
    assert!(!ui.steps(cx).is_empty());
    done(iso);
}
