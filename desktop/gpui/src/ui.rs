//! The window: a top bar, the rail and one page, in the web panel's order and
//! words, with the confirm over it and the running action's output below.

use gpui_kit::{
    component::{ActiveTheme, Icon, IconName, Sizable, Theme, ThemeMode, button::*, text::TextView},
    prelude::FluentBuilder as _,
    *,
};

use crate::category::CategoryPage;
use crate::confirm;
use crate::home::Home;
use crate::model::Status;
use crate::panel::{HOME, Panel};
use crate::words;

// gpui takes one family name, with no generic "monospace", and falls back to
// a proportional font when it's missing: name each platform's own mono font.
#[cfg(target_os = "windows")]
pub(crate) const MONO: &str = "Consolas";
#[cfg(target_os = "macos")]
pub(crate) const MONO: &str = "Menlo";
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub(crate) const MONO: &str = "Adwaita Mono";

/// The rail's last two groups, as the web panel lists them.
const COMPUTER: [&str; 5] = ["skills", "plugins", "connectors", "profiles", "deploy"];
const UPKEEP: [&str; 3] = ["updates", "health", "setup"];

/// A label of the generated `words`: a key that isn't there is a mistake here, not something to show.
pub(crate) fn word(label: Option<&'static str>) -> &'static str {
    debug_assert!(label.is_some(), "a label that isn't in words.rs");
    label.unwrap_or_default()
}

/// Something that opens a page when pressed: a rail item, a tile, a row of the ruler's legend.
pub(crate) fn link(id: impl Into<ElementId>, label: impl Into<SharedString>, panel: &Entity<Panel>, route: impl Into<SharedString>, cx: &App) -> Stateful<Div> {
    let (panel, route, ring) = (panel.clone(), route.into(), cx.theme().ring);
    div()
        .id(id)
        .role(Role::Link)
        .aria_label(label)
        .tab_index(0)
        .cursor_pointer()
        .focus_visible(move |s| s.border_color(ring))
        .on_click(move |_, _, cx| panel.update(cx, |p, cx| p.go(route.clone(), cx)))
}

/// What the window shows beside the rail. A slice that builds a page adds its variant here and to `Shell::open`.
pub enum Page {
    Home(Entity<Home>),
    Category(Entity<CategoryPage>),
    /// A page a later slice builds: its title, and one line that says so.
    NotBuilt,
}

pub struct Shell {
    panel: Entity<Panel>,
    page: Page,
    /// The route `page` was opened for.
    route: SharedString,
    /// Whether the confirm for the panel's pending action is open.
    asking: bool,
    /// Follows the system's light or dark, until the theme button picks one.
    system: Option<Subscription>,
}

impl Shell {
    pub fn new(panel: Entity<Panel>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        cx.observe_in(&panel, window, Self::panel_changed).detach();
        let route = panel.read(cx).route().clone();
        Self { page: Self::open(&panel, &route, cx), panel, route, asking: false, system: None }
    }

    pub fn follow_system_theme(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        Theme::sync_system_appearance(Some(window), cx);
        self.system = Some(cx.observe_window_appearance(window, |_, window, cx| Theme::sync_system_appearance(Some(window), cx)));
    }

    pub fn panel(&self) -> &Entity<Panel> {
        &self.panel
    }

    pub fn page(&self) -> &Page {
        &self.page
    }

    fn open(panel: &Entity<Panel>, route: &str, cx: &mut Context<Self>) -> Page {
        let panel = panel.clone();
        match route.strip_prefix("cat-") {
            Some(id) => Page::Category(cx.new(|cx| CategoryPage::new(panel, id.into(), cx))),
            None if route == HOME => Page::Home(cx.new(|cx| Home::new(panel, cx))),
            None => Page::NotBuilt,
        }
    }

    fn panel_changed(&mut self, panel: Entity<Panel>, window: &mut Window, cx: &mut Context<Self>) {
        let route = panel.read(cx).route().clone();
        if route != self.route {
            self.page = Self::open(&panel, &route, cx);
            self.route = route;
        }
        let pending = panel.read(cx).pending().is_some();
        if pending && !self.asking {
            confirm::open(&panel, window, cx);
        }
        self.asking = pending;
        cx.notify();
    }

    // ---------------------------------------------------------------- pieces

    fn top_bar(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let count = self.panel.read(cx).unsaved.intents().len();
        let theme = cx.theme();
        let dark = theme.is_dark();
        let bar = |h: f32, opacity: f32| div().w(px(4.)).h(px(h)).rounded(px(1.)).bg(theme.primary.opacity(opacity));
        let count = div()
            .id("unsaved-count")
            .aria_label(count.to_string())
            .text_xs()
            .when(count > 0, |d| d.min_w(px(20.)).h(px(20.)).px_1p5().flex().items_center().justify_center().rounded_full().bg(theme.primary).text_color(theme.primary_foreground).font_weight(FontWeight::SEMIBOLD))
            .child(count.to_string())
            .test_support();
        div()
            .h(px(56.))
            .flex_none()
            .flex()
            .items_center()
            .gap_3()
            .px_4()
            .bg(theme.sidebar)
            .border_b_1()
            .border_color(theme.border)
            .child(div().flex().items_end().gap_0p5().child(bar(8., 1.)).child(bar(14., 0.75)).child(bar(11., 0.5)))
            .child(div().text_size(px(15.)).font_weight(FontWeight::SEMIBOLD).child("hashstack"))
            .child(div().flex_1())
            // G2b opens the Unsaved-changes drawer from here.
            .child(
                div()
                    .h(px(32.))
                    .flex()
                    .items_center()
                    .gap_2()
                    .px_3()
                    .rounded(theme.radius)
                    .border_1()
                    .border_color(theme.border)
                    .text_sm()
                    .text_color(theme.muted_foreground)
                    .child(word(words::ui("unsavedChanges")))
                    .child(count),
            )
            .child(
                Button::new("theme")
                    .ghost()
                    .icon(if dark { IconName::Sun } else { IconName::Moon })
                    .accessibility_label(word(words::ui(if dark { "themeLight" } else { "themeDark" })))
                    .on_click(cx.listener(move |shell, _, _, cx| {
                        shell.system = None;
                        Theme::change(if dark { ThemeMode::Light } else { ThemeMode::Dark }, None, cx);
                    })),
            )
    }

    fn rail(&self, s: &Status, cx: &Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let item = |route: String, label: &str, tag: Option<&str>| {
            let current = self.route == route;
            link(SharedString::from(format!("nav-{route}")), label.to_owned(), &self.panel, route, cx)
                .aria_selected(current)
                .flex()
                .items_center()
                .justify_between()
                .gap_2()
                .h(px(34.))
                .px_2p5()
                .rounded(theme.radius)
                .border_l_2()
                .border_color(if current { theme.primary } else { transparent_black() })
                .text_color(if current { theme.sidebar_accent_foreground } else { theme.muted_foreground })
                .when(current, |d| d.bg(theme.sidebar_accent).font_weight(FontWeight::MEDIUM))
                .hover(|d| d.bg(theme.sidebar_accent).text_color(theme.sidebar_accent_foreground))
                .child(div().flex_1().min_w_0().truncate().child(label.to_owned()))
                .children(tag.map(|t| div().flex_none().text_xs().child(t.to_owned())))
                .test_support()
        };
        let page = |key: &str| item(key.into(), word(words::page(key)), None);
        let group = |label: Option<&'static str>| {
            div().flex().flex_col().children(label.map(|l| div().px_2p5().pb_1p5().text_xs().text_color(theme.muted_foreground).child(l)))
        };
        div()
            .id("rail")
            .w(px(224.))
            .flex_none()
            .h_full()
            .overflow_y_scroll()
            .flex()
            .flex_col()
            .gap(px(18.))
            .px_2p5()
            .py_3p5()
            .bg(theme.sidebar)
            .border_r_1()
            .border_color(theme.border)
            .child(group(None).child(page(HOME)).child(page("agents")))
            .child(group(words::rail("categories")).children(s.stack.categories.iter().map(|c| {
                let tag = if c.coming_soon {
                    words::rail("later")
                } else {
                    (c.mode == crate::model::Mode::Off).then_some(c.mode_title.as_str())
                };
                item(format!("cat-{}", c.id), &c.title, tag)
            })))
            .child(group(words::rail("computer")).children(COMPUTER.map(page)))
            .child(group(words::rail("upkeep")).children(UPKEEP.map(page)))
    }

    fn content(&self, cx: &Context<Self>) -> AnyElement {
        match &self.page {
            Page::Home(home) => home.clone().into_any_element(),
            Page::Category(page) => page.clone().into_any_element(),
            Page::NotBuilt => div()
                .px_10()
                .py_9()
                .child(div().text_2xl().font_weight(FontWeight::SEMIBOLD).child(word(words::page(&self.route))))
                .child(
                    div()
                        .id("not-built")
                        .aria_label(word(words::window("notBuilt")))
                        .mt_1p5()
                        .text_color(cx.theme().muted_foreground)
                        .child(word(words::window("notBuilt")))
                        .test_support(),
                )
                .into_any_element(),
        }
    }

    /// The output of the action that is running, or ran last. The page stays usable behind it.
    fn activity(&self, cx: &mut Context<Self>) -> Option<impl IntoElement + use<>> {
        let out = self.panel.read(cx).output()?.clone();
        let theme = cx.theme();
        let (icon, title, color) = match out.code {
            None => (IconName::LoaderCircle, word(words::activity("running")).to_owned(), theme.muted_foreground),
            Some(0) => (IconName::CircleCheck, word(words::activity("finished")).to_owned(), theme.success),
            Some(code) => (IconName::CircleX, format!("{} {code}", word(words::activity("stopped"))), theme.danger),
        };
        let panel = self.panel.clone();
        Some(
            div()
                .absolute()
                .right_3()
                .bottom_3()
                .w(px(544.))
                .max_w(relative(0.95))
                .occlude()
                .rounded(theme.radius_lg)
                .border_1()
                .border_color(theme.border)
                .bg(theme.popover)
                .shadow_lg()
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap_2()
                        .px_4()
                        .py_2p5()
                        .border_b_1()
                        .border_color(theme.border)
                        .child(Icon::new(icon).small().text_color(color))
                        .child(div().id("activity").aria_label(title.clone()).text_sm().font_weight(FontWeight::MEDIUM).child(title).test_support())
                        .child(div().flex_1().min_w_0().truncate().text_xs().font_family(MONO).text_color(theme.muted_foreground).child(out.command))
                        .child(
                            Button::new("activity-close")
                                .ghost()
                                .small()
                                .icon(IconName::Close)
                                .accessibility_label(word(words::activity("close")))
                                .on_click(move |_, _, cx| panel.update(cx, |p, cx| p.close_output(cx))),
                        ),
                )
                .child(
                    div()
                        .id("activity-log")
                        .min_h(px(96.))
                        .max_h(px(240.))
                        .overflow_y_scroll()
                        .px_4()
                        .py_3()
                        .text_xs()
                        .child(TextView::markdown("activity-text", code_block(&strip_ansi(&out.text))).selectable(true)),
                ),
        )
    }
}

