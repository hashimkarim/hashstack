//! Project folders whose skills are listed too, and Try in one project: a
//! category's choice, or single skills, installed into one listed folder. The
//! folders come with `status`; each button previews its action first. The twin
//! of the web panel's components/projects.tsx.

use gpui_kit::{
    component::{ActiveTheme, Disableable, IndexPath, Sizable, button::*, checkbox::Checkbox, input::{Input, InputEvent, InputState}, select::{Select, SelectEvent, SelectState, SearchableVec}},
    prelude::FluentBuilder as _,
    *,
};
use serde_json::{Value, json};

use crate::actions::Command;
use crate::dialog::{Form, closing, field, form, hint, show_form};
use crate::model::{CardSkill, CardSource, Category, Preset, SkillRef};
use crate::page::{Row, block, list, none, problem};
use crate::panel::{Ask, Ended, Panel};
use crate::ui::{MONO, word};
use crate::words;

fn say(key: &str) -> &'static str {
    word(words::projects(key))
}

/// The page shows folders as ~/…, so one may be typed that way; the CLI takes full paths only.
pub fn full_path(typed: &str, home: &str) -> String {
    match typed.trim() {
        typed if typed.starts_with("~/") || typed.starts_with(r"~\") => format!("{home}{}", &typed[1..]),
        typed => typed.to_owned(),
    }
}

/// The Project folders part of the Profiles page.
pub struct Projects {
    panel: Entity<Panel>,
    folder: Entity<InputState>,
    /// Why the last action's steps couldn't be read.
    refused: Option<String>,
}

impl Projects {
    pub fn new(panel: Entity<Panel>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        cx.observe(&panel, |_, _, cx| cx.notify()).detach();
        let folder = cx.new(|cx| InputState::new(window, cx).placeholder(say("placeholder")));
        cx.subscribe_in(&folder, window, |this: &mut Self, _, e: &InputEvent, window, cx| match e {
            InputEvent::PressEnter { .. } => this.add(window, cx),
            _ => cx.notify(),
        })
        .detach();
        Self { panel, folder, refused: None }
    }

    fn act(&mut self, action: &str, body: Value, ask: Ask, cx: &mut Context<Self>) {
        self.refused = None;
        let ask = ask.refused_in(cx.weak_entity(), |this| &mut this.refused);
        self.panel.update(cx, |p, cx| p.act(Command::send(action, body), ask, cx));
        cx.notify();
    }

    /// Whether what is typed can be added now.
    fn ready(&self, cx: &App) -> bool {
        !self.panel.read(cx).acting() && !self.folder.read(cx).value().trim().is_empty()
    }

    fn add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.ready(cx) {
            return;
        }
        let Some(home) = self.panel.read(cx).status().map(|s| s.home.clone()) else { return };
        let dir = full_path(&self.folder.read(cx).value(), &home);
        let (folder, window) = (self.folder.clone(), window.window_handle());
        // What was typed stays until it worked.
        let ask = Ask::new(say("add")).ended(move |ended, cx| {
            if let Ended::Ran(0) = ended {
                let _ = window.update(cx, |_, window, cx| folder.update(cx, |folder, cx| folder.set_value("", window, cx)));
            }
        });
        self.act("projects-add", json!({ "dir": dir }), ask, cx);
    }
}

