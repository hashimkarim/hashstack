//! Screenshots of the real window, drawn by GPUI's offscreen WGPU renderer:
//! no compositor, no window on any desktop. Lavapipe (Mesa's software
//! Vulkan) works without a GPU. The CLI's answers are the fixtures' goldens,
//! under a throwaway HOME:
//!
//! ```text
//! VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json \
//!   cargo test --test screenshots -- OUT_DIR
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
    use hashstack_desktop::category::Draft;
    use hashstack_desktop::cli::Cli;
    use hashstack_desktop::panel::{Ask, Panel};
    use hashstack_desktop::theme;
    use hashstack_desktop::ui::{Page, Shell};
    use hashstack_desktop::words;

    use super::common;

    /// What is done after the window opened, before the picture.
    enum Then {
        Nothing,
        Open(&'static str),
        /// Press this button, then read what it brings.
        Press(&'static str),
        /// The Design page with a choice that isn't applied yet.
        Draft,
        /// Preview this command, with its golden steps.
        Ask(&'static [&'static str]),
        /// Press this fix and say yes: the real CLI runs it, and the fake skills CLI fails it.
        Fail(&'static str),
    }

    pub fn run() {
        let out = PathBuf::from(std::env::args().nth(1).unwrap_or_else(|| "screenshots".into()));
        std::fs::create_dir_all(&out).unwrap();
        let iso = common::isolate("shots");
        // A stack whose last install never succeeds, for `Then::Fail`.
        // SAFETY: `iso` holds the environment's turn, and nothing else runs yet.
        unsafe { std::env::set_var("HASHSTACK_FAKE_FAIL_REPO", "heydamir/unslop") };
        let failed = Cli::from_env().run(&["stack", "set", "design", "frontend-design-unslop", "--yes"].map(String::from), None);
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
            ("home-more-1400-dark", "conflicts", Dark, (1400., 1300.), Then::Press("attention-more")),
            ("home-fresh-1400-light", "fresh", Light, (1400., 1036.), Then::Nothing),
            ("home-populated-760-dark", "populated", Dark, (760., 1400.), Then::Nothing),
            ("confirm-destructive-1400-dark", "populated", Dark, (1400., 1000.), Then::Ask(restore)),
            ("confirm-destructive-1400-light", "populated", Light, (1400., 1000.), Then::Ask(restore)),
            ("activity-stopped-1400-dark", "interrupted", Dark, (1400., 1000.), Then::Fail("fix-unfinishedApply")),
            ("activity-stopped-1400-light", "interrupted", Light, (1400., 1000.), Then::Fail("fix-unfinishedApply")),
            ("design-draft-1400-dark", "populated", Dark, (1400., 1000.), Then::Draft),
            ("not-built-1400-light", "populated", Light, (1400., 600.), Then::Open("agents")),
        ];

        for (name, scenario, mode, (w, h), then) in shots {
            let golden = |file: &str| std::fs::read_to_string(common::repo(&format!("tests/fixtures/panel/scenarios/{file}.json"))).unwrap();
            let dry = |args: &[&str]| format!("{} --dry-run --json", args.join(" "));
            common::record(
                &iso,
                &[
                    ("status --json", golden(&format!("{scenario}/status"))),
                    ("health --json", golden(&format!("{scenario}/health"))),
                    (&dry(restore), golden("populated/steps-backup-restore")),
                    (&dry(&["stack", "apply"]), golden("interrupted/steps-apply")),
                ],
            );
            let mut opened: Option<(Entity<Shell>, Entity<Panel>)> = None;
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
                    gpui_kit::open_window(options, cx, |window, cx| cx.new(|cx| Shell::new(panel.clone(), window, cx))).map(|(window, shell)| {
                        opened = Some((shell, panel));
                        window
                    })
                })
                .unwrap();
            let (shell, panel) = opened.unwrap();
            cx.run_until_parked();
            match then {
                Then::Nothing => {}
                Then::Open(route) => cx.update(|cx| panel.update(cx, |p, cx| p.go(route, cx))),
                Then::Press(id) => cx
                    .update_window(window, |_, w, cx| {
                        w.render_frame(cx);
                        w.click(id, cx);
                    })
                    .unwrap(),
                Then::Draft => cx.update(|cx| {
                    panel.update(cx, |p, cx| p.go("cat-design", cx));
                    cx.defer(move |cx| {
                        if let Page::Category(page) = shell.read(cx).page() {
                            page.clone().update(cx, |page, cx| page.edit(Draft::Choose("off".into()), cx));
                        }
                    });
                }),
                Then::Ask(args) => {
                    let command = Command { args: args.iter().map(|a| a.to_string()).collect(), input: None };
                    let ask = Ask { ok: words::step("restore").unwrap().into(), empty: "".into(), ended: Box::new(|_, _| {}) };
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
