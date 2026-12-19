//! All skills, end to end: the real window over the goldens the CLI wrote,
//! and the real CLI for whatever they don't answer. Every call is recorded.
mod common;
#[path = "common/window.rs"]
mod window;

use common::{Isolated, Recorder};
use gpui_kit::TestAppContext;
use hashstack_desktop::model::ListedRow;
use hashstack_desktop::words;
use serde_json::{Value, json};
use window::{Ui, open};

const STATUS: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/status.json");
const HEALTH: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/health.json");
const SKILLS: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/skills.json");
const RESTORE: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/steps-skill-restore.json");

const ALL: &str = "skills --sort tokens --json";
const OWN: &str = "eb84c511a842";
const GAMMA: &str = "e32da7a87cf6";
const BACKUP: &str = "2026-01-01T00-00-00-000Z-35de1bb4a963";

/// The golden's rows with these ids, as the CLI would print them.
fn rows(ids: &[&str]) -> String {
    let all: Vec<Value> = serde_json::from_str(SKILLS).unwrap();
    let found: Vec<&Value> = ids.iter().map(|id| all.iter().find(|r| r["id"] == *id).unwrap()).collect();
    json!(found).to_string()
}

/// All skills, open and answered, over these answers.
fn skills(iso: &Isolated, cx: &mut TestAppContext, more: &[(&str, String)]) -> (Ui, Recorder) {
    let mut canned = vec![("status --json", STATUS.to_owned()), ("health --json", HEALTH.into()), (ALL, SKILLS.into())];
    canned.extend(more.iter().cloned());
    let recorder = common::record(iso, &canned);
    let ui = open(cx);
    cx.run_until_parked();
    ui.click(cx, "nav-skills");
    cx.run_until_parked();
    (ui, recorder)
}

fn done(iso: Isolated) {
    std::fs::remove_dir_all(iso.home.parent().unwrap()).ok();
}

#[gpui_kit::test]
fn search_calls_skills_search(cx: &mut TestAppContext) {
    let iso = common::isolate("skills-search");
    // What the CLI answers is shown, whether or not a name matches what was typed.
    let (ui, recorder) = skills(&iso, cx, &[("skills --search release --sort tokens --json", rows(&[OWN, GAMMA])), ("skills --search releasex --sort tokens --json", "[]".into())]);
    assert_eq!(recorder.args(), ["status --json", "health --json", ALL]);
    let all: Vec<ListedRow> = serde_json::from_str(SKILLS).unwrap();
    assert_eq!(ui.ids(cx, "row-"), all.iter().map(|r| r.id.clone()).collect::<Vec<_>>(), "the CLI's order");
    assert_eq!(ui.label(cx, "skills-count"), Some(format!("{} skills", all.len())));

    ui.type_into(cx, "skills-search", "rel");
    ui.wait(cx, 200);
    ui.type_into(cx, "skills-search", "ease");
    ui.wait(cx, 200);
    assert_eq!(recorder.args().len(), 3, "nothing is asked while typing goes on");
    assert_eq!(ui.label(cx, "skills-count").as_deref(), words::home("checking"));
    assert_eq!(ui.ids(cx, "row-").len(), all.len(), "the old rows can still be read");
    ui.click(cx, &format!("toggle-{OWN}"));
    assert_eq!(ui.unsaved(cx), json!([]), "but not switched");
    ui.wait(cx, 50);
    assert_eq!(recorder.args()[3..], ["skills --search release --sort tokens --json"], "asked once");
    assert_eq!(ui.ids(cx, "row-"), [OWN, GAMMA]);
    assert_eq!(ui.label(cx, "skills-count").as_deref(), Some("2 skills"));
    ui.click(cx, &format!("toggle-{OWN}"));
    assert_eq!(ui.unsaved(cx).as_array().unwrap().len(), 1, "and now it can be");

    ui.type_into(cx, "skills-search", "x");
    ui.wait(cx, 250);
    assert_eq!(ui.label(cx, "skills-none").as_deref(), words::skills("none"));
    done(iso);
}

