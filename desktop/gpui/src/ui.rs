//! The window. Same layout and words as the web panel: the session stack on
//! the left, categories and connectors on the right, and a bar at the bottom
//! that asks before anything runs and then shows the command's output.

use gpui_kit::{
    component::{ActiveTheme, Disableable, button::*, text::TextView},
    *,
};

use crate::category::CategoryPage;
use crate::cli::Cli;
use crate::model::{self, Entry, Kind, Layer, LayerKind, State};
use crate::words;

const STACK_HEIGHT: f32 = 380.;
const MIN_LAYER: f32 = 26.;
// gpui takes one family name, with no generic "monospace", and falls back to
// a proportional font when it's missing: name each platform's own mono font.
#[cfg(target_os = "windows")]
pub(crate) const MONO: &str = "Consolas";
#[cfg(target_os = "macos")]
pub(crate) const MONO: &str = "Menlo";
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub(crate) const MONO: &str = "Adwaita Mono";

/// Waiting for a yes before running.
#[derive(Clone)]
pub struct Pending {
    pub title: String,
    pub detail: String,
    pub verb: String,
    pub args: Vec<String>,
}

#[derive(Clone)]
pub struct Output {
    pub command: String,
    pub code: Option<i32>,
    pub text: String,
}

pub struct Panel {
    cli: Cli,
    state: Option<Result<State, String>>,
    pending: Option<Pending>,
    output: Option<Output>,
    busy: bool,
    /// The open category page, if any (the G0 spike); None is Home.
    page: Option<Entity<CategoryPage>>,
}

/// Colours from the README badges, so the window reads as the same product as
/// the web panel: green is the core, purple categories, blue connectors, grey yours.
fn layer_color(kind: LayerKind, dark: bool) -> Hsla {
    let hex = match (kind, dark) {
        (LayerKind::Core, false) => 0x1a7f37,
        (LayerKind::Core, true) => 0x3fb950,
        (LayerKind::Overlay, false) => 0x4ac26b,
        (LayerKind::Overlay, true) => 0x7ee787,
        (LayerKind::Category, false) => 0x8250df,
        (LayerKind::Category, true) => 0xa371f7,
        (LayerKind::Connector, false) => 0x0969da,
        (LayerKind::Connector, true) => 0x58a6ff,
        (LayerKind::Own, false) => 0x8c959f,
        (LayerKind::Own, true) => 0x6e7681,
    };
    rgb(hex).into()
}

fn attention(dark: bool) -> Hsla {
    rgb(if dark { 0xe8926f } else { 0xb35134 }).into()
}

impl Panel {
    pub fn new(cli: Cli, cx: &mut Context<Self>) -> Self {
        let mut panel = Self::with_state(cli, None);
        panel.reload(cx);
        panel
    }

    /// A panel with known state and no CLI call: used by the screenshots.
    pub fn with_state(cli: Cli, state: Option<Result<State, String>>) -> Self {
        Self { cli, state, pending: None, output: None, busy: false, page: None }
    }

    pub fn state(&self) -> Option<&Result<State, String>> {
        self.state.as_ref()
    }

    pub fn pending(&self) -> Option<&Pending> {
        self.pending.as_ref()
    }

    pub fn output(&self) -> Option<&Output> {
        self.output.as_ref()
    }

    pub fn set_pending(&mut self, pending: Option<Pending>) {
        self.pending = pending;
    }

    pub fn set_output(&mut self, output: Option<Output>) {
        self.output = output;
    }

    pub fn page(&self) -> Option<&Entity<CategoryPage>> {
        self.page.as_ref()
    }

    pub fn set_page(&mut self, page: Option<Entity<CategoryPage>>) {
        self.page = page;
    }

    fn open(&mut self, id: String, cx: &mut Context<Self>) {
        let cli = self.cli.clone();
        self.page = Some(cx.new(|cx| CategoryPage::new(cli, id, cx)));
        cx.notify();
    }

    /// Back to Home, re-reading the state the page may have changed.
    fn home(&mut self, cx: &mut Context<Self>) {
        self.page = None;
        self.reload(cx);
        cx.notify();
    }

    fn reload(&mut self, cx: &mut Context<Self>) {
        let cli = self.cli.clone();
        cx.spawn(async move |this, cx| {
            let state = cx.background_spawn(async move { cli.state() }).await;
            let _ = this.update(cx, |p, cx| {
                p.state = Some(state);
                cx.notify();
            });
        })
        .detach();
    }

