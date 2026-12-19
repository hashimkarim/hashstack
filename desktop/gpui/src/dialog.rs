//! Dialogs whose whole content is a view of their own, so they change while
//! they are open: a frame with a title, one scroll and a footer, and on it a
//! short form whose steps are asked over it (`confirm.rs`), as the web panel's
//! components/form-dialog.tsx does.

use gpui_kit::{
    component::{ActiveTheme, Disableable, WindowExt as _, button::*, dialog::DialogEntrance},
    prelude::FluentBuilder as _,
    *,
};

use crate::page::problem;
use crate::ui::word;
use crate::words;

/// Shows a view as a dialog, centred. `cancel` answers Escape and a press
/// outside it, and says whether that closes it; `enter` answers Enter in a text
/// field, and anywhere else Enter presses what has the focus.
pub fn show<V: Render>(
    view: &Entity<V>,
    width: Pixels,
    cancel: impl Fn(&mut Window, &mut App) -> bool + Clone + 'static,
    enter: impl Fn(&mut Window, &mut App) + Clone + 'static,
    window: &mut Window,
    cx: &mut App,
) {
    show_at(view, width, None, cancel, enter, window, cx);
}

/// `show`, with its top this far down the window instead of centred, so it stays put while its height changes.
pub fn show_at<V: Render>(
    view: &Entity<V>,
    width: Pixels,
    top: Option<f32>,
    cancel: impl Fn(&mut Window, &mut App) -> bool + Clone + 'static,
    enter: impl Fn(&mut Window, &mut App) + Clone + 'static,
    window: &mut Window,
    cx: &mut App,
) {
    let view = view.clone();
    window.open_dialog(cx, move |dialog, window, cx| {
        let (cancel, enter) = (cancel.clone(), enter.clone());
        dialog
            .w(width)
            .p_0()
            .bg(cx.theme().popover)
            .map(|d| match top {
                Some(top) => d.margin_top(window.viewport_size().height * top),
                None => d.centered(),
            })
            .close_button(false)
            .entrance(DialogEntrance::None)
            .child(view.clone())
            .on_cancel(move |_, window, cx| cancel(window, cx))
            .on_ok(move |_, window, cx| {
                if window.context_stack().iter().any(|c| c.contains("Input")) {
                    enter(window, cx);
                } else {
                    cx.propagate();
                }
                false
            })
    });
}

/// Closes the newest dialog of this window, once whatever runs now is done: what an `Ask::confirmed` is given.
pub fn closing(window: &Window) -> impl FnOnce(&mut App) + 'static {
    let window = window.window_handle();
    move |cx| {
        let _ = window.update(cx, |_, window, cx| window.close_dialog(cx));
    }
}

/// A dialog's layout: the title, what scrolls, and the buttons at the end.
pub fn frame(title: Option<SharedString>, body: impl IntoElement, buttons: Vec<AnyElement>, window: &Window, cx: &App) -> Div {
    frame_with(title, body, None, buttons, window, cx)
}

/// `frame` with something between what scrolls and the buttons, so it shows wherever the rest is scrolled.
pub fn frame_with(title: Option<SharedString>, body: impl IntoElement, above_buttons: Option<AnyElement>, buttons: Vec<AnyElement>, window: &Window, cx: &App) -> Div {
    let border = cx.theme().border;
    div()
        .flex()
        .flex_col()
        .max_h(window.viewport_size().height * 0.88)
        .children(title.map(|t| div().flex_none().px_5().py_4().border_b_1().border_color(border).text_size(px(16.)).font_weight(FontWeight::SEMIBOLD).child(t)))
        .child(div().id("dialog-body").min_h_0().overflow_y_scroll().child(body))
        .children(above_buttons.map(|x| div().flex_none().px_5().border_t_1().border_color(border).child(x)))
        .child(div().flex_none().flex().justify_end().gap_2().px_5().py_3().border_t_1().border_color(border).children(buttons))
}

// ---------------------------------------------------------------- a short form

/// A view that is a short form in a dialog. Continue previews (`Panel::act`):
/// the steps are then asked over it, so a refusal shows beside what was filled
/// in, and cancelling the steps leaves the form as it was.
pub trait Form: Render {
    /// Whether what is filled in can be sent.
    fn ready(&self, cx: &App) -> bool;
    /// Continue, or Enter; called only while it is ready.
    fn submit(&mut self, window: &mut Window, cx: &mut Context<Self>);
}

fn submit<F: Form>(form: &WeakEntity<F>, window: &mut Window, cx: &mut App) {
    let _ = form.update(cx, |f, cx| {
        if f.ready(cx) {
            f.submit(window, cx);
        }
    });
}

pub fn show_form<F: Form>(form: &Entity<F>, window: &mut Window, cx: &mut App) {
    let weak = form.downgrade();
    show(form, px(460.), |_, _| true, move |window, cx| submit(&weak, window, cx), window, cx);
}

/// What a `Form` renders: its fields between the title and Cancel and Continue (`form-cancel`, `form-ok`).
pub fn form<F: Form>(form: &F, title: impl Into<SharedString>, note: Option<&'static str>, error: Option<&str>, fields: Vec<AnyElement>, window: &Window, cx: &Context<F>) -> Div {
    let weak = cx.weak_entity();
    let body = div()
        .flex()
        .flex_col()
        .gap_4()
        .px_5()
        .py_4()
        .children(note.map(|n| div().text_size(px(13.5)).text_color(cx.theme().muted_foreground).child(n)))
        .children(fields)
        .children(error.map(|e| problem("form-error", e.to_owned(), cx)));
    let buttons = vec![
        Button::new("form-cancel").ghost().label(word(words::ui("cancel"))).on_click(|_, window, cx| window.close_dialog(cx)).into_any_element(),
        Button::new("form-ok")
            .primary()
            .label(word(words::ui("continue")))
            .disabled(!form.ready(cx))
            .on_click(move |_, window, cx| submit(&weak, window, cx))
            .into_any_element(),
    ];
    frame(Some(title.into()), body, buttons, window, cx)
}

/// A labelled control; `note` sits under it.
pub fn field(label: impl Into<SharedString>, note: Option<&'static str>, control: impl IntoElement, cx: &App) -> Div {
    div()
        .flex()
        .flex_col()
        .gap_1p5()
        .child(div().text_size(px(13.)).font_weight(FontWeight::MEDIUM).child(label.into()))
        .child(control)
        .children(note.map(|n| hint(n, cx)))
}

/// The line under a control, for one that isn't in the words.
pub fn hint(text: impl Into<SharedString>, cx: &App) -> Div {
    div().text_size(px(13.)).text_color(cx.theme().muted_foreground).child(text.into())
}
