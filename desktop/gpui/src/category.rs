//! A category's page: one question and a calm list of choices, then its
//! skills by source, one switch each. Every choice and switch goes to Unsaved
//! changes; nothing is sent here. What a choice needs comes from `health`, so
//! it fills in after first paint. The twin of the web panel's
//! components/category.tsx.

use std::collections::BTreeSet;

use gpui_kit::{
    component::{ActiveTheme, Disableable, Sizable, button::*},
    prelude::FluentBuilder as _,
    *,
};

use crate::compare;
use crate::home::count_skills;
use crate::model::{CardSkill, CardSource, Category, ConflictView, Intent, Mode, NeedResult, PluginFacts, Preset, Requirement, SourceListing, Status};
use crate::page::{card, fold, heading, problem, scroll, title, web_link};
use crate::panel::{Listing, Panel};
use crate::skill_row::{Note, SkillRow, changes_of, skill_row};
use crate::ui::word;
use crate::unsaved::{choice_of, choose, enable_shown, is_on, skills_of, switch_skill, switch_source, will_be_on};
use crate::words;

fn say(key: &str) -> &'static str {
    word(words::category(key))
}

// ---------------------------------------------------------------- needs

/// What a requirement reads: health's sentence, or until it answers just what is needed.
pub fn need(id: impl Into<SharedString>, of: &Requirement, needs: Option<&[NeedResult]>, cx: &App) -> AnyElement {
    let (id, theme) = (id.into(), cx.theme());
    let n = needs.and_then(|list| list.iter().find(|n| n.label == of.label));
    let yours = n.filter(|n| n.state != "met" && !n.installs);
    let color = match n.map(|n| n.state.as_str()) {
        Some("met") => Some(theme.success),
        Some("notFound") if yours.is_some() => Some(theme.warning),
        _ => None,
    };
    let line = n.map_or_else(|| words::need_line_bare(&words::lower_article(&of.label)), |n| n.line.clone());
    let docs = yours.and_then(|n| n.docs.clone()).map(|docs| web_link(SharedString::from(format!("{id}-docs")), say("howTo"), docs, cx));
    div()
        .id(id)
        .aria_label(line.clone())
        .flex()
        .items_start()
        .gap_2()
        .text_size(px(13.))
        .text_color(theme.muted_foreground)
        .child(div().size(px(8.)).flex_none().mt(px(6.)).rounded_full().border_1().border_color(color.unwrap_or(theme.muted_foreground)).when_some(color, |d, c| d.bg(c)))
        .child(div().flex_1().min_w_0().flex().flex_wrap().gap_x_2().child(div().min_w_0().child(line)).children(docs))
        .test_support()
        .into_any_element()
}

// ---------------------------------------------------------------- the choices

struct Choice {
    to: Mode,
    title: SharedString,
    say: String,
    facts: Option<String>,
    recommended: bool,
    needs: Vec<AnyElement>,
}

/// The end of a choice's id, as the web panel names it.
fn key_of(to: &Mode) -> String {
    match to {
        Mode::Off => "off".into(),
        Mode::OwnMix => "ownMix".into(),
        Mode::Preset(id) => format!("preset-{id}"),
    }
}

fn facts_of(p: &Preset) -> String {
    let tokens = p.tokens.map(|t| words::figure_tokens(t.value, t.exact));
    [Some(count_skills(p.picks.len() as u64)), tokens].into_iter().flatten().collect::<Vec<_>>().join(" · ")
}

/// A category's choices, as a radio list. Without `pick_own` there is no "Pick my own" (Setup has no skill list to pick from).
pub fn choices(c: &Category, needs: Option<&[NeedResult]>, pick_own: bool, panel: &Entity<Panel>, cx: &App) -> Stateful<Div> {
    let selected = choice_of(c, panel.read(cx).unsaved.intents());
    let presets = c.presets.iter().map(|p| Choice {
        to: Mode::Preset(p.id.clone()),
        title: p.title.clone().into(),
        say: p.about.clone(),
        facts: Some(facts_of(p)),
        recommended: p.recommended,
        needs: p.requires.iter().enumerate().map(|(i, r)| need(format!("need-{}-{i}", p.id), r, needs, cx)).collect(),
    });
    let plain = |to, title: &'static str, say: String| Choice { to, title: title.into(), say, facts: None, recommended: false, needs: vec![] };
    let own = pick_own.then(|| plain(Mode::OwnMix, word(words::ui("pickMyOwn")), say("ownMixSay").into()));
    let off = plain(Mode::Off, word(words::mode("off")), words::figure_nothing_from(&c.title));
    div().id("choices").role(Role::RadioGroup).flex().flex_col().gap_2().children(presets.chain(own).chain([off]).map(|x| choice(c, x, &selected, panel, cx)))
}