    fn ask(&mut self, e: &Entry, cx: &mut Context<Self>) {
        let Some(verb) = model::verb(e) else { return };
        self.pending = Some(Pending {
            title: format!("{verb} {}?", e.title),
            detail: model::confirm_text(e),
            verb: verb.into(),
            args: model::command(e),
        });
        cx.notify();
    }

    fn ask_refresh_rules(&mut self, cx: &mut Context<Self>) {
        self.pending = Some(Pending {
            title: "Refresh agent rules?".into(),
            detail: "Refreshes the hashstack lines in ~/.claude/CLAUDE.md, ~/.codex/AGENTS.md and ~/.gemini/GEMINI.md. Only the hashstack lines change; a file without rules set up yet gets them at the top.".into(),
            verb: "Refresh".into(),
            args: vec!["rules".into(), "refresh".into(), "--yes".into()],
        });
        cx.notify();
    }

    fn confirm(&mut self, cx: &mut Context<Self>) {
        let Some(p) = self.pending.take() else { return };
        if self.busy {
            return;
        }
        self.busy = true;
        self.output = Some(Output { command: format!("hashstack {}", p.args.join(" ")), code: None, text: String::new() });
        cx.notify();
        let cli = self.cli.clone();
        cx.spawn(async move |this, cx| {
            let (ran, state) = cx
                .background_spawn(async move {
                    let ran = cli.run(&p.args, None);
                    (ran, cli.state())
                })
                .await;
            let _ = this.update(cx, |panel, cx| {
                if let Some(out) = panel.output.as_mut() {
                    out.code = Some(ran.code);
                    out.text = ran.output;
                }
                panel.state = Some(state);
                panel.busy = false;
                cx.notify();
            });
        })
        .detach();
    }

    // ---------------------------------------------------------------- pieces

    fn header(&self, state: Option<&State>, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme();
        let dark = theme.is_dark();
        let mut agents = div().flex().flex_wrap().gap_2().ml_auto();
        for a in state.map(|s| s.agents.as_slice()).unwrap_or_default().iter().filter(|a| a.found) {
            let rules = a.rules.as_deref().unwrap_or("");
            let ok = a.rules_ok;
            agents = agents.child(
                div()
                    .flex()
                    .gap_1()
                    .px_3()
                    .py_0p5()
                    .rounded_full()
                    .border_1()
                    .border_color(if ok { theme.border } else { attention(dark) })
                    .text_sm()
                    .child(div().font_weight(FontWeight::SEMIBOLD).child(model::agent_label(&a.name).to_owned()))
                    .child(div().text_color(if ok { theme.muted_foreground } else { attention(dark) }).child(model::rules_label(rules).to_owned())),
            );
        }
        div()
            .flex()
            .items_center()
            .gap_6()
            .px_8()
            .py_4()
            .border_b_1()
            .border_color(theme.border)
            .child(div().text_2xl().font_family(MONO).font_weight(FontWeight::BOLD).child("hashstack"))
            .children(self.page.is_some().then(|| {
                Button::new("home").ghost().label(words::page("home").unwrap_or_default()).on_click(cx.listener(|p, _, _, cx| p.home(cx)))
            }))
            .child(agents)
            .child(
                Button::new("rules-refresh")
                    .label("Refresh rules")
                    .disabled(self.busy)
                    .on_click(cx.listener(|p, _, _, cx| p.ask_refresh_rules(cx))),
            )
    }

    fn stack(&self, state: &State, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme();
        let dark = theme.is_dark();
        let layers = model::layers(state);
        let total: u64 = layers.iter().map(|l| l.bytes).sum();
        let total_tokens: u64 = layers.iter().map(|l| l.tokens).sum();
        // Each layer is as tall as its share, with room for its label.
        let spare = (STACK_HEIGHT - MIN_LAYER * layers.len() as f32 - 3. * layers.len() as f32).max(0.);
        let row = |l: &Layer| {
            let h = MIN_LAYER + spare * l.bytes as f32 / total.max(1) as f32;
            let detail = l.skills.map(|n| format!(" {n} skill{}", if n == 1 { "" } else { "s" }));
            div()
                .flex()
                .items_center()
                .gap_3()
                .h(px(h))
                .child(div().w(px(72.)).h_full().rounded(px(8.)).bg(layer_color(l.kind, dark)))
                .child(
                    div()
                        .flex_1()
                        .flex()
                        .gap_1()
                        .text_sm()
                        .child(l.label.clone())
                        .children(detail.map(|d| div().text_color(theme.muted_foreground).child(d))),
                )
                .child(div().text_sm().text_color(theme.muted_foreground).child(model::thousands(l.tokens)))
        };
        // Drawn top-down, so the core (first) ends up at the base.
        let mut column = div().flex().flex_col().gap(px(3.)).mt_2();
        for l in layers.iter().rev() {
            column = column.child(row(l));
        }
        div()
            .w(px(320.))
            .flex_none()
            .flex()
            .flex_col()
            .gap_3()
            .child(div().text_xl().font_weight(FontWeight::BOLD).child("Loaded into every session"))
            .child(
                div()
                    .flex()
                    .items_end()
                    .gap_2()
                    .child(div().text_3xl().font_weight(FontWeight::BOLD).child(format!("≈ {}", model::thousands(total_tokens))))
                    .child(div().text_color(theme.muted_foreground).pb_1().child("tokens")),
            )
            .child(div().text_sm().text_color(theme.muted_foreground).child(
                "Agents read this before your first message, so smaller is faster and cheaper. It counts hashstack's rules, your personal rules, and the descriptions of installed skills; plugin skills and MCP servers aren't counted.",
            ))
            .child(column)
    }

