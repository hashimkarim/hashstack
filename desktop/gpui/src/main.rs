#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use gpui_kit::*;
use hashstack_desktop::{cli::Cli, panel::Panel, theme, ui::Shell};

/// gpui draws a missing icon as nothing, so an app without these files just looks emptier.
fn with_icons(app: Application) -> Application {
    app.with_assets(gpui_kit::assets::Assets)
}

fn main() {
    with_icons(gpui_kit::application()).run(|cx| {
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

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use gpui_kit::{Application, platform::current_platform};

    #[test]
    fn the_app_carries_its_icons() {
        super::with_icons(Application::with_platform(current_platform(true))).run(|cx| {
            let icon = cx.asset_source().load("icons/search.svg");
            // The loop drops a quit asked for before it starts.
            cx.spawn(async |cx| cx.update(|cx| cx.quit())).detach();
            assert!(icon.is_ok_and(|svg| svg.is_some()), "icons/search.svg did not load");
        });
    }
}
