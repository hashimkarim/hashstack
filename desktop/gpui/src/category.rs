//! One category page (the G0 budget spike, until G2a rebuilds it over
//! `unsaved.rs`): the question, a vertical list of choices with "Pick my own"
//! and "Off", the skills grouped by source with one switch each, and an Apply
//! button that sends the draft as one batch of intents through `Panel::act`.
//! Every label is from `words` or the CLI's JSON.

use std::collections::BTreeMap;

use gpui_kit::{
    component::{ActiveTheme, Disableable, button::*, radio::Radio, switch::Switch},
    *,
};

use crate::actions::Command;
use crate::model::{CardSource, Category, Changes, Intent, Mode};
use crate::panel::{Ask, Ended, Panel};
use crate::ui::word;
use crate::words;

/// What the person changed and hasn't applied yet.
#[derive(Clone, Debug, Default, PartialEq)]
pub enum Draft {
    #[default]
    None,
    /// A preset id, or "off".
    Choose(String),
    /// "Pick my own": each switched skill and whether it is now on.
    Skills(BTreeMap<String, bool>),
}

/// The draft as the batch `stack apply --changes -` reads: a choice is one
/// `choose` intent; switches are one `skill` intent each, disables first.
pub fn draft_changes(category: &str, draft: &Draft) -> Option<Changes> {
    let intents = match draft {
        Draft::None => return None,
        Draft::Choose(to) => {
            let to = if to == "off" { Mode::Off } else { Mode::Preset(to.clone()) };
            vec![Intent::Choose { category: category.into(), to }]
        }
        Draft::Skills(switched) if switched.is_empty() => return None,
        Draft::Skills(switched) => {
            let mut switched: Vec<(&String, &bool)> = switched.iter().collect();
            switched.sort_by_key(|(_, on)| **on);
            switched.into_iter().map(|(skill, on)| Intent::Skill { category: category.into(), skill: skill.clone(), on: *on }).collect()
        }
    };
    Some(Changes::new(intents))
}

pub struct CategoryPage {
    panel: Entity<Panel>,
    id: String,
    draft: Draft,
    /// Why the draft's steps couldn't be read.
    refused: Option<String>,
}

impl CategoryPage {
    pub fn new(panel: Entity<Panel>, id: String, cx: &mut Context<Self>) -> Self {
        cx.observe(&panel, |_, _, cx| cx.notify()).detach();
        Self { panel, id, draft: Draft::None, refused: None }
    }

    pub fn draft(&self) -> &Draft {
        &self.draft
    }

