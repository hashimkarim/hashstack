//! Any skill's details, installed, disabled or only offered: what the CLI
//! says about it (`skills show <id or ref> --json`), what can be done with it,
//! and its whole SKILL.md as plain text. They open over any page
//! (`Panel::open_details`, or the route `<page>/<id or ref>`).

use gpui_kit::{
    base::SelectableText,
    component::{ActiveTheme, Disableable, button::*, skeleton::Skeleton},
    prelude::FluentBuilder as _,
    *,
};

use crate::actions::Command;
use crate::dialog::{frame, show};
use crate::model::{ShownText, SkillDescription, SkillShown};
use crate::page::problem;
use crate::panel::{Ask, Ended, Panel, Read};
use crate::ui::{MONO, word};
use crate::unsaved::{flip_skill, skill_switch};
use crate::words;

/// The actions that ask and run at once, in button order, with their labels; Enable and Disable go to Unsaved changes instead.
const IMMEDIATE: [(&str, &str); 3] = [("skill-update", "update"), ("stack-manage", "manage"), ("skill-remove", "remove")];

fn say(key: &str) -> &'static str {
    word(words::details(key))
}

pub struct Details {
    panel: Entity<Panel>,
    /// Its row id or ref.
    skill: SharedString,
    shown: Read<SkillShown>,
    /// Why the last action's steps couldn't be read.
    refused: Option<String>,
}

/// Opens the dialog. `Panel::skill` says whether it stays open: every way out of it goes through `Panel::close_details`.
pub fn open(panel: &Entity<Panel>, skill: SharedString, window: &mut Window, cx: &mut App) {
    let view = cx.new(|cx| {
        cx.observe(panel, |view: &mut Details, _, cx| view.read(cx)).detach();
        let mut view = Details { panel: panel.clone(), skill, shown: Read::default(), refused: None };
        view.read(cx);
        view
    });
    let panel = panel.downgrade();
    let cancel = move |_: &mut Window, cx: &mut App| {
        let _ = panel.update(cx, |p, cx| p.close_details(cx));
        false
    };
    show(&view, px(860.), cancel, |_, _| {}, window, cx);
}

impl Details {
    /// Reads the skill, again after each status read (an action ran).
    fn read(&mut self, cx: &mut Context<Self>) {
        let panel = self.panel.clone();
        if self.shown.due(panel.read(cx)) {
            let skill = self.skill.clone();
            Read::ask(self, |view| &mut view.shown, &panel, &["skills", "show", &skill], cx);
        }
        cx.notify();
    }

    fn act(&mut self, action: &str, label: &'static str, id: &str, cx: &mut Context<Self>) {
        let body = serde_json::Map::from_iter([("id".to_owned(), id.into())]);
        let Some(command) = Command::of(action, &body) else { return };
        self.refused = None;
        let (view, panel) = (cx.weak_entity(), self.panel.downgrade());
        let ask = Ask::new(label)
            // They close once it is confirmed, so the action's output shows.
            .confirmed(move |cx| {
                let _ = panel.update(cx, |p, cx| p.close_details(cx));
            })
            .ended(move |ended, cx| {
                if let Ended::Refused(why) = ended {
                    let _ = view.update(cx, |v, cx| {
                        v.refused = Some(why);
                        cx.notify();
                    });
                }
            });
        self.panel.update(cx, |p, cx| p.act(command, ask, cx));
    }

    // ---------------------------------------------------------------- pieces

    fn facts(d: &SkillDescription, cx: &App) -> Div {
        let muted = cx.theme().muted_foreground;
        let loaded = d.state == "enabled" || d.state == "reenabled";
        let status = words::state(&d.state).or(words::card(&d.state)).unwrap_or_default();
        let tokens = d.tokens.map(|t| words::figure_tokens(t.value, t.exact)).map(|t| if loaded { t } else { format!("{t}, {}", say("onceEnabled")) });
        let readers = d.readers.iter().map(|r| if r.confidence == "unconfirmed" { format!("{} ({})", r.label, say("notConfirmed")) } else { r.label.clone() });
        let facts = [
            ("status", Some(status.to_owned())),
            ("source", d.tested_version.as_ref().map(|t| t.repo.clone())),
            ("licence", d.licence.clone()),
            ("testedVersion", d.tested_version.as_ref().map(|t| words::figure_tested_version(&t.commit, t.checked.as_deref()))),
            ("tokens", tokens),
            ("readers", Some(readers.collect::<Vec<_>>().join(", "))),
        ];
        div().flex().flex_col().gap_2().text_size(px(13.5)).children(facts.into_iter().filter_map(|(key, value)| {
            let value = value.filter(|v| !v.is_empty())?;
            Some(
                div()
                    .id(SharedString::from(format!("fact-{key}")))
                    .aria_label(value.clone())
                    .flex()
                    .gap_5()
                    .child(div().w(px(164.)).flex_none().text_color(muted).child(say(key)))
                    .child(div().flex_1().min_w_0().child(value))
                    .test_support(),
            )
        }))
    }