impl Render for Projects {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = self.panel.read(cx);
        let (acting, unsaved) = (p.acting(), !p.unsaved.intents().is_empty());
        let Some(s) = p.status() else { return div().into_any_element() };
        let rows = s.projects.iter().zip(&s.projects_display).enumerate().map(|(i, (path, shown))| {
            let (panel, project, display) = (self.panel.clone(), path.clone(), shown.clone());
            let try_skills = Button::new(SharedString::from(format!("project-try-{i}")))
                .outline()
                .small()
                .label(say("try"))
                .accessibility_label(format!("{}: {shown}", say("try")))
                .disabled(acting)
                .on_click(move |_, window, cx| TryForm::open(&panel, &project, &display, window, cx));
            let dir = path.clone();
            // A switch of a skill in the folder would be left pointing at nothing.
            let remove = Button::new(SharedString::from(format!("project-remove-{i}")))
                .ghost()
                .small()
                .label(say("remove"))
                .accessibility_label(format!("{} {shown}", say("remove")))
                .disabled(acting || unsaved)
                .on_click(cx.listener(move |this, _, _, cx| this.act("projects-remove", json!({ "dir": dir }), Ask::new(say("remove")), cx)));
            Row {
                id: format!("project-{i}").into(),
                name: shown.clone().into(),
                title: Some(div().font_family(MONO).text_sm().font_weight(FontWeight::MEDIUM).child(shown.clone()).into_any_element()),
                action: Some(div().flex().gap_2().child(try_skills).child(remove).into_any_element()),
                ..Default::default()
            }
        });
        let rows: Vec<Row> = rows.chain(s.projects.is_empty().then(|| none("no-projects", say("none"), cx))).collect();
        let note = div().mt(px(-4.)).mb_2p5().max_w(px(540.)).text_size(px(13.5)).text_color(cx.theme().muted_foreground).child(say("note"));
        let add = Button::new("project-add").outline().small().h(px(32.)).label(say("add")).disabled(!self.ready(cx)).on_click(cx.listener(|this, _, window, cx| this.add(window, cx)));
        let children = [
            Some(note.into_any_element()),
            Some(list(rows, cx).into_any_element()),
            self.refused.clone().map(|why| problem("project-refused", why, cx)),
            Some(
                div()
                    .mt_3()
                    .flex()
                    .items_center()
                    .gap_2()
                    .child(div().w(px(420.)).child(Input::new(&self.folder).id("project-dir").aria_label(say("placeholder"))))
                    .child(add)
                    .into_any_element(),
            ),
        ];
        block(say("title"), None, children.into_iter().flatten()).into_any_element()
    }
}

// ---------------------------------------------------------------- Try in one project

type Choices = SelectState<SearchableVec<String>>;

/// A category's choice or single skills, installed into one listed folder. The choices
/// are its presets, then "Pick my own".
struct TryForm {
    panel: Entity<Panel>,
    project: String,
    shown: String,
    categories: Vec<Category>,
    category: Entity<Choices>,
    choice: Entity<Choices>,
    picks: Vec<SkillRef>,
    error: Option<String>,
}

fn choices(c: &Category) -> SearchableVec<String> {
    SearchableVec::new(c.presets.iter().map(|p| p.title.clone()).chain([word(words::ui("pickMyOwn")).to_owned()]).collect::<Vec<_>>())
}

/// The recommended choice, else the first; "Pick my own" where there are none.
fn first_choice(c: &Category) -> IndexPath {
    IndexPath::new(c.presets.iter().position(|p| p.recommended).unwrap_or(0))
}

impl TryForm {
    fn open(panel: &Entity<Panel>, project: &str, shown: &str, window: &mut Window, cx: &mut App) {
        let Some(s) = panel.read(cx).status() else { return };
        let categories: Vec<Category> = s.stack.categories.iter().filter(|c| !c.coming_soon).cloned().collect();
        let Some(first) = categories.first().cloned() else { return };
        let titles = SearchableVec::new(categories.iter().map(|c| c.title.clone()).collect::<Vec<_>>());
        let form = cx.new(|cx| {
            let category = cx.new(|cx| SelectState::new(titles, Some(IndexPath::new(0)), window, cx));
            let choice = cx.new(|cx| SelectState::new(choices(&first), Some(first_choice(&first)), window, cx));
            cx.subscribe_in(&category, window, |form: &mut Self, _, _: &SelectEvent<_>, window, cx| form.start_again(window, cx)).detach();
            cx.observe(&choice, |_, _, cx| cx.notify()).detach();
            Self { panel: panel.clone(), project: project.to_owned(), shown: shown.to_owned(), categories, category, choice, picks: Vec::new(), error: None }
        });
        show_form(&form, window, cx);
    }

    /// Another category: its own choices, and nothing picked.
    fn start_again(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let c = self.category(cx).clone();
        self.choice.update(cx, |choice, cx| {
            choice.set_items(choices(&c), window, cx);
            choice.set_selected_index(Some(first_choice(&c)), window, cx);
        });
        self.picks.clear();
        cx.notify();
    }

    fn category(&self, cx: &App) -> &Category {
        &self.categories[self.category.read(cx).selected_index(cx).map_or(0, |at| at.row)]
    }

