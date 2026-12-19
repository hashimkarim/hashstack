//! Agents and rules: every agent on this computer with one status, the rules
//! they load (read-only), and the agents that can be installed. The labels and
//! states are the CLI's (`status`, `agents --json`, `rules show --json`); each
//! button previews its action first. The twin of the web panel's
//! components/agents.tsx. Setup shows the same list, so its pieces are plain
//! functions over what the CLI said.

use std::rc::Rc;

use gpui_kit::{
    base::SelectableText,
    component::{ActiveTheme, Disableable, Sizable, button::*},
    prelude::FluentBuilder as _,
    *,
};
use serde_json::{Value, json};

use crate::actions::Command;
use crate::home::mark;
use crate::model::{CatalogAgent, LayerKind, RulesText, Status, StatusAgent};
use crate::page::{Row, block, fold, list, plain_text, problem, scroll, title, web_link};
use crate::panel::{Ask, Panel, Read};
use crate::ui::{MONO, word};
use crate::words;

fn say(key: &str) -> &'static str {
    word(words::agents(key))
}

/// What Install does with the agent it is pressed for.
pub type Install = Rc<dyn Fn(&CatalogAgent, &mut Window, &mut App)>;

// ---------------------------------------------------------------- who is here

/// The agents on this computer that hashstack has rules for.
pub fn known(s: &Status) -> Vec<&StatusAgent> {
    s.agents.iter().filter(|a| a.found).collect()
}

/// The other agents on this computer.
pub fn others<'a>(s: &Status, catalog: &'a [CatalogAgent]) -> Vec<&'a CatalogAgent> {
    catalog.iter().filter(|a| a.installed && !s.agents.iter().any(|x| x.name == a.id)).collect()
}

/// The agents that aren't on this computer.
pub fn absent<'a>(s: &Status, catalog: &'a [CatalogAgent]) -> Vec<&'a CatalogAgent> {
    catalog.iter().filter(|a| !a.installed && !known(s).iter().any(|x| x.name == a.id)).collect()
}

// ---------------------------------------------------------------- the agents

/// Where an agent's rules stand, as a dot and the CLI's label; without a state, just the words.
pub fn rules_status(id: impl Into<ElementId>, state: Option<&str>, label: impl Into<SharedString>, cx: &App) -> AnyElement {
    let (label, theme) = (label.into(), cx.theme());
    let color = match state {
        Some("setUp") => theme.success,
        Some("notSetUp" | "missing") => theme.warning,
        _ => theme.muted_foreground,
    };
    div()
        .id(id.into())
        .aria_label(label.clone())
        .flex()
        .items_center()
        .gap_1p5()
        .text_color(color)
        .child(div().size(px(6.)).flex_none().rounded_full().bg(color))
        .child(label)
        .test_support()
        .into_any_element()
}

pub(crate) fn code(text: impl Into<SharedString>) -> Div {
    div().min_w_0().font_family(MONO).text_size(px(12.5)).child(text.into())
}

fn install_button(a: &CatalogAgent, panel: &Entity<Panel>, install: &Install, cx: &App) -> AnyElement {
    let (agent, install) = (a.clone(), install.clone());
    Button::new(SharedString::from(format!("install-{}", a.id)))
        .outline()
        .small()
        .label(say("install"))
        .disabled(panel.read(cx).acting())
        .on_click(move |_, window, cx| install(&agent, window, cx))
        .into_any_element()
}