#[gpui_kit::test]
fn filters_and_sort_call_skills_with_the_flags(cx: &mut TestAppContext) {
    let iso = common::isolate("skills-filters");
    let (ui, recorder) = skills(
        &iso,
        cx,
        &[
            ("skills --state disabled --sort tokens --json", rows(&["29c104deca02"])),
            ("skills --state disabled --scope global --sort tokens --json", rows(&["29c104deca02"])),
            ("skills --state disabled --scope global --sort name --json", rows(&["29c104deca02"])),
        ],
    );
    ui.choose(cx, "skills-state", 2);
    cx.run_until_parked();
    assert_eq!(ui.ids(cx, "row-"), ["29c104deca02"]);
    ui.choose(cx, "skills-scope", 1);
    cx.run_until_parked();
    ui.choose(cx, "skills-sort", 1);
    cx.run_until_parked();
    // The golden's project folder isn't in this HOME: the CLI says so, and the page shows it.
    ui.choose(cx, "skills-scope", 1);
    cx.run_until_parked();
    assert_eq!(
        recorder.args()[3..],
        [
            "skills --state disabled --sort tokens --json",
            "skills --state disabled --scope global --sort tokens --json",
            "skills --state disabled --scope global --sort name --json",
            "skills --state disabled --scope ~/work/demo --sort name --json",
        ]
    );
    let error = ui.label(cx, "skills-error").expect("why it couldn't be listed");
    assert!(error.starts_with(words::skills("failed").unwrap()) && error.contains("~/work/demo"), "{error}");
    assert_eq!(ui.ids(cx, "row-"), [String::new(); 0]);
    done(iso);
}

/// The two answers may come in any order: each run takes another.
#[gpui_kit::test(iterations = 6)]
fn a_late_answer_never_replaces_a_newer_one(cx: &mut TestAppContext) {
    let iso = common::isolate("skills-late");
    let (ui, recorder) = skills(
        &iso,
        cx,
        &[("skills --state enabled --sort tokens --json", rows(&[OWN])), ("skills --state disabled --sort tokens --json", rows(&["29c104deca02"]))],
    );
    ui.choose(cx, "skills-state", 1);
    ui.choose(cx, "skills-state", 1);
    cx.run_until_parked();
    assert_eq!(recorder.args().len(), 5, "{:?}", recorder.args());
    assert_eq!(ui.ids(cx, "row-"), ["29c104deca02"]);
    assert_eq!(ui.label(cx, "skills-count").as_deref(), Some("1 skill"));
    done(iso);
}

#[gpui_kit::test]
fn a_switch_on_your_own_skill_adds_a_disk_intent(cx: &mut TestAppContext) {
    let iso = common::isolate("skills-switch");
    let (ui, recorder) = skills(&iso, cx, &[]);
    let toggle = format!("toggle-{OWN}");
    assert!(ui.on(cx, &toggle));
    ui.click(cx, &toggle);
    assert_eq!(ui.unsaved(cx), json!([{ "kind": "disk", "id": OWN, "on": false }]));
    assert!(!ui.on(cx, &toggle));
    assert_eq!(ui.label(cx, &format!("added-{OWN}")).as_deref(), words::details("added"));
    assert_eq!(ui.label(cx, &format!("status-{OWN}")).as_deref(), Some("Enabled"), "the status stays what is on disk");
    ui.click(cx, &toggle);
    assert_eq!(ui.unsaved(cx), json!([]), "switched back it leaves nothing");
    assert_eq!(ui.label(cx, &format!("added-{OWN}")), None);

    // A category's switch shows here too.
    assert!(ui.on(cx, "toggle-69f98f967ec2"));
    ui.click(cx, "switch-design");
    assert!(!ui.on(cx, "toggle-69f98f967ec2"));

    // One the CLI can't switch is locked, with its reason.
    let before = ui.unsaved(cx);
    ui.click(cx, &format!("toggle-{GAMMA}"));
    assert_eq!(ui.unsaved(cx), before);
    let all: Vec<ListedRow> = serde_json::from_str(SKILLS).unwrap();
    let refused = all.into_iter().find(|r| r.id == GAMMA).unwrap().disable_refused;
    assert!(refused.is_some());
    assert_eq!(ui.label(cx, &format!("locked-{GAMMA}")), refused);
    assert_eq!(ui.label(cx, "status-29c104deca02").as_deref(), Some("Disabled by hand · Installed twice"));
    assert_eq!(ui.label(cx, "where-29c104deca02").as_deref(), Some("~/.agents/skills/release-notes"), "two copies are told apart");
    assert_eq!(recorder.args().len(), 3, "a switch runs nothing");

    // Its name opens its details over the page.
    ui.click(cx, &format!("skill-{OWN}"));
    ui.panel.read_with(cx, |p, _| assert_eq!((p.route().as_ref(), p.skill().map(|s| s.as_ref())), ("skills", Some(OWN))));
    done(iso);
}