    fn category<'a>(&self, cx: &'a App) -> Option<&'a Category> {
        self.panel.read(cx).status()?.stack.categories.iter().find(|c| c.id == self.id)
    }

    pub fn edit(&mut self, draft: Draft, cx: &mut Context<Self>) {
        self.draft = draft;
        self.refused = None;
        cx.notify();
    }

    fn choose(&mut self, to: &str, cx: &mut Context<Self>) {
        self.edit(Draft::Choose(to.into()), cx);
    }

    fn switch(&mut self, skill: &str, on: bool, cx: &mut Context<Self>) {
        let mut switched = match &self.draft {
            Draft::Skills(s) => s.clone(),
            _ => BTreeMap::new(),
        };
        let picked = self.category(cx).is_some_and(|c| c.picks.iter().any(|p| p == skill));
        // Switching back to where it is now drops the change.
        if on == picked {
            switched.remove(skill);
        } else {
            switched.insert(skill.into(), on);
        }
        self.edit(Draft::Skills(switched), cx);
    }

    /// Previews the draft, asks, and runs it; once applied it is no longer a draft.
    fn apply(&mut self, cx: &mut Context<Self>) {
        let Some(changes) = draft_changes(&self.id, &self.draft) else { return };
        let page = cx.weak_entity();
        let ask = Ask {
            ok: word(words::ui("applyChanges")).into(),
            empty: word(words::ui("choicesOnly")).into(),
            ended: Box::new(move |ended, cx| {
                let _ = page.update(cx, |page, cx| match ended {
                    Ended::Ran(0) => page.edit(Draft::None, cx),
                    Ended::Ran(_) => {}
                    Ended::Refused(why) => {
                        page.refused = Some(why);
                        cx.notify();
                    }
                });
            }),
        };
        self.panel.update(cx, |p, cx| p.act(Command::changes(changes.intents), ask, cx));
    }

    // ---------------------------------------------------------------- pieces

    fn choices(&self, c: &Category, busy: bool, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme();
        // The draft's choice, else what the category is now.
        let selected = match (&self.draft, &c.mode) {
            (Draft::Choose(to), _) => to.clone(),
            (Draft::Skills(_), _) | (Draft::None, Mode::OwnMix) => "ownMix".into(),
            (Draft::None, Mode::Off) => "off".into(),
            (Draft::None, Mode::Preset(p)) => p.clone(),
        };
        let mut list = div().flex().flex_col().gap_3();
        for p in &c.presets {
            let id = p.id.clone();
            let note = p.check.as_ref().map(|k| k.note.clone());
            list = list.child(
                div()
                    .flex()
                    .flex_col()
                    .gap_1()
                    .child(
                        Radio::new(SharedString::from(format!("choice-{}", p.id)))
                            .label(p.title.clone())
                            .checked(selected == p.id)
                            .disabled(busy)
                            .on_click(cx.listener(move |page, _, _, cx| page.choose(&id, cx))),
                    )
                    .children(note.map(|n| div().pl_6().text_sm().text_color(theme.muted_foreground).child(n))),
            );
        }
        list.child(
            Radio::new("choice-own-mix")
                .label(words::ui("pickMyOwn").unwrap_or_default())
                .checked(selected == "ownMix")
                .disabled(busy)
                .on_click(cx.listener(|page, _, _, cx| {
                    if !matches!(page.draft, Draft::Skills(_)) {
                        page.edit(Draft::Skills(BTreeMap::new()), cx);
                    }
                })),
        )
        .child(
            Radio::new("choice-off")
                .label(words::mode("off").unwrap_or_default())
                .checked(selected == "off")
                .disabled(busy)
                .on_click(cx.listener(|page, _, _, cx| page.choose("off", cx))),
        )
    }

    fn sources(&self, c: &Category, busy: bool, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme();
        let switched = match &self.draft {
            Draft::Skills(s) => s.clone(),
            _ => BTreeMap::new(),
        };
        let mut groups = div().flex().flex_col().gap_6();
        for src in &c.sources {
            let CardSource::SkillsCli { repo, skills, .. } = src else { continue };
            let mut rows = div().flex().flex_col().border_t_1().border_color(theme.border);
            for sk in skills {
                let on = switched.get(&sk.skill).copied().unwrap_or_else(|| c.picks.contains(&sk.skill));
                let skill = sk.skill.clone();
                rows = rows.child(
                    div()
                        .flex()
                        .items_center()
                        .gap_4()
                        .py_3()
                        .border_b_1()
                        .border_color(theme.border)
                        .child(div().flex_1().font_weight(FontWeight::SEMIBOLD).child(sk.name.clone()))
                        .child(div().text_sm().text_color(theme.muted_foreground).child(words::card(&sk.state).unwrap_or(&sk.state).to_owned()))
                        .child(
                            Switch::new(SharedString::from(format!("skill-{}", sk.skill)))
                                .checked(on)
                                .disabled(busy)
                                .on_click(cx.listener(move |page, on: &bool, _, cx| page.switch(&skill, *on, cx))),
                        ),
                );
            }
            groups = groups.child(
                div()
                    .flex()
                    .flex_col()
                    .gap_2()
                    .child(div().text_sm().text_color(theme.muted_foreground).child(repo.clone()))
                    .child(rows),
            );
        }
        groups
    }

    /// The bar at the bottom: why the last steps were refused, and the Apply button.
    fn bottom(&self, busy: bool, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme();
        let cancel = (self.draft != Draft::None).then(|| {
            Button::new("cancel").outline().label(word(words::ui("cancel"))).disabled(busy).on_click(cx.listener(|page, _, _, cx| page.edit(Draft::None, cx)))
        });
        let apply = Button::new("apply-changes")
            .primary()
            .label(word(words::ui("applyChanges")))
            .disabled(busy || draft_changes(&self.id, &self.draft).is_none())
            .on_click(cx.listener(|page, _, _, cx| page.apply(cx)));
        div()
            .flex()
            .flex_col()
            .gap_3()
            .px_10()
            .py_3()
            .border_t_1()
            .border_color(theme.border)
            .bg(theme.secondary)
            .children(self.refused.clone().map(|why| div().text_sm().text_color(theme.danger).child(why)))
            .child(div().flex().gap_3().justify_end().children(cancel).child(apply))
    }
}

impl Render for CategoryPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(c) = self.category(cx).cloned() else { return div() };
        let busy = self.panel.read(cx).acting();
        let choices = self.choices(&c, busy, cx);
        let sources = self.sources(&c, busy, cx);
        let body = div()
            .flex()
            .flex_col()
            .gap_8()
            .px_10()
            .py_9()
            .max_w(px(840.))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap_1()
                    .child(div().text_2xl().font_weight(FontWeight::SEMIBOLD).child(c.title.clone()))
                    .child(div().text_color(cx.theme().muted_foreground).child(c.question.clone())),
            )
            .child(choices)
            .child(sources);
        let bottom = self.bottom(busy, cx);
        div().size_full().flex().flex_col().child(div().id("category-scroll").flex_1().min_h_0().overflow_y_scroll().child(body)).child(bottom)
    }
}

#[cfg(test)]
mod tests {
    use super::{Draft, draft_changes};
    use std::collections::BTreeMap;

    #[test]
    fn a_choice_is_one_choose_intent_and_switches_send_disables_first() {
        let json = |d: &Draft| serde_json::to_value(draft_changes("design", d)).unwrap();
        assert_eq!(draft_changes("design", &Draft::None), None);
        assert_eq!(json(&Draft::Choose("off".into())), serde_json::json!({ "version": 1, "intents": [{ "kind": "choose", "category": "design", "to": "off" }] }));
        assert_eq!(json(&Draft::Choose("astryx".into()))["intents"][0]["to"], serde_json::json!({ "preset": "astryx" }));
        let both = Draft::Skills(BTreeMap::from([("a:x".into(), true), ("b:y".into(), false)]));
        assert_eq!(
            json(&both)["intents"],
            serde_json::json!([{ "kind": "skill", "category": "design", "ref": "b:y", "on": false }, { "kind": "skill", "category": "design", "ref": "a:x", "on": true }])
        );
        assert_eq!(draft_changes("design", &Draft::Skills(BTreeMap::new())), None, "Pick my own with nothing switched has nothing to apply");
    }
}
