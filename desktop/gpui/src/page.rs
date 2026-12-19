//! The parts the pages share, as the web panel's components/page.tsx has
//! them: a page's frame and title, a heading, a card, a list row holding a
//! name, a line or two under it and what can be done, a link, a fold, and why
//! something couldn't be read.

use gpui_kit::{
    base::SelectableText,
    component::{ActiveTheme, Disableable, Icon, IconName, Sizable, switch::Switch},
    prelude::FluentBuilder as _,
    *,
};

use crate::panel::Panel;
use crate::ui::MONO;

/// A page's scrolling frame, at most as wide as the web's.
pub fn scroll(id: impl Into<ElementId>, children: impl IntoIterator<Item = AnyElement>) -> Stateful<Div> {
    div().id(id).size_full().overflow_y_scroll().px_10().pt_9().pb_24().child(div().max_w(px(980.)).children(children))
}

/// A page's title and what it is for, with the page's one action beside them.
pub fn title(title: impl Into<SharedString>, lede: impl IntoElement, action: Option<AnyElement>, cx: &App) -> Div {
    let title = title.into();
    div()
        .flex()
        .items_start()
        .justify_between()
        .gap_6()
        .child(
            div()
                .flex_1()
                .min_w_0()
                .child(div().id("page-title").role(Role::Heading).aria_label(title.clone()).text_2xl().line_height(px(30.)).font_weight(FontWeight::SEMIBOLD).child(title).test_support())
                .child(div().mt_1().max_w(px(640.)).text_color(cx.theme().muted_foreground).child(lede)),
        )
        .children(action.map(|a| div().flex_none().child(a)))
}

pub fn heading(text: impl Into<SharedString>) -> Div {
    div().text_size(px(16.)).font_weight(FontWeight::SEMIBOLD).child(text.into())
}

pub fn card(cx: &App) -> Div {
    div().rounded(px(8.)).border_1().border_color(cx.theme().border).bg(cx.theme().group_box)
}

/// One row of a list; `below` spans the whole row under it.
#[derive(Default)]
pub struct Row {
    /// Names the row for tests and screen readers, with `name` as its label.
    pub id: SharedString,
    pub name: SharedString,
    /// Shown instead of `name` when the first line is more than its words.
    pub title: Option<AnyElement>,
    pub lead: Option<AnyElement>,
    pub sub: Option<AnyElement>,
    pub action: Option<AnyElement>,
    pub below: Option<AnyElement>,
}

/// What an empty list says instead of rows.
pub fn none(id: impl Into<SharedString>, text: &'static str, cx: &App) -> Row {
    let title = div().font_weight(FontWeight::NORMAL).text_color(cx.theme().muted_foreground).child(text);
    Row { id: id.into(), name: text.into(), title: Some(title.into_any_element()), ..Default::default() }
}

/// A bordered list of rows, a line between each two.
pub fn list(rows: impl IntoIterator<Item = Row>, cx: &App) -> Div {
    let theme = cx.theme();
    card(cx).children(rows.into_iter().enumerate().map(|(i, r)| {
        div()
            .id(ElementId::from(r.id))
            .aria_label(r.name.clone())
            .when(i > 0, |d| d.border_t_1().border_color(theme.border))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_3()
                    .px_5()
                    .py_3p5()
                    .children(r.lead)
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .child(div().font_weight(FontWeight::SEMIBOLD).child(r.title.unwrap_or_else(|| r.name.into_any_element())))
                            .children(r.sub.map(|x| div().mt_0p5().text_size(px(13.)).text_color(theme.muted_foreground).child(x))),
                    )
                    .children(r.action.map(|x| div().flex_none().child(x))),
            )
            .children(r.below)
            .test_support()
    }))
}

/// A titled part of a page, with its one action beside the title.
pub fn block(title: impl Into<SharedString>, action: Option<AnyElement>, children: impl IntoIterator<Item = AnyElement>) -> Div {
    div().mt_8().child(div().mb_2p5().flex().items_center().justify_between().gap_3().child(heading(title)).children(action)).children(children)
}

