//! All skills: every skill any agent sees, as `skills --json` lists it, with
//! one switch each, and the removed skills with Restore. The page matches,
//! sorts and filters nothing: it asks the CLI and shows the answer. The twin
//! of the web panel's components/all-skills.tsx.

use std::time::Duration;

use gpui_kit::{
    component::{
        ActiveTheme, Disableable, Icon, IconName, IndexPath, Sizable,
        button::*,
        input::{Input, InputEvent, InputState},
        searchable_list::SearchableListItem,
        select::{SearchableVec, Select, SelectEvent, SelectState},
        skeleton::Skeleton,
    },
    prelude::FluentBuilder as _,
    *,
};

use crate::actions::Command;
use crate::home::{NARROW, count_skills};
use crate::model::{Global, ListedRow, ListedScope, Removed, Status, date, thousands};
use crate::page::{Row, card, heading, list as rows_of, on_off, problem, title};
use crate::panel::{Ask, Ended, Panel, Read};
use crate::ui::{MONO, word};
use crate::unsaved::{SkillSwitch, flip_skill, skill_switch};
use crate::words;

/// How long typing rests before the search is asked: each ask runs the CLI.
pub(crate) const REST: Duration = Duration::from_millis(250);
/// What Show filters by, in the order `src/words.ts` labels them.
const STATES: [&str; 4] = ["enabled", "disabled", "reenabled", "missing"];

fn say(key: &str) -> &'static str {
    word(words::skills(key))
}

// ---------------------------------------------------------------- what is asked

/// The filters of `skills --json`; an empty one isn't sent.
#[derive(Clone, Debug, PartialEq)]
struct Query {
    search: String,
    state: String,
    scope: String,
    sort: String,
}

impl Query {
    fn args(&self) -> Vec<&str> {
        let flags = [("--search", &self.search), ("--state", &self.state), ("--scope", &self.scope), ("--sort", &self.sort)];
        std::iter::once("skills").chain(flags.into_iter().filter(|(_, v)| !v.is_empty()).flat_map(|(flag, v)| [flag, v.as_str()])).collect()
    }
}

/// One option of a filter: the value the CLI takes, and what it reads.
#[derive(Clone)]
struct Choice {
    value: String,
    label: SharedString,
}

impl SearchableListItem for Choice {
    type Value = String;
    fn title(&self) -> SharedString {
        self.label.clone()
    }
    fn value(&self) -> &String {
        &self.value
    }
}

type Choices = SearchableVec<Choice>;

fn choice(value: &str, label: impl Into<SharedString>) -> Choice {
    Choice { value: value.into(), label: label.into() }
}

fn folders(s: &Status) -> Vec<Choice> {
    let listed = s.projects.iter().zip(&s.projects_display).map(|(dir, shown)| choice(dir, shown.clone()));
    [choice("", say("everyFolder")), choice("global", say("global"))].into_iter().chain(listed).collect()
}

// ---------------------------------------------------------------- the page

pub struct AllSkills {
    panel: Entity<Panel>,
    search: Entity<InputState>,
    state: Entity<SelectState<Choices>>,
    scope: Entity<SelectState<Choices>>,
    sort: Entity<SelectState<Choices>>,
    /// The filters as they are set, the search once typing rested.
    query: Query,
    resting: Option<Task<()>>,
    /// What `rows` was last asked with. Until its answer is in, they are an earlier answer's.
    asked: Option<Query>,
    rows: Read<Vec<ListedRow>>,
    /// The page's one scroll: its head, the table's parts, the removed skills. Only what is in sight is drawn.
    list: ListState,
    /// Why the last Restore's steps couldn't be read.
    refused: Option<String>,
}

impl AllSkills {
    pub fn new(panel: Entity<Panel>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        cx.observe_in(&panel, window, |page, _, window, cx| {
            page.list_folders(window, cx);
            page.ask(cx);
            cx.notify();
        })
        .detach();
        let search = cx.new(|cx| InputState::new(window, cx).placeholder(say("search")));
        cx.subscribe(&search, |page, _, event: &InputEvent, cx| {
            if matches!(event, InputEvent::Change) {
                page.typed(cx);
            }
        })
        .detach();
        let states = std::iter::once(choice("", say("everything"))).chain(STATES.map(|s| choice(s, word(words::state(s))))).collect();
        let folders = panel.read(cx).status().map(folders).unwrap_or_default();
        let sorts = vec![choice("tokens", say("byTokens")), choice("name", say("byName"))];
        let mut page = Self {
            search,
            state: Self::filter(states, |q| &mut q.state, window, cx),
            scope: Self::filter(folders, |q| &mut q.scope, window, cx),
            sort: Self::filter(sorts, |q| &mut q.sort, window, cx),
            query: Query { search: String::new(), state: String::new(), scope: String::new(), sort: "tokens".into() },
            resting: None,
            asked: None,
            rows: Read::default(),
            list: ListState::new(0, ListAlignment::Top, px(400.)),
            refused: None,
            panel,
        };
        page.ask(cx);
        page
    }

