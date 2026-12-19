//! First-run setup: agents, rules, categories, connected apps, ready. It is
//! the Setup page, which `Panel` opens by itself while the CLI says this
//! machine isn't set up (`setup.done`) and the rail reopens. Installing an
//! agent and setting up rules ask at once; categories and apps only collect
//! unsaved changes, applied together by the last step. So leaving it half
//! done leaves either nothing or a finished step, which the page reads back
//! from status.

use std::cell::Cell;
use std::rc::Rc;

use gpui_kit::{
    component::{ActiveTheme, Disableable, Icon, IconName, Sizable, button::*},
    prelude::FluentBuilder as _,
    *,
};
use serde_json::{Value, json};

use crate::actions::Command;
use crate::agents::{Install, absent, agents_list, has_own_rules, known, more_agents, others, own_rules, rules_status};
use crate::category::{choices, need, with};
use crate::home::count_skills;
use crate::model::{CardSource, CatalogAgent, Category, Connector, Health, Intent, NeedResult, Requirement, RuleFile, Status, StatusAgent};
use crate::page::{Row, list, on_off, problem, scroll, title, web_link, with_code};
use crate::panel::{Ask, Ended, HOME, Panel, Read};
use crate::ui::{MONO, word};
use crate::unsaved::{category_switch, turn_category};
use crate::words;

fn say(key: &str) -> &'static str {
    word(words::setup(key))
}

// ---------------------------------------------------------------- an app's switch

/// Whether an app's switch is on once the unsaved changes are read back over it.
fn app_on(app: &Connector, intents: &[Intent]) -> bool {
    let last = intents.iter().rev().find_map(|x| if let Intent::Connector { id, on } = x { (*id == app.name).then_some(*on) } else { None });
    last.unwrap_or(app.on)
}

/// The changes once it is switched; switching it back leaves nothing unsaved.
fn turn_app(app: &Connector, on: bool, intents: &[Intent]) -> Vec<Intent> {
    let mut list: Vec<Intent> = intents.iter().filter(|x| !matches!(x, Intent::Connector { id, .. } if *id == app.name)).cloned().collect();
    if on != app.on {
        list.push(Intent::Connector { id: app.name.clone(), on });
    }
    list
}

// ---------------------------------------------------------------- the page

pub struct SetupPage {
    panel: Entity<Panel>,
    catalog: Read<Vec<CatalogAgent>>,
    /// Whether the agents with only an install guide show.
    guides: bool,
    /// The category whose other choices are open.
    open: Option<String>,
    /// Why the last action's steps couldn't be read.
    refused: Option<String>,
    /// The open step's title, which a new step starts at.
    title: FocusHandle,
    scroll: ScrollHandle,
    /// Whether the next frame brings that title into view.
    reveal: Rc<Cell<bool>>,
}

/// One step: what is said and shown while it is open, and where it stands while it isn't.
struct Step {
    title: &'static str,
    say: &'static str,
    now: String,
    done: bool,
    body: AnyElement,
    primary: Button,
    skip: bool,
}

/// The rule files with the agent each is for.
fn files(s: &Status) -> Vec<(&RuleFile, &StatusAgent)> {
    s.rules.files.iter().filter_map(|f| Some((f, s.agents.iter().find(|a| a.name == f.agent)?))).collect()
}

fn names<'a>(list: impl Iterator<Item = &'a str>) -> String {
    let all = list.collect::<Vec<_>>().join(", ");
    if all.is_empty() { say("none").into() } else { all }
}

impl SetupPage {
    pub fn new(panel: Entity<Panel>, cx: &mut Context<Self>) -> Self {
        cx.observe(&panel, |page: &mut Self, _, cx| page.read(cx)).detach();
        let mut page =
            Self { panel, catalog: Read::default(), guides: false, open: None, refused: None, title: cx.focus_handle().tab_stop(true), scroll: ScrollHandle::new(), reveal: Rc::default() };
        page.read(cx);
        page
    }

    fn read(&mut self, cx: &mut Context<Self>) {
        let panel = self.panel.clone();
        if self.catalog.due(panel.read(cx)) {
            Read::ask(self, |page| &mut page.catalog, &panel, &["agents"], cx);
        }
        cx.notify();
    }

    /// Opens a step at its title, which also moves the keyboard there.
    fn go(&mut self, to: usize, window: &mut Window, cx: &mut Context<Self>) {
        self.refused = None;
        self.reveal.set(true);
        self.title.focus(window, cx);
        self.panel.update(cx, |p, _| p.setup_step = to);
        cx.notify();
    }

