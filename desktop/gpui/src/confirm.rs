//! The one confirm: any action's steps, numbered in run order, with what the
//! CLI leaves alone above them and what it warned below, destructive steps
//! marked. Every word in it is the CLI's or the asker's.

use gpui_kit::{
    component::{ActiveTheme, Icon, IconName, Sizable, WindowExt as _, button::*, dialog::DialogFooter, dialog::DialogEntrance},
    prelude::FluentBuilder as _,
    *,
};

use crate::model::{Step, Steps};
use crate::panel::{Ask, Panel};
use crate::ui::word;
use crate::words;

/// Opens the dialog for the panel's pending action. Only the action's button
/// answers yes; Escape and Cancel answer no. Cancel has the focus, as on the
/// web, so an Enter still held from before answers no.
pub fn open(panel: &Entity<Panel>, window: &mut Window, cx: &mut App) {
    let panel = panel.downgrade();
    let on_cancel = cx.focus_handle();
    let first = on_cancel.clone();
    window.open_alert_dialog(cx, move |dialog, _, cx| {
        let Some(open) = panel.upgrade() else { return dialog };
        let Some(pending) = open.read(cx).pending() else { return dialog };
        let destructive = pending.steps.steps.iter().any(|s| s.destructive);
        let settle = |yes: bool| {
            let panel = panel.clone();
            move |cx: &mut App| {
                let _ = panel.update(cx, |p, cx| p.settle(yes, cx));
            }
        };
        let (cancel, yes, no) = (settle(false), settle(true), settle(false));
        dialog
            .width(px(560.))
            .p(px(20.))
            .bg(cx.theme().popover)
            .centered()
            .entrance(DialogEntrance::None)
            .title(pending.steps.title.clone())
            .child(body(&pending.steps, &pending.ask, cx))
            .on_ok(|_, _, cx| {
                cx.propagate(); // Enter is for the button that has the focus
                false
            })
            .on_cancel(move |_, _, cx| {
                cancel(cx);
                true
            })
            .footer(
                DialogFooter::new()
                    .child(Button::new("confirm-cancel").track_focus(&on_cancel).outline().label(word(words::ui("cancel"))).on_click(move |_, window, cx| {
                        no(cx);
                        window.close_dialog(cx);
                    }))
                    .child(
                        Button::new("confirm-ok")
                            .map(|b| if destructive { b.danger() } else { b.primary() })
                            .label(pending.ask.ok.clone())
                            .on_click(move |_, window, cx| {
                                yes(cx);
                                window.close_dialog(cx);
                            }),
                    ),
            )
    });
    first.focus(window, cx);
}

fn body(steps: &Steps, ask: &Ask, cx: &App) -> impl IntoElement {
    let theme = cx.theme();
    let muted = theme.muted_foreground;
    let kept = steps.kept.iter().map(|k| format!("{}: {}", word(words::conflict("samePlace")), words::batch_kept(&k.kept, &k.dropped, &k.why)));
    let mut notes: Vec<String> = Vec::new();
    for n in steps.warnings.iter().chain(&steps.notices).cloned().chain(kept) {
        if !notes.contains(&n) {
            notes.push(n);
        }
    }
    div()
        .flex()
        .flex_col()
        .gap_2()
        .text_sm()
        .children(ask.body.clone().map(|b| div().id("confirm-body").aria_label(b.clone()).text_color(muted).child(b).test_support()))
        .children(steps.excluded.iter().enumerate().map(|(i, x)| div().id(("excluded", i)).aria_label(x.clone()).child(x.clone()).test_support()))
        .when(steps.steps.is_empty(), |d| d.child(div().text_color(muted).child(ask.empty.clone())))
        .child(div().flex().flex_col().children(steps.steps.iter().enumerate().map(|(i, s)| step(i, s, cx))))
        .children(notes.into_iter().map(|n| {
            div()
                .flex()
                .gap_3()
                .pt_1()
                .text_color(theme.warning)
                .child(div().w(px(24.)).flex_none().flex().justify_center().pt(px(2.)).child(Icon::new(IconName::TriangleAlert).small()))
                .child(div().flex_1().min_w_0().child(n))
        }))
}

fn step(i: usize, s: &Step, cx: &App) -> impl IntoElement {
    let theme = cx.theme();
    div()
        .id(("step", i))
        .aria_label(s.text.clone())
        .flex()
        .gap_3()
        .py_3()
        .when(i > 0, |d| d.border_t_1().border_color(theme.border))
        .when(s.destructive, |d| d.text_color(theme.danger))
        .child(
            div()
                .size(px(24.))
                .flex_none()
                .flex()
                .items_center()
                .justify_center()
                .rounded_full()
                .border_1()
                .border_color(if s.destructive { theme.danger.opacity(0.6) } else { theme.input })
                .text_xs()
                .child((i + 1).to_string()),
        )
        .child(div().flex_1().min_w_0().pt(px(2.)).child(s.text.clone()))
        .test_support()
}