fn choice(c: &Category, x: Choice, selected: &Mode, panel: &Entity<Panel>, cx: &App) -> impl IntoElement + use<> {
    let theme = cx.theme();
    let (on, saved, changed) = (x.to == *selected, x.to == c.mode, *selected != c.mode);
    let busy = panel.read(cx).acting();
    let mark = |text: &'static str, color: Hsla| div().text_size(px(13.)).font_weight(FontWeight::MEDIUM).text_color(color).child(text);
    let (panel, id, to, ring, input) = (panel.clone(), c.id.clone(), x.to.clone(), theme.ring, theme.input);
    card(cx)
        .id(SharedString::from(format!("choice-{}", key_of(&x.to))))
        .role(Role::RadioButton)
        .aria_label(x.title.clone())
        .aria_selected(on)
        .flex()
        .items_start()
        .gap_3p5()
        .px_5()
        .py_4()
        .tab_index(0)
        .focus_visible(move |s| s.border_color(ring))
        .when(on, |d| d.border_color(theme.primary).bg(theme.group_box.blend(theme.primary.opacity(0.07))))
        .when(!busy, |d| {
            d.cursor_pointer().when(!on, |d| d.hover(move |s| s.border_color(input))).on_click(move |_, _, cx| {
                let to = to.clone();
                panel.update(cx, |p, cx| p.edit(|s, list| with(s, &id, list, |c| choose(c, to, list)), cx));
            })
        })
        .child(
            div()
                .size(px(18.))
                .flex_none()
                .mt(px(2.))
                .flex()
                .items_center()
                .justify_center()
                .rounded_full()
                .border_1()
                .border_color(if on { theme.primary } else { theme.muted_foreground.opacity(0.6) })
                .when(on, |d| d.bg(theme.primary).child(div().size(px(8.)).rounded_full().bg(theme.primary_foreground))),
        )
        .child(
            div()
                .flex_1()
                .min_w_0()
                .child(
                    div()
                        .flex()
                        .flex_wrap()
                        .items_baseline()
                        .gap_x_3()
                        .child(div().text_size(px(15.)).font_weight(FontWeight::SEMIBOLD).child(x.title))
                        .children(x.recommended.then(|| mark(say("recommended"), theme.success)))
                        .children((changed && on).then(|| mark(say("unsaved"), theme.link)))
                        .children((changed && saved && x.to != Mode::Off).then(|| mark(say("inUse"), theme.muted_foreground).font_weight(FontWeight::NORMAL))),
                )
                .child(div().mt_0p5().text_color(theme.muted_foreground).child(x.say))
                .children(x.facts.map(|f| div().mt_0p5().text_size(px(13.)).text_color(theme.muted_foreground).child(f)))
                .when(!x.needs.is_empty(), |d| d.child(div().mt_1p5().flex().flex_col().gap_1().children(x.needs))),
        )
        .test_support()
}

/// The list after `to` read the category `id`, or the same list when there is none.
pub fn with(s: &Status, id: &str, list: &[Intent], to: impl FnOnce(&Category) -> Vec<Intent>) -> Vec<Intent> {
    s.stack.categories.iter().find(|c| c.id == id).map_or_else(|| list.to_vec(), to)
}

// ---------------------------------------------------------------- the skills, by source

/// What to know about a skill, worst first: what it can't be on with (while it is on), then where it stands.
fn notes_of(c: &Category, k: &CardSkill, conflicts: &[ConflictView], intents: &[Intent]) -> Vec<Note> {
    let others = |refs: &[String]| refs.iter().filter(|r| **r != k.skill).cloned().collect::<Vec<_>>().join(", ");
    let on = |skill: &String| skills_of(c).find(|x| x.skill == *skill).is_some_and(|x| will_be_on(c, x, intents));
    let mut notes = Vec::new();
    for x in conflicts.iter().filter(|x| x.refs.contains(&k.skill) && will_be_on(c, k, intents)) {
        let text = if x.kind == "samePlace" { words::figure_not_both(&others(&x.refs)) } else { format!("{}: {}. {}", x.label, x.plugin.clone().unwrap_or_else(|| others(&x.refs)), x.why) };
        notes.push(Note::warn(text, x.fix.as_ref().and_then(changes_of)));
    }
    for x in c.pairs.iter().filter(|x| x.refs.contains(&k.skill) && x.refs.iter().all(on)) {
        notes.push(Note::warn(words::figure_not_both(&others(&x.refs)), x.keep.get(&k.skill).and_then(changes_of)));
    }
    if k.state == "outsideHashstack" {
        notes.push(Note::new(word(words::card("outsideHashstack"))));
    }
    if k.state == "disabled" && c.picks.contains(&k.skill) {
        notes.push(Note::new(word(words::row("disabledByHand"))));
    }
    if !k.installed_twice.is_empty() {
        notes.push(Note::warn(word(words::row("installedTwice")), None));
    }
    if k.update_available.is_some() {
        notes.push(Note::new(word(words::row("updateAvailable"))));
    }
    if !k.similar.is_empty() {
        notes.push(Note::new(words::figure_similar(&k.similar.iter().map(|x| x.name.as_str()).collect::<Vec<_>>().join(", "))));
    }
    notes
}

