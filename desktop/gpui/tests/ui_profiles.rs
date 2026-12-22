//! Profiles and backups, project folders and Try, end to end over the real
//! CLI in a throwaway HOME.
mod common;
use common::window::{Ui, open_page};
use common::{Isolated, done, isolate, record};
use gpui_kit::TestAppContext;
use hashstack_desktop::cli::Cli;
use hashstack_desktop::model::{BackupListed, FolderListed, ProfileShown};
use hashstack_desktop::words;
use serde_json::Value;

fn run(args: &[&str]) {
    let ran = Cli::from_env().run(&args.iter().map(|a| a.to_string()).collect::<Vec<_>>(), None, |_| {});
    assert_eq!(ran.code, 0, "{args:?}: {}", ran.output);
}

/// A computer with Academic on, saved as `work` (in use) and as `spare`, and one project folder.
fn set_up(name: &str) -> (Isolated, String) {
    let iso = isolate(name);
    let project = iso.home.join("work/demo");
    std::fs::create_dir_all(&project).unwrap();
    // Claude, Codex and Gemini set up here, so the rule files saved do not depend on what this machine has installed.
    for agent in [".claude", ".codex", ".gemini"] {
        std::fs::create_dir_all(iso.home.join(agent)).unwrap();
    }
    let project = project.canonicalize().unwrap().to_str().unwrap().to_owned();
    run(&["rules", "refresh", "--yes"]);
    run(&["stack", "set", "academic", "thesis-skills", "--yes"]);
    run(&["connector", "on", "android-agent-lab", "--yes"]);
    run(&["projects", "add", &project, "--yes"]);
    run(&["profile", "save", "work"]);
    run(&["profile", "new", "spare"]);
    (iso, project)
}

fn ids(ui: &Ui, cx: &mut TestAppContext, prefix: &str) -> Vec<String> {
    ui.labels(cx, prefix).into_iter().map(|(id, _)| id).collect()
}

#[gpui_kit::test]
fn profile_use_previews_before_it_runs(cx: &mut TestAppContext) {
    let (iso, _) = set_up("ui-profiles-use");
    let recorder = record(&iso, &[]);
    let ui = open_page(cx, "profiles");
    let in_use = words::profiles("inUse").unwrap();
    assert_eq!(ui.label(cx, "profile-work"), Some(format!("work {in_use}")));
    assert_eq!(ids(&ui, cx, "profile-use-"), ["spare", "minimal"], "the one in use has no Use");
    assert_eq!(ids(&ui, cx, "profile-remove-"), ["spare"], "an example isn't yours to remove");

    let before = recorder.args().len();
    ui.press(cx, "profile-use-spare");
    assert!(!ui.steps(cx).is_empty());
    assert_eq!(ui.label(cx, "confirm-body").as_deref(), words::profiles("useNote"));
    assert_eq!(ui.label(cx, "confirm-ok").as_deref(), Some("Use spare"));
    assert_eq!(recorder.args()[before..], ["profile use spare --dry-run --json"]);
    ui.confirm(cx);
    assert_eq!(recorder.args()[before + 1], "profile use spare --yes");
    assert_eq!(ui.label(cx, "profile-spare"), Some(format!("spare {in_use}")));
    assert_eq!(ids(&ui, cx, "profile-use-"), ["work", "minimal"]);

    // Unsaved changes hold back what would replace or leave them out; nothing is asked of the CLI.
    ui.press(cx, "switch-academic");
    assert_eq!(ui.label(cx, "profiles-unsaved").as_deref(), words::profiles("unsaved"));
    let before = recorder.args().len();
    for held in ["profile-use-work", "profile-save-open", "project-remove-0"] {
        ui.press(cx, held);
    }
    assert_eq!(recorder.args().len(), before);
    assert_eq!(ui.label(cx, "profile-name"), None, "the save form stays closed");
    ui.press(cx, "profile-remove-work");
    assert_eq!(recorder.args()[before..], ["profile remove work --dry-run --json"]);
    assert_eq!(ui.label(cx, "confirm-body").as_deref(), words::profiles("removeNote"));
    ui.confirm(cx);
    assert!(recorder.args().contains(&"profile remove work".to_string()));
    assert_eq!(ui.label(cx, "profile-work"), None);
    assert_eq!(ui.label(cx, "unsaved-count").as_deref(), Some("1"), "the unsaved change stays");
    done(iso);
}

