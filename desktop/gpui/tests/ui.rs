//! The window's interactive paths, end to end: a real Shell over the CLI
//! under a throwaway HOME, with the fake skills CLI and `claude` first. Every
//! CLI call is recorded, so each test says what was asked for and in what order.
mod common;
use common::{Call, Isolated, Recorder};
use gpui_kit::test::{TestQueryExt as _, TestWindowExt as _};
use gpui_kit::{
    AnyWindowHandle, App, AppContext as _, Bounds, Context, Entity, IntoElement, Modifiers, MouseButton, MouseDownEvent, MouseUpEvent, ParentElement as _, PlatformInput, Point, Render, SharedString, TestAppContext, Window,
    WindowBounds, WindowOptions, div, point, px, size,
};
use hashstack_desktop::actions::Command;
use hashstack_desktop::cli::Cli;
use hashstack_desktop::dialog::{Form, closing, field, form, show_form};
use hashstack_desktop::model::{CardSource, Compared, Fix, Health, Intent, Mode, PluginFacts, Status, thousands};
use hashstack_desktop::panel::{Ask, Ended, Panel};
use hashstack_desktop::theme;
use hashstack_desktop::ui::Shell;
use hashstack_desktop::words;
use serde_json::{Value, json};

const STATUS: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/status.json");
const HEALTH: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/health.json");
const REFRESH: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/steps-rules-refresh.json");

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

    /// The accessible name of the element with this id, or None when it isn't shown.
    fn label(&self, cx: &mut TestAppContext, id: &str) -> Option<String> {
        let id = SharedString::from(id.to_owned());
        cx.update_window(self.window, |_, w, cx| {
            w.render_frame(cx);
            w.try_find(id).map(|e| e.label().unwrap_or_default().to_owned())
        })
        .unwrap()
    }

    fn route(&self, cx: &mut TestAppContext) -> String {
        self.panel.read_with(cx, |p, _| p.route().to_string())
    }

    /// Whether the switch with this id is on.
    fn on(&self, cx: &mut TestAppContext, id: &str) -> bool {
        let id = SharedString::from(id.to_owned());
        cx.update_window(self.window, |_, w, cx| {
            w.render_frame(cx);
            w.find(id).checked().expect("a switch")
        })
        .unwrap()
    }

    /// The unsaved changes, as JSON.
    fn unsaved(&self, cx: &mut TestAppContext) -> Value {
        self.panel.read_with(cx, |p, _| json!(p.unsaved.intents()))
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
        let (read, listing, checking, output) = self.panel.read_with(cx, |p, _| (p.status().is_some(), p.listing_now(), p.checking(), p.output().is_none_or(|o| o.code.is_some())));
        assert!(read && !listing && output, "the CLI never answered");
        let route = self.route(cx);
        assert!(!checking || !(route == "home" || route.starts_with("cat-")), "health never answered");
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

/// A `status --json` with every listing cached, so a category's page reads none.
fn cached(status: &str) -> String {
    let all = status.replace(r#""listing": "notCached""#, r#""listing": "cached""#);
    assert_ne!(all, status);
    all
}

/// The populated scenario, answered from its goldens, with this attention list.
fn populated(iso: &Isolated, attention: Value) -> Recorder {
    common::record(
        iso,
        &[
            ("status --json", cached(STATUS)),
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
        assert_eq!(ui.route(cx), *route);
        let built = ["home", "agents", "profiles", "deploy", "updates", "health", "setup"].contains(&route.as_str()) || categories.contains(route);
        // A page a later slice builds says so in one line.
        assert_eq!(ui.label(cx, "not-built").as_deref(), (!built).then(|| words::window("notBuilt").unwrap()), "{route}");
    }
    ui.click(cx, "tile-coding");
    assert_eq!(ui.route(cx), "cat-coding", "a tile opens its category");
    assert_eq!(ui.label(cx, "page-title").as_deref(), Some("Coding workflow"));
    ui.click(cx, "nav-home");
    ui.click(cx, "legend-plugins");
    assert_eq!(ui.route(cx), "plugins", "a part of the ruler opens its page");
    ui.settle(cx);
    let shared: Vec<String> = recorder.args().into_iter().filter(|a| ["status --json", "health --json"].contains(&a.as_str())).collect();
    assert_eq!(shared, ["status --json", "health --json"], "opening pages asks for neither again");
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
    ui.panel.update(cx, |p, cx| p.act(again, Ask::new(""), cx));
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

/// The rail's switch and the Home card's are one, as the web e2e has it.
#[gpui_kit::test]
fn a_category_switch_is_the_same_on_the_rail_and_on_home(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-switch");
    let recorder = populated(&iso, json!([]));
    let ui = open(cx);
    ui.settle(cx);
    let both = |cx: &mut TestAppContext| [ui.on(cx, "switch-academic"), ui.on(cx, "tile-switch-academic")];
    let tile = |cx: &mut TestAppContext| {
        let find = |_, w: &mut gpui_kit::Window, cx: &mut gpui_kit::App| {
            w.render_frame(cx);
            w.find("tile-academic").description().unwrap_or_default().to_owned()
        };
        cx.update_window(ui.window, find).unwrap()
    };
    let status: Status = serde_json::from_str(STATUS).unwrap();
    let academic = status.stack.categories.iter().find(|c| c.id == "academic").unwrap();
    assert_eq!(both(cx), [false, false]);
    assert_eq!(tile(cx), academic.description, "one that is off says what it is for");
    assert!([ui.on(cx, "switch-design"), ui.on(cx, "tile-switch-design")] == [true, true]);

    ui.click(cx, "switch-academic");
    assert_eq!(both(cx), [true, true]);
    assert_eq!(ui.unsaved(cx), json!([{ "kind": "choose", "category": "academic", "to": { "preset": "thesis-skills" } }]), "the recommended choice");
    assert_eq!(tile(cx), "Unsaved");
    assert_eq!(ui.route(cx), "home", "a switch opened the category");
    ui.click(cx, "tile-switch-academic");
    assert_eq!(both(cx), [false, false]);
    assert_eq!(ui.unsaved(cx), json!([]));
    assert_eq!(ui.route(cx), "home", "a switch opened the category");
    assert_eq!(recorder.args(), ["status --json", "health --json"], "a switch runs nothing");
    done(iso);
}

const FRESH: &str = include_str!("../../../tests/fixtures/panel/scenarios/fresh/status.json");

/// `sources <id> --all --json` for a source with these skills beside the ones its card has.
fn listing(status: &str, source: &str, more: &[&str]) -> String {
    let status: Status = serde_json::from_str(status).unwrap();
    let mut cards = status.stack.categories.iter().flat_map(|c| &c.sources);
    let Some(CardSource::SkillsCli { id, repo, pin, skills, .. }) = cards.find(|s| s.id() == source) else { panic!("no {source}") };
    let row = |name: &str, curated: bool| json!({ "name": name, "dir": name, "description": format!("What {name} does."), "curated": curated });
    let rows: Vec<Value> = skills.iter().map(|k| row(&k.name, true)).chain(more.iter().map(|n| row(n, false))).collect();
    json!({ "id": id, "repo": repo, "ref": pin, "state": "cached", "skills": rows }).to_string()
}

#[gpui_kit::test]
fn a_choice_adds_one_choose_intent(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-choice");
    let recorder = populated(&iso, json!([]));
    let ui = open(cx);
    ui.settle(cx);
    ui.click(cx, "nav-cat-design");
    ui.settle(cx);
    let calls = recorder.args();
    assert_eq!(ui.ids(cx, "choice-"), ["preset-frontend-design-unslop", "preset-open-design", "preset-astryx", "preset-ui-ux-pro-max", "preset-stitch", "ownMix", "off"]);
    let chosen = |cx: &mut TestAppContext| {
        cx.update_window(ui.window, |_, w, cx| {
            w.render_frame(cx);
            let on: Vec<String> = w.elements().iter().filter(|e| e.selected() == Some(true)).filter_map(|e| e.path().last()?.to_string().strip_prefix("choice-").map(String::from)).collect();
            on.join(", ")
        })
        .unwrap()
    };
    assert_eq!(chosen(cx), "preset-frontend-design-unslop");
    ui.click(cx, "choice-preset-astryx");
    ui.click(cx, "choice-preset-stitch");
    assert_eq!(ui.unsaved(cx), json!([{ "kind": "choose", "category": "design", "to": { "preset": "stitch" } }]), "a later choice takes its place");
    assert_eq!((chosen(cx), ui.label(cx, "unsaved-count").as_deref()), ("preset-stitch".into(), Some("1")));
    ui.click(cx, "nav-home");
    ui.click(cx, "nav-cat-design");
    assert_eq!(chosen(cx), "preset-stitch", "it stays when the page is left");
    ui.click(cx, "choice-preset-frontend-design-unslop");
    assert_eq!(ui.unsaved(cx), json!([]), "back on the saved choice nothing is unsaved");
    ui.settle(cx);
    assert_eq!(recorder.args(), calls, "choosing runs nothing");
    done(iso);
}

#[gpui_kit::test]
fn enable_all_adds_the_skills_shown(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-enable-all");
    let status = cached(STATUS);
    let recorder = common::record(
        &iso,
        &[("status --json", status.clone()), ("health --json", health(json!([]))), ("sources open-design --all --json", listing(&status, "open-design", &["extra-one", "extra-two"]))],
    );
    let ui = open(cx);
    ui.settle(cx);
    ui.click(cx, "nav-cat-design");
    let enabled = |cx: &mut TestAppContext| ui.label(cx, "enabled-open-design").unwrap();
    assert_eq!(enabled(cx), "0 of 3 enabled");
    ui.click(cx, "enable-all-open-design");
    let skill = |name: &str| json!({ "kind": "skill", "category": "design", "ref": format!("open-design:{name}"), "on": true });
    let shown = json!([skill("design-brief"), skill("reference-design-contract"), skill("pptx-html-fidelity-audit")]);
    assert_eq!(ui.unsaved(cx), shown, "the 3 on the page, not the whole source");
    assert_eq!(enabled(cx), "3 of 3 enabled");
    assert!(recorder.args().iter().all(|a| !a.starts_with("sources")), "the whole list is read only when it is opened");

    ui.click(cx, "everything-open-design");
    ui.settle(cx);
    assert_eq!(enabled(cx), "3 of 5 enabled", "Enable all reached skills that weren't shown");
    assert!(!ui.on(cx, "toggle-open-design:extra-one"));
    ui.click(cx, "enable-all-open-design");
    assert_eq!(ui.unsaved(cx), json!([{ "kind": "source", "category": "design", "source": "open-design", "on": true }]), "with the whole list open it is one change");
    assert_eq!(enabled(cx), "5 of 5 enabled");
    ui.click(cx, "disable-all-open-design");
    assert_eq!(ui.unsaved(cx), json!([{ "kind": "source", "category": "design", "source": "open-design", "on": false }]));
    ui.click(cx, "toggle-open-design:extra-two");
    assert_eq!(ui.unsaved(cx)[1], skill("extra-two"));
    assert_eq!(recorder.args().iter().filter(|a| a.starts_with("sources")).count(), 1, "opened once, read once");
    done(iso);
}

#[gpui_kit::test]
fn the_needs_line_reads_health_needs(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-needs");
    let recorder = populated(&iso, json!([]));
    let ui = open(cx);
    while ui.panel.read_with(cx, |p, _| p.status().is_none()) {
        assert!(cx.executor().tick(), "the status never arrived");
    }
    ui.click(cx, "nav-cat-design");
    assert_eq!(ui.label(cx, "need-astryx-0").as_deref(), Some("Needs the Astryx CLI"), "until health answers, just what is needed");
    ui.settle(cx);
    let health: Health = serde_json::from_str(HEALTH).unwrap();
    let need = health.needs.iter().find(|n| n.label == "The Astryx CLI").unwrap();
    assert_eq!(ui.label(cx, "need-astryx-0").as_ref(), Some(&need.line));
    ui.click(cx, "need-astryx-0-docs");
    assert_eq!(cx.opened_url(), need.docs, "How to set it up");
    assert_eq!(ui.unsaved(cx), json!([]), "the link doesn't choose the card it is on");
    // A source's own needs show once something of it is on.
    assert_eq!(ui.label(cx, "need-astryx-source-0"), None);
    ui.click(cx, "toggle-astryx:astryx");
    assert_eq!(ui.label(cx, "need-astryx-source-0").as_ref(), Some(&need.line));
    assert_eq!(recorder.args(), ["status --json", "health --json"]);
    done(iso);
}

#[gpui_kit::test]
fn an_uncached_source_is_listed_once(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-listing");
    // Set up already: the first run would open Setup, which reads the agents.
    let mut status: Value = serde_json::from_str(FRESH).unwrap();
    status["setup"]["done"] = true.into();
    let recorder = common::record(&iso, &[("status --json", status.to_string()), ("health --json", health(json!([]))), ("sources thesis-skills --all --json", listing(FRESH, "thesis-skills", &[]))]);
    let ui = open(cx);
    ui.settle(cx);
    let read = ["status --json", "health --json"];
    assert_eq!(recorder.args(), read);
    ui.click(cx, "nav-cat-academic");
    ui.settle(cx);
    assert_eq!(recorder.args()[2..], ["sources thesis-skills --all --json", "status --json", "health --json"], "the listing, then the status it filled in");
    ui.click(cx, "nav-home");
    ui.click(cx, "nav-cat-academic");
    ui.click(cx, "everything-thesis-skills");
    ui.settle(cx);
    assert_eq!(recorder.args().len(), 5, "it isn't asked for again: {:?}", recorder.args());

    // Each source of a page in turn. None of these can be read here, so nothing new is known: no reread.
    // SAFETY: `iso` holds the environment's turn.
    unsafe { std::env::set_var("HASHSTACK_FAKE_OFFLINE", "1") };
    ui.click(cx, "nav-cat-hardware");
    ui.settle(cx);
    assert_eq!(recorder.args()[5..], ["sources kicad-happy --all --json", "sources wokwi --all --json"]);
    ui.click(cx, "nav-home");
    ui.click(cx, "nav-cat-hardware");
    ui.settle(cx);
    assert_eq!(recorder.args().len(), 7, "nor one that couldn't be read");
    ui.click(cx, "everything-wokwi");
    ui.settle(cx);
    assert_eq!(recorder.args()[7..], ["sources wokwi --all --json"], "opening its list asks again");
    unsafe { std::env::remove_var("HASHSTACK_FAKE_OFFLINE") };
    done(iso);
}

/// The conflicts scenario: a warning shows while both are on, and its fix joins the unsaved changes.
#[gpui_kit::test]
fn a_conflicts_fix_goes_to_unsaved_changes(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-conflict");
    let status = cached(include_str!("../../../tests/fixtures/panel/scenarios/conflicts/status.json"));
    let health = include_str!("../../../tests/fixtures/panel/scenarios/conflicts/health.json");
    let recorder = common::record(&iso, &[("status --json", status), ("health --json", health.into())]);
    let ui = open(cx);
    ui.settle(cx);
    ui.click(cx, "nav-cat-design");
    let facts: Health = serde_json::from_str(health).unwrap();
    let PluginFacts::Ok { conflicts, .. } = facts.plugins else { panic!("plugin facts") };
    let conflict = conflicts.iter().find(|x| x.refs.iter().any(|r| r == "anthropic-skills:frontend-design")).unwrap();
    let Some(Fix::Action { body, label, .. }) = &conflict.fix else { panic!("a fix") };
    let buttons = ui.ids(cx, "note-");
    let button = buttons.iter().map(|id| format!("note-{id}")).find(|id| ui.label(cx, id).as_ref() == Some(label)).expect("the fix's button");
    let says: Vec<String> = ui.ids(cx, "say-").iter().filter_map(|id| ui.label(cx, &format!("say-{id}"))).collect();
    assert!(says.iter().any(|t| t.ends_with(&conflict.why)), "{says:?}");
    ui.click(cx, &button);
    assert_eq!(ui.unsaved(cx), body["intents"]);
    assert_eq!(ui.label(cx, &button).as_deref(), words::details("added"));
    assert_eq!(recorder.args(), ["status --json", "health --json"], "a fix here runs nothing");
    done(iso);
}

#[gpui_kit::test]
fn compare_shows_each_choice_side_by_side(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-compare");
    let compared = include_str!("../../../tests/fixtures/panel/scenarios/populated/compare-design.json");
    let recorder = common::record(&iso, &[("status --json", cached(STATUS)), ("health --json", health(json!([]))), ("compare design --json", compared.into())]);
    let ui = open(cx);
    ui.settle(cx);
    ui.click(cx, "nav-cat-academic");
    assert_eq!(ui.label(cx, "compare-open"), None, "one choice has nothing beside it");
    ui.click(cx, "nav-cat-design");
    ui.click(cx, "compare-open");
    ui.settle(cx);
    assert_eq!(recorder.args()[2..], ["compare design --json"]);
    let compared: Compared = serde_json::from_str(compared).unwrap();
    for p in &compared.presets {
        assert_eq!(ui.label(cx, &format!("compare-{}", p.id)).as_ref(), Some(&p.title));
    }
    ui.click(cx, "compare-close");
    assert_eq!(ui.label(cx, "compare-stitch"), None);
    done(iso);
}

const CHOICE: &str = "academic";

/// The fresh HOME's Academic page through the real CLI, with a choice and a switch after it unsaved.
fn choice_and_switch(ui: &Ui, cx: &mut TestAppContext) -> Value {
    ui.settle(cx);
    ui.click(cx, &format!("nav-cat-{CHOICE}"));
    ui.settle(cx);
    ui.click(cx, "choice-preset-thesis-skills");
    ui.click(cx, "toggle-thesis-skills:thesis-presentation");
    let both = json!([
        { "kind": "choose", "category": "academic", "to": { "preset": "thesis-skills" } },
        { "kind": "skill", "category": "academic", "ref": "thesis-skills:thesis-presentation", "on": false },
    ]);
    assert_eq!(ui.unsaved(cx), both);
    both
}

fn batch(dry: bool, intents: &Value) -> Call {
    let args = if dry { "stack apply --changes - --dry-run --json" } else { "stack apply --changes - --yes" };
    Call { args: args.into(), input: Some(json!({ "version": 1, "intents": intents })) }
}

#[gpui_kit::test]
fn apply_previews_the_whole_batch(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-apply-preview");
    let recorder = common::record(&iso, &[]);
    let ui = open(cx);
    ui.settle(cx);
    ui.click(cx, "unsaved");
    ui.settle(cx);
    assert_eq!(ui.label(cx, "drawer-apply"), None, "with nothing unsaved the drawer stays closed");
    let both = choice_and_switch(&ui, cx);
    let before = recorder.calls().len();
    let listed = common::npx_calls(&iso.log);
    open_drawer(&ui, cx);
    assert_eq!(recorder.calls()[before..], [batch(true, &both)], "opening it previews every change as one batch");
    ui.click(cx, "drawer-apply");
    ui.settle(cx);
    assert_eq!(recorder.calls()[before..], [batch(true, &both), batch(true, &both)], "Apply previews again, and nothing ran");
    let steps = ui.panel.read_with(cx, |p, _| p.pending().unwrap().steps.clone());
    assert_eq!(ui.ids(cx, "step-").len(), steps.steps.len());
    assert_eq!(common::npx_calls(&iso.log), listed, "nothing is installed before the yes");

    // Escape answers the confirm alone; the drawer under it stays, then closes by its own.
    cx.simulate_keystrokes(ui.window, "escape");
    ui.settle(cx);
    assert!(ui.panel.read_with(cx, |p, _| p.pending().is_none() && !p.acting() && p.drawer()));
    assert_eq!(ui.label(cx, "confirm-ok"), None);
    assert!(ui.label(cx, "drawer-apply").is_some());
    cx.simulate_keystrokes(ui.window, "escape");
    ui.settle(cx);
    assert_eq!(ui.label(cx, "drawer-apply"), None);
    assert!(!ui.panel.read_with(cx, |p, _| p.drawer()));
    assert_eq!(ui.unsaved(cx), both, "closing it keeps the changes");
    assert!(recorder.args().iter().all(|a| !a.ends_with("--yes")));
    done(iso);
}

/// Opens the drawer, once the CLI has answered and it has slid in.
fn open_drawer(ui: &Ui, cx: &mut TestAppContext) {
    ui.click(cx, "unsaved");
    ui.label(cx, "drawer-apply").expect("the drawer");
    // It slides in, on the app's clock, before anything in it can be pressed.
    cx.executor().advance_clock(std::time::Duration::from_millis(200));
    ui.settle(cx);
}

fn changes(ui: &Ui, cx: &mut TestAppContext) -> Vec<String> {
    cx.update_window(ui.window, |_, w, cx| {
        w.render_frame(cx);
        (0..).map_while(|i| w.try_find(("change", i as usize)).map(|e| e.label().unwrap_or_default().to_owned())).collect()
    })
    .unwrap()
}

#[gpui_kit::test]
fn intent_labels_come_from_the_preview(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-labels");
    common::record(&iso, &[]);
    let ui = open(cx);
    let both = choice_and_switch(&ui, cx);
    ui.click(cx, "unsaved");
    assert_eq!(changes(&ui, cx), ["", ""], "no words of its own while the CLI is asked");
    ui.settle(cx);
    let command = Command::changes(serde_json::from_value(both).unwrap());
    let labels: Vec<String> = Cli::from_env().preview(&command.args, command.input.as_deref()).unwrap().intents.unwrap().into_iter().map(|x| x.label).collect();
    assert_eq!(labels, ["Academic / thesis: thesis-skills", "Disable thesis-skills:thesis-presentation in Academic / thesis"]);
    assert_eq!(changes(&ui, cx), labels);

    // A batch the CLI refuses: its message, and the id to cancel.
    ui.panel.update(cx, |p, cx| {
        p.unsaved.add(Intent::Disk { id: "abcdefabcdef".into(), on: false });
        cx.notify();
    });
    ui.settle(cx);
    assert!(ui.label(cx, "drawer-error").unwrap().contains("abcdefabcdef"), "{:?}", ui.label(cx, "drawer-error"));
    assert_eq!(changes(&ui, cx), ["academic", "thesis-skills:thesis-presentation", "abcdefabcdef"]);
    ui.click(cx, "drawer-apply");
    ui.settle(cx);
    assert!(ui.panel.read_with(cx, |p, _| p.pending().is_none()), "a refused batch can't be applied");
    done(iso);
}

#[gpui_kit::test]
fn discard_drops_one_intent(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-discard");
    let recorder = common::record(&iso, &[]);
    let ui = open(cx);
    let both = choice_and_switch(&ui, cx);
    open_drawer(&ui, cx);
    let before = recorder.calls().len();
    cx.update_window(ui.window, |_, w, cx| {
        w.render_frame(cx);
        w.click(("change-cancel", 1usize), cx);
    })
    .unwrap();
    ui.settle(cx);
    let left = json!([both[0]]);
    assert_eq!(ui.unsaved(cx), left);
    assert_eq!(changes(&ui, cx), ["Academic / thesis: thesis-skills"]);
    assert_eq!(recorder.calls()[before..], [batch(true, &left)], "what is left is previewed again");
    ui.click(cx, "drawer-clear");
    ui.settle(cx);
    assert_eq!(ui.unsaved(cx), json!([]));
    assert_eq!(ui.label(cx, "drawer-apply"), None, "an empty drawer closes");
    assert_eq!(recorder.calls().len(), before + 1);
    done(iso);
}

#[gpui_kit::test]
fn apply_runs_stack_apply_changes_once(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-apply");
    let recorder = common::record(&iso, &[]);
    let ui = open(cx);
    let both = choice_and_switch(&ui, cx);
    open_drawer(&ui, cx);
    let before = recorder.calls().len();
    let listed = common::npx_calls(&iso.log);
    // Pressed again while the steps are read: one preview, one confirm.
    ui.click(cx, "drawer-apply");
    ui.click(cx, "drawer-apply");
    ui.settle(cx);
    ui.click(cx, "confirm-ok");
    assert_eq!(ui.label(cx, "drawer-apply"), None, "the drawer closes on the yes, so the output shows");
    ui.click(cx, "choice-off");
    assert_eq!(ui.unsaved(cx), both, "nothing changes the batch while it runs");
    ui.settle(cx);
    assert_eq!(recorder.calls()[before..before + 2], [batch(true, &both), batch(false, &both)], "the same batch, previewed and then run");
    assert_eq!(recorder.args().iter().filter(|a| a.ends_with("--yes")).count(), 1);
    let out = ui.panel.read_with(cx, |p, _| p.output().cloned().unwrap());
    assert_eq!((out.code, out.command.as_str()), (Some(0), "hashstack stack apply --changes - --yes"), "{}", out.text);
    assert!(common::npx_calls(&iso.log) > listed, "the install ran through the fake skills CLI");
    assert_eq!(ui.unsaved(cx), json!([]), "what was applied is no longer unsaved");
    let status = Cli::from_env().status().unwrap();
    let mode = status.stack.categories.into_iter().find(|c| c.id == CHOICE).unwrap().mode;
    assert_eq!(mode, Mode::OwnMix, "a choice without one of its skills");
    assert!(ui.on(cx, "switch-academic"));
    done(iso);
}

#[gpui_kit::test]
fn a_failed_apply_keeps_the_changes(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-apply-fails");
    common::record(&iso, &[]);
    let ui = open(cx);
    let both = choice_and_switch(&ui, cx);
    open_drawer(&ui, cx);
    // SAFETY: `iso` holds the environment's turn.
    unsafe { std::env::set_var("HASHSTACK_FAKE_FAIL_REPO", "hashimkarim/thesis-skills") };
    ui.click(cx, "drawer-apply");
    ui.settle(cx);
    ui.click(cx, "confirm-ok");
    ui.settle(cx);
    unsafe { std::env::remove_var("HASHSTACK_FAKE_FAIL_REPO") };
    assert_ne!(ui.panel.read_with(cx, |p, _| p.output().unwrap().code), Some(0));
    assert_eq!(ui.unsaved(cx), both);
    done(iso);
}

const OWN: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/show-own.json");
const INSTALLED: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/show-installed.json");
const REMOVE: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/steps-skill-remove.json");

#[gpui_kit::test]
fn skill_text_is_plain_text(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-skill-text");
    let hostile = "---\nname: write-spec\n---\n# Not a heading\n\n```` ```\n<script>alert(1)</script>\n[a link](https://example.com) **bold** &amp;\n\n- one\n![](https://example.com/x.png)\n";
    let mut shown: Value = serde_json::from_str(INSTALLED).unwrap();
    shown["text"]["text"] = hostile.into();
    shown["text"]["truncated"] = true.into();
    shown["text"]["bytes"] = 300_000.into();
    let recorder = common::record(
        &iso,
        &[("status --json", cached(STATUS)), ("health --json", health(json!([]))), ("skills show b430a2e6beb6 --json", shown.to_string())],
    );
    let ui = open(cx);
    ui.settle(cx);
    ui.click(cx, "nav-cat-coding");
    ui.click(cx, "skill-b430a2e6beb6");
    assert_eq!(ui.label(cx, "skill-name").as_deref(), words::details("reading"));
    ui.settle(cx);
    assert_eq!(recorder.args().last().unwrap(), "skills show b430a2e6beb6 --json");
    assert_eq!(ui.label(cx, "skill-name").as_deref(), Some("write-spec"));
    assert_eq!(ui.label(cx, "skill-text").as_deref(), Some(hostile), "every character as it is written");
    assert_eq!(ui.label(cx, "skill-text-title").as_deref(), words::skillmd("disk"));
    assert_eq!(ui.label(cx, "skill-truncated"), Some(words::figure_truncated(300_000)));
    assert_eq!(ui.label(cx, "fact-tokens").as_deref(), Some("21 tokens"), "counted in its SKILL.md, not estimated");
    // A press anywhere in the text opens nothing.
    let bounds = cx.update_window(ui.window, |_, w, _| w.find("skill-text").bounds()).unwrap();
    for y in 0..(bounds.size.height / px(20.)) as usize {
        let position = bounds.origin + point(px(40.), px(26. + 20. * y as f32));
        cx.update_window(ui.window, |_, w, cx| {
            w.dispatch_event(PlatformInput::MouseDown(MouseDownEvent { button: MouseButton::Left, position, modifiers: Modifiers::default(), click_count: 1, first_mouse: false }), cx);
            w.dispatch_event(PlatformInput::MouseUp(MouseUpEvent { button: MouseButton::Left, position, modifiers: Modifiers::default(), click_count: 1 }), cx);
        })
        .unwrap();
    }
    assert_eq!(cx.opened_url(), None);
    // Escape closes them and leaves the page under them.
    cx.simulate_keystrokes(ui.window, "escape");
    ui.settle(cx);
    assert_eq!((ui.label(cx, "skill-name"), ui.route(cx).as_str()), (None, "cat-coding"));
    done(iso);
}

#[gpui_kit::test]
fn an_uninstalled_skill_shows_an_estimate(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-estimate");
    common::record(&iso, &[]);
    let ui = open(cx);
    ui.settle(cx);
    ui.click(cx, "nav-cat-design");
    ui.settle(cx);
    ui.click(cx, "skill-open-design:design-brief");
    ui.settle(cx);
    assert_eq!(ui.label(cx, "fact-status").as_deref(), words::card("notInstalled"));
    let tokens = ui.label(cx, "fact-tokens").expect("the listing has its description");
    assert!(tokens.starts_with("about ") && tokens.ends_with(words::details("onceEnabled").unwrap()), "{tokens}");
    assert!(ui.label(cx, "skill-unavailable").is_some_and(|t| !t.is_empty()), "GitHub can't be reached, and it says so");
    assert_eq!(ui.label(cx, "skill-text"), None);
    assert_eq!(ui.label(cx, "skill-remove"), None, "nothing to remove");
    // Its Enable is the category page's switch.
    ui.click(cx, "skill-toggle");
    assert_eq!(ui.unsaved(cx), json!([{ "kind": "skill", "category": "design", "ref": "open-design:design-brief", "on": true }]));
    assert_eq!(ui.label(cx, "skill-toggle").as_deref(), words::details("added"));
    ui.click(cx, "skill-toggle");
    assert_eq!(ui.unsaved(cx).as_array().unwrap().len(), 1, "added once");
    ui.click(cx, "skill-close");
    ui.settle(cx);
    assert_eq!(ui.label(cx, "skill-name"), None);
    assert!(ui.on(cx, "toggle-open-design:design-brief"));
    done(iso);
}

#[gpui_kit::test]
fn remove_previews_before_it_runs(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-remove");
    let recorder = common::record(
        &iso,
        &[
            ("status --json", cached(STATUS)),
            ("health --json", health(json!([]))),
            ("skills show 47002f201d83 --json", OWN.into()),
            ("remove 47002f201d83 --dry-run --json", REMOVE.replace("sql-review", "release-notes")),
            ("remove 47002f201d83 --yes", "Removed.\n".into()),
        ],
    );
    let ui = open(cx);
    ui.settle(cx);
    ui.panel.update(cx, |p, cx| p.go("home/47002f201d83", cx));
    ui.settle(cx);
    assert_eq!(ui.label(cx, "skill-name").as_deref(), Some("release-notes"));
    let before = recorder.args().len();
    ui.click(cx, "skill-remove");
    ui.settle(cx);
    assert_eq!(recorder.args()[before..], ["remove 47002f201d83 --dry-run --json"], "Remove only previews");
    assert_eq!(ui.label(cx, "confirm-ok").as_deref(), words::details("remove"));
    // Escape answers the steps alone.
    cx.simulate_keystrokes(ui.window, "escape");
    ui.settle(cx);
    assert_eq!(ui.label(cx, "confirm-ok"), None);
    assert!(ui.label(cx, "skill-name").is_some(), "the details stay");
    assert_eq!(recorder.args().len(), before + 1);
    // A yes closes them too, so the output shows.
    ui.click(cx, "skill-remove");
    ui.settle(cx);
    ui.click(cx, "confirm-ok");
    ui.settle(cx);
    assert_eq!(ui.label(cx, "skill-name"), None);
    let dry = "remove 47002f201d83 --dry-run --json";
    assert_eq!(recorder.args()[before..before + 3], [dry, dry, "remove 47002f201d83 --yes"]);
    assert_eq!(ui.panel.read_with(cx, |p, _| p.output().unwrap().code), Some(0));
    done(iso);
}

/// The smallest form: a folder to list, and why the CLI refused it.
struct AddFolder {
    panel: Entity<Panel>,
    folder: String,
    refused: Option<String>,
}

impl Form for AddFolder {
    fn ready(&self, _: &App) -> bool {
        !self.folder.is_empty()
    }
    fn submit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let command = Command { args: vec!["projects".into(), "add".into(), self.folder.clone()], input: None };
        let view = cx.weak_entity();
        self.refused = None;
        let ask = Ask::new("Add").confirmed(closing(window)).ended(move |ended, cx| {
            if let Ended::Refused(why) = ended {
                let _ = view.update(cx, |v, cx| {
                    v.refused = Some(why);
                    cx.notify();
                });
            }
        });
        self.panel.update(cx, |p, cx| p.act(command, ask, cx));
    }
}

impl Render for AddFolder {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let folder = field("Folder", None, div().child(self.folder.clone()), cx).into_any_element();
        form(self, "Add a folder", None, self.refused.as_deref(), vec![folder], window, cx)
    }
}

#[gpui_kit::test]
fn a_form_asks_its_steps_over_it(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-form");
    let recorder = common::record(&iso, &[]);
    let ui = open(cx);
    ui.settle(cx);
    let add = cx.update(|cx| cx.new(|_| AddFolder { panel: ui.panel.clone(), folder: String::new(), refused: None }));
    cx.update_window(ui.window, |_, w, cx| show_form(&add, w, cx)).unwrap();
    let before = recorder.args().len();
    ui.click(cx, "form-ok");
    ui.settle(cx);
    assert_eq!(recorder.args().len(), before, "an empty form asks nothing");

    let fill = |cx: &mut TestAppContext, folder: String| {
        add.update(cx, |f, cx| {
            f.folder = folder;
            cx.notify();
        })
    };
    let missing = iso.home.join("missing").display().to_string();
    fill(cx, missing.clone());
    ui.click(cx, "form-ok");
    ui.settle(cx);
    assert!(ui.label(cx, "form-error").unwrap().contains(&missing), "{:?}", ui.label(cx, "form-error"));
    assert_eq!(ui.label(cx, "confirm-ok"), None);

    let folder = iso.home.join("demo");
    std::fs::create_dir(&folder).unwrap();
    let folder = folder.display().to_string();
    fill(cx, folder.clone());
    ui.click(cx, "form-ok");
    ui.settle(cx);
    assert_eq!(ui.label(cx, "form-error"), None);
    cx.simulate_keystrokes(ui.window, "escape");
    ui.settle(cx);
    assert_eq!(ui.label(cx, "confirm-ok"), None);
    assert!(ui.label(cx, "form-ok").is_some(), "cancelling the steps leaves the form as it was");

    ui.click(cx, "form-ok");
    ui.settle(cx);
    ui.click(cx, "confirm-ok");
    ui.settle(cx);
    assert_eq!(ui.label(cx, "form-ok"), None, "a yes closes the form");
    assert_eq!(recorder.args().iter().filter(|a| **a == format!("projects add {folder} --yes")).count(), 1);
    assert_eq!(ui.panel.read_with(cx, |p, _| p.output().unwrap().code), Some(0));
    done(iso);
}