/// The skills a source's whole listing has and the page doesn't: nothing is known to be on disk for them.
fn unlisted(c: &Category, source: &str, licence: &str, credit: &str, shown: &[CardSkill], listing: &SourceListing) -> Vec<CardSkill> {
    let new = listing.skills.iter().filter(|x| !shown.iter().any(|y| y.name == x.name));
    new.map(|x| {
        let skill = format!("{source}:{}", x.name);
        CardSkill {
            toggle: vec![Intent::Skill { category: c.id.clone(), skill: skill.clone(), on: true }],
            skill,
            name: x.name.clone(),
            dir: x.dir.clone(),
            licence: licence.into(),
            credit: credit.into(),
            state: "notInstalled".into(),
            curated: false,
            id: None,
            description: Some(x.description.clone()).filter(|d| !d.is_empty()),
            summary: None,
            tokens: None,
            update_available: None,
            similar: vec![],
            installed_twice: vec![],
        }
    })
    .collect()
}

pub struct CategoryPage {
    panel: Entity<Panel>,
    id: String,
    /// The sources whose whole listing is open.
    open: BTreeSet<String>,
}

impl CategoryPage {
    pub fn new(panel: Entity<Panel>, id: &str, cx: &mut Context<Self>) -> Self {
        cx.observe(&panel, |page, _, cx| {
            page.list_sources(cx);
            cx.notify();
        })
        .detach();
        let page = Self { panel, id: id.into(), open: BTreeSet::new() };
        page.list_sources(cx);
        page
    }