#[gpui_kit::test]
fn profile_show_lists_what_it_holds(cx: &mut TestAppContext) {
    let (iso, _) = set_up("ui-profiles-show");
    let recorder = record(&iso, &[]);
    let ui = open_page(cx, "profiles");
    assert_eq!(ui.label(cx, "profile-sum-work").as_deref(), Some("Academic / thesis"));
    assert_eq!(ui.label(cx, "profile-sum-minimal").as_deref(), words::profiles("everythingOff"));
    assert_eq!(ui.label(cx, "holds-work-apps"), None, "closed until it is opened");
    ui.press(cx, "profile-holds-work");
    let held: Vec<(String, String)> = ui.labels(cx, "holds-work-");
    let held: Vec<(&str, &str)> = held.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
    let none = words::profiles("nothing").unwrap();
    assert_eq!(held, [("categories", "Academic / thesis: thesis-skills"), ("apps", "Android Agent Lab"), ("disabled", none), ("plugins", none), ("ruleFiles", "~/.claude/CLAUDE.md\n~/.codex/AGENTS.md\n~/.gemini/GEMINI.md")]);
    for name in ["work", "spare", "minimal"] {
        assert_eq!(recorder.args().iter().filter(|a| **a == format!("profile show {name} --json")).count(), 1, "{name}");
    }

    // The models keep every field the CLI sends.
    let cli = Cli::from_env();
    for name in ["work", "minimal"] {
        let args = ["profile", "show", name, "--json"].map(String::from);
        let raw: Value = cli.json(&args, None).unwrap();
        assert_eq!(serde_json::to_value(serde_json::from_value::<ProfileShown>(raw.clone()).unwrap()).unwrap(), raw);
    }
    let raw: Value = cli.json(&["backup", "list", "--json"].map(String::from), None).unwrap();
    assert!(!raw.as_array().unwrap().is_empty());
    assert_eq!(serde_json::to_value(serde_json::from_value::<Vec<BackupListed>>(raw.clone()).unwrap()).unwrap(), raw);
    done(iso);
}

#[gpui_kit::test]
fn the_setup_is_saved_under_a_name(cx: &mut TestAppContext) {
    let (iso, _) = set_up("ui-profiles-save");
    let recorder = record(&iso, &[]);
    let ui = open_page(cx, "profiles");
    ui.press(cx, "profile-save-open");
    let before = recorder.args().len();
    // The name has the focus; one the CLI would refuse isn't sent.
    ui.input(cx, "Not A Name");
    ui.key(cx, "enter");
    ui.press(cx, "form-ok");
    assert_eq!(recorder.args().len(), before);
    ui.key(cx, "ctrl-a");
    ui.input(cx, "copy");
    ui.key(cx, "enter");
    assert_eq!(recorder.args()[before..], ["profile save copy --dry-run --json"]);
    ui.press(cx, "confirm-cancel");
    assert!(ui.label(cx, "form-ok").is_some(), "cancelling the steps leaves the form");
    ui.press(cx, "profile-active");
    ui.press(cx, "form-ok");
    ui.confirm(cx);
    assert!(recorder.args().contains(&"profile new copy".to_string()), "{:?}", recorder.args());
    assert_eq!(ui.label(cx, "form-ok"), None, "a yes closes the form");
    assert_eq!(ui.label(cx, "profile-copy").as_deref(), Some("copy"), "kept, not in use");

    // Used from now on, as the form starts.
    ui.press(cx, "profile-save-open");
    ui.input(cx, "mine");
    ui.press(cx, "form-ok");
    ui.confirm(cx);
    assert!(recorder.args().contains(&"profile save mine".to_string()));
    assert_eq!(ui.label(cx, "profile-mine"), Some(format!("mine {}", words::profiles("inUse").unwrap())));
    done(iso);
}

