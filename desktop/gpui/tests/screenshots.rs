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
    use hashstack_desktop::category::{CategoryPage, Draft};
    use hashstack_desktop::cli::Cli;
    use hashstack_desktop::model;
    use hashstack_desktop::ui::{Output, Panel, Pending};

    const FIXTURE: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/status.json");
    const DESIGN_OFF: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/steps-set-design-off.json");

    /// The Design page (the G0 spike), with a draft and its steps when given.
    type Page = Option<(Draft, Option<model::Preview>)>;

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

        let coding = state.categories.iter().find(|b| b.name == "coding").unwrap().clone();
        let verb = model::verb(&coding).unwrap();
        let status: model::Status = serde_json::from_str(FIXTURE).unwrap();
        let design_off: model::Preview = serde_json::from_str(DESIGN_OFF).unwrap();
        let shots: Vec<(&str, ThemeMode, Option<Pending>, Option<Output>, Page)> = vec![
            ("gpui-light", ThemeMode::Light, None, None, None),
            ("gpui-dark", ThemeMode::Dark, None, None, None),
            ("gpui-design-light", ThemeMode::Light, None, None, Some((Draft::None, None))),
            ("gpui-design-steps-dark", ThemeMode::Dark, None, None, Some((Draft::Choose("off".into()), Some(design_off)))),
            (
                "gpui-confirm",
                ThemeMode::Light,
                Some(Pending {
                    title: format!("{verb} {}?", coding.title),
                    detail: model::confirm_text(&coding),
                    verb: verb.into(),
                    args: model::command(&coding),
                }),
                None,
                None,
            ),
            (
                "gpui-output-failed",
                ThemeMode::Dark,
                None,
                Some(Output {
                    command: "hashstack stack set coding dzhng-skills --yes".into(),
                    code: Some(1),
                    text: "1 step:\n  install  write-spec, review from dzhng/skills@c363ed386ec7\nfailed   install  write-spec, review from dzhng/skills@c363ed386ec7: npx exited 1\nyour choices are saved; `hashstack stack apply` finishes the job once the problem is fixed".into(),
                }),
                None,
            ),
        ];

        for (name, mode, pending, output, page) in shots {
            let state = state.clone();
            let status = status.clone();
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
                        let page = page.map(|(draft, preview)| {
                            cx.new(|_| {
                                let mut page = CategoryPage::with_status(cli.clone(), "design".into(), Some(Ok(status)));
                                page.set_draft(draft);
                                page.set_preview(preview.map(Ok));
                                page
                            })
                        });
                        cx.new(|_| {
                            let mut p = Panel::with_state(cli, Some(Ok(state)));
                            p.set_pending(pending);
                            p.set_output(output);
                            p.set_page(page);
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
