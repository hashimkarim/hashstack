//! One category page (the G0 budget spike): the question, a vertical list of
//! choices with "Pick my own" and "Off", the skills grouped by source with one
//! switch each, and an Apply button that shows the CLI's steps before it runs
//! them. Every label is from `words` or the CLI's JSON.

use std::collections::BTreeMap;

use gpui_kit::{
    component::{ActiveTheme, Disableable, button::*, radio::Radio, switch::Switch, text::TextView},
    *,
};

use crate::cli::{Cli, CliError, Ran};
use crate::model::{CardSource, Category, Mode, Preview, Status};
use crate::ui::{code_block, strip_ansi};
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

/// The CLI arguments that make the draft so, without `--dry-run` or `--yes`.
/// Spike-only stand-in for slice 04's `stack apply --changes -`, thrown away
/// when that lands: a choice is `stack set`, switches are `stack enable … --disable …`.
pub fn draft_args(category: &str, draft: &Draft) -> Option<Vec<String>> {
    let mut args: Vec<String> = vec!["stack".into()];
    match draft {
        Draft::None => return None,
        Draft::Choose(to) => args.extend(["set".into(), category.into(), to.clone()]),
        Draft::Skills(switched) => {
            let (on, off): (Vec<_>, Vec<_>) = switched.iter().partition(|(_, on)| **on);
            let refs = |list: Vec<(&String, &bool)>| list.into_iter().map(|(r, _)| r.clone()).collect::<Vec<_>>();
            let (on, off) = (refs(on), refs(off));
            match (on.is_empty(), off.is_empty()) {
                (true, true) => return None,
                (false, _) => {
                    args.extend(["enable".into(), category.into()]);
                    args.extend(on);
                    if !off.is_empty() {
                        args.push("--disable".into());
                        args.extend(off);
                    }
                }
                (true, false) => {
                    args.extend(["disable".into(), category.into()]);
                    args.extend(off);
                }
            }
        }
    }
    Some(args)
}

pub struct CategoryPage {
    cli: Cli,
    id: String,
    status: Option<Result<Status, CliError>>,
    draft: Draft,
    preview: Option<Result<Preview, CliError>>,
    output: Option<Ran>,
    busy: bool,
}

impl CategoryPage {
    pub fn new(cli: Cli, id: String, cx: &mut Context<Self>) -> Self {
        let mut page = Self::with_status(cli, id, None);
        page.reload(cx);
        page
    }

    /// A page with known state and no CLI call: used by the screenshots.
    pub fn with_status(cli: Cli, id: String, status: Option<Result<Status, CliError>>) -> Self {
        Self { cli, id, status, draft: Draft::None, preview: None, output: None, busy: false }
    }

    pub fn status(&self) -> Option<&Result<Status, CliError>> {
        self.status.as_ref()
    }

    pub fn draft(&self) -> &Draft {
        &self.draft
    }

    pub fn preview(&self) -> Option<&Result<Preview, CliError>> {
        self.preview.as_ref()
    }

    pub fn output(&self) -> Option<&Ran> {
        self.output.as_ref()
    }

    pub fn busy(&self) -> bool {
        self.busy
    }

    pub fn set_draft(&mut self, draft: Draft) {
        self.draft = draft;
    }

    pub fn set_preview(&mut self, preview: Option<Result<Preview, CliError>>) {
        self.preview = preview;
    }

    fn category(&self) -> Option<&Category> {
        match &self.status {
            Some(Ok(s)) => s.stack.categories.iter().find(|c| c.id == self.id),
            _ => None,
        }
    }

    fn reload(&mut self, cx: &mut Context<Self>) {
        let cli = self.cli.clone();
        cx.spawn(async move |this, cx| {
            let status = cx.background_spawn(async move { cli.status() }).await;
            let _ = this.update(cx, |p, cx| {
                p.status = Some(status);
                cx.notify();
            });
        })
        .detach();
    }

    fn edit(&mut self, draft: Draft, cx: &mut Context<Self>) {
        self.draft = draft;
        self.preview = None;
        self.output = None;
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
        let picked = self.category().is_some_and(|c| c.picks.iter().any(|p| p == skill));
        // Switching back to where it is now drops the change.
        if on == picked {
            switched.remove(skill);
        } else {
            switched.insert(skill.into(), on);
        }
        self.edit(Draft::Skills(switched), cx);
    }

    /// Fetches the steps; nothing is written.
    fn ask(&mut self, cx: &mut Context<Self>) {
        let Some(args) = draft_args(&self.id, &self.draft) else { return };
        self.busy = true;
        cx.notify();
        let cli = self.cli.clone();
        cx.spawn(async move |this, cx| {
            let preview = cx.background_spawn(async move { cli.preview(&args) }).await;
            let _ = this.update(cx, |p, cx| {
                p.preview = Some(preview);
                p.busy = false;
                cx.notify();
            });
        })
        .detach();
    }

    /// Runs what the steps showed, then reads the new state.
    fn apply(&mut self, cx: &mut Context<Self>) {
        let Some(args) = draft_args(&self.id, &self.draft) else { return };
        if self.busy || !matches!(self.preview, Some(Ok(_))) {
            return;
        }
        self.busy = true;
        cx.notify();
        let cli = self.cli.clone();
        cx.spawn(async move |this, cx| {
            let (ran, status) = cx
                .background_spawn(async move {
                    let ran = cli.run(&[args, vec!["--yes".into()]].concat());
                    (ran, cli.status())
                })
                .await;
            let _ = this.update(cx, |p, cx| {
                if ran.code == 0 {
                    p.draft = Draft::None;
                }
                p.preview = None;
                p.output = Some(ran);
                p.status = Some(status);
                p.busy = false;
                cx.notify();
            });
        })
        .detach();
    }