    fn act(&mut self, action: &str, body: Value, ask: Ask, cx: &mut Context<Self>) {
        self.refused = None;
        let ask = ask.refused_in(cx.weak_entity(), |page| &mut page.refused);
        self.panel.update(cx, |p, cx| p.act(Command::send(action, body), ask, cx));
        cx.notify();
    }

    /// Runs what is left to write, then goes Home: the unsaved changes with `apply`, and the mark that setup is done while there is none.
    fn finish(&mut self, ok: &'static str, apply: bool, note: Option<&'static str>, cx: &mut Context<Self>) {
        self.refused = None;
        cx.notify();
        let home = |p: &mut Panel, cx: &mut Context<Panel>| {
            p.setup_step = 0;
            p.go(HOME, cx);
        };
        let panel = self.panel.downgrade();
        let mut ask = Ask::new(ok).refused_in(cx.weak_entity(), |page| &mut page.refused).ended(move |ended, cx| {
            if let Ended::Ran(0) = ended {
                let _ = panel.update(cx, home);
            }
        });
        if let Some(note) = note {
            ask = ask.body(note);
        }
        if apply {
            ask = ask.empty(word(words::ui("choicesOnly")));
        }
        self.panel.update(cx, |p, cx| {
            let mark: Vec<Command> = p.status().filter(|s| !s.setup.done).map(|_| Command::send("setup-done", json!({}))).into_iter().collect();
            if apply {
                p.apply_unsaved_then(mark, ask, cx);
            } else if mark.is_empty() {
                home(p, cx);
            } else {
                p.act_all(mark, ask, cx);
            }
        });
    }

    // ---------------------------------------------------------------- the steps

    fn agents(&self, s: &Status, cx: &Context<Self>) -> AnyElement {
        let page = cx.weak_entity();
        let install: Install = Rc::new(move |a, _, cx| {
            let _ = page.update(cx, |page, cx| page.act("agent-install", json!({ "name": a.id }), Ask::new(word(words::agents("install"))), cx));
        });
        let page = cx.weak_entity();
        let toggle = move |_: &mut Window, cx: &mut App| {
            let _ = page.update(cx, |page, cx| {
                page.guides = !page.guides;
                cx.notify();
            });
        };
        let gone = absent(s, self.catalog.value.as_deref().unwrap_or_default());
        div()
            .child(agents_list(s, &self.catalog, &self.panel, &install, cx))
            .children(more_agents(&gone, None, self.guides, toggle, &self.panel, &install, cx))
            .into_any_element()
    }

    fn rules(&self, s: &Status, cx: &Context<Self>) -> AnyElement {
        let rows = files(s).into_iter().map(|(f, a)| {
            let status = match (a.found, &a.rules_label) {
                (true, Some(label)) => rules_status(SharedString::from(format!("rules-of-{}", a.name)), a.rules.as_deref(), label.clone(), cx),
                _ => div().child(say("notInstalled")).into_any_element(),
            };
            let sub = div()
                .flex()
                .flex_wrap()
                .items_center()
                .gap_x_3()
                .child(status)
                .child(div().font_family(MONO).text_size(px(12.5)).child(f.path.clone()))
                .children((a.name == "gemini").then(|| say("shared")));
            Row { id: format!("rules-file-{}", a.name).into(), name: a.label.clone().into(), sub: Some(sub.into_any_element()), ..Default::default() }
        });
        let page = cx.weak_entity();
        let make = move |_: &mut Window, cx: &mut App| {
            let _ = page.update(cx, |page, cx| page.act("rules-profiles", json!({}), Ask::new(word(words::agents("makeProfiles"))), cx));
        };
        list(rows.chain(has_own_rules(s).then(|| own_rules(&self.panel, make, cx))), cx).into_any_element()
    }

