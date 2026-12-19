//! Profiles and backups: each saved profile with what it holds (`profile show
//! --json`), the rule-file backups (`backup list --json`), and the project
//! folders with Try (`projects.rs`). Every button previews its action first;
//! what a switch, a restore or a removal does is the CLI's to say. The twin of
//! the web panel's components/profiles.tsx.

use std::collections::BTreeMap;

use chrono::{DateTime, Local};
use gpui_kit::{
    component::{ActiveTheme, Disableable, Sizable, button::*, checkbox::Checkbox, input::{Input, InputState}},
    *,
};
use serde_json::{Value, json};

use crate::actions::Command;
use crate::dialog::{Form, closing, field, form, hint, show_form};
use crate::home::count_skills;
use crate::model::{BackupListed, Choice, ProfileShown, ProfileStack, SavedChoice, Status, matches};
use crate::page::{Row, block, fold, list, none, problem, scroll, title};
use crate::panel::{Ask, Panel, Read, RowRead};
use crate::projects::Projects;
use crate::ui::word;
use crate::words;

fn say(key: &str) -> &'static str {
    word(words::profiles(key))
}

/// When a backup was made, as the web says it in en-GB: the day, then the time here.
fn when(created: &str) -> String {
    DateTime::parse_from_rfc3339(created).map_or_else(|_| created.to_owned(), |t| t.with_timezone(&Local).format("%-d %B %Y at %H:%M").to_string())
}

/// The categories a profile turns on, in the rail's order, each with its saved choice.
fn chosen(s: &Status, stack: &ProfileStack) -> Vec<(String, String)> {
    let choice = |c: &crate::model::Category| {
        let preset = |id: &String| c.presets.iter().find(|p| p.id == *id).map_or_else(|| id.clone(), |p| p.title.clone());
        match stack.categories.get(&c.id)? {
            SavedChoice::Stored(Choice::Off) => None,
            SavedChoice::Stored(Choice::OwnMix(picks)) => Some(format!("{} ({})", word(words::mode("ownMix")), count_skills(picks.len() as u64))),
            SavedChoice::Preset { preset: id, .. } | SavedChoice::Stored(Choice::Preset(id)) => Some(preset(id)),
        }
    };
    s.stack.categories.iter().filter_map(|c| Some((c.title.clone(), choice(c)?))).collect()
}

/// What a profile holds: each label with a line for each thing.
fn facts(s: &Status, shown: &ProfileShown) -> Vec<(&'static str, Vec<String>)> {
    let files = ("ruleFiles", shown.rule_files.iter().map(|f| f.path.clone()).collect());
    let Some(stack) = &shown.stack else { return vec![files] };
    let app = |id: &String| s.connectors.iter().find(|c| c.name == *id).map_or_else(|| id.clone(), |c| c.title.clone());
    let plugin = |(id, on): (&String, &Value)| format!("{id}: {}", word(words::state(if on == &json!(true) { "enabled" } else { "disabled" })));
    vec![
        ("categories", chosen(s, stack).into_iter().map(|(title, choice)| format!("{title}: {choice}")).collect()),
        ("apps", stack.connected.iter().map(app).collect()),
        ("disabled", stack.disabled.iter().map(|d| d.label.clone()).collect()),
        ("plugins", stack.plugins.iter().map(plugin).collect()),
        files,
    ]
}

pub struct ProfilesPage {
    panel: Entity<Panel>,
    /// What each listed profile holds.
    shown: BTreeMap<String, Entity<RowRead<ProfileShown>>>,
    backups: Read<Vec<BackupListed>>,
    projects: Entity<Projects>,
    /// Why the last action's steps couldn't be read.
    refused: Option<String>,
}

impl ProfilesPage {
    pub fn new(panel: Entity<Panel>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        cx.observe(&panel, |page: &mut Self, _, cx| page.read(cx)).detach();
        let projects = cx.new(|cx| Projects::new(panel.clone(), window, cx));
        let mut page = Self { panel, shown: BTreeMap::new(), backups: Read::default(), projects, refused: None };
        page.read(cx);
        page
    }

    fn read(&mut self, cx: &mut Context<Self>) {
        let panel = self.panel.clone();
        let Some(profiles) = panel.read(cx).status().map(|s| s.rules.profiles.clone()) else { return };
        let names: Vec<String> = profiles.list.into_iter().map(|p| p.name).chain(profiles.examples).collect();
        self.shown.retain(|name, _| names.contains(name));
        for name in names {
            let row = self.shown.entry(name.clone()).or_insert_with(|| RowRead::new(cx));
            RowRead::ask(row, &panel, &["profile", "show", &name], cx);
        }
        if self.backups.due(panel.read(cx)) {
            Read::ask(self, |page| &mut page.backups, &panel, &["backup", "list"], cx);
        }
        cx.notify();
    }