    /// The chosen preset, or None for "Pick my own".
    fn preset(&self, cx: &App) -> Option<&Preset> {
        self.category(cx).presets.get(self.choice.read(cx).selected_index(cx)?.row)
    }

    fn skill(&self, k: &CardSkill, repo: &str, first: bool, cx: &Context<Self>) -> impl IntoElement + use<> {
        let (theme, pick) = (cx.theme(), k.skill.clone());
        let name = div()
            .flex()
            .flex_wrap()
            .items_baseline()
            .gap_x_1p5()
            .child(div().font_family(MONO).text_size(px(13.)).child(k.name.clone()))
            // Two sources may offer the same name.
            .child(div().text_xs().text_color(theme.muted_foreground).child(repo.to_owned()));
        let about = k.description.clone().map(|d| div().line_clamp(2).text_size(px(13.)).text_color(theme.muted_foreground).child(d));
        div().px_3().py_2().when(!first, |d| d.border_t_1().border_color(theme.border)).child(
            Checkbox::new(SharedString::from(format!("pick-{}", k.skill)))
                .accessibility_label(format!("{} {repo}", k.name))
                .checked(self.picks.contains(&k.skill))
                .child(div().min_w_0().line_height(px(20.)).child(name).children(about))
                .on_click(cx.listener(move |form, on, _, cx| {
                    form.picks.retain(|p| *p != pick);
                    if *on {
                        form.picks.push(pick.clone());
                    }
                    cx.notify();
                })),
        )
    }
}

impl Form for TryForm {
    fn ready(&self, cx: &App) -> bool {
        self.preset(cx).is_some() || !self.picks.is_empty()
    }

    fn submit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.error = None;
        let mut body = json!({ "category": self.category(cx).id, "project": self.project });
        match self.preset(cx) {
            Some(preset) => body["preset"] = json!(preset.id),
            None => body["picks"] = json!(self.picks),
        }
        let ask = Ask::new(say("install")).confirmed(closing(window)).refused_in(cx.weak_entity(), |f| &mut f.error);
        self.panel.update(cx, |p, cx| p.act(Command::send("try", body), ask, cx));
        cx.notify();
    }
}

impl Render for TryForm {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let folder = div()
            .flex()
            .items_baseline()
            .gap_1()
            .text_size(px(13.5))
            .child(div().flex_none().font_weight(FontWeight::MEDIUM).child(format!("{}:", say("folder"))))
            .child(div().min_w_0().font_family(MONO).text_size(px(13.)).child(self.shown.clone()));
        let select = |id: &'static str, label: &'static str, state: &Entity<Choices>| field(label, None, Select::new(state).id(id).accessibility_label(label), cx);
        let preset = self.preset(cx);
        let choice = select("try-choice", say("choice"), &self.choice).children(preset.map(|p| hint(p.about.clone(), cx)));
        let skills = preset.is_none().then(|| {
            let offered = self.category(cx).sources.iter().flat_map(|x| match x {
                CardSource::SkillsCli { repo, skills, .. } => skills.iter().map(|k| (repo.as_str(), k)).collect::<Vec<_>>(),
                CardSource::Manual { .. } => Vec::new(),
            });
            let rows: Vec<_> = offered.enumerate().map(|(i, (repo, k))| self.skill(k, repo, i == 0, cx)).collect();
            let all = div().id("try-skills").max_h(window.viewport_size().height * 0.32).overflow_y_scroll().rounded(px(8.)).border_1().border_color(cx.theme().border).children(rows);
            field(say("skills"), None, all, cx).into_any_element()
        });
        let fields = [Some(folder.into_any_element()), Some(select("try-category", say("category"), &self.category).into_any_element()), Some(choice.into_any_element()), skills];
        form(self, say("tryTitle"), Some(say("tryNote")), self.error.as_deref(), fields.into_iter().flatten().collect(), window, cx)
    }
}

#[cfg(test)]
mod tests {
    use super::full_path;

    #[test]
    fn a_folder_typed_from_home_is_sent_in_full() {
        assert_eq!(full_path(" ~/work/demo ", "/home/me"), "/home/me/work/demo");
        assert_eq!(full_path(r"~\work", r"C:\Users\me"), r"C:\Users\me\work");
        for as_typed in ["/srv/app", "~", "~other/x", "work/~/x"] {
            assert_eq!(full_path(as_typed, "/home/me"), as_typed);
        }
    }
}
