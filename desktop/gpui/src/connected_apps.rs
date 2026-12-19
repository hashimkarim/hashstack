//! Connected apps: each app's question, what it brings and one On/Off switch,
//! from `status`. An app's skills have no switch of their own here: they come
//! and go with it. The twin of the web panel's components/connected-apps.tsx.

use gpui_kit::{component::ActiveTheme, prelude::FluentBuilder as _, *};

use crate::category::need;
use crate::model::{CardSkill, CardSource, Connector, NeedResult};
use crate::page::{card, on_off, problem, scroll, title, web_link};
use crate::panel::{Listing, Panel};
use crate::skill_row::{Note, SkillRow, skill_row};
use crate::ui::word;
use crate::unsaved::{app_on, turn_app};
use crate::words;

/// Its cost, and while the app is on, where a skill stands when it isn't simply enabled.
fn notes_of(k: &CardSkill, on: bool) -> Vec<Note> {
    let state = (on && k.state != "enabled").then(|| Note::new(word(if k.state == "disabled" { words::row("disabledByHand") } else { words::card(&k.state) })));
    [
        k.tokens.as_ref().map(|t| Note::new(words::figure_tokens(t.value, t.exact))),
        state,
        (!k.installed_twice.is_empty()).then(|| Note::warn(word(words::row("installedTwice")), None)),
        k.update_available.as_ref().map(|_| Note::new(word(words::row("updateAvailable")))),
    ]
    .into_iter()
    .flatten()
    .collect()
}

pub struct ConnectedApps {
    panel: Entity<Panel>,
}

impl ConnectedApps {
    pub fn new(panel: Entity<Panel>, cx: &mut Context<Self>) -> Self {
        cx.observe(&panel, |page, _, cx| {
            page.list_sources(cx);
            cx.notify();
        })
        .detach();
        let page = Self { panel };
        page.list_sources(cx);
        page
    }

    fn apps<'a>(&self, cx: &'a App) -> &'a [Connector] {
        self.panel.read(cx).status().map_or(&[], |s| &s.connectors)
    }

    /// Each app's source that isn't cached, so its skills get their descriptions.
    fn list_sources(&self, cx: &mut Context<Self>) {
        let ids: Vec<String> = self.apps(cx).iter().filter(|app| app.source.uncached()).map(|app| app.source.id().to_owned()).collect();
        self.panel.update(cx, |p, cx| p.list_sources(&ids, cx));
    }

    fn app(&self, app: &Connector, needs: Option<&[NeedResult]>, cx: &App) -> AnyElement {
        let (theme, panel) = (cx.theme(), self.panel.read(cx));
        let (muted, primary) = (theme.muted_foreground, theme.primary);
        let on = app_on(app, panel.unsaved.intents());
        let unsaved = on != app.on;
        let reading = app.source.uncached() && panel.listing(app.source.id()) == Listing::Waiting;
        let text = |text: &str| div().max_w(px(620.)).text_size(px(13.5)).child(text.to_owned());
        let small = |what: &str, text: &'static str, color: Hsla| div().id(SharedString::from(format!("{what}-{}", app.name))).aria_label(text).text_size(px(13.)).text_color(color).child(text).test_support();
        let (by_hand, requires, skills) = match &app.source {
            CardSource::SkillsCli { requires, skills, .. } => (None, requires, skills.as_slice()),
            CardSource::Manual { url, note, requires, .. } => (Some((note, url)), requires, &[] as &[CardSkill]),
        };
        let (pressed, name) = (self.panel.clone(), app.name.clone());
        let switch = on_off(SharedString::from(format!("app-switch-{}", app.name)), app.title.clone(), on, &self.panel, cx, move |on, _, cx| {
            pressed.update(cx, |p, cx| p.edit(|s, list| s.connectors.iter().find(|app| app.name == name).map_or_else(|| list.to_vec(), |app| turn_app(app, on, list)), cx));
        });
        card(cx)
            .id(SharedString::from(format!("app-{}", app.name)))
            .aria_label(app.title.clone())
            .relative()
            .mb_4()
            .child(
                div()
                    .flex()
                    .items_start()
                    .gap_6()
                    .px_5()
                    .pt_4()
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .child(div().text_size(px(15.)).font_weight(FontWeight::SEMIBOLD).child(app.title.clone()))
                            .child(div().mt_0p5().text_size(px(13.)).text_color(muted).child(app.question.clone())),
                    )
                    .child(
                        div()
                            .flex_none()
                            .flex()
                            .items_center()
                            .gap_2p5()
                            .pt_0p5()
                            .when(unsaved, |d| d.child(small("app-unsaved", word(words::category("unsaved")), primary).text_xs()))
                            .child(switch),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap_1p5()
                    .px_5()
                    .pt_2p5()
                    .pb_4()
                    .child(text(&app.description).text_color(muted))
                    .when_some(by_hand, |d, (note, url)| {
                        let how = web_link(SharedString::from(format!("how-{}", app.name)), word(words::category("howTo")), url.clone(), cx);
                        d.child(text(word(words::apps("byHand")))).child(text(note).text_color(muted)).child(div().flex().text_size(px(13.5)).child(how))
                    })
                    .children(requires.iter().enumerate().map(|(i, r)| need(format!("need-{}-{i}", app.name), r, needs, cx)))
                    .when(reading, |d| d.child(small("reading", word(words::category("reading")), muted)))
                    .when(app.source.uncached() && !reading, |d| d.child(small("unread", word(words::category("unread")), theme.warning))),
            )
            .when(!skills.is_empty(), |d| {
                d.child(div().border_t_1().border_color(theme.border).children(skills.iter().enumerate().map(|(i, k)| {
                    let row = SkillRow {
                        skill: k.id.clone().unwrap_or_else(|| k.skill.clone()).into(),
                        name: k.name.clone().into(),
                        text: k.summary.clone().or_else(|| k.description.clone()),
                        on: false,
                        unsaved: false,
                        notes: notes_of(k, app.on),
                        press: None,
                    };
                    skill_row(i, row, &self.panel, cx)
                })))
            })
            // Between the rounded corners, which would not clip it.
            .when(unsaved, |d| d.child(div().absolute().left_0().top_2().bottom_2().w(px(3.)).bg(primary)))
            .test_support()
            .into_any_element()
    }
}

impl Render for ConnectedApps {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let panel = self.panel.read(cx);
        let needs = panel.health().map(|h| h.needs.as_slice());
        let head = title(word(words::page("connectors")), word(words::apps("lede")), None, cx).mb_7().into_any_element();
        let error = panel.health_error().map(|e| problem("apps-error", format!("{}: {e}", word(words::home("couldntCheck"))), cx));
        scroll("connectors", std::iter::once(head).chain(error).chain(self.apps(cx).iter().map(|app| self.app(app, needs, cx))).collect::<Vec<_>>())
    }
}