/// An agent on this computer. `rules` and `agent` come from different commands, so either may be missing.
fn agent_row(s: &Status, name: &str, label: &str, rules: Option<&StatusAgent>, agent: Option<&CatalogAgent>, panel: &Entity<Panel>, install: &Install, cx: &App) -> Row {
    let path = s.rules.files.iter().find(|f| f.agent == name).map(|f| f.path.clone());
    let state = rules.and_then(|r| r.rules.as_deref());
    let status = rules.and_then(|r| r.rules_label.clone()).unwrap_or_else(|| agent.and_then(|a| words::rules(a.rules.as_deref()?)).unwrap_or_else(|| say("noRulesFile")).into());
    let sign_in = agent.and_then(|a| match a.signed_in? {
        true => Some(div().child(say("signedIn"))),
        false => Some(div().flex().items_center().gap_1().child(say("signedOut")).child(code(a.sign_in.clone().unwrap_or_default())).child(say("toSignIn"))),
    });
    let sub = div()
        .flex()
        .flex_wrap()
        .items_center()
        .gap_x_3()
        .child(rules_status(SharedString::from(format!("rules-of-{name}")), state, status, cx))
        .children(path.map(code))
        .children(agent.filter(|a| !a.installed).map(|_| div().child(say("notOnPath"))))
        .children(sign_in);
    Row {
        id: format!("agent-{name}").into(),
        name: label.to_owned().into(),
        lead: Some(mark(name).into_any_element()),
        sub: Some(sub.into_any_element()),
        action: agent.filter(|a| a.install.is_some() && !a.installed).map(|a| install_button(a, panel, install, cx)),
        ..Default::default()
    }
}

/// The agents on this computer; what only `agents --json` knows fills in once it answers.
pub fn agents_list(s: &Status, catalog: &Read<Vec<CatalogAgent>>, panel: &Entity<Panel>, install: &Install, cx: &App) -> AnyElement {
    let all = catalog.value.as_deref().unwrap_or_default();
    let row = |name: &str, label: &str, rules, agent| agent_row(s, name, label, rules, agent, panel, install, cx);
    let here = known(s).into_iter().map(|a| row(&a.name, &a.label, Some(a), all.iter().find(|x| x.id == a.name)));
    let mut rows: Vec<Row> = here.chain(others(s, all).into_iter().map(|a| row(&a.id, &a.label, None, Some(a)))).collect();
    if rows.is_empty() {
        rows.push(Row { id: "no-agents".into(), name: word(words::home("noAgents")).into(), ..Default::default() });
    }
    let error = catalog.error.as_ref().map(|e| problem("agents-error", format!("{}: {e}", word(words::home("couldntCheck"))), cx));
    div().child(list(rows, cx)).children(error).into_any_element()
}

/// The agents that aren't here: the ones with an installer (and `more` rows),
/// then the rest, folded, with their install guide. Nothing while there are none.
pub fn more_agents(
    absent: &[&CatalogAgent],
    more: Option<Row>,
    open: bool,
    toggle: impl Fn(&mut Window, &mut App) + 'static,
    panel: &Entity<Panel>,
    install: &Install,
    cx: &App,
) -> Option<AnyElement> {
    if absent.is_empty() {
        return None;
    }
    let row = |a: &CatalogAgent, action| Row {
        id: format!("agent-{}", a.id).into(),
        name: a.label.clone().into(),
        lead: Some(mark(&a.id).into_any_element()),
        sub: Some(div().child(a.blurb.clone()).into_any_element()),
        action: Some(action),
        ..Default::default()
    };
    let (installable, guided): (Vec<&CatalogAgent>, Vec<&CatalogAgent>) = absent.iter().partition(|a| a.install.is_some());
    let rows: Vec<Row> = installable.into_iter().map(|a| row(a, install_button(a, panel, install, cx))).chain(more).collect();
    let guides = (!guided.is_empty()).then(|| {
        let label = format!("{} {}", guided.len(), word(words::home("more")));
        let link = |a: &CatalogAgent| web_link(SharedString::from(format!("guide-{}", a.id)), say("guide"), a.docs.clone(), cx);
        div()
            .mt_2()
            .child(div().flex().text_size(px(13.)).text_color(cx.theme().link).child(fold("guided-agents", label, open, cx, toggle)))
            .when(open, |d| d.child(list(guided.into_iter().map(|a| row(a, link(a))), cx).mt_1p5()))
    });
    let list = (!rows.is_empty()).then(|| list(rows, cx).into_any_element());
    Some(block(say("more"), None, list.into_iter().chain(guides.map(|g| g.into_any_element()))).into_any_element())
}

// ---------------------------------------------------------------- the rules

