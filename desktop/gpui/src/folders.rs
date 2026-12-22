//! Custom folders (specs/folders): a saved profile's skills and rules in any
//! folder, each row with whether it is behind (`folder list --json`). Every
//! button previews its action first; what is written there is the CLI's to
//! say. The twin of the web panel's components/folders.tsx.

use gpui_kit::{
    component::{ActiveTheme, Disableable, IndexPath, Sizable, button::*, checkbox::Checkbox, input::{Input, InputState}, select::{Select, SelectState, SearchableVec}},
    *,
};
use serde_json::{Value, json};

use crate::actions::Command;
use crate::dialog::{Form, closing, field, form, hint, show_form};
use crate::model::FolderListed;
use crate::page::{Row, block, list, none, on_off, problem};
use crate::panel::{Ask, Panel, Read};
use crate::projects::full_path;
use crate::ui::{MONO, word};
use crate::words;

fn say(key: &str) -> &'static str {
    word(words::folders(key))
}

/// What a folder can hold beside its profile's picks: the CLI's name, the checkbox and how a row says it.
const INCLUDES: [(&str, &str, &str); 3] = [("own", "own", "withOwn"), ("apps", "apps", "withApps"), ("plugins", "plugins", "withPlugins")];
/// The agents after "Another app" in the Used by list.
const AGENTS: [&str; 3] = ["claude", "codex", "gemini"];

/// "Holds the profile work for Claude Code, with your own skills and connected apps' skills".
fn holds(f: &FolderListed) -> String {
    let agent = f.agent.as_ref().map_or(String::new(), |a| format!(" {} {}", say("holdsFor"), word(words::agent(a))));
    let more: Vec<&str> = INCLUDES.iter().filter(|(id, ..)| f.with.iter().any(|w| w == id)).map(|(.., held)| say(held)).collect();
    let more = match more.split_last() {
        None => String::new(),
        Some((one, [])) => format!(", {} {one}", say("holdsWith")),
        Some((last, rest)) => format!(", {} {} {} {last}", say("holdsWith"), rest.join(", "), say("holdsAnd")),
    };
    format!("{} {}{agent}{more}", say("holds"), f.profile)
}

/// The Custom folders part of the Profiles page.
pub struct Folders {
    panel: Entity<Panel>,
    folders: Read<Vec<FolderListed>>,
    /// Why the last action's steps couldn't be read.
    refused: Option<String>,
}

impl Folders {
    pub fn new(panel: Entity<Panel>, cx: &mut Context<Self>) -> Self {
        cx.observe(&panel, |this: &mut Self, _, cx| this.read(cx)).detach();
        let mut this = Self { panel, folders: Read::default(), refused: None };
        this.read(cx);
        this
    }

    fn read(&mut self, cx: &mut Context<Self>) {
        let panel = self.panel.clone();
        if panel.read(cx).status().is_some() && self.folders.due(panel.read(cx)) {
            Read::ask(self, |this| &mut this.folders, &panel, &["folder", "list"], cx);
        }
        cx.notify();
    }

    fn act(&mut self, action: &str, body: Value, ask: Ask, cx: &mut Context<Self>) {
        self.refused = None;
        let ask = ask.refused_in(cx.weak_entity(), |this| &mut this.refused);
        self.panel.update(cx, |p, cx| p.act(Command::send(action, body), ask, cx));
        cx.notify();
    }

    fn row(&self, i: usize, f: &FolderListed, acting: bool, cx: &Context<Self>) -> Row {
        let (theme, shown) = (cx.theme(), &f.path_display);
        let id = |what: &str| SharedString::from(format!("folder-{what}-{i}"));
        let button = |what: &str, key: &'static str| Button::new(id(what)).small().label(say(key)).accessibility_label(format!("{} {shown}", say(key))).disabled(acting);
        let dir = json!({ "dir": f.path });

        let state = match f.state.as_str() {
            "error" => problem(id("error"), f.error.clone().unwrap_or_default(), cx).into_any_element(),
            state => {
                let colour = if state == "upToDate" { theme.success } else { theme.warning };
                div().id(id("state")).aria_label(say(state)).text_color(colour).child(say(state)).test_support().into_any_element()
            }
        };
        let follow = on_off(id("follow"), format!("{}: {shown}", say("follow")), f.follow, &self.panel, cx, {
            let (this, path) = (cx.weak_entity(), f.path.clone());
            move |on, _, cx| {
                let ask = Ask::new(word(words::ui("continue")));
                let ask = if on { ask.body(say("followNote")) } else { ask };
                let _ = this.update(cx, |this, cx| this.act("folder-follow", json!({ "dir": path, "on": on }), ask, cx));
            }
        });
        let sub = div()
            .child(div().id(id("holds")).aria_label(holds(f)).child(holds(f)).test_support())
            .child(state)
            .child(div().mt_1p5().flex().items_center().gap_2().child(follow.small()).child(say("follow")));

        // Behind its profile, or not as hashstack wrote it.
        let update = match f.state.as_str() {
            "upToDate" | "error" => None,
            "damaged" => Some("repair"),
            _ => Some("update"),
        };
        let update = update.map(|key| {
            let dir = dir.clone();
            button("apply", key).outline().on_click(cx.listener(move |this, _, _, cx| this.act("folder-apply", dir.clone(), Ask::new(say(key)), cx)))
        });
        let change = button("change", "change").outline().on_click({
            let (panel, listed) = (self.panel.clone(), f.clone());
            move |_, window, cx| FolderForm::open(&panel, Some(listed.clone()), window, cx)
        });
        let remove = button("remove", "remove").ghost().on_click(cx.listener(move |this, _, _, cx| this.act("folder-remove", dir.clone(), Ask::new(say("remove")).body(say("removeNote")), cx)));
        Row {
            id: SharedString::from(format!("folder-{i}")),
            name: shown.clone().into(),
            title: Some(div().font_family(MONO).text_sm().font_weight(FontWeight::MEDIUM).child(shown.clone()).into_any_element()),
            sub: Some(sub.into_any_element()),
            action: Some(div().flex().gap_2().children(update).child(change).child(remove).into_any_element()),
            ..Default::default()
        }
    }
}

