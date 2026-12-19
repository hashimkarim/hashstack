//! The search palette (Ctrl K): finds a page, a category, an action or a skill
//! and opens it. Skills come from the CLI (`skills --search`, as on All
//! skills); a skill that is only offered isn't on disk, so it is found among
//! the status's choices. An action opens its steps and asks; nothing runs from
//! here directly. The twin of the web panel's components/palette.tsx.

use std::collections::BTreeSet;

use gpui_kit::{
    component::{
        ActiveTheme, Icon, IconName, Sizable,
        input::{Input, InputEvent, InputState, MoveDown, MoveUp},
    },
    prelude::FluentBuilder as _,
    *,
};

use crate::actions::Command;
use crate::all_skills::REST;
use crate::dialog::show_at;
use crate::model::{CardSource, Global, ListedRow, ListedScope, Status};
use crate::page::problem;
use crate::panel::{Ask, HOME, Panel, Read};
use crate::ui::{COMPUTER, MONO, Shell, UPKEEP, word};
use crate::words;

fn say(key: &str) -> &'static str {
    word(words::palette(key))
}

/// The actions that need no argument, with what their own page's button asks with: the label, and what is said when there is nothing to do.
fn actions() -> [(&'static str, &'static str, &'static str); 2] {
    [("rules-refresh", word(words::agents("refresh")), word(words::agents("current"))), ("backup", word(words::profiles("backUp")), "")]
}

fn has(text: &str, needle: &str) -> bool {
    text.to_lowercase().contains(needle)
}

#[derive(Clone)]
enum Pick {
    /// A route, with the skill whose details open over it.
    Open(String),
    Ask { action: &'static str, ok: &'static str, empty: &'static str },
}

/// One line of the list.
struct Found {
    id: String,
    name: String,
    note: String,
    text: String,
    pick: Pick,
}

pub struct Palette {
    panel: Entity<Panel>,
    /// Shows why an action's steps couldn't be read: the palette is closed by then.
    shell: WeakEntity<Shell>,
    field: Entity<InputState>,
    /// What is typed, and the search `rows` was last asked with. Until its answer is in, they are an earlier answer's.
    search: String,
    asked: Option<String>,
    resting: Option<Task<()>>,
    rows: Read<Vec<ListedRow>>,
    /// The highlighted line's id, so an answer that comes in above it doesn't move it. None is the first line.
    at: Option<String>,
    scroll: ScrollHandle,
}

/// Opens it with nothing typed. The panel says when it closes (`Panel::set_palette`).
pub fn open(panel: &Entity<Panel>, shell: WeakEntity<Shell>, window: &mut Window, cx: &mut App) {
    let field = cx.new(|cx| InputState::new(window, cx).placeholder(word(words::ui("search"))));
    let view = cx.new(|cx| {
        cx.subscribe(&field, |view: &mut Palette, _, event: &InputEvent, cx| {
            if matches!(event, InputEvent::Change) {
                view.typed(cx);
            }
        })
        .detach();
        cx.observe(panel, |view: &mut Palette, _, cx| {
            view.ask(cx);
            cx.notify();
        })
        .detach();
        Palette { panel: panel.clone(), shell, field: field.clone(), search: String::new(), asked: None, resting: None, rows: Read::default(), at: None, scroll: ScrollHandle::new() }
    });
    let (panel, palette) = (panel.downgrade(), view.downgrade());
    let cancel = move |_: &mut Window, cx: &mut App| {
        let _ = panel.update(cx, |p, cx| p.set_palette(false, cx));
        false
    };
    let enter = move |_: &mut Window, cx: &mut App| {
        let _ = palette.update(cx, |view, cx| view.enter(cx));
    };
    show_at(&view, px(600.), Some(0.12), cancel, enter, window, cx);
    field.update(cx, |field, cx| field.focus(window, cx));
}

impl Palette {
    // ---------------------------------------------------------------- what is asked

    fn typed(&mut self, cx: &mut Context<Self>) {
        let search = self.field.read(cx).value().trim().to_owned();
        if search == self.search {
            return;
        }
        self.search = search;
        self.at = None;
        self.scroll.scroll_to_item(0);
        if self.search.is_empty() {
            self.asked = None;
        }
        self.resting = (!self.search.is_empty() && self.asked.as_ref() != Some(&self.search)).then(|| {
            cx.spawn(async move |this, cx| {
                cx.background_executor().timer(REST).await;
                let _ = this.update(cx, |view, cx| {
                    view.resting = None;
                    view.ask(cx);
                    cx.notify();
                });
            })
        });
        cx.notify();
    }

    /// Asks the CLI once typing rested, and again after each status read. `Read` drops the answer of an ask this one replaces.
    fn ask(&mut self, cx: &mut Context<Self>) {
        let panel = self.panel.clone();
        if self.search.is_empty() || self.resting.is_some() || (self.asked.as_ref() == Some(&self.search) && !self.rows.due(panel.read(cx))) {
            return;
        }
        let search = self.search.clone();
        self.asked = Some(search.clone());
        Read::ask(self, |view| &mut view.rows, &panel, &["skills", "--search", &search, "--sort", "name"], cx);
    }

    /// Whether the rows are an earlier answer.
    fn busy(&self) -> bool {
        !self.search.is_empty() && (self.resting.is_some() || self.rows.waiting())
    }

    // ---------------------------------------------------------------- what is found

    /// The groups that have something, in the order they show. Skills are last: a late answer moves nothing above it.
    fn found(&self, s: &Status, cx: &App) -> Vec<(&'static str, Vec<Found>)> {
        let needle = self.search.to_lowercase();
        let found = |id: String, name: &str, note: &str, text: &str, pick| Found { id, name: name.into(), note: note.into(), text: text.into(), pick };
        let pages = [HOME, "agents"].into_iter().chain(COMPUTER).chain(UPKEEP).map(|p| (p, word(words::page(p)))).filter(|(_, title)| has(title, &needle));
        let pages = pages.map(|(p, title)| found(format!("page-{p}"), title, "", "", Pick::Open(p.into()))).collect();
        let categories = s.stack.categories.iter().filter_map(|c| {
            let titled = has(&c.title, &needle);
            (titled || has(&c.description, &needle)).then(|| {
                let note = if c.coming_soon { word(words::rail("later")) } else { &c.mode_title };
                let route = format!("cat-{}", c.id);
                found(route.clone(), &c.title, note, if titled { "" } else { &c.description }, Pick::Open(route))
            })
        });
        let acting = self.panel.read(cx).acting();
        let actions = actions().into_iter().filter(|(_, ok, _)| !acting && has(ok, &needle));
        let actions = actions.map(|(action, ok, empty)| found(format!("action-{action}"), ok, "", "", Pick::Ask { action, ok, empty })).collect();
        let skills = if needle.is_empty() { vec![] } else { self.skills(s, &needle) };
        let groups = [(say("pages"), pages), (word(words::rail("categories")), categories.collect()), (say("actions"), actions), (say("skills"), skills)];
        groups.into_iter().filter(|(_, lines): &(_, Vec<Found>)| !lines.is_empty()).collect()
    }

    /// The skills on this computer, as the CLI found them, then the ones hashstack only offers.
    fn skills(&self, s: &Status, needle: &str) -> Vec<Found> {
        let rows = if self.busy() || self.rows.error.is_some() { None } else { self.rows.value.as_ref() };
        let mut all: Vec<Found> = rows
            .into_iter()
            .flatten()
            .map(|r| {
                // A name alone can't tell two copies, or a project's skill, apart.
                let place = !r.installed_twice.is_empty() || r.place.scope != ListedScope::Global(Global::Global);
                Found {
                    id: r.id.clone(),
                    name: r.name.clone(),
                    note: if r.state == "enabled" { &r.owner_label } else { &r.state_label }.clone(),
                    text: if place { &r.place.path_display } else { &r.description }.clone(),
                    pick: Pick::Open(format!("skills/{}", r.id)),
                }
            })
            .collect();
        let choices = s.stack.categories.iter().flat_map(|c| c.sources.iter().map(move |source| (format!("cat-{}", c.id), source)));
        let apps = s.connectors.iter().map(|c| ("connectors".to_owned(), &c.source));
        let mut seen = BTreeSet::new();
        for (route, source) in choices.chain(apps) {
            let CardSource::SkillsCli { skills, .. } = source else { continue };
            for k in skills.iter().filter(|k| k.id.is_none()) {
                let texts = [Some(&k.name), k.summary.as_ref(), k.description.as_ref()];
                if texts.into_iter().flatten().any(|x| has(x, needle)) && seen.insert(&k.skill) {
                    all.push(Found {
                        id: k.skill.clone(),
                        name: k.name.clone(),
                        note: word(words::card("notInstalled")).into(),
                        text: k.summary.clone().or_else(|| k.description.clone()).unwrap_or_default(),
                        pick: Pick::Open(format!("{route}/{}", k.skill)),
                    });
                }
            }
        }
        all
    }

    // ---------------------------------------------------------------- what is picked

    /// Moves the highlight, around the end too, and keeps it in sight.
    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let Some(s) = self.panel.read(cx).status() else { return };
        let groups = self.found(s, cx);
        // Each line's id, with its place among the headings and lines the list scrolls over.
        let mut places = Vec::new();
        let mut child = 0;
        for (_, lines) in &groups {
            child += 1;
            for line in lines {
                places.push((child, &line.id));
                child += 1;
            }
        }
        if places.is_empty() {
            return;
        }
        let now = self.at.as_ref().and_then(|at| places.iter().position(|(_, id)| *id == at)).unwrap_or(0);
        let next = (now as isize + by).rem_euclid(places.len() as isize) as usize;
        // The first line shows with its heading.
        self.scroll.scroll_to_item(if next == 0 { 0 } else { places[next].0 });
        self.at = Some(places[next].1.clone());
        cx.notify();
    }

    fn enter(&mut self, cx: &mut Context<Self>) {
        let Some(s) = self.panel.read(cx).status() else { return };
        let lines: Vec<Found> = self.found(s, cx).into_iter().flat_map(|(_, lines)| lines).collect();
        let line = lines.iter().find(|l| Some(&l.id) == self.at.as_ref()).or(lines.first());
        if let Some(pick) = line.map(|l| l.pick.clone()) {
            self.pick(pick, cx);
        }
    }

    fn pick(&mut self, pick: Pick, cx: &mut Context<Self>) {
        let shell = self.shell.clone();
        self.panel.update(cx, |p, cx| {
            p.set_palette(false, cx);
            match pick {
                Pick::Open(route) => p.go(route, cx),
                Pick::Ask { action, ok, empty } => {
                    if let Some(command) = Command::of(action, &serde_json::Map::new()) {
                        p.act(command, Ask::new(ok).empty(empty).refused_in(shell, Shell::refused), cx);
                    }
                }
            }
        });
    }

    // ---------------------------------------------------------------- pieces

    fn line(&self, line: &Found, mono: bool, current: bool, cx: &Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let (id, pick) = (line.id.clone(), line.pick.clone());
        let small = |what: &str, text: &String| div().id(SharedString::from(format!("{what}-{}", line.id))).aria_label(text.clone()).text_color(theme.muted_foreground).child(text.clone());
        div()
            .id(SharedString::from(format!("found-{id}")))
            .role(Role::ListBoxOption)
            .aria_label(line.name.clone())
            .aria_selected(current)
            .mx_1p5()
            .px_2p5()
            .py_2()
            .rounded(px(6.))
            .line_height(px(20.))
            .when(current, |d| d.bg(theme.primary.opacity(0.15)))
            .on_mouse_move(cx.listener(move |view, _, _, cx| {
                if view.at.as_ref() != Some(&id) {
                    view.at = Some(id.clone());
                    cx.notify();
                }
            }))
            .on_click(cx.listener(move |view, _, _, cx| view.pick(pick.clone(), cx)))
            .child(
                div()
                    .flex()
                    .items_baseline()
                    .justify_between()
                    .gap_4()
                    .child(div().min_w_0().text_sm().when(mono, |d| d.font_family(MONO)).child(line.name.clone()))
                    .when(!line.note.is_empty(), |d| d.child(small("note", &line.note).flex_none().text_xs().test_support())),
            )
            .when(!line.text.is_empty(), |d| d.child(small("text", &line.text).text_size(px(13.)).truncate().test_support()))
            .test_support()
            .into_any_element()
    }
}

impl Render for Palette {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let groups = self.panel.read(cx).status().map(|s| self.found(s, cx)).unwrap_or_default();
        let theme = cx.theme();
        let (muted, border) = (theme.muted_foreground, theme.border);
        let mut lines = groups.iter().flat_map(|(_, lines)| lines);
        let at = lines.clone().find(|l| Some(&l.id) == self.at.as_ref()).or(lines.next()).map(|l| &l.id);
        let mut list: Vec<AnyElement> = Vec::new();
        for (i, (title, lines)) in groups.iter().enumerate() {
            let heading = div().px_4().pt_3().pb_1().text_xs().line_height(px(16.)).text_color(muted).when(i > 0, |d| d.mt_1p5().border_t_1().border_color(border));
            list.push(heading.child(*title).into_any_element());
            let mono = *title == say("skills");
            list.extend(lines.iter().map(|l| self.line(l, mono, at == Some(&l.id), cx)));
        }
        let said = |id: &'static str, text: &'static str| div().id(id).role(Role::Status).aria_label(text).text_color(muted).child(text).test_support();
        let error = self.rows.error.as_ref().filter(|_| !self.search.is_empty() && !self.busy());
        let after = match error {
            _ if self.busy() => Some(said("palette-searching", say("searching")).px_4().py_3().text_size(px(13.)).into_any_element()),
            Some(e) => Some(div().px_4().child(problem("palette-error", format!("{}: {e}", word(words::skills("failed"))), cx)).into_any_element()),
            None if groups.is_empty() => Some(said("palette-none", say("none")).px_4().py_6().text_center().into_any_element()),
            None => None,
        };
        div()
            .id("palette")
            .aria_description(say("how"))
            // A field of one line has no use for these, so they move the highlight.
            .on_action(cx.listener(|view, _: &MoveUp, _, cx| view.step(-1, cx)))
            .on_action(cx.listener(|view, _: &MoveDown, _, cx| view.step(1, cx)))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_2p5()
                    .h(px(48.))
                    .px_4()
                    .border_b_1()
                    .border_color(border)
                    .child(Icon::new(IconName::Search).small().text_color(muted))
                    .child(Input::new(&self.field).id("palette-search").aria_label(word(words::ui("search"))).appearance(false).px_0().text_size(px(15.))),
            )
            .child(
                div()
                    .id("palette-list")
                    .role(Role::ListBox)
                    .aria_label(word(words::ui("search")))
                    .track_scroll(&self.scroll)
                    .max_h(window.viewport_size().height * 0.6)
                    .overflow_y_scroll()
                    .when(!groups.is_empty(), |d| d.pb_1p5())
                    .children(list)
                    .children(after),
            )
            .test_support()
    }
}
