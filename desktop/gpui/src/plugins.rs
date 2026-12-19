//! Claude plugins: every plugin Claude Code has, as `plugin list --json`
//! lists it, with one switch each and Update. What a plugin's skills cost, and
//! whether one loads a skill twice, comes from `health`, so it fills in after
//! the list. The twin of the web panel's components/plugins.tsx.

use gpui_kit::{
    component::{ActiveTheme, Disableable, Sizable, button::*},
    *,
};

use crate::actions::Command;
use crate::home::count_skills;
use crate::model::{Fix, Health, Intent, PluginEnabled, PluginFacts, PluginListed};
use crate::page::{Row, list, on_off, problem, scroll, title};
use crate::panel::{Ask, Ended, Panel, Read};
use crate::ui::{MONO, word};
use crate::unsaved::{added, is_unsaved, undone};
use crate::words;

fn say(key: &str) -> &'static str {
    word(words::plugins(key))
}

pub struct Plugins {
    panel: Entity<Panel>,
    plugins: Read<Vec<PluginListed>>,
    /// Why the last Update's steps couldn't be read.
    refused: Option<String>,
}

impl Plugins {
    pub fn new(panel: Entity<Panel>, cx: &mut Context<Self>) -> Self {
        cx.observe(&panel, |page, _, cx| {
            page.ask(cx);
            cx.notify();
        })
        .detach();
        let mut page = Self { panel, plugins: Read::default(), refused: None };
        page.ask(cx);
        page
    }

    fn ask(&mut self, cx: &mut Context<Self>) {
        let panel = self.panel.clone();
        if panel.read(cx).status().is_some() && self.plugins.due(panel.read(cx)) {
            Read::ask(self, |page| &mut page.plugins, &panel, &["plugin", "list"], cx);
        }
    }

    fn update(&mut self, plugin: &str, cx: &mut Context<Self>) {
        let body = serde_json::Map::from_iter([("id".to_owned(), plugin.into())]);
        let Some(command) = Command::of("plugin-update", &body) else { return };
        self.refused = None;
        let page = cx.weak_entity();
        let ask = Ask::new(word(words::details("update"))).ended(move |ended, cx| {
            if let Ended::Refused(why) = ended {
                let _ = page.update(cx, |page, cx| {
                    page.refused = Some(why);
                    cx.notify();
                });
            }
        });
        self.panel.update(cx, |p, cx| p.act(command, ask, cx));
    }