/// A file's text at the end of a row, as the plain text it is: never parsed, so nothing in it becomes a heading, a link or anything else.
pub fn plain_text(id: impl Into<SharedString>, text: &str, window: &Window, cx: &App) -> AnyElement {
    let (id, theme) = (id.into(), cx.theme());
    div()
        .id(id.clone())
        .aria_label(text.to_owned())
        .max_h(window.viewport_size().height * 0.6)
        .overflow_y_scroll()
        .border_t_1()
        .border_color(theme.border)
        .rounded_b(px(7.))
        .bg(theme.background)
        .px_5()
        .py_4()
        .font_family(MONO)
        .text_size(px(12.5))
        .line_height(px(20.))
        .child(SelectableText::new(SharedString::from(format!("{id}-lines")), text.strip_suffix('\n').unwrap_or(text).to_owned()))
        .test_support()
        .into_any_element()
}

/// Text that wraps as one, its `true` parts in the monospace font: a version, a path, a command.
pub fn with_code(parts: &[(&str, bool)]) -> StyledText {
    let (mut text, mut code) = (String::new(), Vec::new());
    for (part, mono) in parts {
        let from = text.len();
        text.push_str(part);
        if *mono {
            code.push(from..text.len());
        }
    }
    // A font applies to whole runs: the empty highlight makes each part one.
    StyledText::new(text).with_highlights(code.clone().into_iter().map(|at| (at, HighlightStyle::default()))).with_font_family_overrides(code.into_iter().map(|at| (at, MONO.into())))
}

/// Why something couldn't be read or previewed.
pub fn problem(id: impl Into<ElementId>, text: impl Into<SharedString>, cx: &App) -> AnyElement {
    let text = text.into();
    div().id(id.into()).role(Role::Alert).aria_label(text.clone()).my_3().text_size(px(13.)).text_color(cx.theme().danger).child(text).test_support().into_any_element()
}

/// A link that opens in the browser. It may sit on something that is pressed itself.
pub fn web_link(id: impl Into<ElementId>, label: impl Into<SharedString>, url: impl Into<SharedString>, cx: &App) -> AnyElement {
    let (label, url, theme) = (label.into(), url.into(), cx.theme());
    let ring = theme.ring;
    div()
        .id(id.into())
        .role(Role::Link)
        .aria_label(label.clone())
        .tab_index(0)
        .cursor_pointer()
        .whitespace_nowrap()
        .text_color(theme.link)
        .hover(|d| d.text_decoration_1())
        .rounded(px(2.))
        .border_1()
        .border_color(transparent_black())
        .focus_visible(move |s| s.border_color(ring))
        .on_click(move |_, _, cx| {
            cx.stop_propagation();
            cx.open_url(&url);
        })
        .child(label)
        .test_support()
        .into_any_element()
}

/// A line that opens and closes what is under it.
pub fn fold(id: impl Into<ElementId>, label: impl Into<SharedString>, open: bool, cx: &App, press: impl Fn(&mut Window, &mut App) + 'static) -> AnyElement {
    let (label, ring) = (label.into(), cx.theme().ring);
    div()
        .id(id.into())
        .role(Role::Button)
        .aria_label(label.clone())
        .aria_expanded(open)
        .tab_index(0)
        .cursor_pointer()
        .flex()
        .items_center()
        .gap_1()
        .rounded(px(4.))
        .border_1()
        .border_color(transparent_black())
        .focus_visible(move |s| s.border_color(ring))
        .on_click(move |_, window, cx| press(window, cx))
        .child(Icon::new(if open { IconName::ChevronDown } else { IconName::ChevronRight }).small().ml(px(-4.)))
        .child(label)
        .test_support()
        .into_any_element()
}

/// An On/Off switch; `label` is what it turns on. It waits while an action runs: an Apply may be sending the very change it would take back.
pub fn on_off(id: impl Into<ElementId>, label: impl Into<SharedString>, on: bool, panel: &Entity<Panel>, cx: &App, press: impl Fn(bool, &mut Window, &mut App) + 'static) -> Switch {
    Switch::new(id).accessibility_label(label).checked(on).disabled(panel.read(cx).acting()).on_click(move |on, window, cx| press(*on, window, cx))
}