/// Output as a Markdown code block, so the text view shows it verbatim in a
/// monospace font and lets it be selected and copied. The fence is longer
/// than any run of backticks in the text.
fn code_block(text: &str) -> String {
    let longest = text.split(|c| c != '`').map(str::len).max().unwrap_or(0);
    let fence = "`".repeat(longest.max(2) + 1);
    format!("{fence}text\n{}\n{fence}", text.trim_end())
}

/// The skills CLI colours its output; a window shows it as plain text.
fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' && chars.peek() == Some(&'[') {
            chars.next();
            for c in chars.by_ref() {
                if c.is_ascii_alphabetic() {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

impl Render for Shell {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let status = self.panel.read(cx).status().cloned();
        let error = self.panel.read(cx).error().map(|e| {
            let theme = cx.theme();
            div()
                .id("error")
                .role(Role::Alert)
                .aria_label(e.to_owned())
                .flex_none()
                .m_4()
                .px_4()
                .py_3()
                .rounded(theme.radius)
                .border_1()
                .border_color(theme.danger.opacity(0.3))
                .bg(theme.danger.opacity(0.1))
                .text_sm()
                .text_color(theme.danger)
                .child(div().font_weight(FontWeight::SEMIBOLD).child(word(words::window("unread"))))
                .child(e.to_owned())
                .test_support()
        });
        let body = match &status {
            None => div().p_8().children(error.is_none().then(|| word(words::window("reading")))).children(error),
            Some(s) => div().flex().child(self.rail(s, cx)).child(
                div()
                    .flex_1()
                    .min_w_0()
                    .h_full()
                    .flex()
                    .flex_col()
                    .children(error)
                    .child(div().flex_1().min_h_0().child(self.content(cx))),
            ),
        };
        div()
            .size_full()
            .relative()
            .flex()
            .flex_col()
            .bg(cx.theme().background)
            .text_color(cx.theme().foreground)
            .text_size(px(14.5))
            .child(self.top_bar(cx))
            .child(body.flex_1().min_h_0())
            .children(self.activity(cx))
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn ansi_colours_are_stripped() {
        assert_eq!(super::strip_ansi("\u{1b}[32m✓\u{1b}[0m done"), "✓ done");
    }

    #[test]
    fn output_with_backticks_stays_inside_its_code_block() {
        assert_eq!(super::code_block("ok\n"), "```text\nok\n```");
        assert_eq!(super::code_block("run `x` or ```y```"), "````text\nrun `x` or ```y```\n````");
    }
}