/// Your own rules in a file hashstack's aren't in yet, and no profile holding them: the one time splitting them into profiles helps.
pub fn has_own_rules(s: &Status) -> bool {
    let set_up = |agent: &str| s.agents.iter().any(|a| a.name == agent && a.rules.as_deref() == Some("setUp"));
    s.rules.profiles.active.is_none() && s.rules.files.iter().any(|f| f.own && !set_up(&f.agent))
}

/// The offer to keep your own rules in a profile; show it while `has_own_rules`.
pub fn own_rules(panel: &Entity<Panel>, make_profiles: impl Fn(&mut Window, &mut App) + 'static, cx: &App) -> Row {
    let button = Button::new("rules-profiles").outline().small().label(say("makeProfiles")).disabled(panel.read(cx).acting()).on_click(move |_, window, cx| make_profiles(window, cx));
    Row { id: "own-rules".into(), name: say("ownRules").into(), sub: Some(div().child(say("ownRulesNote")).into_any_element()), action: Some(button.into_any_element()), ..Default::default() }
}

/// One set of rules: its size, and its text when asked for. The app never writes it.
#[derive(Default)]
struct Rules {
    read: Read<RulesText>,
    open: bool,
}

pub struct AgentsPage {
    panel: Entity<Panel>,
    catalog: Read<Vec<CatalogAgent>>,
    core: Rules,
    personal: Rules,
    /// Whether the agents with only an install guide show.
    guides: bool,
    /// Why the last action's steps couldn't be read.
    refused: Option<String>,
}

impl AgentsPage {
    pub fn new(panel: Entity<Panel>, cx: &mut Context<Self>) -> Self {
        cx.observe(&panel, |page: &mut Self, _, cx| page.read(cx)).detach();
        let mut page = Self { panel, catalog: Read::default(), core: Rules::default(), personal: Rules::default(), guides: false, refused: None };
        page.read(cx);
        page
    }

    fn read(&mut self, cx: &mut Context<Self>) {
        let panel = self.panel.clone();
        if self.catalog.due(panel.read(cx)) {
            Read::ask(self, |page| &mut page.catalog, &panel, &["agents"], cx);
            Read::ask(self, |page| &mut page.core.read, &panel, &["rules", "show", "core"], cx);
            Read::ask(self, |page| &mut page.personal.read, &panel, &["rules", "show", "personal"], cx);
        }
        cx.notify();
    }

    fn act(&mut self, action: &str, body: Value, ask: Ask, cx: &mut Context<Self>) {
        self.refused = None;
        let ask = ask.refused_in(cx.weak_entity(), |page| &mut page.refused);
        self.panel.update(cx, |p, cx| p.act(Command::send(action, body), ask, cx));
    }

    fn rules(&self, which: &'static str, s: &Status, window: &Window, cx: &Context<Self>) -> Row {
        let (rules, layer, kind, note, none) = match which {
            "core" => (&self.core, "core", LayerKind::Core, "everyAgent", "noCore"),
            _ => (&self.personal, "overlay", LayerKind::Overlay, "afterThem", "noPersonal"),
        };
        let shown = rules.read.value.as_ref();
        let (exists, missing) = (shown.is_some_and(|r| r.exists), shown.is_some_and(|r| !r.exists));
        let tokens = s.layers.iter().find(|l| l.kind == kind).map(|l| words::figure_tokens(l.tokens, true));
        let sub = match tokens {
            _ if missing => say(none).to_owned(),
            Some(tokens) => format!("{tokens}, {}", say(note)),
            None => say(note).to_owned(),
        };
        let label = say(if rules.open { "hide" } else { "read" });
        let press = cx.listener(move |page, _, _, cx| {
            let rules = if which == "core" { &mut page.core } else { &mut page.personal };
            rules.open = !rules.open;
            cx.notify();
        });
        let path = shown.filter(|_| rules.open || missing).map(|r| {
            let path = SelectableText::new(SharedString::from(format!("rules-path-{which}-text")), r.path.clone());
            div()
                .id(SharedString::from(format!("rules-path-{which}")))
                .aria_label(r.path.clone())
                .px_5()
                .pb_3()
                .flex()
                .items_baseline()
                .gap_1p5()
                .text_size(px(13.))
                .text_color(cx.theme().muted_foreground)
                .child(div().flex_none().child(say("file")))
                .child(div().flex_1().min_w_0().font_family(MONO).text_size(px(12.5)).text_color(cx.theme().foreground).child(path))
                .test_support()
        });
        let below = div()
            .children(rules.read.error.as_ref().map(|e| div().px_5().child(problem(SharedString::from(format!("rules-error-{which}")), e.clone(), cx))))
            .children(path)
            .children(shown.filter(|_| exists && rules.open).map(|r| plain_text(format!("rules-text-{which}"), &r.text, window, cx)));
        Row {
            id: format!("rules-{which}").into(),
            name: word(words::layer(layer)).into(),
            sub: Some(div().child(sub).into_any_element()),
            action: exists.then(|| Button::new(SharedString::from(format!("rules-read-{which}"))).outline().small().label(label).on_click(press).into_any_element()),
            below: Some(below.into_any_element()),
            ..Default::default()
        }
    }

