//! The one skill row: its name (a link to its details), one short
//! description, one On/Off switch, and any notes under it, each with at most
//! one button. Used by the category page, and by Connected apps without the
//! switch: an app's skills turn on and off with the app.

use gpui_kit::{
    component::{ActiveTheme, Disableable, Sizable, button::*},
    prelude::FluentBuilder as _,
    *,
};

use crate::model::{Fix, Intent};
use crate::page::on_off;
use crate::panel::Panel;
use crate::ui::{MONO, word};
use crate::unsaved::{added, is_unsaved};
use crate::words;

/// Something to know about a skill, with its one fix when there is one.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Note {
    pub text: String,
    pub warn: bool,
    /// The fix's label, and the changes it adds to Unsaved changes.
    pub fix: Option<(String, Vec<Intent>)>,
}

impl Note {
    pub fn new(text: impl Into<String>) -> Self {
        Self { text: text.into(), ..Default::default() }
    }

    pub fn warn(text: impl Into<String>, fix: Option<(String, Vec<Intent>)>) -> Self {
        Self { text: text.into(), warn: true, fix }
    }
}

/// A fix that is a batch of changes goes to Unsaved changes like any switch; any other has no button here.
pub fn changes_of(fix: &Fix) -> Option<(String, Vec<Intent>)> {
    match fix {
        Fix::Action { action, body, label } if action == "changes-apply" => Some((label.clone(), serde_json::from_value(body.get("intents")?.clone()).ok()?)),
        _ => None,
    }
}

pub type Press = Box<dyn Fn(bool, &mut Window, &mut App)>;

pub struct SkillRow {
    /// Its row id, or its ref while it isn't on disk: what its details open by, and the end of every id in the row.
    pub skill: SharedString,
    pub name: SharedString,
    pub text: Option<String>,
    pub on: bool,
    /// Its switch differs from what is applied.
    pub unsaved: bool,
    pub notes: Vec<Note>,
    /// Without it the row has no switch.
    pub press: Option<Press>,
}

/// `i` is its place in the list: every row but the first has a line above it.
pub fn skill_row(i: usize, row: SkillRow, panel: &Entity<Panel>, cx: &App) -> impl IntoElement + use<> {
    let theme = cx.theme();
    let id = |what: &str| SharedString::from(format!("{what}-{}", row.skill));
    let (open, skill, ring) = (panel.clone(), row.skill.clone(), theme.ring);
    let (primary, muted) = (theme.primary, theme.muted_foreground);
    let disabled = panel.read(cx).acting();
    let notes = row.notes.into_iter().enumerate().map(|(n, note)| {
        let fix = note.fix.map(|(label, more)| {
            let done = is_unsaved(panel.read(cx).unsaved.intents(), &more);
            let panel = panel.clone();
            Button::new(SharedString::from(format!("note-{}-{n}", row.skill)))
                .ghost()
                .small()
                .h(px(20.))
                .px_1()
                .mx(px(-4.))
                .text_color(theme.link.opacity(if done || disabled { 0.5 } else { 1. }))
                .disabled(done || disabled)
                .label(if done { word(words::details("added")).to_owned() } else { label })
                .on_click(move |_, _, cx| panel.update(cx, |p, cx| p.edit(|_, list| added(list, &more), cx)))
        });
        div()
            .id(SharedString::from(format!("say-{}-{n}", row.skill)))
            .aria_label(note.text.clone())
            .mt_1p5()
            .flex()
            .flex_wrap()
            .items_center()
            .gap_x_2()
            .text_size(px(13.))
            .text_color(if note.warn { theme.warning } else { muted })
            .child(div().min_w_0().child(note.text))
            .children(fix)
            .test_support()
    });
    div()
        .id(id("row"))
        .aria_label(row.name.clone())
        .relative()
        .flex()
        .items_start()
        .gap_6()
        .px_5()
        .py_4()
        .when(i > 0, |d| d.border_t_1().border_color(theme.border))
        .when(row.unsaved, |d| d.child(div().absolute().left_0().top_0().bottom_0().w(px(3.)).bg(primary)))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .child(
                    div().flex().child(
                        div()
                            .id(id("skill"))
                            .role(Role::Link)
                            .aria_label(row.name.clone())
                            .tab_index(0)
                            .cursor_pointer()
                            .min_w_0()
                            .font_family(MONO)
                            .text_sm()
                            .font_weight(FontWeight::MEDIUM)
                            .border_b_1()
                            .border_color(muted.opacity(0.5))
                            .hover(|d| d.text_color(primary).border_color(primary))
                            .focus_visible(move |s| s.border_color(ring))
                            .on_click(move |_, _, cx| open.update(cx, |p, cx| p.open_details(skill.clone(), cx)))
                            .child(row.name.clone())
                            .test_support(),
                    ),
                )
                .children(row.text.map(|t| div().mt_1().max_w(px(620.)).text_size(px(13.5)).text_color(muted).line_clamp(2).text_ellipsis().child(t)))
                .children(notes),
        )
        .children(row.press.map(|press| {
            div()
                .flex_none()
                .flex()
                .items_center()
                .gap_2p5()
                .pt_0p5()
                .when(row.unsaved, |d| d.child(div().text_xs().text_color(primary).child(word(words::category("unsaved")))))
                .child(on_off(SharedString::from(format!("toggle-{}", row.skill)), row.name, row.on, panel, cx, press))
        }))
        .test_support()
}
