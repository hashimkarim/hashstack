//! Screenshots of the real window, drawn by GPUI's offscreen WGPU renderer:
//! no compositor, no window on any desktop. Lavapipe (Mesa's software
//! Vulkan) works without a GPU. The CLI's answers are the fixtures' goldens,
//! or for the pages that list skills what `tests/shots.ts` asks it, under a
//! throwaway HOME:
//!
//! ```text
//! VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json \
//!   cargo test --test screenshots -- OUT_DIR [ONLY NAMES WITH THIS]
//! ```

#[cfg(target_os = "linux")]
mod common;

fn main() {
    #[cfg(target_os = "linux")]
    shots::run();
    #[cfg(not(target_os = "linux"))]
    println!("screenshots: skipped; the headless renderer is wired up on Linux only");
}

#[cfg(target_os = "linux")]
mod shots {
    use std::path::PathBuf;
    use std::sync::Arc;

    use gpui_kit::component::{Theme, ThemeMode};
    use gpui_kit::test::TestWindowExt as _;
    use gpui_kit::{AppContext as _, Bounds, Entity, HeadlessAppContext, Point, WindowBounds, WindowOptions, px, size};
    use hashstack_desktop::actions::Command;
    use hashstack_desktop::cli::Cli;
    use hashstack_desktop::panel::{Ask, Panel};
    use hashstack_desktop::theme;
    use hashstack_desktop::ui::Shell;
    use hashstack_desktop::words;

    type Said = std::collections::BTreeMap<String, std::collections::BTreeMap<String, String>>;

    use super::common;