    /// A category's own question with one switch. The other choices open under it.
    fn category(&self, c: &Category, needs: Option<&[NeedResult]>, cx: &Context<Self>) -> Row {
        let now = category_switch(c, self.panel.read(cx).unsaved.intents());
        let open = self.open.as_deref() == Some(&c.id);
        let about = match now.preset {
            Some(p) => format!("{}: {} {}.", c.title, p.about, count_skills(p.picks.len() as u64)),
            None => format!("{}: {}", c.title, word(words::mode("ownMix"))),
        };
        let requires: &[Requirement] = now.preset.filter(|_| now.on && !open).map_or(&[], |p| &p.requires);
        let (page, id) = (cx.weak_entity(), c.id.clone());
        let switch = on_off(SharedString::from(format!("ask-{}", c.id)), c.question.clone(), now.on, &self.panel, cx, move |on, _, cx| {
            let _ = page.update(cx, |page, cx| {
                if !on && page.open.as_ref() == Some(&id) {
                    page.open = None;
                }
                page.panel.update(cx, |p, cx| p.edit(|s, list| with(s, &id, list, |c| turn_category(c, on, list)), cx));
            });
        });
        let id = c.id.clone();
        let below = (now.on && c.presets.len() > 1).then(|| {
            let press = cx.listener(move |page, _, _, cx| {
                page.open = if open { None } else { Some(id.clone()) };
                cx.notify();
            });
            let other = Button::new(SharedString::from(format!("other-{}", c.id))).link().small().px_0().label(say(if open { "hideChoices" } else { "otherChoices" })).on_click(press);
            div()
                .px_5()
                .pb_3p5()
                .child(div().flex().child(other))
                .when(open, |d| d.child(div().mt_2().child(choices(c, needs, false, &self.panel, cx))))
                .into_any_element()
        });
        Row {
            id: format!("category-{}", c.id).into(),
            name: c.question.clone().into(),
            sub: Some(div().child(about).when(!requires.is_empty(), |d| d.child(div().mt_1p5().flex().flex_col().gap_1().children(lines(&c.id, requires, needs, cx)))).into_any_element()),
            action: Some(switch.into_any_element()),
            below,
            ..Default::default()
        }
    }

    fn app(&self, x: &Connector, needs: Option<&[NeedResult]>, cx: &App) -> Row {
        let on = app_on(x, self.panel.read(cx).unsaved.intents());
        let (requires, url) = match &x.source {
            CardSource::SkillsCli { requires, .. } => (requires, None),
            CardSource::Manual { requires, url, .. } => (requires, Some(url.clone())),
        };
        let by_hand = url.filter(|_| on).map(|url| {
            div().mt_1().flex().flex_wrap().gap_x_1().child(format!("{}.", word(words::step("manual")))).child(web_link(SharedString::from(format!("how-{}", x.name)), word(words::category("howTo")), url, cx))
        });
        let (panel, app) = (self.panel.clone(), x.clone());
        let switch = on_off(SharedString::from(format!("app-switch-{}", x.name)), x.question.clone(), on, &self.panel, cx, move |on, _, cx| panel.update(cx, |p, cx| p.edit(|_, list| turn_app(&app, on, list), cx)));
        Row {
            id: format!("app-{}", x.name).into(),
            name: x.question.clone().into(),
            sub: Some(div().child(format!("{}: {}", x.title, x.description)).children(by_hand).children(lines(&x.name, if on { requires } else { &[] }, needs, cx)).into_any_element()),
            action: Some(switch.into_any_element()),
            ..Default::default()
        }
    }

    /// What is in place and what is left to you.
    fn summary(&self, agents: String, rules_done: bool, categories: &[&Category], apps: String, health: Option<&Health>, cx: &App) -> AnyElement {
        let needs = health.map(|h| h.needs.as_slice());
        let intents = self.panel.read(cx).unsaved.intents();
        let signed_out = self.catalog.value.iter().flatten().filter(|a| a.installed && a.signed_in == Some(false)).map(|a| {
            let (before, after) = (format!("{}: {} ", a.label, word(words::agents("signedOut"))), format!(" {}", word(words::agents("toSignIn"))));
            with_code(&[(&before, false), (a.sign_in.as_deref().unwrap_or_default(), true), (&after, false)])
        });
        let on = categories.iter().map(|c| {
            let now = category_switch(c, intents);
            // What still has to be there for it to work; a need you have isn't news.
            let met = |r: &Requirement| needs.iter().copied().flatten().any(|n| n.label == r.label && n.state == "met");
            let unmet: Vec<Requirement> = now.preset.iter().flat_map(|p| &p.requires).filter(|r| !met(r)).cloned().collect();
            div().child(format!("{}: {}", c.title, now.title.unwrap_or_default())).children(lines(&c.id, &unmet, needs, cx))
        });
        let row = |id: &'static str, name, sub: Div| Row { id: id.into(), name: say(name).into(), sub: Some(sub.into_any_element()), ..Default::default() };
        let rules = word(words::rules(if rules_done { "setUp" } else { "notSetUp" }));
        let rows = [
            row("ready-agents", "agents", div().child(agents).children(signed_out)),
            row("ready-rules", "rules", div().child(rules_status("ready-rules-state", Some(if rules_done { "setUp" } else { "notSetUp" }), rules, cx))),
            row("ready-categories", "categories", div().when(categories.is_empty(), |d| d.child(say("none"))).children(on)),
            row("ready-apps", "apps", div().child(apps)),
        ];
        list(rows, cx).into_any_element()
    }

