//! The real window in a test, over whatever CLI the environment names (`common::record`).
use gpui_kit::test::{TestQueryExt as _, TestWindowExt as _};
use gpui_kit::{AnyWindowHandle, AppContext as _, Bounds, Entity, Point, SharedString, TestAppContext, WindowBounds, WindowOptions, px, size};
use hashstack_desktop::cli::Cli;
use hashstack_desktop::panel::Panel;
use hashstack_desktop::theme;
use hashstack_desktop::ui::Shell;

pub struct Ui {
    pub window: AnyWindowHandle,
    pub panel: Entity<Panel>,
}

/// Opens the window as main.rs does, at this page, and waits for the CLI.
pub fn open(cx: &mut TestAppContext, route: &str) -> Ui {
    let ui = cx.update(|cx| {
        gpui_kit::init(cx);
        theme::init(cx);
        let panel = cx.new(|cx| Panel::new(Cli::from_env(), cx));
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds { origin: Point::default(), size: size(px(1400.), px(2400.)) })),
            ..Default::default()
        };
        let (window, _) = gpui_kit::open_window(options, cx, |window, cx| cx.new(|cx| Shell::new(panel.clone(), window, cx))).unwrap();
        Ui { window, panel }
    });
    ui.settle(cx);
    ui.panel.update(cx, |p, cx| p.go(route.to_owned(), cx));
    ui.settle(cx);
    ui
}

impl Ui {
    /// Waits until the CLI has answered everything that was asked. It runs as a real child process on a background task.
    pub fn settle(&self, cx: &mut TestAppContext) {
        cx.run_until_parked();
        assert!(self.panel.read_with(cx, |p, _| p.status().is_some() && p.output().is_none_or(|o| o.code.is_some())), "the CLI never answered");
    }

    /// Presses the element with this id, and waits for what it asked.
    pub fn click(&self, cx: &mut TestAppContext, id: &str) {
        let id = SharedString::from(id.to_owned());
        cx.update_window(self.window, |_, w, cx| {
            w.render_frame(cx);
            w.click(id, cx);
        })
        .unwrap();
        self.settle(cx);
    }

    /// Presses a key, where the focus is.
    pub fn press(&self, cx: &mut TestAppContext, key: &str) {
        cx.update_window(self.window, |_, w, cx| {
            w.render_frame(cx);
            w.press(key, cx);
        })
        .unwrap();
        self.settle(cx);
    }

    /// Types where the focus is.
    pub fn input(&self, cx: &mut TestAppContext, text: &str) {
        cx.update_window(self.window, |_, w, cx| {
            w.render_frame(cx);
            w.input(text, cx);
        })
        .unwrap();
        self.settle(cx);
    }

    /// Says yes to the steps shown; what ran must have worked.
    pub fn confirm(&self, cx: &mut TestAppContext) {
        self.click(cx, "confirm-ok");
        let out = self.panel.read_with(cx, |p, _| p.output().cloned()).expect("nothing ran");
        assert_eq!(out.code, Some(0), "{}", out.text);
        self.click(cx, "activity-close");
    }

    /// The accessible name of the element with this id, or None when it isn't shown.
    pub fn label(&self, cx: &mut TestAppContext, id: &str) -> Option<String> {
        let id = SharedString::from(id.to_owned());
        cx.update_window(self.window, |_, w, cx| {
            w.render_frame(cx);
            w.try_find(id).map(|e| e.label().unwrap_or_default().to_owned())
        })
        .unwrap()
    }

    /// The labels of the elements whose ids start with `prefix`, by the rest of their id, top to bottom.
    pub fn labels(&self, cx: &mut TestAppContext, prefix: &str) -> Vec<(String, String)> {
        cx.update_window(self.window, |_, w, cx| {
            w.render_frame(cx);
            w.elements().iter().filter_map(|e| Some((e.path().last()?.to_string().strip_prefix(prefix)?.to_owned(), e.label().unwrap_or_default().to_owned()))).collect()
        })
        .unwrap()
    }

    /// The pending action's steps, as the confirm shows them.
    pub fn steps(&self, cx: &mut TestAppContext) -> Vec<String> {
        self.labels(cx, "step-").into_iter().map(|(_, text)| text).collect()
    }
}