    fn buttons(&self, d: &SkillDescription, cx: &Context<Self>) -> Div {
        let panel = self.panel.read(cx);
        let busy = panel.acting();
        let skill = d.id.clone().or_else(|| d.skill.clone()).unwrap_or_default();
        let toggle = panel.status().filter(|_| !d.toggle.is_empty()).map(|s| {
            let now = skill_switch(s, &skill, &d.toggle, panel.unsaved.intents());
            let added = now.unsaved;
            let label = if added { say("added") } else { word(words::verb(if now.on { "disable" } else { "enable" })) };
            let (panel, toggle) = (self.panel.clone(), d.toggle.clone());
            Button::new("skill-toggle")
                .outline()
                .label(label)
                .disabled(added || busy)
                .on_click(move |_, _, cx| panel.update(cx, |p, cx| p.edit(|s, list| flip_skill(s, &skill, &toggle, list), cx)))
        });
        let now = IMMEDIATE.into_iter().filter(|(action, _)| d.actions.iter().any(|a| a == action)).map(|(action, key)| {
            let id = d.id.clone().unwrap_or_default();
            Button::new(action).ghost().label(say(key)).disabled(busy).on_click(cx.listener(move |view, _, _, cx| view.act(action, say(key), &id, cx)))
        });
        div().flex().flex_wrap().gap_2().children(toggle).children(now)
    }

    /// The SKILL.md, shown as the plain text it is: never parsed, so nothing in it becomes a heading, a link or anything else.
    fn text(text: &ShownText, cx: &App) -> Div {
        let theme = cx.theme();
        let heading = match text {
            ShownText::Text(t) => word(words::skillmd(&t.from)),
            ShownText::Unavailable { .. } => "SKILL.md",
        };
        let area = || div().border_t_1().border_color(theme.border).bg(theme.background).px_5().py_4();
        div()
            .child(div().id("skill-text-title").aria_label(heading).px_5().pb_2().text_size(px(13.)).font_weight(FontWeight::MEDIUM).text_color(theme.muted_foreground).child(heading).test_support())
            .map(|d| match text {
                ShownText::Unavailable { unavailable } => {
                    d.child(area().id("skill-unavailable").aria_label(unavailable.clone()).text_size(px(13.5)).child(unavailable.clone()).test_support())
                }
                ShownText::Text(t) => d
                    .child(
                        area()
                            .id("skill-text")
                            .aria_label(t.text.clone())
                            .font_family(MONO)
                            .text_size(px(12.5))
                            .line_height(px(20.))
                            .child(SelectableText::new("skill-text-lines", t.text.strip_suffix('\n').unwrap_or(&t.text).to_owned()))
                            .test_support(),
                    )
                    .when(t.truncated, |d| {
                        let note = words::figure_truncated(t.bytes);
                        d.child(div().id("skill-truncated").aria_label(note.clone()).bg(theme.background).px_5().pb_4().text_size(px(13.)).text_color(theme.warning).child(note).test_support())
                    }),
            })
    }
}

impl Render for Details {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let error = self.shown.error.as_ref().map(|e| if e == "no such skill" { say("gone").to_owned() } else { e.clone() });
        let shown = self.shown.value.as_ref().filter(|_| error.is_none());
        let d = shown.map(|s| &s.description);
        let name = d.map_or_else(|| say(if error.is_some() { "unreadable" } else { "reading" }).to_owned(), |d| d.name.clone());
        let muted = cx.theme().muted_foreground;
        let head = div()
            .flex()
            .flex_col()
            .gap_1p5()
            .child(
                div()
                    .id("skill-name")
                    .role(Role::Heading)
                    .aria_label(name.clone())
                    .text_size(px(16.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .when(d.is_some(), |x| x.font_family(MONO))
                    .child(name)
                    .test_support(),
            )
            .children(d.and_then(|d| d.own.clone()).map(|own| div().id("skill-own").aria_label(own.clone()).text_size(px(13.5)).text_color(muted).child(own).test_support()))
            .children(d.and_then(|d| d.summary.clone()).map(|s| {
                div().text_size(px(13.5)).child(div().text_color(muted).child(format!("{}:", say("summary")))).child(s)
            }));
        let body = div()
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap_4()
                    .px_5()
                    .pt(px(18.))
                    .pb_6()
                    .child(head)
                    .when(shown.is_none() && error.is_none(), |x| x.child(Skeleton::new().h(px(160.))))
                    .children(error.map(|e| problem("skill-error", e, cx)))
                    .children(d.map(|d| Self::facts(d, cx)))
                    .children(d.filter(|d| !d.toggle.is_empty() && d.state != "notInstalled").map(|_| div().text_size(px(13.)).text_color(muted).child(say("disabledNote"))))
                    .children(d.map(|d| self.buttons(d, cx)))
                    .children(self.refused.clone().map(|e| problem("skill-refused", e, cx))),
            )
            .children(shown.map(|s| Self::text(&s.text, cx)));
        let close = Button::new("skill-close").ghost().mr(px(-10.)).label(say("close")).on_click(cx.listener(|view, _, _, cx| view.panel.update(cx, |p, cx| p.close_details(cx))));
        frame(None, body, vec![close.into_any_element()], window, cx)
    }
}