    fn steps(&self, s: &Status, current: usize, cx: &Context<Self>) -> Vec<Step> {
        let panel = self.panel.read(cx);
        let (intents, busy, health) = (panel.unsaved.intents(), panel.acting(), panel.health());
        let needs = health.map(|h| h.needs.as_slice());
        let all = self.catalog.value.as_deref().unwrap_or_default();
        let agents: Vec<&str> = known(s).into_iter().map(|a| a.label.as_str()).chain(others(s, all).into_iter().map(|a| a.label.as_str())).collect();
        let here = if agents.is_empty() { word(words::home("noAgents")).to_owned() } else { agents.join(", ") };
        let set_up = |a: &StatusAgent| a.rules.as_deref() == Some("setUp");
        let rules_done = files(s).iter().any(|(_, a)| set_up(a)) && files(s).iter().all(|(_, a)| !a.found || set_up(a));
        let offered: Vec<&Category> = s.stack.categories.iter().filter(|c| !c.coming_soon).collect();
        let chosen: Vec<&Category> = offered.iter().copied().filter(|c| category_switch(c, intents).on).collect();
        let apps: Vec<&Connector> = s.connectors.iter().filter(|x| app_on(x, intents)).collect();
        let with_hand = |x: &&Connector| if matches!(x.source, CardSource::Manual { .. }) { format!("{} ({})", x.title, word(words::step("manual"))) } else { x.title.clone() };

        let next = || Button::new("setup-next").primary().label(say("next")).on_click(cx.listener(move |page, _, window, cx| page.go(current + 1, window, cx)));
        let set_up_rules = || {
            let ask = || Ask::new(word(words::agents("setUp"))).empty(word(words::agents("current")));
            Button::new("rules-setup").primary().label(word(words::agents("setUp"))).disabled(busy).on_click(cx.listener(move |page, _, _, cx| page.act("rules-setup", json!({}), ask(), cx)))
        };
        let changes = !intents.is_empty();
        let ok = if changes { word(words::ui("applyChanges")) } else { say("finish") };
        let finish = Button::new("setup-finish").primary().label(ok).disabled(busy).on_click(cx.listener(move |page, _, _, cx| page.finish(ok, changes, None, cx)));

        // Only the open step's body is drawn.
        let body = |i: usize, draw: &dyn Fn() -> AnyElement| if i == current { draw() } else { Empty.into_any_element() };
        vec![
            Step { title: say("agents"), say: say("agentsSay"), now: here.clone(), done: !agents.is_empty(), body: body(0, &|| self.agents(s, cx)), primary: next(), skip: false },
            Step {
                title: say("rules"),
                say: say("rulesSay"),
                now: word(words::rules(if rules_done { "setUp" } else { "notSetUp" })).into(),
                done: rules_done,
                body: body(1, &|| self.rules(s, cx)),
                primary: if rules_done { next() } else { set_up_rules() },
                skip: !rules_done,
            },
            Step {
                title: say("categories"),
                say: say("categoriesSay"),
                now: names(chosen.iter().map(|c| c.title.as_str())),
                done: !chosen.is_empty(),
                body: body(2, &|| list(offered.iter().map(|c| self.category(c, needs, cx)), cx).into_any_element()),
                primary: next(),
                skip: false,
            },
            Step {
                title: say("apps"),
                say: say("appsSay"),
                now: names(apps.iter().map(|x| x.title.as_str())),
                done: !apps.is_empty(),
                body: body(3, &|| list(s.connectors.iter().map(|x| self.app(x, needs, cx)), cx).into_any_element()),
                primary: next(),
                skip: false,
            },
            Step {
                title: say("ready"),
                say: say(if changes { "readySay" } else { "doneSay" }),
                now: String::new(),
                done: false,
                body: body(4, &|| {
                    let apps: Vec<String> = apps.iter().map(with_hand).collect();
                    self.summary(here.clone(), rules_done, &chosen, names(apps.iter().map(String::as_str)), health, cx)
                }),
                primary: finish,
                skip: false,
            },
        ]
    }

