//! Screenshots of the real window, drawn by GPUI's offscreen WGPU renderer:
//! no compositor, no window on any desktop. Lavapipe (Mesa's software
//! Vulkan) works without a GPU:
//!
//! ```text
//! VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json \
//!   cargo test --test screenshots -- OUT_DIR
//! ```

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
    use gpui_kit::{AppContext as _, Bounds, HeadlessAppContext, Point, WindowBounds, WindowOptions, px, size};
    use hashstack_desktop::cli::Cli;
    use hashstack_desktop::model;
    use hashstack_desktop::ui::{Output, Panel, Pending};

    const FIXTURE: &str = include_str!("fixtures/state.json");

    pub fn run() {
        let out = PathBuf::from(std::env::args().nth(1).unwrap_or_else(|| "screenshots".into()));
        std::fs::create_dir_all(&out).unwrap();
        let mut cx = HeadlessAppContext::with_platform(
            gpui_kit::platform::current_platform(true).text_system(),
            Arc::new(gpui_kit::assets::Assets),
            gpui_kit::platform::current_headless_renderer,
        );
        cx.update(gpui_kit::init);
        let state = model::parse(FIXTURE).unwrap();
        let cli = Cli { node: Err("screenshots never run the CLI".into()), script: PathBuf::from("/nonexistent") };

        let coding = state.bundles.iter().find(|b| b.name == "coding").unwrap().clone();
        let shots: Vec<(&str, ThemeMode, Option<Pending>, Option<Output>)> = vec![
            ("gpui-light", ThemeMode::Light, None, None),
            ("gpui-dark", ThemeMode::Dark, None, None),
            (
                "gpui-confirm",
                ThemeMode::Light,
                Some(Pending {
                    title: format!("{} {}?", model::verb(&coding), coding.title),
                    detail: model::confirm_text(&coding),
                    verb: model::verb(&coding).into(),
                    args: model::command(&coding),
                }),
                None,
            ),
            (
                "gpui-output-failed",
                ThemeMode::Dark,
                None,
                Some(Output {
                    command: "hashstack enable coding --yes".into(),
                    code: Some(1),
                    text: "-> dzhng/skills\n   needs Node.js (npx) on PATH.\n\nnot enabled: coding (an install was declined or failed — rerun when ready)".into(),
                }),
            ),
        ];

        for (name, mode, pending, output) in shots {
            let state = state.clone();
            let cli = cli.clone();
            let handle = cx
                .update(|cx| {
                    Theme::change(mode, None, cx);
                    let options = WindowOptions {
                        window_bounds: Some(WindowBounds::Windowed(Bounds { origin: Point::default(), size: size(px(1280.), px(860.)) })),
                        focus: false,
                        show: false,
                        ..Default::default()
                    };
                    gpui_kit::open_window(options, cx, move |_, cx| {
                        cx.new(|_| {
                            let mut p = Panel::with_state(cli, Some(Ok(state)));
                            p.set_pending(pending);
                            p.set_output(output);
                            p
                        })
                    })
                    .map(|(h, _)| h)
                })
                .unwrap();
            for _ in 0..2 {
                cx.update_window(handle, |_, window, cx| window.render_frame(cx)).unwrap();
            }
            let image = cx
                .capture_screenshot(handle)
                .expect("offscreen rendering (set VK_ICD_FILENAMES to lavapipe if no GPU)");
            let path = out.join(format!("{name}.png"));
            image.save(&path).unwrap();
            println!("wrote {}", path.display());
            cx.update_window(handle, |_, window, _| window.remove_window()).unwrap();
        }
    }
}