    fn category<'a>(&self, cx: &'a App) -> Option<&'a Category> {
        self.panel.read(cx).status()?.stack.categories.iter().find(|c| c.id == self.id)
    }

    /// Each source that isn't cached, then the ones whose whole list is open, or that an unsaved change takes whole.
    fn list_sources(&self, cx: &mut Context<Self>) {
        let Some(c) = self.category(cx) else { return };
        let intents = self.panel.read(cx).unsaved.intents();
        let whole = |id: &str| self.open.contains(id) || intents.iter().any(|x| matches!(x, Intent::Source { category, source, on: true } if *category == c.id && source == id));
        let missing = c.sources.iter().filter(|s| s.uncached());
        let wanted = c.sources.iter().filter(|s| matches!(s, CardSource::SkillsCli { .. }) && whole(s.id()));
        let ids: Vec<String> = missing.chain(wanted).map(|s| s.id().to_owned()).collect();
        self.panel.update(cx, |p, cx| p.list_sources(&ids, cx));
    }

    fn toggle_list(&mut self, source: &str, cx: &mut Context<Self>) {
        if !self.open.remove(source) {
            self.open.insert(source.into());
            self.panel.update(cx, |p, cx| p.retry_listing(source, cx));
        }
        self.list_sources(cx);
        cx.notify();
    }

    /// A button of this category that changes the unsaved changes.
    fn edits(&self, id: String, label: &'static str, disabled: bool, cx: &App, to: impl Fn(&Category, &[Intent]) -> Vec<Intent> + Clone + 'static) -> Button {
        let (panel, category) = (self.panel.clone(), self.id.clone());
        let disabled = disabled || self.panel.read(cx).acting();
        let color = cx.theme().link.opacity(if disabled { 0.5 } else { 1. });
        Button::new(SharedString::from(id)).ghost().small().text_color(color).label(label).disabled(disabled).on_click(move |_, _, cx| {
            let to = to.clone();
            panel.update(cx, |p, cx| p.edit(|s, list| with(s, &category, list, |c| to(c, list)), cx));
        })
    }

    fn row(&self, i: usize, c: &Category, k: &CardSkill, conflicts: &[ConflictView], cx: &App) -> AnyElement {
        let intents = self.panel.read(cx).unsaved.intents();
        let on = will_be_on(c, k, intents);
        let (panel, category, skill) = (self.panel.clone(), c.id.clone(), k.clone());
        let row = SkillRow {
            skill: k.id.clone().unwrap_or_else(|| k.skill.clone()).into(),
            name: k.name.clone().into(),
            text: k.summary.clone().or_else(|| k.description.clone()),
            on,
            unsaved: on != is_on(c, k),
            notes: notes_of(c, k, conflicts, intents),
            press: Some(Box::new(move |on, _, cx| panel.update(cx, |p, cx| p.edit(|s, list| with(s, &category, list, |c| switch_skill(c, &skill, on, list)), cx)))),
        };
        skill_row(i, row, &self.panel, cx).into_any_element()
    }

    fn source(&self, c: &Category, s: &CardSource, conflicts: &[ConflictView], needs: Option<&[NeedResult]>, cx: &Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let small = |text: String, color: Hsla| div().mt_0p5().text_size(px(13.)).text_color(color).child(text);
        let (id, repo, licence, credit, requires, skills) = match s {
            CardSource::SkillsCli { id, repo, licence, credit, requires, skills, .. } => (id, repo, licence, credit, requires, skills),
            // One you set up yourself: what to do, and where it says how.
            CardSource::Manual { id, url, note, .. } => {
                return card(cx)
                    .id(SharedString::from(format!("source-{id}")))
                    .aria_label(id.clone())
                    .mt_4()
                    .px_5()
                    .py_4()
                    .child(div().text_size(px(15.)).font_weight(FontWeight::SEMIBOLD).child(id.clone()))
                    .child(small(word(words::step("manual")).into(), theme.muted_foreground))
                    .child(div().mt_2().max_w(px(620.)).text_size(px(13.5)).text_color(theme.muted_foreground).child(note.clone()))
                    .child(div().mt_0p5().flex().text_size(px(13.5)).child(web_link(SharedString::from(format!("how-{id}")), say("howTo"), url.clone(), cx)))
                    .test_support()
                    .into_any_element();
            }
        };
        let panel = self.panel.read(cx);
        let (intents, listing) = (panel.unsaved.intents(), panel.listing(id));
        let reading = s.uncached() && listing == Listing::Waiting;
        let more = if let Listing::Read(l) = listing { unlisted(c, id, licence, credit, skills, l) } else { vec![] };
        let all: Vec<&CardSkill> = skills.iter().chain(&more).collect();
        let on = all.iter().filter(|k| will_be_on(c, k, intents)).count();
        let open = self.open.contains(id);
        // Enable all takes only what can be seen: everything once the whole list is open.
        let whole = open && !more.is_empty();
        let every = all.iter().take(if whole { all.len() } else { skills.len() }).all(|k| will_be_on(c, k, intents));
        let enabled = words::figure_enabled(on as u64, all.len() as u64);
        let (a, b, shown) = (id.clone(), id.clone(), skills.clone());
        let enable = self.edits(format!("enable-all-{id}"), word(words::verb("enableAll")), every, cx, move |c, list| if whole { switch_source(c, &a, true, list) } else { enable_shown(c, &a, &shown, list) });
        let disable = self.edits(format!("disable-all-{id}"), word(words::verb("disableAll")), on == 0, cx, move |c, list| switch_source(c, &b, false, list));
        // Once a skill is on, what it needs matters here too; met needs stay with the choices above.
        let unmet = needs.filter(|_| on > 0).map(|needs| {
            let met = |r: &Requirement| needs.iter().any(|n| n.label == r.label && n.state == "met");
            requires.iter().filter(|r| !met(r)).enumerate().map(|(i, r)| need(format!("need-{id}-source-{i}"), r, Some(needs), cx)).collect::<Vec<_>>()
        });
        let (page, source) = (cx.weak_entity(), id.clone());
        let border = theme.border;
        card(cx)
            .id(SharedString::from(format!("source-{id}")))
            .aria_label(repo.clone())
            .mt_4()
            .child(
                div()
                    .flex()
                    .items_start()
                    .gap_4()
                    .px_5()
                    .py_4()
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .child(div().text_size(px(15.)).font_weight(FontWeight::SEMIBOLD).child(repo.clone()))
                            .child(small(enabled.clone(), theme.muted_foreground).id(SharedString::from(format!("enabled-{id}"))).aria_label(enabled).test_support())
                            .children(reading.then(|| small(say("reading").into(), theme.muted_foreground)))
                            .children((s.uncached() && !reading).then(|| small(say("unread").into(), theme.warning)))
                            .children(unmet.into_iter().flatten()),
                    )
                    .child(div().flex_none().flex().gap_1().mr(px(-8.)).child(enable).child(disable)),
            )
            .child(div().border_t_1().border_color(border).children(skills.iter().enumerate().map(|(i, k)| self.row(i, c, k, conflicts, cx))))
            .child(
                div().border_t_1().border_color(border).flex().px_5().py_3().text_size(px(13.)).text_color(theme.link).child(fold(
                    SharedString::from(format!("everything-{id}")),
                    say("everything"),
                    open,
                    cx,
                    move |_, cx| {
                        let _ = page.update(cx, |p, cx| p.toggle_list(&source, cx));
                    },
                )),
            )
            .when(open, |d| {
                if whole {
                    return d.child(div().border_t_1().border_color(border).children(more.iter().enumerate().map(|(i, k)| self.row(i, c, k, conflicts, cx))));
                }
                let text = match listing {
                    Listing::Waiting => say("reading"),
                    Listing::Failed => say("unread"),
                    Listing::Read(_) => say("nothingElse"),
                };
                d.child(div().px_5().pb_4().text_size(px(13.)).text_color(theme.muted_foreground).child(text))
            })
            .test_support()
            .into_any_element()
    }

    fn skills(&self, s: &Status, c: &Category, cx: &Context<Self>) -> Div {
        let health = self.panel.read(cx).health();
        let mut conflicts = s.stack.conflicts.clone();
        if let Some(PluginFacts::Ok { conflicts: more, .. }) = health.map(|h| &h.plugins) {
            conflicts.extend(more.iter().cloned());
        }
        let needs = health.map(|h| h.needs.as_slice());
        div()
            .mt_10()
            .child(
                div()
                    .flex()
                    .items_baseline()
                    .justify_between()
                    .gap_4()
                    .child(heading(say("skills")))
                    .child(div().text_size(px(13.)).text_color(cx.theme().muted_foreground).child(say("skillsNote"))),
            )
            .children(c.sources.iter().map(|x| self.source(c, x, &conflicts, needs, cx)))
    }

    fn also_know(&self, c: &Category, cx: &App) -> Option<Div> {
        let muted = cx.theme().muted_foreground;
        (!c.listed.is_empty()).then(|| {
            div().mt_10().child(heading(say("alsoKnow"))).child(div().mt_2().flex().flex_col().gap_2().children(c.listed.iter().enumerate().map(|(i, x)| {
                div()
                    .flex()
                    .gap_1p5()
                    .text_size(px(13.5))
                    .text_color(muted)
                    .child(div().flex_none().child(web_link(("listed", i), x.title.clone(), x.url.clone(), cx)))
                    .child(div().flex_1().min_w_0().child(x.note.clone()))
            })))
        })
    }
}

