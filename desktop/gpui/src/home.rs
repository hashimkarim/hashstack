//! Home: what is loaded into every session (the ruler, by owner), what needs
//! you (health's attention list, each item with at most one fix), the agents
//! and a tile per category. Titles, fixes and labels are the CLI's; this only
//! lays them out and sends a fix as the action it names.

use gpui_kit::{
    component::{ActiveTheme, Disableable, Icon, IconName, Sizable, button::*},
    prelude::FluentBuilder as _,
    *,
};

use crate::actions::Command;
use crate::model::{Attention, Fix, Layer, LayerKind, PluginFacts, Status, thousands};
use crate::page::{self, card, fold};
use crate::panel::{Ask, Ended, Panel};
use crate::theme::{hue, layer};
use crate::ui::{link, turn, word};
use crate::unsaved::category_switch;
use crate::words;

/// How many `act` items show before the rest fold.
const SHOWN: usize = 4;
/// The scale ends at the first of these the figure leaves some room under.
const SCALES: [u64; 11] = [1000, 2000, 4000, 6000, 8000, 10_000, 20_000, 40_000, 60_000, 80_000, 100_000];
/// The narrowest a part of the ruler gets, as a share of the scale.
const THINNEST: f32 = 0.002;
/// Below this window width the page is one column.
pub(crate) const NARROW: f32 = 900.;

pub struct Home {
    panel: Entity<Panel>,
    /// Why the last fix's steps couldn't be read.
    refused: Option<String>,
    /// Whether "N more" and "What isn't counted" are open.
    more: bool,
    not_counted: bool,
}

/// One part of the ruler: a layer of `status`, or the Claude plugins `health` adds.
struct Segment {
    key: String,
    label: String,
    note: String,
    tokens: u64,
    route: String,
    color: Hsla,
}

fn home_word(key: &str) -> &'static str {
    word(words::home(key))
}

pub(crate) fn count_skills(n: u64) -> String {
    format!("{n} {}{}", home_word("skill"), if n == 1 { "" } else { "s" })
}

impl Home {
    pub fn new(panel: Entity<Panel>, cx: &mut Context<Self>) -> Self {
        cx.observe(&panel, |_, _, cx| cx.notify()).detach();
        Self { panel, refused: None, more: false, not_counted: false }
    }

    fn fix(&mut self, label: &str, command: Command, cx: &mut Context<Self>) {
        self.refused = None;
        let home = cx.weak_entity();
        let ask = Ask::new(label.to_owned()).empty(home_word("nothing")).ended(move |ended, cx| {
            if let Ended::Refused(why) = ended {
                let _ = home.update(cx, |h, cx| {
                    h.refused = Some(why);
                    cx.notify();
                });
            }
        });
        self.panel.update(cx, |p, cx| p.act(command, ask, cx));
    }

    // ---------------------------------------------------------------- the ruler

    fn segments(&self, s: &Status, plugins: Option<&PluginFacts>, cx: &App) -> Vec<Segment> {
        let theme = cx.theme();
        let of = |l: &Layer| {
            let name = l.name.clone().unwrap_or_default();
            let kind = serde_json::to_value(l.kind).ok().and_then(|k| k.as_str().map(String::from)).unwrap_or_default();
            Segment {
                key: if name.is_empty() { kind } else { format!("{kind}-{name}") },
                label: l.label.clone(),
                note: match l.kind {
                    LayerKind::Core => home_word("coreNote").into(),
                    LayerKind::Overlay => home_word("overlayNote").into(),
                    _ => count_skills(l.skills.unwrap_or(0)),
                },
                tokens: l.tokens,
                route: match l.kind {
                    LayerKind::Core | LayerKind::Overlay => "agents".into(),
                    LayerKind::Category => format!("cat-{name}"),
                    LayerKind::Connector => "connectors".into(),
                    LayerKind::Own => "skills".into(),
                },
                color: match l.kind {
                    LayerKind::Category => hue(s.stack.categories.iter().position(|c| c.id == name).unwrap_or(0), theme),
                    kind => layer(kind, theme),
                },
            }
        };
        let mut list: Vec<Segment> = s.layers.iter().map(of).collect();
        if let Some(PluginFacts::Ok { cost, .. }) = plugins {
            let tokens = cost.iter().map(|p| p.tokens).sum();
            if tokens > 0 {
                let note = count_skills(cost.iter().map(|p| p.skills).sum());
                list.push(Segment { key: "plugins".into(), label: word(words::page("plugins")).into(), note, tokens, route: "plugins".into(), color: theme.muted_foreground });
            }
        }
        list
    }

