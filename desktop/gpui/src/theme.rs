//! The web panel's colours (web/src/index.css) as a gpui-component theme, so
//! both windows read as one product, and the colours that only say who put a
//! part of the ruler there. `theme.group_box` is the card behind lists and tiles.

use std::rc::Rc;

use gpui_kit::component::{Theme, ThemeMode, ThemeSet};
use gpui_kit::*;

use crate::model::LayerKind;

/// Registers both themes; `Theme::change` picks between them from then on. Call after `gpui_kit::init`.
pub fn init(cx: &mut App) {
    let set: ThemeSet = serde_json::from_str(include_str!("theme.json")).expect("theme.json is a theme set");
    Theme::update(cx, |theme| {
        // The window has no title bar of its own for a sheet to leave free.
        theme.sheet.margin_top = px(0.);
        for config in set.themes {
            if config.mode.is_dark() {
                theme.dark_theme = Rc::new(config);
            } else {
                theme.light_theme = Rc::new(config);
            }
        }
    });
    Theme::change(ThemeMode::Light, None, cx);
}

/// A layer that isn't a category: hashstack's rules, your personal rules, a connected app, your own skills.
pub fn layer(kind: LayerKind, theme: &Theme) -> Hsla {
    let hex = |light, dark| Hsla::from(rgb(if theme.is_dark() { dark } else { light }));
    match kind {
        LayerKind::Core => hex(0x5b5bd6, 0x8e8ef0),
        LayerKind::Overlay => hex(0x5b5bd6, 0x8e8ef0).opacity(0.5),
        LayerKind::Connector => hex(0x0d9488, 0x2dd4bf),
        LayerKind::Own => hex(0xa3a3a3, 0x5c5c62),
        LayerKind::Category => hue(0, theme),
    }
}

/// A category's own colour, by its place in the manifest, so its tile and its part of the ruler match.
pub fn hue(place: usize, theme: &Theme) -> Hsla {
    let first = rgb(if theme.is_dark() { 0xe07cc8 } else { 0xb4479b }).into();
    let hues = [first, theme.chart_1, theme.chart_2, theme.chart_3, theme.chart_4, theme.chart_5];
    hues[place % hues.len()]
}