    // ---------------------------------------------------------------- pieces

    fn choices(&self, c: &Category, cx: &mut Context<Self>) -> Div {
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
                            .disabled(self.busy)
                            .on_click(cx.listener(move |page, _, _, cx| page.choose(&id, cx))),
                    )
                    .children(note.map(|n| div().pl_6().text_sm().text_color(theme.muted_foreground).child(n))),
            );
        }
        list.child(
            Radio::new("choice-own-mix")
                .label(words::ui("pickMyOwn").unwrap_or_default())
                .checked(selected == "ownMix")
                .disabled(self.busy)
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
                .disabled(self.busy)
                .on_click(cx.listener(|page, _, _, cx| page.choose("off", cx))),
        )
    }

    fn sources(&self, c: &Category, cx: &mut Context<Self>) -> Div {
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
                                .disabled(self.busy)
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

    /// The bar at the bottom: the Apply button, then the numbered steps, then what ran.
    fn bottom(&self, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme();
        let bar = div().flex().flex_col().gap_3().px_8().py_4().border_t_1().border_color(theme.border).bg(theme.secondary);
        let cancel = Button::new("cancel").label(words::ui("cancel").unwrap_or_default()).disabled(self.busy).on_click(cx.listener(|page, _, _, cx| {
            page.edit(Draft::None, cx);
        }));
        match &self.preview {
            Some(Ok(preview)) => {
                let mut steps = div().flex().flex_col().gap_1();
                for (i, s) in preview.steps.iter().enumerate() {
                    let verb = words::step(&s.op).unwrap_or(&s.op);
                    steps = steps.child(div().text_sm().child(format!("{}. {verb} {}", i + 1, s.text)));
                }
                for w in preview.warnings.iter().chain(&preview.notices) {
                    steps = steps.child(div().text_sm().text_color(theme.muted_foreground).child(w.clone()));
                }
                bar.child(steps).child(
                    div().flex().gap_3().justify_end().child(cancel).child(
                        Button::new("apply")
                            .primary()
                            .label(words::ui("applyChanges").unwrap_or_default())
                            .disabled(self.busy)
                            .on_click(cx.listener(|page, _, _, cx| page.apply(cx))),
                    ),
                )
            }
            Some(Err(e)) => bar.child(div().text_sm().font_family(crate::ui::MONO).child(e.0.clone())).child(div().flex().justify_end().child(cancel)),
            None => {
                let out = self.output.as_ref().map(|o| TextView::markdown("output-text", code_block(&strip_ansi(&o.output))).selectable(true));
                bar.children(out.map(|o| div().id("output").max_h(px(200.)).overflow_y_scroll().text_sm().child(o))).child(
                    div().flex().gap_3().justify_end().children((self.draft != Draft::None).then_some(cancel)).child(
                        Button::new("apply-changes")
                            .primary()
                            .label(words::ui("applyChanges").unwrap_or_default())
                            .disabled(self.busy || draft_args(&self.id, &self.draft).is_none())
                            .on_click(cx.listener(|page, _, _, cx| page.ask(cx))),
                    ),
                )
            }
        }
    }
}

impl Render for CategoryPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let body = match (&self.status, self.category().cloned()) {
            (Some(Err(e)), _) => div().p_8().text_sm().font_family(crate::ui::MONO).child(e.0.clone()),
            (_, None) => div().p_8(),
            (_, Some(c)) => {
                let choices = self.choices(&c, cx);
                let sources = self.sources(&c, cx);
                div()
                    .flex()
                    .flex_col()
                    .gap_8()
                    .p_8()
                    .max_w(px(760.))
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap_1()
                            .child(div().text_2xl().font_weight(FontWeight::BOLD).child(c.title.clone()))
                            .child(div().text_color(cx.theme().muted_foreground).child(c.question.clone())),
                    )
                    .child(choices)
                    .child(sources)
            }
        };
        let bottom = self.bottom(cx);
        div()
            .size_full()
            .flex()
            .flex_col()
            .bg(cx.theme().background)
            .text_color(cx.theme().foreground)
            .child(div().id("category-scroll").flex_1().min_h_0().overflow_y_scroll().child(body))
            .child(bottom)
    }
}

#[cfg(test)]
mod tests {
    use super::{Draft, draft_args};
    use std::collections::BTreeMap;

    #[test]
    fn a_choice_is_stack_set_and_switches_are_one_enable_with_its_disables() {
        assert_eq!(draft_args("design", &Draft::None), None);
        assert_eq!(draft_args("design", &Draft::Choose("off".into())).unwrap(), ["stack", "set", "design", "off"]);
        let both = Draft::Skills(BTreeMap::from([("a:x".into(), true), ("b:y".into(), false)]));
        assert_eq!(draft_args("design", &both).unwrap(), ["stack", "enable", "design", "a:x", "--disable", "b:y"]);
        let off = Draft::Skills(BTreeMap::from([("b:y".into(), false)]));
        assert_eq!(draft_args("design", &off).unwrap(), ["stack", "disable", "design", "b:y"]);
        assert_eq!(draft_args("design", &Draft::Skills(BTreeMap::new())), None, "Pick my own with nothing switched has nothing to apply");
    }
}