    fn ruler(&self, s: &Status, narrow: bool, cx: &mut Context<Self>) -> Div {
        let plugins = self.panel.read(cx).health().map(|h| &h.plugins);
        let segments = self.segments(s, plugins, cx);
        let unavailable = match plugins {
            Some(PluginFacts::Unavailable { reason }) => Some(reason.clone()),
            _ => None,
        };
        let theme = cx.theme();
        let muted = theme.muted_foreground;
        let total: u64 = segments.iter().map(|x| x.tokens).sum();
        let scale = SCALES.into_iter().find(|x| total as f64 <= *x as f64 * 0.95).unwrap_or(total);
        let widths: Vec<f32> = segments.iter().map(|x| (x.tokens as f32 / scale as f32).max(THINNEST)).collect();
        let edge = widths.iter().sum::<f32>().min(1.);
        let strip = div()
            .relative()
            .h(px(34.))
            .w_full()
            .flex()
            // The gap sits inside each part, so the marker stays on the scale.
            .children(segments.iter().zip(&widths).map(|(x, w)| {
                div()
                    .id(SharedString::from(format!("segment-{}", x.key)))
                    .aria_label(format!("{}: {} {}", x.label, thousands(x.tokens), home_word("tokens")))
                    .w(relative(*w))
                    .flex_none()
                    .h_full()
                    .pr(px(2.))
                    .child(div().size_full().rounded(px(2.)).bg(x.color))
                    .test_support()
            }))
            .child(div().flex_1().min_w_0().h_full().overflow_hidden().flex().children((0..130).map(|_| div().flex_none().w(px(8.)).h_full().border_r_1().border_color(theme.border))))
            .child(div().absolute().left(relative(edge)).top(px(-30.)).bottom(px(-8.)).w(px(2.)).bg(theme.foreground))
            .child(
                div()
                    .absolute()
                    .right(relative(1. - edge))
                    .top(px(-34.))
                    .mr_1p5()
                    .flex()
                    .items_baseline()
                    .gap_1()
                    .whitespace_nowrap()
                    .child(div().text_size(px(15.)).font_weight(FontWeight::SEMIBOLD).child(thousands(total)))
                    .child(div().text_size(px(13.)).text_color(muted).child(home_word("tokens"))),
            );
        let tick = |i: u64| {
            let label = div().absolute().top(px(8.)).text_size(px(11.5)).line_height(px(12.)).text_color(muted).whitespace_nowrap().child(thousands(scale / 4 * i));
            let at = relative(i as f32 / 4.);
            match i {
                0 => div().absolute().left_0().child(label.left_0()),
                4 => div().absolute().right_0().child(label.right_0()),
                // Centred on its mark: a box as wide as any figure, half of it to the left.
                _ => div().absolute().left(at).child(label.left(px(-40.)).w(px(80.)).text_center()),
            }
            .child(div().absolute().top(px(-1.)).when(i == 4, |d| d.right_0()).w(px(1.)).h(px(6.)).bg(theme.input))
        };
        let legend = segments.iter().map(|x| {
            link(SharedString::from(format!("legend-{}", x.key)), format!("{}: {}", x.label, thousands(x.tokens)), &self.panel, x.route.clone(), cx)
                .flex()
                .gap_2()
                .p_1p5()
                .rounded(px(4.))
                .border_1()
                .border_color(transparent_black())
                .hover(|d| d.bg(theme.muted))
                .child(div().size(px(10.)).flex_none().mt(px(6.)).rounded(px(2.)).bg(x.color))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .child(div().truncate().child(x.label.clone()))
                        .child(div().text_xs().text_color(muted).child(x.note.clone())),
                )
                .child(div().flex_none().child(thousands(x.tokens)))
                .test_support()
        });
        div()
            .child(
                div()
                    .flex()
                    .items_end()
                    .justify_between()
                    .gap_4()
                    .child(div().text_size(px(28.)).line_height(px(35.)).font_weight(FontWeight::MEDIUM).child(home_word("loaded")))
                    .children(s.rules.profiles.active.as_ref().map(|p| div().text_size(px(13.)).text_color(muted).child(format!("{} {p}", home_word("profile"))))),
            )
            .child(
                div()
                    .id("ruler")
                    .role(Role::Image)
                    .aria_label(format!("{}: {} {}", home_word("loaded"), thousands(total), home_word("tokens")))
                    .mt_10()
                    .child(strip)
                    .child(div().relative().mt_2().h(px(28.)).border_t_1().border_color(theme.border).children((0..=4).map(tick)))
                    .test_support(),
            )
            .child(div().grid().grid_cols(if narrow { 2 } else { 4 }).gap_x_6().gap_y_0p5().mt_1p5().children(legend))
            .child(
                div().mt_2p5().text_size(px(12.5)).text_color(muted).child(self.fold("not-counted", home_word("notCounted").into(), self.not_counted, |h| &mut h.not_counted, cx)).when(
                    self.not_counted,
                    |d| d.child(div().mt_1p5().max_w(px(560.)).flex().flex_col().gap_1p5().children(unavailable).child(home_word("notCountedText"))),
                ),
            )
    }

    fn fold(&self, id: &'static str, label: SharedString, open: bool, flag: fn(&mut Self) -> &mut bool, cx: &Context<Self>) -> impl IntoElement + use<> {
        let home = cx.weak_entity();
        fold(id, label, open, cx, move |_, cx| {
            let _ = home.update(cx, |home, cx| {
                let flag = flag(home);
                *flag = !*flag;
                cx.notify();
            });
        })
    }

    // ---------------------------------------------------------------- needs your attention

    fn item(&self, i: usize, item: &Attention, disabled: bool, cx: &Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let act = item.severity == "act";
        let button = |label: &str| Button::new(SharedString::from(format!("fix-{}", item.key))).outline().small().h(px(28.)).label(label.to_owned());
        let fix = match &item.fix {
            None => None,
            Some(Fix::Docs { docs, label }) => {
                let docs = docs.clone();
                Some(button(label).on_click(move |_, _, cx| cx.open_url(&docs)))
            }
            // An action this app doesn't know gets no button.
            Some(Fix::Action { action, body, label }) => Command::of(action, body).map(|command| {
                let ok = label.clone();
                button(label).disabled(disabled).on_click(cx.listener(move |home, _, _, cx| home.fix(&ok, command.clone(), cx)))
            }),
        };
        let (icon, color) = if act { (IconName::TriangleAlert, theme.warning) } else { (IconName::Info, theme.muted_foreground) };
        div()
            .id(SharedString::from(format!("attention-{}", item.key)))
            .aria_label(item.title.clone())
            .flex()
            .items_start()
            .gap_3()
            .px_5()
            .py_4()
            .when(i > 0, |d| d.border_t_1().border_color(theme.border))
            .child(div().flex_none().pt(px(3.)).child(Icon::new(icon).small().text_color(color)))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(div().font_weight(FontWeight::SEMIBOLD).child(item.title.clone()))
                    .child(div().mt_0p5().text_size(px(13.)).text_color(theme.muted_foreground).child(item.detail.clone())),
            )
            .children(fix.map(|b| div().flex_none().child(b)))
            .test_support()
    }

    fn attention(&self, cx: &Context<Self>) -> Div {
        let theme = cx.theme();
        let panel = self.panel.read(cx);
        let disabled = panel.acting() || panel.checking();
        let error = panel.health_error();
        let items: &[Attention] = panel.health().map_or(&[], |h| &h.attention);
        let first: Vec<&Attention> = items.iter().filter(|x| x.severity == "act").take(SHOWN).collect();
        let rest: Vec<&Attention> = items.iter().filter(|x| !first.iter().any(|f| f.key == x.key)).collect();
        let quiet = match error {
            Some(e) => Some(format!("{}: {e}", home_word("couldntCheck"))),
            None if panel.health().is_none() => Some(home_word("checking").into()),
            None if first.is_empty() => Some(home_word("nothing").into()),
            None => None,
        };
        let list = |items: &[&Attention]| card(cx).children(items.iter().enumerate().map(|(i, x)| self.item(i, x, disabled, cx)));
        div()
            .child(heading(home_word("attention")))
            .child(match quiet {
                Some(say) => card(cx)
                    .id("attention-state")
                    .aria_label(say.clone())
                    .px_5()
                    .py_4()
                    .text_color(if error.is_some() { theme.danger } else { theme.muted_foreground })
                    .child(say)
                    .test_support()
                    .into_any_element(),
                None => list(&first).into_any_element(),
            })
            .children(self.refused.as_ref().map(|why| {
                div().id("refused").role(Role::Alert).aria_label(why.clone()).mt_2().text_size(px(13.)).text_color(theme.danger).child(why.clone()).test_support()
            }))
            .when(error.is_none() && !rest.is_empty(), |d| {
                let label = format!("{} {}", rest.len(), home_word("more"));
                d.child(div().mt_2().flex().text_size(px(13.)).text_color(theme.link).child(self.fold("attention-more", label.into(), self.more, |h| &mut h.more, cx)))
                    .when(self.more, |d| d.child(list(&rest).mt_1p5()))
            })
    }

    // ---------------------------------------------------------------- agents and categories

    fn agents(&self, s: &Status, cx: &App) -> Div {
        let theme = cx.theme();
        let found: Vec<_> = s.agents.iter().filter(|a| a.found).collect();
        let rows = found.iter().enumerate().map(|(i, a)| {
            let rules = a.rules_label.clone().unwrap_or_default();
            let color = match (a.rules_ok, a.rules.as_deref()) {
                (Some(true), Some("projectLevel")) => theme.muted_foreground,
                (Some(true), _) => theme.success,
                _ => theme.warning,
            };
            div()
                .id(SharedString::from(format!("agent-{}", a.name)))
                .aria_label(format!("{}: {rules}", a.label))
                .flex()
                .gap_2p5()
                .px_3p5()
                .py_3()
                .when(i > 0, |d| d.border_t_1().border_color(theme.border))
                .child(mark(&a.name))
                .child(
                    div().flex_1().min_w_0().child(div().font_weight(FontWeight::SEMIBOLD).child(a.label.clone())).child(
                        div().flex().items_center().gap_1p5().text_xs().text_color(color).child(div().size(px(6.)).flex_none().rounded_full().bg(color)).child(rules),
                    ),
                )
                .test_support()
        });
        div()
            .child(
                div().flex().justify_between().items_baseline().child(heading(home_word("agents"))).child(
                    link("all-agents", home_word("allAgents"), &self.panel, "agents", cx)
                        .text_size(px(13.))
                        .text_color(theme.link)
                        .hover(|d| d.text_decoration_1())
                        .child(home_word("allAgents"))
                        .test_support(),
                ),
            )
            .child(if found.is_empty() { card(cx).px_3p5().py_4().text_color(theme.muted_foreground).child(home_word("noAgents")) } else { card(cx).children(rows) })
    }

    fn tiles(&self, s: &Status, narrow: bool, cx: &App) -> Div {
        let theme = cx.theme();
        let tiles = s.stack.categories.iter().enumerate().map(|(i, c)| {
            let tokens = s.layers.iter().find(|l| l.kind == LayerKind::Category && l.name.as_deref() == Some(&c.id)).map(|l| l.tokens);
            let now = category_switch(c, self.panel.read(cx).unsaved.intents());
            let off = c.coming_soon || !now.on;
            let say = if c.coming_soon { home_word("comingLater") } else { now.title.unwrap_or(&c.description) };
            let small = || div().text_size(px(12.5)).text_color(theme.muted_foreground);
            let tile = link(SharedString::from(format!("tile-{}", c.id)), c.title.clone(), &self.panel, format!("cat-{}", c.id), cx)
                .relative()
                .flex()
                .flex_col()
                .gap_1()
                .min_h(px(107.))
                .py_3p5()
                .pr_3p5()
                .pl_5()
                .rounded(px(8.))
                .border_1()
                .border_color(theme.border)
                .bg(theme.group_box)
                .hover(|d| d.border_color(theme.input))
                // A 4px band is too thin for the card's corner: a wider one lies under the card's own colour.
                .child(div().absolute().left_0().top_0().bottom_0().w(px(20.)).rounded_l(px(7.)).bg(if off { theme.input } else { hue(i, theme) }))
                .child(div().absolute().left(px(4.)).right_0().top_0().bottom_0().rounded_r(px(7.)).bg(theme.group_box))
                .child(div().pr_12().font_weight(FontWeight::SEMIBOLD).child(c.title.clone()))
                .child(small().child(say.to_owned()))
                .map(|d| match tokens {
                    _ if now.unsaved => d.child(small().mt_auto().pt_2p5().font_weight(FontWeight::MEDIUM).text_color(theme.link).child(word(words::category("unsaved")))),
                    Some(n) => d.child(small().mt_auto().pt_2p5().child(format!("{} {}", thousands(n), home_word("tokens")))),
                    None => d,
                })
                .aria_description(if now.unsaved { word(words::category("unsaved")).to_owned() } else { say.to_owned() })
                .flex_1()
                .test_support();
            // Over the link, not in it: a press on the switch opens nothing.
            let switch = (!c.coming_soon).then(|| div().absolute().right(px(14.)).top(px(16.)).occlude().child(turn(SharedString::from(format!("tile-switch-{}", c.id)), c, &self.panel, cx)));
            div().relative().flex().flex_col().child(tile).children(switch)
        });
        div().mt_8().child(heading(word(words::rail("categories")))).child(div().grid().grid_cols(if narrow { 2 } else { 3 }).gap_2p5().children(tiles))
    }
}