    fn step(&self, i: usize, x: Step, current: usize, cx: &Context<Self>) -> Div {
        let theme = cx.theme();
        let (open, muted, ring) = (i == current, theme.muted_foreground, theme.ring);
        let circle = div()
            .size(px(28.))
            .flex_none()
            .flex()
            .items_center()
            .justify_center()
            .rounded_full()
            .border_1()
            .text_size(px(13.))
            .map(|d| match (open, x.done) {
                (true, _) => d.border_color(theme.primary).bg(theme.primary).text_color(theme.primary_foreground).font_weight(FontWeight::SEMIBOLD),
                (false, true) => d.border_color(theme.success).text_color(theme.success),
                _ => d.border_color(theme.input).text_color(muted),
            })
            .map(|d| if x.done && !open { d.child(Icon::new(IconName::Check).small()) } else { d.child((i + 1).to_string()) });
        let heading = div()
            .id(if open { SharedString::from("setup-title") } else { format!("setup-step-{i}").into() })
            .role(Role::Button)
            .aria_label(x.title)
            .aria_expanded(open)
            .relative()
            .cursor_pointer()
            .rounded(px(4.))
            .border_1()
            .border_color(transparent_black())
            .focus_visible(move |s| s.border_color(ring))
            .text_size(px(16.))
            .line_height(px(26.))
            .font_weight(FontWeight::SEMIBOLD)
            .on_click(cx.listener(move |page, _, window, cx| page.go(i, window, cx)))
            .child(x.title)
            .when(open, |d| d.child(self.revealed()))
            .test_support()
            .map(|d| if open { d.track_focus(&self.title) } else { d.tab_index(0) });
        let content = div().flex_1().min_w_0().child(heading);
        let content = if !open {
            content.when(!x.now.is_empty(), |d| d.child(div().id(("setup-now", i)).aria_label(x.now.clone()).text_size(px(13.)).text_color(muted).child(x.now).test_support()))
        } else {
            let skip = x.skip.then(|| Button::new("setup-skip-step").ghost().label(say("skip")).on_click(cx.listener(move |page, _, window, cx| page.go(i + 1, window, cx))));
            let back = (i > 0).then(|| Button::new("setup-back").ghost().text_color(muted).label(say("back")).on_click(cx.listener(move |page, _, window, cx| page.go(i - 1, window, cx))));
            content
                .child(div().mt_0p5().mb_4().max_w(px(560.)).text_color(muted).child(x.say))
                .child(x.body)
                .children(self.refused.clone().map(|why| problem("setup-refused", why, cx)))
                .child(div().mt_5().mb_1().flex().flex_wrap().items_center().gap_2().child(x.primary).children(skip).children(back))
        };
        div().flex().items_start().gap_3p5().px_5().py_4().when(i > 0, |d| d.border_t_1().border_color(theme.border)).child(circle).child(content)
    }

    /// Scrolls just enough to show the title it is in, once after a step opened.
    fn revealed(&self) -> impl IntoElement + use<> {
        let (reveal, scroll) = (self.reveal.clone(), self.scroll.clone());
        let look = move |title: Bounds<Pixels>, window: &mut Window, _: &mut App| {
            let (view, offset) = (scroll.bounds(), scroll.offset());
            if reveal.replace(false) && (title.top() < view.top() || title.bottom() > view.bottom()) {
                scroll.set_offset(point(offset.x, (offset.y + view.top() - title.top() + px(24.)).min(px(0.))));
                window.on_next_frame(|window, _| window.refresh());
            }
        };
        canvas(look, |_, _, _, _| {}).absolute().top_0().left_0().size_full()
    }
}

/// What each requirement of a category or an app reads, one line each.
fn lines(of: &str, requires: &[Requirement], needs: Option<&[NeedResult]>, cx: &App) -> Vec<AnyElement> {
    requires.iter().enumerate().map(|(i, r)| need(format!("setup-need-{of}-{i}"), r, needs, cx)).collect()
}

impl Render for SetupPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let panel = self.panel.read(cx);
        let Some(s) = panel.status().cloned() else { return div().into_any_element() };
        let current = panel.setup_step;
        let note = (!panel.unsaved.intents().is_empty()).then(|| say("keeps"));
        let skip = Button::new("setup-skip")
            .ghost()
            .text_color(cx.theme().muted_foreground)
            .label(say("skipAll"))
            .disabled(panel.acting())
            .on_click(cx.listener(move |page, _, _, cx| page.finish(say("skipAll"), false, note, cx)));
        let steps = self.steps(&s, current, cx).into_iter().enumerate().map(|(i, x)| self.step(i, x, current, cx));
        let parts = [
            title(word(words::page("setup")), say("lede"), Some(skip.into_any_element()), cx).mb_7().into_any_element(),
            div().rounded(px(8.)).border_1().border_color(cx.theme().border).children(steps).into_any_element(),
        ];
        scroll("setup", parts).track_scroll(&self.scroll).into_any_element()
    }
}