    /// A select that starts at its first option and sets one field of the query.
    fn filter(options: Vec<Choice>, field: fn(&mut Query) -> &mut String, window: &mut Window, cx: &mut Context<Self>) -> Entity<SelectState<Choices>> {
        let select = cx.new(|cx| SelectState::new(Choices::new(options), Some(IndexPath::default()), window, cx));
        cx.subscribe(&select, move |page, _, event: &SelectEvent<Choices>, cx| {
            let SelectEvent::Confirm(Some(value)) = event else { return };
            *field(&mut page.query) = value.clone();
            page.ask(cx);
            cx.notify();
        })
        .detach();
        select
    }

    /// The folders as the last status lists them.
    fn list_folders(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(options) = self.panel.read(cx).status().map(folders) else { return };
        let gone = !options.iter().any(|o| o.value == self.query.scope);
        if gone {
            self.query.scope.clear();
        }
        let scope = self.query.scope.clone();
        self.scope.update(cx, |select, cx| {
            select.set_items(Choices::new(options), window, cx);
            if gone {
                select.set_selected_value(&scope, window, cx);
            }
        });
    }

    fn typed(&mut self, cx: &mut Context<Self>) {
        let search = self.search.read(cx).value().to_string();
        self.resting = (search != self.query.search).then(|| {
            cx.spawn(async move |this, cx| {
                cx.background_executor().timer(REST).await;
                let _ = this.update(cx, |page, cx| {
                    page.query.search = search;
                    page.resting = None;
                    page.ask(cx);
                    cx.notify();
                });
            })
        });
        cx.notify();
    }

    /// Asks for the rows when the filters changed or the status was read again. `Read` drops the answer of an ask this one replaces.
    fn ask(&mut self, cx: &mut Context<Self>) {
        let panel = self.panel.clone();
        if panel.read(cx).status().is_none() || (self.asked.as_ref() == Some(&self.query) && !self.rows.due(panel.read(cx))) {
            return;
        }
        let query = self.query.clone();
        self.asked = Some(query.clone());
        Read::ask(self, |page| &mut page.rows, &panel, &query.args(), cx);
    }

    /// Whether the rows shown are an earlier answer: they can be read but not switched.
    fn busy(&self) -> bool {
        self.resting.is_some() || self.rows.waiting()
    }

    fn restore(&mut self, backup: &str, cx: &mut Context<Self>) {
        let body = serde_json::Map::from_iter([("backup".to_owned(), backup.into())]);
        let Some(command) = Command::of("skill-restore", &body) else { return };
        self.refused = None;
        let page = cx.weak_entity();
        let ask = Ask::new(say("restore")).ended(move |ended, cx| {
            if let Ended::Refused(why) = ended {
                let _ = page.update(cx, |page, cx| {
                    page.refused = Some(why);
                    cx.notify();
                });
            }
        });
        self.panel.update(cx, |p, cx| p.act(command, ask, cx));
    }

    // ---------------------------------------------------------------- pieces

    fn head(&self, s: &Status, narrow: bool, cx: &Context<Self>) -> Div {
        let muted = cx.theme().muted_foreground;
        let select = |id: &'static str, label: &'static str, state: &Entity<SelectState<Choices>>| {
            div().h(px(34.)).when(narrow, |d| d.flex_1()).min_w(px(156.)).w(px(156.)).child(Select::new(state).id(id).accessibility_label(label).h(px(34.)))
        };
        let busy = self.busy();
        let count = match &self.rows.value {
            _ if busy => Some(word(words::home("checking")).to_owned()),
            Some(rows) if self.rows.error.is_none() => Some(count_skills(rows.len() as u64)),
            _ => None,
        };
        let jump = (!s.removed.is_empty()).then(|| {
            let (label, list, ring) = (SharedString::from(format!("{} ({})", say("removed"), s.removed.len())), self.list.clone(), cx.theme().ring);
            div()
                .id("removed-jump")
                .role(Role::Button)
                .aria_label(label.clone())
                .tab_index(0)
                .cursor_pointer()
                .border_b_1()
                .border_color(muted)
                .hover(|d| d.text_color(cx.theme().foreground))
                .focus_visible(move |d| d.border_color(ring))
                .on_click(cx.listener(move |_, _, _, cx| {
                    list.scroll_to(ListOffset { item_ix: list.item_count() - 1, offset_in_item: px(0.) });
                    cx.notify();
                }))
                .child(label)
                .test_support()
        });
        div()
            .child(title(word(words::page("skills")), say("about"), None, cx))
            .child(
                div()
                    .mt_7()
                    .flex()
                    .flex_wrap()
                    .items_center()
                    .gap_2()
                    .child(
                        div()
                            .flex_1()
                            .min_w(px(220.))
                            .when(narrow, |d| d.flex_basis(relative(1.)))
                            .child(Input::new(&self.search).id("skills-search").aria_label(say("search")).min_h(px(34.)).prefix(Icon::new(IconName::Search).small().text_color(muted))),
                    )
                    .child(select("skills-state", say("show"), &self.state))
                    .when(!s.projects.is_empty(), |d| d.child(select("skills-scope", say("folder"), &self.scope)))
                    .child(select("skills-sort", say("sort"), &self.sort)),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap_3()
                    .py_2p5()
                    .text_size(px(13.))
                    .text_color(muted)
                    .child(div().children(count.map(|c| div().id("skills-count").role(Role::Status).aria_label(c.clone()).child(c).test_support())))
                    .children(jump),
            )
    }

