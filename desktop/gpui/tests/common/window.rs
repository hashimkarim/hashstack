//! The real window over whatever CLI the environment names (`common::record`):
//! opens it as main.rs does, presses what is in it and reads what it says.
use std::time::Duration;

use gpui_kit::test::{TestQueryExt as _, TestWindowExt as _};
use gpui_kit::{AnyWindowHandle, App, AppContext as _, Bounds, Entity, Point, SharedString, TestAppContext, Window, WindowBounds, WindowOptions, px, size};
use hashstack_desktop::cli::Cli;
use hashstack_desktop::panel::Panel;
use hashstack_desktop::theme;
use hashstack_desktop::ui::Shell;
use serde_json::{Value, json};

pub struct Ui {
    pub window: AnyWindowHandle,
    pub panel: Entity<Panel>,
}

/// Opens the window. Nothing runs until the test lets it.
pub fn open(cx: &mut TestAppContext) -> Ui {
    open_at(cx, 2400.)
}

/// `open`, in a window this high.
pub fn open_at(cx: &mut TestAppContext, height: f32) -> Ui {
    cx.update(|cx| {
        gpui_kit::init(cx);
        theme::init(cx);
        let panel = cx.new(|cx| Panel::new(Cli::from_env(), cx));
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds { origin: Point::default(), size: size(px(1400.), px(height)) })),
            ..Default::default()
        };
        let (window, _) = gpui_kit::open_window(options, cx, |window, cx| cx.new(|cx| Shell::new(panel.clone(), window, cx))).unwrap();
        Ui { window, panel }
    })
}

/// Opens the window at this page, and waits for the CLI.
pub fn open_page(cx: &mut TestAppContext, route: &str) -> Ui {
    let ui = open(cx);
    ui.settle(cx);
    ui.panel.update(cx, |p, cx| p.go(route.to_owned(), cx));
    ui.settle(cx);
    ui
}

impl Ui {
    /// Draws a frame, then does this in the window.
    pub fn with<R>(&self, cx: &mut TestAppContext, of: impl FnOnce(&mut Window, &mut App) -> R) -> R {
        cx.update_window(self.window, |_, w, cx| {
            w.render_frame(cx);
            of(w, cx)
        })
        .unwrap()
    }

    /// Waits until the CLI has answered everything that was asked. It runs as a real child process on a background task.
    pub fn settle(&self, cx: &mut TestAppContext) {
        cx.run_until_parked();
        let (read, listing, checking, output) = self.panel.read_with(cx, |p, _| (p.status().is_some(), p.listing_now(), p.checking(), p.output().is_none_or(|o| o.code.is_some())));
        assert!(read && !listing && output, "the CLI never answered");
        let route = self.route(cx);
        assert!(!checking || !(route == "home" || route.starts_with("cat-")), "health never answered");
    }

    /// Lets the app's clock run, then everything that was due.
    pub fn wait(&self, cx: &mut TestAppContext, ms: u64) {
        cx.executor().advance_clock(Duration::from_millis(ms));
        cx.run_until_parked();
    }

    // ---------------------------------------------------------------- what is pressed

    /// Clicks the element with this id; what that asks for isn't answered yet.
    pub fn click(&self, cx: &mut TestAppContext, id: &str) {
        let id = SharedString::from(id.to_owned());
        self.with(cx, |w, cx| w.click(id, cx));
    }

    /// Clicks it, then waits for what that asked the CLI.
    pub fn press(&self, cx: &mut TestAppContext, id: &str) {
        self.click(cx, id);
        self.settle(cx);
    }

    /// Presses a key, where the focus is.
    pub fn key(&self, cx: &mut TestAppContext, key: &str) {
        self.with(cx, |w, cx| w.press(key, cx));
        self.settle(cx);
    }

    /// Types where the focus is.
    pub fn input(&self, cx: &mut TestAppContext, text: &str) {
        self.with(cx, |w, cx| w.input(text, cx));
        self.settle(cx);
    }

    /// Types into the field with this id; nothing it starts has run yet.
    pub fn type_into(&self, cx: &mut TestAppContext, id: &'static str, text: &str) {
        self.with(cx, |w, cx| {
            w.click(id, cx);
            w.input(text, cx);
        });
    }

    /// Opens the select with this id and takes the option `down` places below the one it has.
    pub fn choose(&self, cx: &mut TestAppContext, id: &'static str, down: usize) {
        self.with(cx, |w, cx| {
            w.within(id).click("input", cx);
            for _ in 0..down {
                w.press("down", cx);
            }
            w.press("enter", cx);
        });
    }

    /// Says yes to the steps shown; what ran must have worked.
    pub fn confirm(&self, cx: &mut TestAppContext) {
        self.press(cx, "confirm-ok");
        let out = self.panel.read_with(cx, |p, _| p.output().cloned()).expect("nothing ran");
        assert_eq!(out.code, Some(0), "{}", out.text);
        self.press(cx, "activity-close");
    }

    // ---------------------------------------------------------------- what it says

    pub fn route(&self, cx: &mut TestAppContext) -> String {
        self.panel.read_with(cx, |p, _| p.route().to_string())
    }

    /// The unsaved changes, as JSON.
    pub fn unsaved(&self, cx: &mut TestAppContext) -> Value {
        self.panel.read_with(cx, |p, _| json!(p.unsaved.intents()))
    }

    /// The accessible name of the element with this id, or None when it isn't shown.
    pub fn label(&self, cx: &mut TestAppContext, id: &str) -> Option<String> {
        let id = SharedString::from(id.to_owned());
        self.with(cx, |w, _| w.try_find(id).map(|e| e.label().unwrap_or_default().to_owned()))
    }

    /// Whether the switch with this id is on.
    pub fn on(&self, cx: &mut TestAppContext, id: &str) -> bool {
        let id = SharedString::from(id.to_owned());
        self.with(cx, |w, _| w.find(id).checked().expect("a switch"))
    }

    /// The elements whose ids start with `prefix`, top to bottom, then left to right: the rest of the id, and the label.
    pub fn labels(&self, cx: &mut TestAppContext, prefix: &str) -> Vec<(String, String)> {
        self.with(cx, |w, _| w.elements().iter().filter_map(|e| Some((e.path().last()?.to_string().strip_prefix(prefix)?.to_owned(), e.label().unwrap_or_default().to_owned()))).collect())
    }

    /// Those ids alone.
    pub fn ids(&self, cx: &mut TestAppContext, prefix: &str) -> Vec<String> {
        self.labels(cx, prefix).into_iter().map(|(id, _)| id).collect()
    }

    /// The pending action's steps, as the confirm shows them.
    pub fn steps(&self, cx: &mut TestAppContext) -> Vec<String> {
        self.labels(cx, "step-").into_iter().map(|(_, text)| text).collect()
    }
}
