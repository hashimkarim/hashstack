//! The real window over the CLI, for the tests of one page: opens it as
//! main.rs does, presses what is in it and reads what it says.
#![allow(dead_code)]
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

/// Opens the window on Home. Nothing runs until the test lets it.
pub fn open(cx: &mut TestAppContext) -> Ui {
    cx.update(|cx| {
        gpui_kit::init(cx);
        theme::init(cx);
        let panel = cx.new(|cx| Panel::new(Cli::from_env(), cx));
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds { origin: Point::default(), size: size(px(1400.), px(2400.)) })),
            ..Default::default()
        };
        let (window, _) = gpui_kit::open_window(options, cx, |window, cx| cx.new(|cx| Shell::new(panel.clone(), window, cx))).unwrap();
        Ui { window, panel }
    })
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

    pub fn click(&self, cx: &mut TestAppContext, id: &str) {
        let id = SharedString::from(id.to_owned());
        self.with(cx, |w, cx| w.click(id, cx));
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

    /// The ids shown that start with `prefix`, top to bottom, without it.
    pub fn ids(&self, cx: &mut TestAppContext, prefix: &str) -> Vec<String> {
        self.with(cx, |w, _| w.elements().iter().filter_map(|e| e.path().last()?.to_string().strip_prefix(prefix).map(String::from)).collect())
    }

    /// Types into the field with this id.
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

    /// The unsaved changes, as JSON.
    pub fn unsaved(&self, cx: &mut TestAppContext) -> Value {
        self.panel.read_with(cx, |p, _| json!(p.unsaved.intents()))
    }

    /// Lets the app's clock run, then everything that was due.
    pub fn wait(&self, cx: &mut TestAppContext, ms: u64) {
        cx.executor().advance_clock(Duration::from_millis(ms));
        cx.run_until_parked();
    }
}