    /// "Set up rules", for the agents whose rule files can be written before they are installed.
    fn set_up(&self, s: &Status, cx: &Context<Self>) -> Option<Row> {
        let waiting: Vec<&str> = s.rules.files.iter().filter_map(|f| s.agents.iter().find(|a| a.name == f.agent && !a.found)).map(|a| a.label.as_str()).collect();
        if waiting.is_empty() {
            return None;
        }
        let button = Button::new("rules-setup")
            .outline()
            .small()
            .label(say("setUp"))
            .disabled(self.panel.read(cx).acting())
            .on_click(cx.listener(|page, _, _, cx| page.act("rules-setup", json!({}), Ask::new(say("setUp")).empty(say("current")), cx)));
        let sub = format!("{} {}, {}", say("writesFor"), waiting.join(", "), say("notInstalledNote"));
        Some(Row { id: "not-installed".into(), name: say("notInstalled").into(), sub: Some(div().child(sub).into_any_element()), action: Some(button.into_any_element()), ..Default::default() })
    }
}

impl Render for AgentsPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(s) = self.panel.read(cx).status().cloned() else { return div().into_any_element() };
        let page = cx.weak_entity();
        let install: Install = Rc::new({
            let page = page.clone();
            move |a, _, cx| {
                let _ = page.update(cx, |page, cx| page.act("agent-install", json!({ "name": a.id }), Ask::new(say("install")), cx));
            }
        });
        let toggle = {
            let page = page.clone();
            move |_: &mut Window, cx: &mut App| {
                let _ = page.update(cx, |page, cx| {
                    page.guides = !page.guides;
                    cx.notify();
                });
            }
        };
        let make_profiles = move |_: &mut Window, cx: &mut App| {
            let _ = page.update(cx, |page, cx| page.act("rules-profiles", json!({}), Ask::new(say("makeProfiles")), cx));
        };
        let refresh = Button::new("rules-refresh")
            .outline()
            .label(say("refresh"))
            .disabled(self.panel.read(cx).acting())
            .on_click(cx.listener(|page, _, _, cx| page.act("rules-refresh", json!({}), Ask::new(say("refresh")).empty(say("current")), cx)));
        let rules = [self.rules("core", &s, window, cx), self.rules("personal", &s, window, cx)].into_iter().chain(has_own_rules(&s).then(|| own_rules(&self.panel, make_profiles, cx)));
        let absent = absent(&s, self.catalog.value.as_deref().unwrap_or_default());
        let children = [
            Some(title(word(words::page("agents")), say("lede"), Some(refresh.into_any_element()), cx).mb_7().into_any_element()),
            self.refused.clone().map(|why| problem("refused", why, cx)),
            Some(agents_list(&s, &self.catalog, &self.panel, &install, cx)),
            Some(block(say("rules"), None, [list(rules, cx).into_any_element()]).into_any_element()),
            more_agents(&absent, self.set_up(&s, cx), self.guides, toggle, &self.panel, &install, cx),
        ];
        scroll("agents", children.into_iter().flatten()).into_any_element()
    }
}