#[gpui_kit::test]
fn restore_shows_the_excluded_line(cx: &mut TestAppContext) {
    let (iso, _) = set_up("ui-profiles-restore");
    let (settings, rules) = (iso.home.join(".claude/settings.json"), iso.home.join(".claude/CLAUDE.md"));
    std::fs::write(&settings, "{\"model\":\"old\"}\n").unwrap();
    let recorder = record(&iso, &[]);
    let ui = open_page(cx, "profiles");
    ui.press(cx, "backup");
    ui.confirm(cx);
    let newest = ids(&ui, cx, "restore-").remove(0);
    let saved = std::fs::read_to_string(&rules).unwrap();
    std::fs::write(&settings, "{\"model\":\"new\"}\n").unwrap();
    std::fs::write(&rules, "Changed since.\n").unwrap();

    let before = recorder.args().len();
    ui.press(cx, &format!("restore-{newest}"));
    assert_eq!(recorder.args()[before..], [format!("restore {newest} --dry-run --json")]);
    let when = ui.label(cx, &format!("backup-{newest}")).unwrap();
    assert_eq!(ui.label(cx, "confirm-body"), Some(words::profiles_restore_note(&when)));
    let excluded = ui.labels(cx, "excluded-");
    assert!(excluded.len() == 1 && excluded[0].1.contains("~/.claude/settings.json"), "{excluded:?}");
    assert!(ui.steps(cx).iter().any(|s| s.contains("~/.claude/CLAUDE.md")));
    // Above the steps: elements are listed top to bottom.
    let order: Vec<String> = ui.labels(cx, "").into_iter().map(|(id, _)| id).filter(|id| id.starts_with("excluded-") || id.starts_with("step-")).collect();
    assert_eq!(order[0], "excluded-0", "{order:?}");
    assert!(ui.steps(cx).iter().all(|s| !s.contains("~/.claude/settings.json")));
    ui.confirm(cx);
    assert_eq!(std::fs::read_to_string(&rules).unwrap(), saved);
    assert_eq!(std::fs::read_to_string(&settings).unwrap(), "{\"model\":\"new\"}\n", "Claude's settings are never written");
    done(iso);
}

#[gpui_kit::test]
fn a_folder_typed_from_home_is_sent_as_a_full_path(cx: &mut TestAppContext) {
    let (iso, project) = set_up("ui-projects-add");
    std::fs::create_dir_all(iso.home.join("work/other")).unwrap();
    let recorder = record(&iso, &[]);
    let ui = open_page(cx, "profiles");
    let home = iso.home.to_str().unwrap().to_owned();
    let before = recorder.args().len();
    ui.press(cx, "project-dir");
    ui.input(cx, "~/nowhere");
    ui.key(cx, "enter");
    assert_eq!(recorder.args()[before..], [format!("projects add {home}/nowhere --dry-run --json")]);
    assert!(ui.label(cx, "project-refused").unwrap().contains("isn't a folder"), "the CLI's own words");

    ui.key(cx, "ctrl-a");
    ui.input(cx, "~/work/other");
    ui.press(cx, "project-add");
    assert_eq!(ui.label(cx, "project-refused"), None);
    ui.confirm(cx);
    assert!(recorder.args().contains(&format!("projects add {home}/work/other --yes")));
    assert_eq!(ids(&ui, cx, "project-remove-"), ["0", "1"]);
    // Nothing left in the field: Add has nothing to send.
    let before = recorder.args().len();
    ui.press(cx, "project-add");
    assert_eq!(recorder.args().len(), before);

    ui.press(cx, "project-remove-0");
    ui.confirm(cx);
    assert!(recorder.args().contains(&format!("projects remove {project} --yes")));
    assert_eq!(ids(&ui, cx, "project-remove-"), ["0"]);
    done(iso);
}

#[gpui_kit::test]
fn try_sends_single_refs(cx: &mut TestAppContext) {
    let (iso, project) = set_up("ui-projects-try");
    let recorder = record(&iso, &[]);
    let ui = open_page(cx, "profiles");
    let before = recorder.args().len();
    ui.press(cx, "project-try-0");
    ui.press(cx, "form-ok");
    let first = recorder.args()[before..].to_vec();
    assert_eq!(first, [format!("try design frontend-design-unslop --project {project} --dry-run --json")], "the first category's recommended choice");
    ui.press(cx, "confirm-cancel");

    // "Pick my own" is the choice list's last entry.
    ui.press(cx, "try-choice");
    ui.key(cx, "up");
    ui.key(cx, "enter");
    assert!(!ids(&ui, cx, "pick-").is_empty(), "the category's skills are listed");
    let before = recorder.args().len();
    ui.press(cx, "form-ok");
    assert_eq!(recorder.args().len(), before, "nothing picked yet");
    for pick in ["pick-unslop:unslop", "pick-astryx:astryx", "pick-anthropic-skills:frontend-design", "pick-astryx:astryx"] {
        ui.press(cx, pick);
    }
    ui.press(cx, "form-ok");
    assert_eq!(recorder.args()[before..], [format!("try design unslop:unslop anthropic-skills:frontend-design --project {project} --dry-run --json")]);
    ui.confirm(cx);
    assert!(recorder.args().contains(&format!("try design unslop:unslop anthropic-skills:frontend-design --project {project} --yes")));

    // Another category starts with its own recommended choice and nothing picked.
    ui.press(cx, "project-try-0");
    ui.press(cx, "try-category");
    ui.key(cx, "down");
    ui.key(cx, "enter");
    let before = recorder.args().len();
    ui.press(cx, "form-ok");
    assert!(recorder.args()[before].starts_with("try coding "), "{:?}", recorder.args()[before]);
    done(iso);
}