    fn row(&self, e: &Entry, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme();
        let dark = theme.is_dark();
        let accent = layer_color(if e.kind == Kind::Category { LayerKind::Category } else { LayerKind::Connector }, dark);
        let installed = e.skills.iter().filter(|(_, p)| *p).count();
        let id = SharedString::from(format!("{}-{}", if e.kind == Kind::Category { "category" } else { "connector" }, e.name));
        let entry = e.clone();
        let action = model::verb(e).map(|verb| {
            Button::new(id)
                .label(verb)
                .disabled(self.busy)
                .on_click(cx.listener(move |p, _, _, cx| p.ask(&entry, cx)))
        });
        div()
            .flex()
            .gap_4()
            .py_4()
            .border_b_1()
            .border_color(theme.border)
            .child(div().w(px(3.)).flex_shrink_0().self_stretch().rounded_sm().bg(if e.on { accent } else { gpui_kit::transparent_black() }))
            .child(
                div()
                    .flex_1()
                    .min_w(px(0.))
                    .flex()
                    .flex_col()
                    .gap_1()
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap_2()
                            .child(if e.kind == Kind::Category && !e.coming_soon {
                                let name = e.name.clone();
                                Button::new(SharedString::from(format!("open-{}", e.name)))
                                    .link()
                                    .label(e.title.clone())
                                    .on_click(cx.listener(move |p, _, _, cx| p.open(name.clone(), cx)))
                                    .into_any_element()
                            } else {
                                div().font_weight(FontWeight::SEMIBOLD).child(e.title.clone()).into_any_element()
                            })
                            .child(div().text_xs().text_color(if e.on { accent } else { theme.muted_foreground }).child(model::state_label(e))),
                    )
                    .child(div().text_sm().text_color(theme.muted_foreground).child(e.description.clone()))
                    .children((!e.skills.is_empty()).then(|| {
                        div().text_xs().text_color(theme.muted_foreground).child(format!("{installed} of {} skills installed", e.skills.len()))
                    })),
            )
            .children(action.map(|b| div().flex_shrink_0().child(b)))
    }

    fn section(&self, title: &str, hint: &str, entries: &[Entry], cx: &mut Context<Self>) -> Div {
        let theme = cx.theme();
        let mut rows = div().flex().flex_col().mt_3().border_t_1().border_color(theme.border);
        for e in entries {
            rows = rows.child(self.row(e, cx));
        }
        div()
            .flex()
            .flex_col()
            .child(div().text_xl().font_weight(FontWeight::BOLD).child(title.to_owned()))
            .child(div().text_sm().text_color(cx.theme().muted_foreground).child(hint.to_owned()))
            .child(rows)
    }

    fn bottom(&self, cx: &mut Context<Self>) -> Option<Div> {
        let theme = cx.theme();
        let dark = theme.is_dark();
        if let Some(p) = &self.pending {
            return Some(
                div()
                    .flex()
                    .items_center()
                    .gap_4()
                    .px_8()
                    .py_4()
                    .border_t_1()
                    .border_color(theme.border)
                    .bg(theme.secondary)
                    .child(
                        div()
                            .flex_1()
                            .min_w(px(0.))
                            .flex()
                            .flex_col()
                            .gap_1()
                            .child(div().font_weight(FontWeight::BOLD).child(p.title.clone()))
                            .child(div().text_sm().text_color(theme.muted_foreground).child(p.detail.clone())),
                    )
                    .child(Button::new("cancel").label("Cancel").on_click(cx.listener(|p, _, _, cx| {
                        p.pending = None;
                        cx.notify();
                    })))
                    .child(Button::new("confirm").primary().label(p.verb.clone()).on_click(cx.listener(|p, _, _, cx| p.confirm(cx)))),
            );
        }
        let out = self.output.as_ref()?;
        let (status, color) = match out.code {
            None => ("Running".to_owned(), theme.muted_foreground),
            Some(0) => ("Finished".to_owned(), layer_color(LayerKind::Core, dark)),
            Some(c) => (format!("Stopped with exit code {c}"), attention(dark)),
        };
        Some(
            div()
                .flex()
                .flex_col()
                .border_t_2()
                .border_color(color)
                .bg(theme.background)
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap_4()
                        .px_8()
                        .py_3()
                        .border_b_1()
                        .border_color(theme.border)
                        .child(div().font_weight(FontWeight::BOLD).child(status))
                        .child(div().flex_1().text_sm().font_family(MONO).text_color(theme.muted_foreground).child(out.command.clone()))
                        .child(Button::new("close-output").label("Close").disabled(self.busy).on_click(cx.listener(|p, _, _, cx| {
                            p.output = None;
                            cx.notify();
                        }))),
                )
                .child(
                    div()
                        .id("output")
                        .max_h(px(220.))
                        .overflow_y_scroll()
                        .px_8()
                        .py_3()
                        .text_sm()
                        .child(TextView::markdown("output-text", code_block(&strip_ansi(&out.text))).selectable(true)),
                ),
        )
    }
}