    /// How many parts the table has: its heading and a row each, or the one thing shown instead.
    fn table_len(&self) -> usize {
        match &self.rows.value {
            Some(rows) if !rows.is_empty() && !self.failed() => rows.len() + 1,
            _ => 1,
        }
    }

    /// How many parts the page has: its head, the table's, and the removed skills.
    fn len(&self, s: &Status) -> usize {
        1 + self.table_len() + usize::from(!s.removed.is_empty())
    }

    fn failed(&self) -> bool {
        self.rows.error.is_some() && !self.busy()
    }

    /// One part of the table. Each carries its piece of the border, so the parts read as one card.
    fn table(&self, at: usize, s: &Status, narrow: bool, cx: &Context<Self>) -> AnyElement {
        if let Some(e) = self.rows.error.as_ref().filter(|_| self.failed()) {
            return problem("skills-error", format!("{}: {e}", say("failed")), cx);
        }
        let Some(rows) = &self.rows.value else { return Skeleton::new().h(px(256.)).into_any_element() };
        let theme = cx.theme();
        let dim = |d: Div| d.when(self.busy(), |d| d.opacity(0.6));
        if rows.is_empty() {
            let none = div().id("skills-none").aria_label(say("none")).text_size(px(13.)).text_color(theme.muted_foreground).px_3p5().py_6().child(say("none")).test_support();
            return dim(card(cx)).child(none).into_any_element();
        }
        let part = dim(div()).border_color(theme.border).bg(theme.group_box).border_l_1().border_r_1();
        if at == 0 {
            let head = |d: Div, key| d.font_weight(FontWeight::MEDIUM).child(say(key));
            let cells = [head(name_cell(), "name"), head(source_cell(), "source"), head(tokens_cell(), "tokens"), head(status_cell(), "status"), switch_cell()];
            let part = part.border_t_1().rounded_t(px(8.)).text_size(px(13.)).text_color(theme.muted_foreground);
            // Narrow, the rows need no heading: the card starts at the first one.
            return if narrow { div() } else { part.child(div().flex().border_b_1().border_color(theme.border).children(cells)) }.into_any_element();
        }
        let last = at == rows.len();
        part.when(at > 1 || narrow, |d| d.border_t_1()).when(at == 1 && narrow, |d| d.rounded_t(px(8.))).when(last, |d| d.border_b_1().rounded_b(px(8.))).child(self.row(&rows[at - 1], s, narrow, cx)).into_any_element()
    }