impl Render for CategoryPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let panel = self.panel.read(cx);
        let (Some(s), Some(c)) = (panel.status().cloned(), self.category(cx).cloned()) else { return div().into_any_element() };
        let needs = panel.health().map(|h| h.needs.clone());
        let mut parts = vec![title(c.title.clone(), c.description.clone(), None, cx).into_any_element()];
        if c.coming_soon {
            parts.push(card(cx).mt_8().px_5().py_4().text_color(cx.theme().muted_foreground).child(word(words::home("comingLater"))).into_any_element());
            return scroll("category", parts).into_any_element();
        }
        let comparing = (c.presets.len() > 1).then(|| {
            let (panel, id) = (self.panel.clone(), c.id.clone());
            Button::new("compare-open").ghost().small().mr(px(-8.)).text_color(cx.theme().link).label(say("compare")).on_click(move |_, window, cx| compare::open(&panel, &id, window, cx))
        });
        parts.push(
            div().mt_8().mb_3().flex().items_center().justify_between().gap_4().child(heading(words::figure_question(&c.title))).children(comparing).into_any_element(),
        );
        parts.push(choices(&c, needs.as_deref(), true, &self.panel, cx).into_any_element());
        if let Some(e) = self.panel.read(cx).health_error() {
            parts.push(problem("health-error", format!("{}: {e}", word(words::home("couldntCheck"))), cx));
        }
        parts.push(self.skills(&s, &c, cx).into_any_element());
        parts.extend(self.also_know(&c, cx).map(IntoElement::into_any_element));
        scroll("category", parts).into_any_element()
    }
}
