//! The window's interactive path, end to end: a real Panel over the real CLI
//! under a throwaway HOME, with the fake skills CLI first. Load, click a
//! category's switch, confirm, and check the output and the new state.
mod common;
use gpui_kit::test::TestWindowExt as _;
use gpui_kit::{AppContext as _, Bounds, Point, SharedString, TestAppContext, WindowBounds, WindowOptions, px, size};
use hashstack_desktop::cli::Cli;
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