/// Output as a Markdown code block, so the text view shows it verbatim in a
/// monospace font and lets it be selected and copied. The fence is longer
/// than any run of backticks in the text.
pub(crate) fn code_block(text: &str) -> String {
    let longest = text.split(|c| c != '`').map(str::len).max().unwrap_or(0);
    let fence = "`".repeat(longest.max(2) + 1);
    format!("{fence}text\n{}\n{fence}", text.trim_end())
}

/// The skills CLI colours its output; a window shows it as plain text.
pub(crate) fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' && chars.peek() == Some(&'[') {
            chars.next();
            for c in chars.by_ref() {
                if c.is_ascii_alphabetic() {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

impl Render for Panel {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let state = match &self.state {
            Some(Ok(s)) => Some(s.clone()),
            _ => None,
        };
        let header = self.header(state.as_ref(), cx);
        if let Some(page) = &self.page {
            return div()
                .size_full()
                .flex()
                .flex_col()
                .bg(cx.theme().background)
                .text_color(cx.theme().foreground)
                .child(header)
                .child(div().flex_1().min_h_0().child(page.clone()));
        }
        let body = match &self.state {
            None => div().p_8().child("Reading your stack…"),
            Some(Err(e)) => div()
                .p_8()
                .flex()
                .flex_col()
                .gap_2()
                .child(div().font_weight(FontWeight::BOLD).child("Couldn't read your stack"))
                .child(div().text_sm().font_family(MONO).child(e.clone())),
            Some(Ok(s)) => {
                let stack = self.stack(s, cx);
                let categories = self.section(
                    "Stack",
                    "Skills by kind of work. Each switch turns on a category's recommended choice, or off; other choices and single skills are in the web panel.",
                    &s.categories,
                    cx,
                );
                let connectors = self.section("Connected apps", "Other apps that plug into your agents. Off unless you turn them on.", &s.connectors, cx);
                div().flex().gap_12().p_8().child(stack).child(
                    div()
                        .flex_1()
                        .max_w(px(760.))
                        .flex()
                        .flex_col()
                        .gap_10()
                        .child(categories)
                        .child(connectors)
                        .child(div().text_sm().text_color(cx.theme().muted_foreground).child(
                            "Deploy targets are edited in the web panel: run hashstack ui.",
                        )),
                )
            }
        };
        let bottom = self.bottom(cx);
        div()
            .size_full()
            .flex()
            .flex_col()
            .bg(cx.theme().background)
            .text_color(cx.theme().foreground)
            .child(header)
            .child(div().id("scroll").flex_1().min_h_0().overflow_y_scroll().child(body))
            .children(bottom)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn ansi_colours_are_stripped() {
        assert_eq!(super::strip_ansi("\u{1b}[32m✓\u{1b}[0m done"), "✓ done");
    }

    #[test]
    fn output_with_backticks_stays_inside_its_code_block() {
        assert_eq!(super::code_block("ok\n"), "```text\nok\n```");
        assert_eq!(super::code_block("run `x` or ```y```"), "````text\nrun `x` or ```y```\n````");
    }
}