#[gpui_kit::test]
fn restore_previews_before_it_runs(cx: &mut TestAppContext) {
    let iso = common::isolate("skills-restore");
    let (dry, run) = (format!("restore {BACKUP} --dry-run --json"), format!("restore {BACKUP} --yes"));
    let mut status: Value = serde_json::from_str(STATUS).unwrap();
    let mut gone = status["removed"][0].clone();
    let missing = BACKUP.replace("01-01", "01-02");
    gone["id"] = missing.as_str().into();
    status["removed"].as_array_mut().unwrap().push(gone);
    let (ui, recorder) = skills(&iso, cx, &[("status --json", status.to_string()), (&dry, RESTORE.into()), (&run, "restored\n".into())]);
    assert_eq!(ui.ids(cx, "removed-2026"), [BACKUP, &missing].map(|id| id.strip_prefix("2026").unwrap().to_owned()));
    let restore = format!("restore-{BACKUP}");
    ui.click(cx, &restore);
    cx.run_until_parked();
    assert_eq!(recorder.args()[3..], [dry.clone()], "Restore only previews");
    assert_eq!(ui.label(cx, "confirm-ok").as_deref(), words::skills("restore"));
    ui.click(cx, "confirm-cancel");
    cx.run_until_parked();
    assert_eq!(recorder.args().len(), 4);
    ui.click(cx, &restore);
    cx.run_until_parked();
    ui.click(cx, "confirm-ok");
    cx.run_until_parked();
    assert_eq!(recorder.args()[4..], [dry, run, "status --json".into(), ALL.into()], "then the rows are read again");

    // A backup the CLI doesn't know: it says why, over the list.
    ui.click(cx, &format!("restore-{missing}"));
    cx.run_until_parked();
    assert_eq!(ui.label(cx, "confirm-ok"), None);
    assert!(ui.label(cx, "restore-refused").is_some_and(|why| !why.is_empty()));
    done(iso);
}

#[gpui_kit::test]
fn a_long_list_draws_only_what_is_in_sight(cx: &mut TestAppContext) {
    let iso = common::isolate("skills-long");
    let own: Vec<Value> = serde_json::from_str(&rows(&[OWN])).unwrap();
    let many: Vec<Value> = (0..400)
        .map(|i| {
            let mut row = own[0].clone();
            row["id"] = format!("{i:012x}").into();
            row
        })
        .collect();
    let (ui, _) = skills(&iso, cx, &[(ALL, json!(many).to_string())]);
    assert_eq!(ui.label(cx, "skills-count").as_deref(), Some("400 skills"));
    let drawn = ui.ids(cx, "row-");
    assert!((20..100).contains(&drawn.len()), "{} rows drawn", drawn.len());
    assert_eq!(drawn[0], "000000000000");
    assert_eq!(ui.label(cx, "removed-jump").as_deref(), Some("Removed skills (1)"));
    ui.click(cx, "removed-jump");
    assert!(ui.label(cx, &format!("restore-{BACKUP}")).is_some(), "the removed skills are in sight");
    assert_eq!(ui.ids(cx, "row-").last().map(String::as_str), Some("00000000018f"));
    done(iso);
}