impl Render for Folders {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = self.panel.read(cx);
        let acting = p.acting();
        let Some(s) = p.status() else { return div().into_any_element() };
        let saved = !s.rules.profiles.list.is_empty();
        let panel = self.panel.clone();
        let add = Button::new("folder-open").outline().small().label(say("add")).disabled(acting || !saved).on_click(move |_, window, cx| FolderForm::open(&panel, None, window, cx));
        let note = div().mt(px(-4.)).mb_2p5().max_w(px(540.)).text_size(px(13.5)).text_color(cx.theme().muted_foreground).child(say("note"));
        let error = self.folders.error.as_ref().map(|e| problem("folders-error", format!("{}: {e}", word(words::home("couldntCheck"))), cx).into_any_element());
        let folders = self.folders.value.as_ref().map(|all| {
            let nothing = all.is_empty().then(|| none("no-folders", say(if saved { "none" } else { "noProfile" }), cx));
            list(all.iter().enumerate().map(|(i, f)| self.row(i, f, acting, cx)).chain(nothing), cx).into_any_element()
        });
        let refused = self.refused.clone().map(|why| problem("folder-refused", why, cx).into_any_element());
        block(say("title"), Some(add.into_any_element()), [Some(note.into_any_element()), refused, error, folders].into_iter().flatten()).into_any_element()
    }
}

// ---------------------------------------------------------------- the form

type Choices = SelectState<SearchableVec<String>>;

/// A new folder, or what one listed already holds: its path and layout stay.
struct FolderForm {
    panel: Entity<Panel>,
    listed: Option<FolderListed>,
    dir: Entity<InputState>,
    profiles: Vec<String>,
    profile: Entity<Choices>,
    agent: Entity<Choices>,
    more: Vec<&'static str>,
    follow: bool,
    error: Option<String>,
}

impl FolderForm {
    fn open(panel: &Entity<Panel>, listed: Option<FolderListed>, window: &mut Window, cx: &mut App) {
        let Some(s) = panel.read(cx).status() else { return };
        let profiles: Vec<String> = s.rules.profiles.list.iter().map(|p| p.name.clone()).collect();
        let chosen = listed.as_ref().map(|f| f.profile.clone()).or_else(|| s.rules.profiles.active.clone());
        let at = profiles.iter().position(|p| Some(p) == chosen.as_ref()).unwrap_or(0);
        let dir = cx.new(|cx| InputState::new(window, cx).placeholder(say("placeholder")));
        let typed = listed.is_none();
        let form = cx.new(|cx| {
            let profile = cx.new(|cx| SelectState::new(SearchableVec::new(profiles.clone()), Some(IndexPath::new(at)), window, cx));
            let agents: Vec<String> = [say("app")].into_iter().chain(AGENTS.map(|a| word(words::agent(a)))).map(String::from).collect();
            let agent = cx.new(|cx| SelectState::new(SearchableVec::new(agents), Some(IndexPath::new(0)), window, cx));
            cx.observe(&dir, |_, _, cx| cx.notify()).detach();
            cx.observe(&agent, |_, _, cx| cx.notify()).detach();
            let more = INCLUDES.iter().map(|(id, ..)| *id).filter(|id| listed.as_ref().is_some_and(|f| f.with.iter().any(|w| w == id))).collect();
            Self { panel: panel.clone(), listed, dir: dir.clone(), profiles, profile, agent, more, follow: false, error: None }
        });
        show_form(&form, window, cx);
        if typed {
            dir.update(cx, |dir, cx| dir.focus(window, cx));
        }
    }