    fn row(&self, row: &ListedRow, s: &Status, narrow: bool, cx: &Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let (primary, muted, ring) = (theme.primary, theme.muted_foreground, theme.ring);
        let panel = self.panel.read(cx);
        let id = |what: &str| SharedString::from(format!("{what}-{}", row.id));
        let now = if row.toggle.is_empty() { SkillSwitch { on: row.state != "disabled", unsaved: false } } else { skill_switch(s, &row.id, &row.toggle, panel.unsaved.intents()) };
        let line = |id: SharedString, text: String| div().id(id).aria_label(text.clone()).child(text).test_support();
        let small = |id: SharedString, text: &String| line(id, text.clone()).text_xs().text_color(muted);
        // A name alone can't tell two copies, or a project's skill, apart.
        let place = (!row.installed_twice.is_empty() || row.place.scope != ListedScope::Global(Global::Global)).then(|| small(id("where"), &row.place.path_display));
        let (open, skill) = (self.panel.clone(), row.id.clone());
        let name = div()
            .flex()
            .child(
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
                    .border_color(transparent_black())
                    .hover(|d| d.text_color(primary).border_color(primary))
                    .focus_visible(move |d| d.border_color(ring))
                    .on_click(move |_, _, cx| open.update(cx, |p, cx| p.open_details(skill.clone(), cx)))
                    .child(row.name.clone())
                    .test_support(),
            );
        let status = std::iter::once(&row.state_label).chain(&row.indicators).cloned().collect::<Vec<_>>().join(" · ");
        // A broken link is neither on nor off; its details offer Remove.
        let switch = (row.state != "missing").then(|| {
            let (panel, skill, toggle) = (self.panel.clone(), row.id.clone(), row.toggle.clone());
            let locked = toggle.is_empty() || self.busy() || self.panel.read(cx).acting();
            on_off(id("toggle"), row.name.clone(), now.on, &self.panel, cx, move |_, _, cx| panel.update(cx, |p, cx| p.edit(|s, list| flip_skill(s, &skill, &toggle, list), cx))).disabled(locked).mt(px(1.))
        });
        let status = [
            Some(line(id("status"), status)),
            now.unsaved.then(|| line(id("added"), word(words::details("added")).to_owned()).text_color(primary)),
            row.disable_refused.as_ref().map(|why| small(id("locked"), why)),
        ];
        let base = div().id(id("row")).aria_label(row.name.clone()).text_size(px(13.));
        if narrow {
            let facts = format!("{} · {} {}", row.owner_label, thousands(row.tokens), word(words::home("tokens")));
            return base
                .flex()
                .items_start()
                .gap_3()
                .px_3p5()
                .py_3()
                .child(div().flex_1().min_w_0().child(name).children(place).child(div().mt_0p5().text_color(muted).child(facts).children(status.into_iter().flatten())))
                .children(switch)
                .test_support()
                .into_any_element();
        }
        base.flex()
            .child(name_cell().child(name).children(place))
            .child(source_cell().child(row.owner_label.clone()))
            .child(tokens_cell().child(thousands(row.tokens)))
            .child(status_cell().children(status.into_iter().flatten()))
            .child(switch_cell().children(switch))
            .test_support()
            .into_any_element()
    }

    fn removed(&self, removed: &[Removed], cx: &Context<Self>) -> Div {
        let acting = self.panel.read(cx).acting();
        let rows = removed.iter().map(|r| {
            let backup = r.id.clone();
            let restore = Button::new(SharedString::from(format!("restore-{}", r.id)))
                .outline()
                .small()
                .h(px(28.))
                .px_2p5()
                .label(say("restore"))
                .accessibility_label(format!("{} {}", say("restore"), r.origin_display))
                .disabled(acting)
                .on_click(cx.listener(move |page, _, _, cx| page.restore(&backup, cx)));
            Row {
                id: format!("removed-{}", r.id).into(),
                name: r.origin_display.clone().into(),
                title: Some(div().font_family(MONO).text_sm().font_weight(FontWeight::NORMAL).child(r.origin_display.clone()).into_any_element()),
                sub: Some(div().text_xs().child(words::figure_removed(&date(&r.removed_at))).into_any_element()),
                action: Some(restore.into_any_element()),
                ..Row::default()
            }
        });
        div()
            .pt_10()
            .child(heading(say("removed")).mb_3p5())
            .children(self.refused.clone().map(|e| problem("restore-refused", e, cx)))
            .child(rows_of(rows, cx))
    }

    fn part(&self, at: usize, window: &Window, cx: &Context<Self>) -> AnyElement {
        let Some(s) = self.panel.read(cx).status() else { return div().into_any_element() };
        let narrow = window.viewport_size().width < px(NARROW);
        let part = match at {
            0 => self.head(s, narrow, cx).into_any_element(),
            _ if at <= self.table_len() => self.table(at - 1, s, narrow, cx),
            _ => self.removed(&s.removed, cx).into_any_element(),
        };
        let last = at + 1 == self.len(s);
        div().px_10().when(at == 0, |d| d.pt_9()).when(last, |d| d.pb_24()).child(div().max_w(px(980.)).child(part)).into_any_element()
    }
}

// The table's columns, the same in its heading and its rows.
fn cell() -> Div {
    div().px_3p5().py_2p5()
}
fn name_cell() -> Div {
    cell().w(relative(0.32)).flex_none()
}
fn source_cell() -> Div {
    cell().w(relative(0.23)).flex_none()
}
fn tokens_cell() -> Div {
    cell().w(px(86.)).flex_none().text_right()
}
fn status_cell() -> Div {
    cell().flex_1().min_w_0()
}
fn switch_cell() -> Div {
    cell().w(px(62.)).flex_none()
}

impl Render for AllSkills {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let (had, has) = (self.list.item_count(), self.panel.read(cx).status().map_or(0, |s| self.len(s)));
        // Grown or cut at its end, the list stays where it was scrolled to.
        if has > had {
            self.list.splice(had..had, has - had);
        } else if has < had {
            self.list.splice(has..had, 0);
        }
        list(self.list.clone(), cx.processor(|page, at, window, cx| page.part(at, window, cx))).size_full()
    }
}
