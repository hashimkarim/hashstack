//! The Unsaved-changes drawer: the changes the pages collected, each with the
//! CLI's own label (D40) and a Cancel, then "Apply changes", which shows the
//! batch's numbered steps and runs it as one `changes-apply` action. It
//! composes no prose: the labels come from a `changes-apply` preview, made
//! when the drawer opens and again after each Cancel.

use gpui_kit::{
    component::{ActiveTheme, Disableable, Sizable, WindowExt as _, button::*},
    prelude::FluentBuilder as _,
    *,
};

use crate::actions::Command;
use crate::model::{Intent, Steps};
use crate::page::problem;
use crate::panel::{Ask, Ended, Panel};
use crate::ui::word;
use crate::unsaved::cancel;
use crate::words;

/// The height of the sheet's title row, its own 8 px above and below included.
const HEADER: Pixels = px(56.);

/// One preview and the changes it was made for: labels are looked up by change, so a newer list reads the older answer until its own arrives.
struct Previewed {
    of: Vec<Intent>,
    steps: Option<Steps>,
    error: Option<String>,
}

pub struct Drawer {
    panel: Entity<Panel>,
    previewed: Option<Previewed>,
    /// The changes asked about last; an answer about others is dropped.
    asked: Option<Vec<Intent>>,
}

/// Opens the sheet. `Panel::drawer` says whether it stays open.
pub fn open(panel: &Entity<Panel>, window: &mut Window, cx: &mut App) {
    let drawer = cx.new(|cx| Drawer::new(panel.clone(), cx));
    let panel = panel.clone();
    window.open_sheet(cx, move |sheet, _, cx| {
        let panel = panel.clone();
        sheet
            .size(px(380.))
            .resizable(false)
            .bg(cx.theme().popover)
            .title(div().h(HEADER - px(16.)).flex().items_center().text_size(px(16.)).child(word(words::ui("unsavedChanges"))))
            .pl_0()
            .pr_0()
            .child(drawer.clone())
            .on_close(move |_, _, cx| panel.update(cx, |p, cx| p.set_drawer(false, cx)))
    });
}

impl Drawer {
    fn new(panel: Entity<Panel>, cx: &mut Context<Self>) -> Self {
        cx.observe(&panel, |drawer: &mut Self, _, cx| {
            drawer.preview(cx);
            cx.notify();
        })
        .detach();
        let mut drawer = Self { panel, previewed: None, asked: None };
        drawer.preview(cx);
        drawer
    }

    /// Previews the batch, once for each list of changes; nothing is previewed while an action writes.
    fn preview(&mut self, cx: &mut Context<Self>) {
        let panel = self.panel.read(cx);
        let of = panel.unsaved.intents().to_vec();
        if !panel.drawer() || panel.acting() || of.is_empty() || self.asked.as_ref() == Some(&of) {
            return;
        }
        self.asked = Some(of.clone());
        let cli = panel.cli().clone();
        cx.spawn(async move |this, cx| {
            let (of, answer) = cx
                .background_spawn(async move {
                    let command = Command::changes(of.clone());
                    (of, cli.preview(&command.args, command.input.as_deref()))
                })
                .await;
            let _ = this.update(cx, |drawer, cx| {
                if drawer.asked.as_ref() != Some(&of) {
                    return;
                }
                let (steps, error) = match answer {
                    Ok(steps) => (Some(steps), None),
                    Err(e) => (None, Some(e.0)),
                };
                drawer.previewed = Some(Previewed { of, steps, error });
                cx.notify();
            });
        })
        .detach();
    }

    /// A refused batch has no labels; the ids its error names tell which change to cancel.
    fn label(&self, x: &Intent, current: bool) -> String {
        let Some(p) = &self.previewed else { return String::new() };
        if current && p.steps.is_none() {
            return match x {
                Intent::Skill { skill, .. } => skill.clone(),
                Intent::Connector { id, .. } | Intent::Plugin { id, .. } | Intent::Disk { id, .. } => id.clone(),
                Intent::Source { source, .. } => source.clone(),
                Intent::Choose { category, .. } => category.clone(),
            };
        }
        let labels = p.steps.as_ref().and_then(|s| s.intents.as_ref());
        let at = p.of.iter().position(|y| y == x);
        at.and_then(|i| labels?.get(i)).map(|l| l.label.clone()).unwrap_or_default()
    }

    fn apply(&mut self, cx: &mut Context<Self>) {
        let (drawer, panel) = (cx.weak_entity(), self.panel.downgrade());
        let ask = Ask::new(word(words::ui("applyChanges")))
            .empty(word(words::ui("choicesOnly")))
            .confirmed(move |cx| {
                let _ = panel.update(cx, |p, cx| p.set_drawer(false, cx));
            })
            .ended(move |ended, cx| {
                if let Ended::Refused(why) = ended {
                    let _ = drawer.update(cx, |d, cx| {
                        if let Some(p) = &mut d.previewed {
                            p.error = Some(why);
                        }
                        cx.notify();
                    });
                }
            });
        self.panel.update(cx, |p, cx| p.apply_unsaved(ask, cx));
    }
}

impl Render for Drawer {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let panel = self.panel.read(cx);
        let (intents, busy) = (panel.unsaved.intents(), panel.acting());
        let now = self.previewed.as_ref().filter(|p| p.of == intents);
        let error = now.and_then(|p| p.error.clone());
        let ready = now.is_some_and(|p| p.steps.is_some());
        let quiet = |b: Button| b.ghost().text_color(theme.muted_foreground).disabled(busy);
        let rows = intents.iter().enumerate().map(|(i, x)| {
            let (panel, label) = (self.panel.clone(), self.label(x, now.is_some()));
            div()
                .id(("change", i))
                .aria_label(label.clone())
                .flex()
                .items_center()
                .gap_2p5()
                .py_3p5()
                .when(i > 0, |d| d.border_t_1().border_color(theme.border))
                .child(div().flex_1().min_w_0().text_size(px(13.5)).child(label))
                .child(
                    quiet(Button::new(("change-cancel", i)))
                        .small()
                        .mr(px(-10.))
                        .label(word(words::ui("cancel")))
                        .on_click(move |_, _, cx| panel.update(cx, |p, cx| p.edit(|s, list| cancel(s, i, list), cx))),
                )
                .test_support()
        });
        let clear = self.panel.clone();
        div()
            // The sheet's own body scrolls and grows with what is in it: the buttons stay at the end of the window.
            .h(window.viewport_size().height - HEADER)
            .flex()
            .flex_col()
            .border_t_1()
            .border_color(theme.border)
            .child(
                div()
                    .id("drawer-changes")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .px(px(18.))
                    .py_2()
                    .child(div().py_2().text_sm().text_color(theme.muted_foreground).child(word(words::ui("nothingWritten"))))
                    .children(error.map(|e| problem("drawer-error", e, cx)))
                    .children(rows),
            )
            .child(
                div()
                    .flex_none()
                    .flex()
                    .justify_end()
                    .gap_2()
                    .px(px(18.))
                    .py_3p5()
                    .border_t_1()
                    .border_color(theme.border)
                    .child(quiet(Button::new("drawer-clear")).label(word(words::ui("cancelAll"))).on_click(move |_, _, cx| clear.update(cx, |p, cx| p.edit(|_, _| vec![], cx))))
                    .child(Button::new("drawer-apply").primary().label(word(words::ui("applyChanges"))).disabled(busy || !ready).on_click(cx.listener(|d, _, _, cx| d.apply(cx)))),
            )
    }
}
