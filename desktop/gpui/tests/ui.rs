//! The window's interactive path, end to end: a real Panel over the real CLI
//! under a throwaway HOME, with the fake skills CLI first. Load, click a
//! category's switch, confirm, and check the output and the new state.
mod common;
use gpui_kit::test::TestWindowExt as _;
use gpui_kit::{AppContext as _, Bounds, Point, SharedString, TestAppContext, WindowBounds, WindowOptions, px, size};
use hashstack_desktop::cli::Cli;
use hashstack_desktop::category::Draft;
use hashstack_desktop::model::Mode;
use hashstack_desktop::ui::Panel;

fn academic_on(panel: &Panel) -> bool {
    match panel.state() {
        Some(Ok(s)) => s.categories.iter().any(|c| c.name == "academic" && c.on),
        other => panic!("state not loaded: {:?}", other.map(|r| r.as_ref().err())),
    }
}

#[gpui_kit::test]
fn clicking_a_category_asks_first_then_runs_the_cli(cx: &mut TestAppContext) {
    let iso = common::isolate("ui");
    cx.update(gpui_kit::init);

    let (window, panel) = cx.update(|cx| {
        gpui_kit::open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(Bounds { origin: Point::default(), size: size(px(1280.), px(2400.)) })),
                ..Default::default()
            },
            cx,
            |_, cx| cx.new(|cx| Panel::new(Cli::from_env(), cx)),
        )
        .unwrap()
    });
    let click = |cx: &mut TestAppContext, id: &str| {
        let id = SharedString::from(id.to_owned());
        cx.update_window(window, |_, w, cx| {
            w.render_frame(cx);
            w.click(id, cx);
        })
        .unwrap();
    };
    let settle = |cx: &mut TestAppContext| {
        // The CLI runs as a real child process on a background task: give it wall time.
        for _ in 0..200 {
            cx.run_until_parked();
            if panel.read_with(cx, |p, _| p.state().is_some() && p.output().is_none_or(|o| o.code.is_some())) {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        panic!("the CLI never answered");
    };

    settle(cx);
    assert!(!panel.read_with(cx, |p, _| academic_on(p)), "a fresh HOME has it off");

    click(cx, "category-academic");
    let pending = panel.read_with(cx, |p, _| p.pending().map(|p| (p.title.clone(), p.args.clone())));
    let (title, args) = pending.expect("clicking asks before running");
    assert_eq!(title, "Turn on Academic / thesis?");
    assert_eq!(args, ["stack", "set", "academic", "thesis-skills", "--yes"]);
    assert!(!panel.read_with(cx, |p, _| academic_on(p)), "nothing runs before the yes");

    click(cx, "confirm");
    settle(cx);
    let (code, command) = panel.read_with(cx, |p, _| {
        let o = p.output().expect("output shown");
        (o.code, o.command.clone())
    });
    assert_eq!(code, Some(0));
    assert_eq!(command, "hashstack stack set academic thesis-skills --yes");
    assert_eq!(common::npx_calls(&iso.log), 1, "the install ran through the fake skills CLI");
    assert!(panel.read_with(cx, |p, _| academic_on(p)), "the row reflects the new state");
    std::fs::remove_dir_all(iso.home.parent().unwrap()).ok();
}

#[gpui_kit::test]
fn the_design_page_previews_before_it_applies(cx: &mut TestAppContext) {
    let iso = common::isolate("ui-design");
    cx.update(gpui_kit::init);
    let cli = Cli::from_env();
    let (window, panel) = cx.update(|cx| {
        gpui_kit::open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(Bounds { origin: Point::default(), size: size(px(1280.), px(2400.)) })),
                ..Default::default()
            },
            cx,
            |_, cx| cx.new(|cx| Panel::new(Cli::from_env(), cx)),
        )
        .unwrap()
    });
    let click = |cx: &mut TestAppContext, id: &str| {
        let id = SharedString::from(id.to_owned());
        cx.update_window(window, |_, w, cx| {
            w.render_frame(cx);
            w.click(id, cx);
        })
        .unwrap();
    };
    // The CLI runs as a real child process on a background task: give it wall time.
    let wait = |cx: &mut TestAppContext, done: &dyn Fn(&mut TestAppContext) -> bool| {
        for _ in 0..400 {
            cx.run_until_parked();
            if done(cx) {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        panic!("the CLI never answered");
    };
    let design_mode = |cli: &Cli| cli.status().unwrap().stack.categories.into_iter().find(|c| c.id == "design").unwrap().mode;

    wait(cx, &|cx| panel.read_with(cx, |p, _| p.state().is_some()));
    click(cx, "open-design");
    let page = panel.read_with(cx, |p, _| p.page().cloned()).expect("the Design page opens");
    wait(cx, &|cx| page.read_with(cx, |p, _| p.status().is_some()));

    click(cx, "choice-frontend-design-unslop");
    assert_eq!(page.read_with(cx, |p, _| p.draft().clone()), Draft::Choose("frontend-design-unslop".into()));
    click(cx, "apply-changes");
    wait(cx, &|cx| page.read_with(cx, |p, _| p.preview().is_some() && !p.busy()));
    let preview = page.read_with(cx, |p, _| p.preview().unwrap().clone()).expect("the steps");
    assert_eq!(preview.intents.unwrap()[0].label, "Design: frontend-design + unslop", "one choose intent, in the CLI's words");
    let steps = preview.steps;
    assert!(!steps.is_empty() && steps.iter().all(|s| s.kind == "install"), "{steps:?}");
    assert_eq!(common::npx_calls(&iso.log), 0, "the preview installs nothing");
    assert_eq!(design_mode(&cli), Mode::Off, "the preview saves nothing");

    click(cx, "apply");
    wait(cx, &|cx| page.read_with(cx, |p, _| p.output().is_some() && !p.busy()));
    let (code, output) = page.read_with(cx, |p, _| p.output().map(|o| (o.code, o.output.clone())).unwrap());
    assert_eq!(code, 0, "{output}");
    assert!(common::npx_calls(&iso.log) > 0, "the install ran through the fake skills CLI");
    assert_eq!(design_mode(&cli), Mode::Preset("frontend-design-unslop".into()));
    assert_eq!(page.read_with(cx, |p, _| p.draft().clone()), Draft::None, "an applied change is no longer unsaved");
    std::fs::remove_dir_all(iso.home.parent().unwrap()).ok();
}