    /// The agent whose layout it gets, or None for hashstack's own folder format.
    fn agent(&self, cx: &App) -> Option<&'static str> {
        AGENTS.get(self.agent.read(cx).selected_index(cx)?.row.checked_sub(1)?).copied()
    }
}

impl Form for FolderForm {
    fn ready(&self, cx: &App) -> bool {
        self.listed.is_some() || !self.dir.read(cx).value().trim().is_empty()
    }

    fn submit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.error = None;
        let Some(home) = self.panel.read(cx).status().map(|s| s.home.clone()) else { return };
        let profile = &self.profiles[self.profile.read(cx).selected_index(cx).map_or(0, |at| at.row)];
        let with: Vec<&str> = INCLUDES.iter().map(|(id, ..)| *id).filter(|id| self.more.contains(id)).collect();
        let mut body = json!({ "profile": profile, "with": with });
        match &self.listed {
            Some(f) => body["dir"] = json!(f.path),
            None => {
                body["dir"] = json!(full_path(&self.dir.read(cx).value(), &home));
                if let Some(agent) = self.agent(cx) {
                    body["agent"] = json!(agent);
                }
                if self.follow {
                    body["follow"] = json!(true);
                }
            }
        }
        let ok = say(if self.listed.is_some() { "change" } else { "add" });
        let ask = Ask::new(ok).confirmed(closing(window)).refused_in(cx.weak_entity(), |f| &mut f.error);
        self.panel.update(cx, |p, cx| p.act(Command::send("folder-add", body), ask, cx));
        cx.notify();
    }
}

impl Render for FolderForm {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let select = |id: &'static str, label: &'static str, note: Option<&'static str>, state: &Entity<Choices>| field(label, note, Select::new(state).id(id).accessibility_label(label), cx).into_any_element();
        let folder = match &self.listed {
            Some(f) => div()
                .flex()
                .items_baseline()
                .gap_1()
                .text_size(px(13.5))
                .child(div().flex_none().font_weight(FontWeight::MEDIUM).child(format!("{}:", say("folder"))))
                .child(div().min_w_0().font_family(MONO).text_size(px(13.)).child(f.path_display.clone()))
                .into_any_element(),
            None => field(say("folder"), Some(say("folderNote")), Input::new(&self.dir).id("folder-dir").aria_label(say("folder")), cx).into_any_element(),
        };
        let new = self.listed.is_none();
        let agent = new.then(|| select("folder-agent", say("reader"), Some(say(if self.agent(cx).is_some() { "agentNote" } else { "appNote" })), &self.agent));
        let more = INCLUDES.map(|(id, label, _)| {
            Checkbox::new(SharedString::from(format!("folder-with-{id}"))).accessibility_label(say(label)).checked(self.more.contains(&id)).child(div().line_height(px(21.)).child(say(label))).on_click(cx.listener(move |form, on, _, cx| {
                form.more.retain(|m| *m != id);
                if *on {
                    form.more.push(id);
                }
                cx.notify();
            }))
        });
        let more = field(say("also"), Some(say("alsoNote")), div().flex().flex_col().gap_2().children(more), cx).into_any_element();
        let follow = new.then(|| {
            Checkbox::new("folder-follow-new")
                .accessibility_label(say("follow"))
                .checked(self.follow)
                .child(div().line_height(px(21.)).child(say("follow")).child(hint(say("followNote"), cx)))
                .on_click(cx.listener(|form, on, _, cx| {
                    form.follow = *on;
                    cx.notify();
                }))
                .into_any_element()
        });
        let fields = [Some(folder), Some(select("folder-profile", say("profile"), None, &self.profile)), agent, Some(more), follow];
        form(self, say(if new { "addTitle" } else { "changeTitle" }), None, self.error.as_deref(), fields.into_iter().flatten().collect(), window, cx)
    }
}

#[cfg(test)]
mod tests {
    use super::{FolderListed, holds};

    #[test]
    fn a_row_says_what_a_folder_holds() {
        let holding = |agent: Option<&str>, with: &[&str]| holds(&FolderListed { path: "/x".into(), path_display: "/x".into(), profile: "work".into(), agent: agent.map(Into::into), follow: false, with: with.iter().map(|w| w.to_string()).collect(), state: "upToDate".into(), error: None });
        assert_eq!(holding(None, &[]), "Holds the profile work");
        assert_eq!(holding(Some("claude"), &["own"]), "Holds the profile work for Claude Code, with your own skills");
        assert_eq!(holding(None, &["own", "apps", "plugins"]), "Holds the profile work, with your own skills, connected apps' skills and Claude plugins' skills");
    }
}