fn heading(text: &'static str) -> Div {
    page::heading(text).mb_2p5()
}

/// An agent's mark: the lettered tile the web panel shows when a logo can't load, since this app fetches nothing.
pub(crate) fn mark(agent: &str) -> Div {
    let (letters, color): (&str, u32) = match agent {
        "claude" => ("Cl", 0xd97757),
        "codex" => ("Cx", 0x10a37f),
        // Antigravity reads Gemini's rules, and its mark stands for both.
        "agy" | "gemini" => ("Ag", 0x4f7df3),
        "grok" => ("Gk", 0x52525b),
        "copilot" => ("Co", 0x2f81f7),
        "opencode" => ("Oc", 0x3f3f46),
        "amp" => ("Am", 0xe5484d),
        "qwen" => ("Qw", 0x6d5dfc),
        "droid" => ("Dr", 0xf97316),
        "kilo" => ("Ki", 0x14b8a6),
        "goose" => ("Go", 0xa16207),
        "cursor" => ("Cu", 0x27272a),
        _ => (agent.get(..2).unwrap_or(agent), 0x52525b),
    };
    div().size(px(28.)).flex_none().flex().items_center().justify_center().rounded(px(6.)).bg(rgb(color)).text_size(px(10.)).font_weight(FontWeight::SEMIBOLD).text_color(white()).child(letters.to_owned())
}

impl Render for Home {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let narrow = window.viewport_size().width < px(NARROW);
        let Some(s) = self.panel.read(cx).status().cloned() else { return div().into_any_element() };
        let ruler = self.ruler(&s, narrow, cx);
        let attention = self.attention(cx);
        let agents = self.agents(&s, cx);
        let tiles = self.tiles(&s, narrow, cx);
        let middle = if narrow {
            div().flex().flex_col().gap_6().child(attention).child(agents)
        } else {
            div().flex().items_start().gap_6().child(attention.flex_1().min_w_0()).child(agents.w(relative(0.3825)).flex_none())
        };
        div()
            .id("home")
            .size_full()
            .overflow_y_scroll()
            .px_10()
            .pt_9()
            .pb_24()
            .child(div().max_w(px(980.)).child(ruler).child(middle.mt_9()).child(tiles))
            .into_any_element()
    }
}
