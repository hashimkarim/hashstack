#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use gpui_kit::*;
use hashstack_desktop::{cli::Cli, panel::Panel, theme, ui::Shell};

fn main() {
    gpui_kit::application().run(|cx| {
        gpui_kit::init(cx);
        theme::init(cx);
        cx.on_window_closed(|cx, _| {
            if cx.windows().is_empty() {
                cx.quit();
            }
        })
        .detach();
        let options = WindowOptions {
            titlebar: Some(TitlebarOptions { title: Some("hashstack".into()), ..Default::default() }),
            window_bounds: Some(WindowBounds::Windowed(Bounds::centered(None, size(px(1280.), px(860.)), cx))),
            // Narrower, the rail would leave Home no room.
            window_min_size: Some(size(px(760.), px(480.))),
            ..Default::default()
        };
        let panel = cx.new(|cx| Panel::new(Cli::from_env(), cx));
        gpui_kit::open_window(options, cx, |window, cx| {
            cx.new(|cx| {
                let mut shell = Shell::new(panel, window, cx);
                shell.follow_system_theme(window, cx);
                shell
            })
        })
            .expect("could not open the hashstack window");
        cx.activate(true);
    });
}