#[gpui_kit::test]
fn a_custom_folder_is_added_changed_and_removed(cx: &mut TestAppContext) {
    let (iso, _) = set_up("ui-folders");
    let recorder = record(&iso, &[]);
    let ui = open_page(cx, "profiles");
    let home = iso.home.to_str().unwrap().to_owned();
    assert_eq!(ui.label(cx, "no-folders").as_deref(), words::folders("none"));

    ui.press(cx, "folder-open");
    let before = recorder.args().len();
    ui.press(cx, "form-ok");
    assert_eq!(recorder.args().len(), before, "no folder typed yet");
    // The folder has the focus. A refusal shows in the form, in the CLI's words.
    ui.input(cx, "~/nowhere/bot");
    ui.press(cx, "form-ok");
    assert_eq!(recorder.args()[before..], [format!("folder add {home}/nowhere/bot --profile work --with none --dry-run --json")]);
    assert!(ui.label(cx, "form-error").unwrap().contains("doesn't exist"));

    ui.press(cx, "folder-dir");
    ui.key(cx, "ctrl-a");
    ui.input(cx, "~/second");
    ui.press(cx, "folder-agent");
    ui.key(cx, "down");
    ui.key(cx, "enter");
    ui.press(cx, "folder-with-apps");
    ui.press(cx, "folder-follow-new");
    ui.press(cx, "form-ok");
    let add = format!("folder add {home}/second --profile work --agent claude --with apps --follow");
    assert_eq!(recorder.args().last(), Some(&format!("{add} --dry-run --json")));
    ui.confirm(cx);
    assert!(recorder.args().contains(&format!("{add} --yes")));
    assert_eq!(ui.label(cx, "folder-0").as_deref(), Some("~/second"));
    assert_eq!(ui.label(cx, "folder-holds-0").as_deref(), Some("Holds the profile work for Claude Code, with connected apps' skills"));
    assert_eq!(ui.label(cx, "folder-state-0").as_deref(), words::folders("upToDate"));
    assert_eq!(ui.label(cx, "folder-apply-0"), None, "nothing to update");

    // The model keeps every field the CLI sends.
    let raw: Value = Cli::from_env().json(&["folder", "list", "--json"].map(String::from), None).unwrap();
    assert_eq!(serde_json::to_value(serde_json::from_value::<Vec<FolderListed>>(raw.clone()).unwrap()).unwrap(), raw);

    ui.press(cx, "folder-follow-0");
    ui.confirm(cx);
    assert!(recorder.args().contains(&format!("folder follow {home}/second off --yes")));

    // Change starts from what it holds.
    ui.press(cx, "folder-change-0");
    ui.press(cx, "folder-with-own");
    ui.press(cx, "form-ok");
    assert_eq!(recorder.args().last(), Some(&format!("folder add {home}/second --profile work --with own,apps --dry-run --json")));
    ui.press(cx, "confirm-cancel");
    ui.press(cx, "form-cancel");

    // A file of hashstack's changed by hand: Repair.
    std::fs::write(iso.home.join("second/CLAUDE.md"), "changed\n").unwrap();
    ui.press(cx, "backup");
    ui.confirm(cx); // the list is read again after an action
    assert_eq!(ui.label(cx, "folder-state-0").as_deref(), words::folders("damaged"));
    ui.press(cx, "folder-apply-0");
    ui.confirm(cx);
    assert_eq!(ui.label(cx, "folder-state-0").as_deref(), words::folders("upToDate"));

    ui.press(cx, "folder-remove-0");
    assert_eq!(ui.label(cx, "confirm-body").as_deref(), words::folders("removeNote"));
    ui.confirm(cx);
    assert_eq!(ui.label(cx, "no-folders").as_deref(), words::folders("none"));
    done(iso);
}