    /// What is done after the window opened, before the picture.
    enum Then {
        Nothing,
        /// Open this route (`<page>/<skill>` with a skill's details), then press each of these (or open it after a `#`, type it after a `=`, press that key after a `^`) and read what it brings.
        Go(&'static str, &'static [&'static str]),
        /// Preview this command, with its golden steps.
        Ask(&'static [&'static str]),
        /// Press this fix and say yes: the real CLI runs it, and the fake skills CLI fails it.
        Fail(&'static str),
    }

    const UNSAVED: &[&str] = &["choice-preset-open-design", "toggle-open-design:reference-design-contract", "toggle-ui-ux-pro-max:ui-ux-pro-max"];
    /// The batch `tests/shots.ts` previews.
    const DRAWER: &[&str] = &["choice-preset-astryx", "#cat-design/4c8b9643209b", "skill-toggle", "skill-close", "nav-home", "switch-academic", "nav-cat-design", "unsaved"];
    const APPLY: &[&str] = &["choice-preset-astryx", "#cat-design/4c8b9643209b", "skill-toggle", "skill-close", "nav-home", "switch-academic", "nav-cat-design", "unsaved", "drawer-apply"];

    const KEPT: &[&str] = &["skill-toggle", "skill-close", "unsaved", "drawer-apply"];

    const RESTORE: &[&str] = &["restore-2026-12-19T13-41-00-000Z"];
    const TRY: &[&str] = &["project-try-0", "try-choice", "^up", "^enter", "pick-anthropic-skills:frontend-design", "pick-unslop:unslop"];

    const FOLDER: &[&str] = &["folder-open", "=~/work/third-claude", "folder-agent", "^down", "^enter", "folder-with-own", "folder-follow-new"];
    const REFUSED: &[&str] = &["deploy-add", "=api", "secret-add", "secret-name-1", "=API_TOKEN", "secret-at-1", "=not a name", "target-save"];

    pub fn run() {
        let out = PathBuf::from(std::env::args().nth(1).unwrap_or_else(|| "screenshots".into()));
        std::fs::create_dir_all(&out).unwrap();
        let iso = common::isolate("shots");
        let said = std::process::Command::new(std::env::var_os("HASHSTACK_NODE").unwrap()).arg("--no-warnings").arg(common::repo("desktop/gpui/tests/shots.ts")).output().unwrap();
        assert!(said.status.success(), "{}", String::from_utf8_lossy(&said.stderr));
        let said: Said = serde_json::from_slice(&said.stdout).unwrap();
        // A stack whose last install never succeeds, for `Then::Fail`.
        // SAFETY: `iso` holds the environment's turn, and nothing else runs yet.
        unsafe { std::env::set_var("HASHSTACK_FAKE_FAIL_REPO", "heydamir/unslop") };
        unsafe { std::env::set_var("TZ", "UTC") }; // a backup's time is shown in this computer's zone
        let failed = Cli::from_env().run(&["stack", "set", "design", "frontend-design-unslop", "--yes"].map(String::from), None, |_| {});
        assert_ne!(failed.code, 0, "{}", failed.output);
        let mut cx = HeadlessAppContext::with_platform(
            gpui_kit::platform::current_platform(true).text_system(),
            Arc::new(gpui_kit::assets::Assets),
            gpui_kit::platform::current_headless_renderer,
        );
        cx.update(|cx| {
            gpui_kit::init(cx);
            theme::init(cx);
        });

        use ThemeMode::{Dark, Light};
        let restore: &[&str] = &["backup", "restore", "20261219"];
        let shots = [
            ("home-populated-1400-dark", "populated", Dark, (1400., 1036.), Then::Nothing),
            ("home-populated-1400-light", "populated", Light, (1400., 1036.), Then::Nothing),
            ("home-interrupted-1400-dark", "interrupted", Dark, (1400., 1068.), Then::Nothing),
            ("home-interrupted-1400-light", "interrupted", Light, (1400., 1068.), Then::Nothing),
            ("home-conflicts-1400-dark", "conflicts", Dark, (1400., 1128.), Then::Nothing),
            ("home-conflicts-1400-light", "conflicts", Light, (1400., 1128.), Then::Nothing),
            ("home-more-1400-dark", "conflicts", Dark, (1400., 1300.), Then::Go("home", &["attention-more"])),
            ("home-fresh-1400-light", "fresh", Light, (1400., 1036.), Then::Go("home", &[])),
            ("home-populated-760-dark", "populated", Dark, (760., 1400.), Then::Nothing),
            ("confirm-destructive-1400-dark", "populated", Dark, (1400., 1000.), Then::Ask(restore)),
            ("confirm-destructive-1400-light", "populated", Light, (1400., 1000.), Then::Ask(restore)),
            ("activity-stopped-1400-dark", "interrupted", Dark, (1400., 1000.), Then::Fail("fix-unfinishedApply")),
            ("activity-stopped-1400-light", "interrupted", Light, (1400., 1000.), Then::Fail("fix-unfinishedApply")),
            ("populated-design-1400-dark", "populated", Dark, (1400., 3776.), Then::Go("cat-design", &[])),
            ("populated-design-1400-light", "populated", Light, (1400., 3776.), Then::Go("cat-design", &[])),
            ("unsaved-design-1400-dark", "populated", Dark, (1400., 3776.), Then::Go("cat-design", UNSAVED)),
            ("unsaved-design-1400-light", "populated", Light, (1400., 3776.), Then::Go("cat-design", UNSAVED)),
            ("conflicts-design-1400-dark", "conflicts", Dark, (1400., 3852.), Then::Go("cat-design", &[])),
            ("conflicts-design-1400-light", "conflicts", Light, (1400., 3852.), Then::Go("cat-design", &[])),
            ("conflicts-hardware-1400-dark", "conflicts", Dark, (1400., 3051.), Then::Go("cat-hardware", &[])),
            ("conflicts-hardware-1400-light", "conflicts", Light, (1400., 3051.), Then::Go("cat-hardware", &[])),
            ("everything-design-1400-dark", "populated", Dark, (1400., 2400.), Then::Go("cat-design", &["everything-anthropic-skills"])),
            ("everything-design-1400-light", "populated", Light, (1400., 2400.), Then::Go("cat-design", &["everything-anthropic-skills"])),
            ("populated-hardware-1400-dark", "populated", Dark, (1400., 3051.), Then::Go("cat-hardware", &[])),
            ("populated-hardware-1400-light", "populated", Light, (1400., 3051.), Then::Go("cat-hardware", &[])),
            ("compare-1400-dark", "populated", Dark, (1400., 1000.), Then::Go("cat-design", &["compare-open"])),
            ("compare-1400-light", "populated", Light, (1400., 1000.), Then::Go("cat-design", &["compare-open"])),
            ("drawer-1400-dark", "populated", Dark, (1400., 1000.), Then::Go("cat-design", DRAWER)),
            ("drawer-1400-light", "populated", Light, (1400., 1000.), Then::Go("cat-design", DRAWER)),
            ("confirm-1400-dark", "populated", Dark, (1400., 1000.), Then::Go("cat-design", APPLY)),
            ("confirm-1400-light", "populated", Light, (1400., 1000.), Then::Go("cat-design", APPLY)),
            ("confirm-kept-1400-dark", "conflicts", Dark, (1400., 1000.), Then::Go("cat-design/open-design:frontend-design", KEPT)),
            ("details-installed-1400-dark", "populated", Dark, (1400., 1000.), Then::Go("cat-coding/b430a2e6beb6", &[])),
            ("details-installed-1400-light", "populated", Light, (1400., 1000.), Then::Go("cat-coding/b430a2e6beb6", &[])),
            ("details-disabled-1400-dark", "populated", Dark, (1400., 1000.), Then::Go("cat-coding/29c104deca02", &[])),
            ("details-disabled-1400-light", "populated", Light, (1400., 1000.), Then::Go("cat-coding/29c104deca02", &[])),
            ("details-uninstalled-1400-dark", "populated", Dark, (1400., 1000.), Then::Go("cat-design/open-design:design-brief", &[])),
            ("details-uninstalled-1400-light", "populated", Light, (1400., 1000.), Then::Go("cat-design/open-design:design-brief", &[])),
            ("details-added-1400-dark", "populated", Dark, (1400., 1000.), Then::Go("cat-design/open-design:design-brief", &["skill-toggle"])),
            ("details-unavailable-1400-dark", "offline", Dark, (1400., 1000.), Then::Go("cat-design/unslop:unslop", &[])),
            ("details-unavailable-1400-light", "offline", Light, (1400., 1000.), Then::Go("cat-design/unslop:unslop", &[])),
            // Updates and Health check (G4e).
            ("updates-unchecked-1400-dark", "populated", Dark, (1400., 1000.), Then::Go("updates", &[])),
            ("updates-unchecked-1400-light", "populated", Light, (1400., 1000.), Then::Go("updates", &[])),
            ("updates-1400-dark", "populated", Dark, (1400., 1000.), Then::Go("updates", &["check-updates"])),
            ("updates-1400-light", "populated", Light, (1400., 1000.), Then::Go("updates", &["check-updates"])),
            ("health-1400-dark", "populated", Dark, (1400., 1509.), Then::Go("health", &[])),
            ("health-1400-light", "populated", Light, (1400., 1509.), Then::Go("health", &[])),
            ("health-conflicts-1400-dark", "conflicts", Dark, (1400., 1509.), Then::Go("health", &[])),
            // Setup (G4d).
            ("setup-1-agents-1400-dark", "fresh", Dark, (1400., 1112.), Then::Go("setup", &[])),
            ("setup-1-agents-1400-light", "fresh", Light, (1400., 1112.), Then::Go("setup", &[])),
            ("setup-2-rules-1400-dark", "fresh", Dark, (1400., 1027.), Then::Go("setup", &["setup-next"])),
            ("setup-2-rules-1400-light", "fresh", Light, (1400., 1027.), Then::Go("setup", &["setup-next"])),
            ("setup-3-categories-1400-dark", "fresh", Dark, (1400., 1449.), Then::Go("setup", &["setup-step-2", "ask-design", "ask-scraping"])),
            ("setup-3-categories-1400-light", "fresh", Light, (1400., 1449.), Then::Go("setup", &["setup-step-2", "ask-design", "ask-scraping"])),
            ("setup-3-other-choices-1400-dark", "fresh", Dark, (1400., 2180.), Then::Go("setup", &["setup-step-2", "ask-design", "ask-scraping", "other-design"])),
            ("setup-3-other-choices-1400-light", "fresh", Light, (1400., 2180.), Then::Go("setup", &["setup-step-2", "ask-design", "ask-scraping", "other-design"])),
            ("setup-4-apps-1400-dark", "fresh", Dark, (1400., 1066.), Then::Go("setup", &["setup-step-2", "ask-design", "ask-scraping", "setup-step-1", "setup-step-3", "app-switch-themespace"])),
            ("setup-4-apps-1400-light", "fresh", Light, (1400., 1066.), Then::Go("setup", &["setup-step-2", "ask-design", "ask-scraping", "setup-step-1", "setup-step-3", "app-switch-themespace"])),
            ("setup-5-ready-1400-dark", "fresh", Dark, (1400., 1179.), Then::Go("setup", &["setup-step-2", "ask-design", "ask-scraping", "setup-step-1", "setup-step-3", "app-switch-themespace", "setup-next"])),
            ("setup-5-ready-1400-light", "fresh", Light, (1400., 1179.), Then::Go("setup", &["setup-step-2", "ask-design", "ask-scraping", "setup-step-1", "setup-step-3", "app-switch-themespace", "setup-next"])),
            ("setup-6-confirm-1400-dark", "fresh", Dark, (1400., 1179.), Then::Go("setup", &["setup-step-2", "ask-design", "ask-scraping", "setup-step-1", "setup-step-3", "app-switch-themespace", "setup-next", "setup-finish"])),
            ("setup-6-confirm-1400-light", "fresh", Light, (1400., 1179.), Then::Go("setup", &["setup-step-2", "ask-design", "ask-scraping", "setup-step-1", "setup-step-3", "app-switch-themespace", "setup-next", "setup-finish"])),
            ("setup-7-again-1400-dark", "populated", Dark, (1400., 1000.), Then::Go("setup", &[])),
            ("setup-7-again-1400-light", "populated", Light, (1400., 1000.), Then::Go("setup", &[])),

            // ---- G4a to G4c
            ("agents-1400-dark", "populated-more", Dark, (1400., 1084.), Then::Go("agents", &[])),
            ("agents-1400-light", "populated-more", Light, (1400., 1084.), Then::Go("agents", &[])),
            ("agents-open-1400-dark", "populated-more", Dark, (1400., 1500.), Then::Go("agents", &["rules-read-personal", "guided-agents"])),
            ("profiles-1400-dark", "populated-more", Dark, (1400., 1257.), Then::Go("profiles", &["profile-holds-work"])),
            ("profiles-1400-light", "populated-more", Light, (1400., 1257.), Then::Go("profiles", &["profile-holds-work"])),
            ("folders-1400-dark", "populated-more", Dark, (1400., 1500.), Then::Go("profiles", &[])),
            ("folders-1400-light", "populated-more", Light, (1400., 1500.), Then::Go("profiles", &[])),
            ("folders-add-1400-dark", "populated-more", Dark, (1400., 1000.), Then::Go("profiles", FOLDER)),
            ("folders-add-1400-light", "populated-more", Light, (1400., 1000.), Then::Go("profiles", FOLDER)),
            ("folders-change-1400-dark", "populated-more", Dark, (1400., 1000.), Then::Go("profiles", &["folder-change-1"])),
            ("profiles-unsaved-1400-dark", "populated-more", Dark, (1400., 1100.), Then::Go("profiles", &["switch-academic"])),
            ("profiles-use-1400-dark", "populated-more", Dark, (1400., 1000.), Then::Go("profiles", &["profile-use-minimal"])),
            ("profiles-save-1400-dark", "populated-more", Dark, (1400., 1000.), Then::Go("profiles", &["profile-save-open", "=client-x"])),
            ("profiles-save-1400-light", "populated-more", Light, (1400., 1000.), Then::Go("profiles", &["profile-save-open", "=client-x"])),
            ("profiles-save-over-1400-dark", "populated-more", Dark, (1400., 1000.), Then::Go("profiles", &["profile-save-open", "=spare", "form-ok"])),
            ("profiles-restore-1400-dark", "populated-more", Dark, (1400., 1000.), Then::Go("profiles", RESTORE)),
            ("profiles-restore-1400-light", "populated-more", Light, (1400., 1000.), Then::Go("profiles", RESTORE)),
            ("profiles-try-1400-dark", "populated-more", Dark, (1400., 1257.), Then::Go("profiles", TRY)),
            ("profiles-try-1400-light", "populated-more", Light, (1400., 1257.), Then::Go("profiles", TRY)),
            ("deploy-1400-dark", "populated-more", Dark, (1400., 1000.), Then::Go("deploy", &["target-read-docs-site"])),
            ("deploy-1400-light", "populated-more", Light, (1400., 1000.), Then::Go("deploy", &["target-read-docs-site"])),
            ("deploy-form-1400-dark", "populated-more", Dark, (1400., 1000.), Then::Go("deploy", &["target-edit-docs-site"])),
            ("deploy-form-1400-light", "populated-more", Light, (1400., 1000.), Then::Go("deploy", &["target-edit-docs-site"])),
            ("deploy-refused-1400-dark", "populated-more", Dark, (1400., 1000.), Then::Go("deploy", REFUSED)),
            ("deploy-refused-1400-light", "populated-more", Light, (1400., 1000.), Then::Go("deploy", REFUSED)),
            ("deploy-save-1400-dark", "populated-more", Dark, (1400., 1000.), Then::Go("deploy", &["target-edit-docs-site", "target-save"])),
            ("deploy-remove-1400-dark", "populated-more", Dark, (1400., 1000.), Then::Go("deploy", &["target-remove-docs-site"])),
            // All skills
            ("all-skills-populated-1400-dark", "populated", Dark, (1400., 1127.), Then::Go("skills", &[])),
            ("all-skills-populated-1400-light", "populated", Light, (1400., 1127.), Then::Go("skills", &[])),
            ("all-skills-conflicts-1400-dark", "conflicts", Dark, (1400., 1000.), Then::Go("skills", &[])),
            ("all-skills-conflicts-1400-light", "conflicts", Light, (1400., 1000.), Then::Go("skills", &[])),
            ("all-skills-unsaved-1400-dark", "populated", Dark, (1400., 1127.), Then::Go("skills", &["toggle-eb84c511a842", "toggle-4c8b9643209b"])),
            ("all-skills-filter-1400-dark", "populated", Dark, (1400., 1127.), Then::Go("skills", &["skills-scope"])),
            ("all-skills-populated-760-dark", "populated", Dark, (760., 1400.), Then::Go("skills", &[])),
            // Claude plugins and Connected apps
            ("plugins-1400-dark", "conflicts", Dark, (1400., 1000.), Then::Go("plugins", &[])),
            ("plugins-1400-light", "conflicts", Light, (1400., 1000.), Then::Go("plugins", &[])),
            ("plugins-unsaved-1400-dark", "conflicts", Dark, (1400., 1000.), Then::Go("plugins", &["fix-frontend-design@claude-plugins-official"])),
            ("plugins-760-dark", "conflicts", Dark, (760., 800.), Then::Go("plugins", &[])),
            ("connected-apps-1400-dark", "populated", Dark, (1400., 1128.), Then::Go("connectors", &[])),
            ("connected-apps-1400-light", "populated", Light, (1400., 1128.), Then::Go("connectors", &[])),
            ("connected-apps-unsaved-1400-dark", "populated", Dark, (1400., 1128.), Then::Go("connectors", &["app-switch-android-agent-lab", "app-switch-themespace"])),
            // ---- G5: the search palette
            ("palette-open-1400-dark", "populated", Dark, (1400., 900.), Then::Go("home", &["search"])),
            ("palette-open-1400-light", "populated", Light, (1400., 900.), Then::Go("home", &["search"])),
            ("palette-design-1400-dark", "populated", Dark, (1400., 900.), Then::Go("home", &["^secondary-k", "=design"])),
            ("palette-design-1400-light", "populated", Light, (1400., 900.), Then::Go("home", &["^secondary-k", "=design"])),
        ];

        let only = std::env::args().nth(2).unwrap_or_default();
        for (name, scenario, mode, (w, h), then) in shots.into_iter().filter(|s| s.0.contains(&only)) {
            // `populated-more` is the populated scenario with what tests/shots.ts adds to it.
            let golden_of = scenario.trim_end_matches("-more");
            let golden = |file: &str| std::fs::read_to_string(common::repo(&format!("tests/fixtures/panel/scenarios/{file}.json"))).unwrap();
            let dry = |args: &[&str]| format!("{} --dry-run --json", args.join(" "));
            let (restoring, applying) = (dry(restore), dry(&["stack", "apply"]));
            let mut answers = vec![
                ("status --json", golden(&format!("{golden_of}/status"))),
                ("health --json", golden(&format!("{golden_of}/health"))),
                (restoring.as_str(), golden("populated/steps-backup-restore")),
                (applying.as_str(), golden("interrupted/steps-apply")),
                ("skills show unslop:unslop --json", golden("offline/show-uncached")),
            ];
            if let (Then::Go(..), Some(more)) = (&then, said.get(scenario)) {
                answers.extend(more.iter().map(|(args, out)| (args.as_str(), out.clone())));
            }
            common::record(&iso, &answers);
            let mut opened: Option<Entity<Panel>> = None;
            let window = cx
                .update(|cx| {
                    Theme::change(mode, None, cx);
                    let options = WindowOptions {
                        window_bounds: Some(WindowBounds::Windowed(Bounds { origin: Point::default(), size: size(px(w), px(h)) })),
                        focus: false,
                        show: false,
                        ..Default::default()
                    };
                    let panel = cx.new(|cx| Panel::new(Cli::from_env(), cx));
                    gpui_kit::open_window(options, cx, |window, cx| cx.new(|cx| Shell::new(panel.clone(), window, cx))).map(|(window, _)| {
                        opened = Some(panel);
                        window
                    })
                })
                .unwrap();
            let panel = opened.unwrap();
            cx.run_until_parked();
            match then {
                Then::Nothing => {}
                Then::Go(route, presses) => {
                    cx.update(|cx| panel.update(cx, |p, cx| p.go(route, cx)));
                    cx.run_until_parked();
                    for id in presses {
                        if let Some(route) = id.strip_prefix('#') {
                            cx.update(|cx| panel.update(cx, |p, cx| p.go(route.to_owned(), cx)));
                            cx.run_until_parked();
                            continue;
                        }
                        cx.update_window(window, |_, w, cx| {
                            w.render_frame(cx);
                            match (id.strip_prefix('='), id.strip_prefix('^')) {
                                (Some(text), _) => w.input(text, cx),
                                (_, Some(key)) => w.press(key, cx),
                                _ => w.click(gpui_kit::SharedString::from(*id), cx),
                            }
                        })
                        .unwrap();
                        cx.run_until_parked();
                        // The drawer slides in before anything in it can be pressed.
                        cx.update_window(window, |_, w, cx| w.render_frame(cx)).unwrap();
                        cx.advance_clock(std::time::Duration::from_millis(200));
                    }
                }
                Then::Ask(args) => {
                    let command = Command { args: args.iter().map(|a| a.to_string()).collect(), input: None };
                    let ask = Ask::new(words::step("restore").unwrap());
                    cx.update(|cx| panel.update(cx, |p, cx| p.act(command, ask, cx)));
                }
                Then::Fail(fix) => {
                    for id in [fix, "confirm-ok"] {
                        cx.update_window(window, |_, w, cx| {
                            w.render_frame(cx);
                            w.click(id, cx);
                        })
                        .unwrap();
                        cx.run_until_parked();
                    }
                }
            }
            cx.run_until_parked();
            // Switches and radios finish their short transitions, on the app's clock and the wall's.
            cx.update_window(window, |_, window, cx| window.render_frame(cx)).unwrap();
            let transition = std::time::Duration::from_millis(400);
            cx.advance_clock(transition);
            std::thread::sleep(transition);
            cx.run_until_parked();
            for _ in 0..2 {
                cx.update_window(window, |_, window, cx| window.render_frame(cx)).unwrap();
            }
            let image = cx
                .capture_screenshot(window)
                .expect("offscreen rendering (set VK_ICD_FILENAMES to lavapipe if no GPU)");
            let path = out.join(format!("{name}.png"));
            image.save(&path).unwrap();
            println!("wrote {}", path.display());
            cx.update_window(window, |_, window, _| window.remove_window()).unwrap();
        }
        std::fs::remove_dir_all(iso.home.parent().unwrap()).ok();
    }
}
