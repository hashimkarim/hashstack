//! Health check: everything `health --json` looked at besides what needs you,
//! as a read-only list. Home has the items with a fix.

use gpui_kit::{
    component::{ActiveTheme, Disableable, Icon, IconName, button::*},
    prelude::FluentBuilder as _,
    *,
};

use crate::model::{Health, HealthCheck, NeedResult};
use crate::page::{Row, heading, list, problem, scroll, title};
use crate::panel::{HOME, Panel};
use crate::ui::{link, word};
use crate::words;

fn say(key: &str) -> &'static str {
    word(words::health(key))
}

pub struct HealthPage {
    panel: Entity<Panel>,
}

#[derive(Clone, Copy, PartialEq)]
enum Mark {
    Ok,
    Warn,
    Absent,
    Ask,
}

impl Mark {
    /// A missing program is a warning only when health says it needs you: something you turned on needs it.
    fn of(n: &NeedResult, health: &Health) -> Self {
        match n.state.as_str() {
            "met" => Self::Ok,
            "cantCheck" => Self::Ask,
            _ if health.attention.iter().any(|a| a.key == format!("needMissing:{}:{}", n.source, n.label)) => Self::Warn,
            _ => Self::Absent,
        }
    }

    /// `id` starts with what the mark says. Its label is only for a row whose words don't say the same.
    fn draw(self, id: &str, label: Option<&'static str>, cx: &App) -> AnyElement {
        let theme = cx.theme();
        // The app ships the first two of these icons; the others are drawn to match.
        let sign = |sign: &'static str, color: Hsla| {
            div().size(px(15.)).m(px(1.5)).flex().items_center().justify_center().rounded_full().border(px(1.5)).border_color(color).text_color(color).text_size(px(10.5)).line_height(px(12.)).font_weight(FontWeight::SEMIBOLD).child(sign).into_any_element()
        };
        let icon = |icon: IconName, color: Hsla| Icon::new(icon).size(px(18.)).text_color(color).into_any_element();
        let (name, icon) = match self {
            Self::Ok => ("ok", icon(IconName::CircleCheck, theme.success)),
            Self::Warn => ("warn", icon(IconName::CircleAlert, theme.warning)),
            Self::Absent => ("absent", sign("–", theme.muted_foreground)),
            Self::Ask => ("ask", sign("?", theme.muted_foreground)),
        };
        div()
            .id(SharedString::from(format!("mark-{name}-{id}")))
            .when_some(label, |d, label| d.role(Role::Image).aria_label(label))
            .flex_none()
            .child(icon)
            .test_support()
            .into_any_element()
    }
}

impl HealthPage {
    pub fn new(panel: Entity<Panel>, cx: &mut Context<Self>) -> Self {
        cx.observe(&panel, |_, _, cx| cx.notify()).detach();
        Self { panel }
    }

    fn check(c: &HealthCheck, cx: &App) -> Row {
        let (mark, label) = if c.ok { (Mark::Ok, "ok") } else { (Mark::Warn, "notOk") };
        Row {
            id: format!("check-{}", c.label).into(),
            name: c.label.clone().into(),
            lead: Some(mark.draw(&c.label, Some(say(label)), cx)),
            sub: Some(c.detail.clone().into_any_element()),
            ..Default::default()
        }
    }

    fn need(n: &NeedResult, health: &Health, cx: &App) -> Row {
        let key = format!("{}:{}", n.source, n.label);
        let state = word(words::need(&n.state));
        // Found but too old: `why` says so, and "isn't installed" would contradict it.
        let state = (n.state != "notFound" || n.found.is_none()).then_some(state);
        let label = match state {
            Some(state) => format!("{}, {state}", n.label),
            None => n.label.clone(),
        };
        let quiet = HighlightStyle { color: Some(cx.theme().muted_foreground), font_weight: Some(FontWeight::NORMAL), ..Default::default() };
        let name = StyledText::new(label.clone()).with_highlights([(n.label.len()..label.len(), quiet)]);
        let mut sub = format!("{} {}", say("for"), n.source);
        if let Some(why) = n.why.as_deref().filter(|why| words::need(&n.state) != Some(*why)) {
            sub = format!("{sub}. {why}");
        }
        Row {
            id: format!("need-{key}").into(),
            name: label.into(),
            title: Some(name.into_any_element()),
            lead: Some(Mark::of(n, health).draw(&key, None, cx)),
            sub: Some(sub.into_any_element()),
            ..Default::default()
        }
    }
}

impl Render for HealthPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let panel = self.panel.read(cx);
        let (health, checking, error) = (panel.health(), panel.checking(), panel.health_error());
        let home = word(words::page(HOME));
        let lede = div()
            .flex()
            .flex_wrap()
            .child(div().child(say("lede")).mr(px(3.)))
            .child(link("health-home", home, &self.panel, HOME, cx).text_color(cx.theme().link).hover(|d| d.text_decoration_1()).child(home).test_support())
            .child(".");
        let to = self.panel.clone();
        let again = Button::new("check-health")
            .outline()
            .label(if checking { word(words::home("checking")) } else { say("again") })
            .disabled(checking)
            .on_click(move |_, _, cx| to.update(cx, |p, cx| p.reload(cx)));
        let mut parts = vec![title(word(words::page("health")), lede, Some(again.into_any_element()), cx).into_any_element()];
        let muted = cx.theme().muted_foreground;
        match (health, error) {
            (_, Some(e)) => parts.push(problem("health-error", format!("{}: {e}", word(words::home("couldntCheck"))), cx)),
            (None, None) => parts.push(div().mt_7().text_color(muted).child(word(words::home("checking"))).into_any_element()),
            _ => {}
        }
        if let Some(health) = health {
            parts.push(div().mt_8().child(heading(say("checks"))).child(list(health.checks.iter().map(|c| Self::check(c, cx)), cx).mt_2p5()).into_any_element());
            parts.push(
                div()
                    .mt_8()
                    .child(heading(say("needs")))
                    .child(div().mt_1().mb_2p5().text_size(px(13.)).text_color(muted).child(say("needsNote")))
                    .child(list(health.needs.iter().map(|n| Self::need(n, health, cx)), cx))
                    .into_any_element(),
            );
        }
        scroll("health", parts)
    }
}