    fn row(&self, p: &PluginListed, health: Option<&Health>, cx: &Context<Self>) -> Row {
        let (theme, panel) = (cx.theme(), self.panel.read(cx));
        let acting = panel.acting();
        let id = |what: &str| SharedString::from(format!("{what}-{}", p.id));
        let line = |what: &str, text: String| div().id(id(what)).aria_label(text.clone()).child(text).test_support();
        let enabled = p.enabled == PluginEnabled::Known(true);
        let known = matches!(p.enabled, PluginEnabled::Known(_));
        let toggle = [Intent::Plugin { id: p.id.clone(), on: !enabled }];
        let unsaved = is_unsaved(panel.unsaved.intents(), &toggle);
        let on = enabled != unsaved;

        let cost = match health.map(|h| &h.plugins) {
            Some(PluginFacts::Ok { cost, .. }) => cost.iter().find(|c| c.plugin == p.id),
            _ => None,
        };
        let cost = cost.map(|c| if c.skills == 0 { say("noSkills").to_owned() } else { format!("{}, {}", count_skills(c.skills), words::figure_tokens(c.tokens, true)) });
        let facts: Vec<String> = cost.into_iter().chain([format!("{} {}", say("version"), p.version)]).collect();

        // The same finding Home shows, while it is on now: its fix is this row's own switch.
        let key = format!("pluginConflict:{}", p.id);
        let conflict = health.filter(|_| enabled && on).and_then(|h| h.attention.iter().find(|a| a.key == key));
        let conflict = conflict.map(|a| {
            let fix = a.fix.as_ref().map(|fix| {
                let (Fix::Action { label, .. } | Fix::Docs { label, .. }) = fix;
                let (panel, toggle) = (self.panel.clone(), toggle.clone());
                Button::new(id("fix"))
                    .ghost()
                    .small()
                    .h(px(20.))
                    .px_1()
                    .mx(px(-4.))
                    .text_color(theme.link.opacity(if acting { 0.5 } else { 1. }))
                    .disabled(acting)
                    .label(label.clone())
                    .on_click(move |_, _, cx| panel.update(cx, |p, cx| p.edit(|_, list| added(list, &toggle), cx)))
            });
            div().flex().flex_wrap().gap_x_2().text_color(theme.warning).child(div().min_w_0().child(line("conflict", format!("{}. {}", a.title, a.detail)))).children(fix)
        });
        // With Claude silent, the page says why once, over the list.
        let note = if known { p.disable_refused.as_ref().map(|why| format!("{} {why}", say("oneByOne"))) } else { Some(say("unknown").into()) };
        let sub = div()
            .child(line("facts", facts.join(" · ")))
            .children(conflict)
            .children(note.map(|text| line("note", text)))
            .children(unsaved.then(|| line("added", word(words::details("added")).into()).text_color(theme.primary)));

        let (name, market) = p.id.split_at(p.id.find('@').unwrap_or(p.id.len()));
        let shown = div()
            .flex()
            .flex_wrap()
            .font_family(MONO)
            .text_sm()
            .child(div().font_weight(FontWeight::MEDIUM).child(name.to_owned()))
            .child(div().font_weight(FontWeight::NORMAL).text_color(theme.muted_foreground).child(market.to_owned()));
        let action = known.then(|| {
            let update = word(words::details("update"));
            let (panel, plugin) = (self.panel.clone(), p.id.clone());
            div()
                .flex()
                .items_center()
                .gap_2p5()
                .child(
                    Button::new(id("update"))
                        .ghost()
                        .small()
                        .font_weight(FontWeight::MEDIUM)
                        .label(update)
                        .accessibility_label(format!("{update} {}", p.id))
                        .disabled(acting)
                        .on_click(cx.listener(move |page, _, _, cx| page.update(&plugin, cx))),
                )
                .child(on_off(id("toggle"), p.id.clone(), on, &self.panel, cx, move |_, _, cx| {
                    panel.update(cx, |p, cx| p.edit(|_, list| if unsaved { undone(list, &toggle) } else { added(list, &toggle) }, cx));
                }))
                .into_any_element()
        });
        Row { id: id("plugin"), name: p.id.clone().into(), title: Some(shown.into_any_element()), sub: Some(sub.into_any_element()), action, ..Default::default() }
    }
}

impl Render for Plugins {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let panel = self.panel.read(cx);
        let health = panel.health();
        let error = self.plugins.error.as_deref();
        let unchecked = error.or(panel.health_error()).map(|e| format!("{}: {e}", word(words::home("couldntCheck"))));
        let silent = match health.map(|h| &h.plugins) {
            Some(PluginFacts::Unavailable { reason }) => Some(reason.clone()),
            _ => None,
        };
        let only = |id: &'static str, name: &'static str| vec![Row { id: id.into(), name: name.into(), ..Default::default() }];
        let rows = error.is_none().then(|| match &self.plugins.value {
            None => only("plugins-checking", word(words::home("checking"))),
            Some(all) if all.is_empty() => only("plugins-none", say("none")),
            Some(all) => all.iter().map(|p| self.row(p, health, cx)).collect(),
        });
        let parts = [
            Some(title(word(words::page("plugins")), say("lede"), None, cx).mb_7().into_any_element()),
            self.refused.as_ref().map(|why| problem("plugins-refused", why.clone(), cx)),
            unchecked.map(|text| problem("plugins-error", text, cx)),
            silent.map(|why| {
                div().id("plugins-silent").aria_label(why.clone()).mb_3().text_size(px(13.)).text_color(cx.theme().warning).child(why).test_support().into_any_element()
            }),
            rows.map(|rows| list(rows, cx).into_any_element()),
        ];
        scroll("plugins", parts.into_iter().flatten())
    }
}
