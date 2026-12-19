//! The window: a top bar, the rail and one page, in the web panel's order and
//! words, with the confirm over it and the running action's output below.

use gpui_kit::{
    component::{ActiveTheme, Disableable, Icon, IconName, Sizable, Theme, ThemeMode, WindowExt as _, button::*, switch::Switch, text::TextView},
    prelude::FluentBuilder as _,
    *,
};

use crate::agents::AgentsPage;
use crate::category::{CategoryPage, with};
use crate::confirm;
use crate::deploy::DeployPage;
use crate::details;
use crate::drawer;
use crate::health::HealthPage;
use crate::home::Home;
use crate::model::{Category, Status};
use crate::page::on_off;
use crate::panel::{HOME, Panel};
use crate::profiles::ProfilesPage;
use crate::setup::SetupPage;
use crate::unsaved::{category_switch, turn_category};
use crate::updates::UpdatesPage;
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

/// A category's On/Off switch, the same on the rail and on Home.
pub(crate) fn turn(id: SharedString, c: &Category, panel: &Entity<Panel>, cx: &App) -> Switch {
    let on = category_switch(c, panel.read(cx).unsaved.intents()).on;
    let (to, category) = (panel.clone(), c.id.clone());
    on_off(id, c.title.clone(), on, panel, cx, move |on, _, cx| to.update(cx, |p, cx| p.edit(|s, list| with(s, &category, list, |c| turn_category(c, on, list)), cx)))
}

/// The page of a route, one line each; None for one a later slice builds.
fn page(panel: Entity<Panel>, route: &str, window: &mut Window, cx: &mut Context<Shell>) -> Option<AnyView> {
    Some(match route {
        HOME => cx.new(|cx| Home::new(panel, cx)).into(),
        "setup" => cx.new(|cx| SetupPage::new(panel, cx)).into(),
        "agents" => cx.new(|cx| AgentsPage::new(panel, cx)).into(),
        "profiles" => cx.new(|cx| ProfilesPage::new(panel, window, cx)).into(),
        "deploy" => cx.new(|cx| DeployPage::new(panel, cx)).into(),
        "updates" => cx.new(|cx| UpdatesPage::new(panel, cx)).into(),
        "health" => cx.new(|cx| HealthPage::new(panel, cx)).into(),
        _ => {
            let category = route.strip_prefix("cat-")?;
            cx.new(|cx| CategoryPage::new(panel, category, cx)).into()
        }
    })
}

pub struct Shell {
    panel: Entity<Panel>,
    page: Option<AnyView>,
    /// The route `page` was opened for.
    route: SharedString,
    /// The skill whose details are open, and whether the drawer and the confirm for the panel's pending action are.
    skill: Option<SharedString>,
    drawer: bool,
    asking: bool,
    /// Follows the system's light or dark, until the theme button picks one.
    system: Option<Subscription>,
}

impl Shell {
    pub fn new(panel: Entity<Panel>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        cx.observe_in(&panel, window, Self::panel_changed).detach();
        let route = panel.read(cx).route().clone();
        Self { page: page(panel.clone(), &route, window, cx), panel, route, skill: None, drawer: false, asking: false, system: None }
    }

    pub fn follow_system_theme(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        Theme::sync_system_appearance(Some(window), cx);
        self.system = Some(cx.observe_window_appearance(window, |_, window, cx| Theme::sync_system_appearance(Some(window), cx)));
    }

    /// Opens and closes what the panel says is open. The confirm is always the
    /// newest dialog: it opens over the details and closes itself first.
    fn panel_changed(&mut self, panel: Entity<Panel>, window: &mut Window, cx: &mut Context<Self>) {
        let p = panel.read(cx);
        let (route, skill, drawer, pending) = (p.route().clone(), p.skill().cloned(), p.drawer(), p.pending().is_some());
        if route != self.route {
            self.page = page(panel.clone(), &route, window, cx);
            self.route = route;
        }
        if skill != self.skill {
            if self.skill.is_some() {
                window.close_dialog(cx);
            }
            if let Some(skill) = &skill {
                details::open(&panel, skill.clone(), window, cx);
            }
            self.skill = skill;
        }
        if drawer != self.drawer {
            self.drawer = drawer;
            if drawer {
                drawer::open(&panel, window, cx);
            } else if window.has_active_sheet(cx) {
                window.close_sheet(cx);
            }
        }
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
        let panel = self.panel.clone();
        let badge = div()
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
            .child(
                Button::new("unsaved")
                    .outline()
                    .h(px(32.))
                    .accessibility_label(word(words::ui("unsavedChanges")))
                    .disabled(count == 0)
                    .child(div().flex().items_center().gap_2().text_sm().text_color(if count > 0 { theme.foreground } else { theme.muted_foreground }).child(word(words::ui("unsavedChanges"))).child(badge))
                    .on_click(move |_, _, cx| panel.update(cx, |p, cx| p.set_drawer(true, cx))),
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
        let item = |route: String, label: &str, tag: Option<&'static str>| {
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
                .children(tag.map(|t| div().flex_none().text_xs().child(t)))
        };
        let page = |key: &str| item(key.into(), word(words::page(key)), None).test_support();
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
                let route = format!("cat-{}", c.id);
                if c.coming_soon {
                    return div().child(item(route, &c.title, words::rail("later")).test_support());
                }
                // Over the link, not in it: a press on the switch opens nothing.
                let switch = turn(SharedString::from(format!("switch-{}", c.id)), c, &self.panel, cx).small();
                div().relative().child(item(route, &c.title, None).pr_12().test_support()).child(div().absolute().right(px(10.)).top(px(9.)).occlude().child(switch))
            })))
            .child(group(words::rail("computer")).children(COMPUTER.map(page)))
            .child(group(words::rail("upkeep")).children(UPKEEP.map(page)))
    }

    fn content(&self, cx: &Context<Self>) -> AnyElement {
        match &self.page {
            Some(page) => page.clone().into_any_element(),
            None => div()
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
/// than any run of backticks in the text, and names no language: the block
/// would show its name.
fn code_block(text: &str) -> String {
    let longest = text.split(|c| c != '`').map(str::len).max().unwrap_or(0);
    let fence = "`".repeat(longest.max(2) + 1);
    format!("{fence}\n{}\n{fence}", text.trim_end())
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
        assert_eq!(super::code_block("ok\n"), "```\nok\n```");
        assert_eq!(super::code_block("run `x` or ```y```"), "````\nrun `x` or ```y```\n````");
    }
}