    fn act(&mut self, action: &str, body: Value, ask: Ask, cx: &mut Context<Self>) {
        self.refused = None;
        let ask = ask.refused_in(cx.weak_entity(), |page| &mut page.refused);
        self.panel.update(cx, |p, cx| p.act(Command::send(action, body), ask, cx));
    }

    fn profile(&self, s: &Status, name: &str, blocked: bool, cx: &Context<Self>) -> Row {
        let theme = cx.theme();
        let active = s.rules.profiles.active.as_deref() == Some(name);
        let example = s.rules.profiles.examples.iter().any(|x| x == name);
        let row = &self.shown[name];
        let (read, open) = (&row.read(cx).read, row.read(cx).open);
        let id = |what: &str| SharedString::from(format!("{what}-{name}"));

        let sum = |shown: &ProfileShown| match &shown.stack {
            None => say("rulesOnly").to_owned(),
            Some(stack) => match chosen(s, stack) {
                on if on.is_empty() => say("everythingOff").to_owned(),
                on => on.into_iter().map(|(title, _)| title).collect::<Vec<_>>().join(", "),
            },
        };
        let sub = div()
            .children(example.then(|| say("example")))
            .children(read.error.as_ref().map(|e| problem(id("profile-error"), format!("{}: {e}", word(words::home("couldntCheck"))), cx)))
            .children(read.value.as_ref().map(|shown| {
                let (sum, held) = (sum(shown), row.clone());
                let toggle = move |_: &mut Window, cx: &mut App| {
                    held.update(cx, |row, cx| {
                        row.open = !row.open;
                        cx.notify();
                    });
                };
                div()
                    .child(div().id(id("profile-sum")).aria_label(sum.clone()).child(sum).test_support())
                    .child(div().mt_1().flex().text_color(theme.link).child(fold(id("profile-holds"), say("holds"), open, cx, toggle)))
                    .children(open.then(|| {
                        div().mt_1p5().flex().flex_col().gap_1p5().children(facts(s, shown).into_iter().map(|(key, lines)| {
                            let lines = if lines.is_empty() { vec![say("nothing").to_owned()] } else { lines };
                            div()
                                .id(SharedString::from(format!("holds-{name}-{key}")))
                                .aria_label(lines.join("\n"))
                                .flex()
                                .gap_4()
                                .child(div().w(px(132.)).flex_none().child(say(key)))
                                .child(div().flex_1().min_w_0().text_color(theme.foreground).children(lines.into_iter().map(|line| div().child(line))))
                                .test_support()
                        }))
                    }))
            }));

        let button = |action: &'static str, key: &'static str, note: &'static str| {
            let (name, label) = (name.to_owned(), format!("{} {name}", say(key)));
            Button::new(id(action)).small().label(say(key)).accessibility_label(label.clone()).on_click(cx.listener(move |page, _, _, cx| page.act(action, json!({ "name": name }), Ask::new(label.clone()).body(say(note)), cx)))
        };
        let buttons = (!active).then(|| {
            div()
                .flex()
                .gap_2()
                .child(button("profile-use", "use", "useNote").outline().disabled(blocked))
                .children((!example).then(|| button("profile-remove", "remove", "removeNote").ghost()))
                .into_any_element()
        });
        let in_use = active.then(|| div().text_size(px(13.)).font_weight(FontWeight::MEDIUM).text_color(theme.success).child(say("inUse")));
        Row {
            id: id("profile"),
            name: if active { format!("{name} {}", say("inUse")).into() } else { name.to_owned().into() },
            title: Some(div().flex().items_baseline().gap_2p5().child(name.to_owned()).children(in_use).into_any_element()),
            sub: Some(sub.into_any_element()),
            action: buttons,
            ..Default::default()
        }
    }

    fn backup(&self, b: &BackupListed, acting: bool, cx: &Context<Self>) -> Row {
        let (when, id) = (when(&b.created), b.id.clone());
        let files = if b.files.is_empty() { say("emptyBackup").to_owned() } else { b.files.iter().map(|f| format!("~/{f}")).collect::<Vec<_>>().join(", ") };
        let note = words::profiles_restore_note(&when);
        let restore = Button::new(SharedString::from(format!("restore-{id}")))
            .outline()
            .small()
            .label(say("restore"))
            .accessibility_label(format!("{} {when}", say("restore")))
            .disabled(acting)
            .on_click(cx.listener({
                let id = id.clone();
                move |page, _, _, cx| page.act("backup-restore", json!({ "backup": id }), Ask::new(say("restore")).body(note.clone()), cx)
            }));
        Row { id: format!("backup-{id}").into(), name: when.into(), sub: Some(div().child(files).into_any_element()), action: Some(restore.into_any_element()), ..Default::default() }
    }
}

impl Render for ProfilesPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = self.panel.read(cx);
        let (acting, unsaved) = (p.acting(), !p.unsaved.intents().is_empty());
        let Some(s) = p.status().cloned() else { return div().into_any_element() };
        // A switch would replace the choices the unsaved changes were made against, and a save would leave them out.
        let blocked = acting || unsaved;
        let save = Button::new("profile-save-open").outline().label(say("save")).disabled(blocked).on_click({
            let panel = self.panel.clone();
            move |_, window, cx| SaveForm::open(&panel, window, cx)
        });
        let notice = unsaved.then(|| {
            div()
                .id("profiles-unsaved")
                .role(Role::Status)
                .aria_label(say("unsaved"))
                .mb_3()
                .text_size(px(13.5))
                .text_color(cx.theme().warning)
                .child(say("unsaved"))
                .test_support()
                .into_any_element()
        });

        let profiles = &s.rules.profiles;
        let mut saved: Vec<&String> = profiles.list.iter().map(|p| &p.name).collect();
        saved.sort_by_key(|name| profiles.active.as_ref() != Some(name));
        let nothing = saved.is_empty().then(|| none("no-profiles", say("none"), cx));
        let rows = nothing.into_iter().chain(saved.into_iter().chain(&profiles.examples).filter(|name| self.shown.contains_key(*name)).map(|name| self.profile(&s, name, blocked, cx)));

        let back_up = Button::new("backup")
            .outline()
            .small()
            .label(say("backUp"))
            .disabled(acting)
            .on_click(cx.listener(|page, _, _, cx| page.act("backup", json!({}), Ask::new(say("backUp")), cx)));
        let error = self.backups.error.as_ref().map(|e| problem("backups-error", format!("{}: {e}", word(words::home("couldntCheck"))), cx));
        let backups = self.backups.value.as_ref().map(|all| {
            let nothing = all.is_empty().then(|| none("no-backups", say("noBackups"), cx));
            // The newest first.
            list(nothing.into_iter().chain(all.iter().rev().map(|b| self.backup(b, acting, cx))), cx).into_any_element()
        });
        let children = [
            Some(title(word(words::page("profiles")), say("lede"), Some(save.into_any_element()), cx).mb_7().into_any_element()),
            self.refused.clone().map(|why| problem("refused", why, cx)),
            notice,
            Some(list(rows, cx).into_any_element()),
            Some(block(say("backups"), Some(back_up.into_any_element()), error.into_iter().chain(backups)).into_any_element()),
            Some(self.projects.clone().into_any_element()),
        ];
        scroll("profiles", children.into_iter().flatten()).into_any_element()
    }
}

/// Save under a name: used from now on (`profile save`), or only kept (`profile new`).
struct SaveForm {
    panel: Entity<Panel>,
    name: Entity<InputState>,
    from_now_on: bool,
    error: Option<String>,
}

impl SaveForm {
    fn open(panel: &Entity<Panel>, window: &mut Window, cx: &mut App) {
        let name = cx.new(|cx| InputState::new(window, cx));
        let save = cx.new(|cx| {
            cx.observe(&name, |_, _, cx| cx.notify()).detach();
            Self { panel: panel.clone(), name: name.clone(), from_now_on: true, error: None }
        });
        show_form(&save, window, cx);
        name.update(cx, |name, cx| name.focus(window, cx));
    }
}

impl Form for SaveForm {
    fn ready(&self, cx: &App) -> bool {
        self.panel.read(cx).status().is_some_and(|s| matches(&s.profile_rules.name, &self.name.read(cx).value()))
    }

    fn submit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.error = None;
        let name = self.name.read(cx).value();
        let command = Command::send(if self.from_now_on { "profile-save" } else { "profile-new" }, json!({ "name": name.as_ref() as &str }));
        let ask = Ask::new(say("save")).confirmed(closing(window)).refused_in(cx.weak_entity(), |f| &mut f.error);
        self.panel.update(cx, |p, cx| p.act(command, ask, cx));
        cx.notify();
    }
}

impl Render for SaveForm {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let name = field(say("name"), Some(say("nameHint")), Input::new(&self.name).id("profile-name").aria_label(say("name")), cx);
        let from_now_on = Checkbox::new("profile-active").accessibility_label(say("makeActive")).checked(self.from_now_on).child(div().line_height(px(21.)).child(say("makeActive")).child(hint(say("makeActiveNote"), cx))).on_click(cx.listener(|form, on, _, cx| {
            form.from_now_on = *on;
            cx.notify();
        }));
        form(self, say("saveTitle"), None, self.error.as_deref(), vec![name.into_any_element(), from_now_on.into_any_element()], window, cx)
    }
}

#[cfg(test)]
mod tests {
    use super::when;

    #[test]
    fn a_backup_is_dated_as_the_web_dates_it() {
        // Noon UTC; the day and the hour are this computer's, so only the shape is fixed.
        let said = when("2026-06-15T12:00:00.000Z");
        let (day, time) = said.split_once(" at ").unwrap();
        assert!(["15 June 2026", "16 June 2026"].contains(&day) && time.len() == 5, "{said}");
        assert_eq!(when("not a time"), "not a time");
    }
}
