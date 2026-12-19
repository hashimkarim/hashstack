//! A category's choices side by side (`compare <category> --json`), as an
//! optional dialog: to read, not to choose. The choosing is in the list behind it.

use gpui_kit::{
    component::{ActiveTheme, WindowExt as _, button::*, skeleton::Skeleton},
    prelude::FluentBuilder as _,
    *,
};

use crate::category::need;
use crate::dialog::{frame, show};
use crate::model::{Compared, ComparedPreset};
use crate::page::problem;
use crate::panel::{Panel, Read};
use crate::ui::{MONO, word};
use crate::words;

struct Compare {
    panel: Entity<Panel>,
    id: String,
    compared: Read<Compared>,
}

/// Opens the dialog for a category.
pub fn open(panel: &Entity<Panel>, category: &str, window: &mut Window, cx: &mut App) {
    let (panel, id) = (panel.clone(), category.to_owned());
    let view = cx.new(|cx| {
        cx.observe(&panel, |view: &mut Compare, _, cx| view.read(cx)).detach();
        let mut view = Compare { panel, id, compared: Read::default() };
        view.read(cx);
        view
    });
    show(&view, px(1120.), |_, _| true, |_, _| {}, window, cx);
}

impl Compare {
    fn read(&mut self, cx: &mut Context<Self>) {
        let panel = self.panel.clone();
        if self.compared.due(panel.read(cx)) {
            let id = self.id.clone();
            Read::ask(self, |view| &mut view.compared, &panel, &["compare", &id], cx);
        }
        cx.notify();
    }

    fn table(&self, compared: &Compared, cx: &App) -> AnyElement {
        let theme = cx.theme();
        let panel = self.panel.read(cx);
        let needs = panel.health().map(|h| h.needs.as_slice());
        let c = panel.status().and_then(|s| s.stack.categories.iter().find(|c| c.id == self.id));
        let category = |key: &str| word(words::category(key));
        let quiet = |text: String| div().text_color(theme.muted_foreground).child(text);
        type Cell<'a> = Box<dyn Fn(&ComparedPreset) -> Div + 'a>;
        let rows: [(&str, Cell); 7] = [
            (category("gives"), Box::new(|p| div().children(c.and_then(|c| c.presets.iter().find(|x| x.id == p.id)).map(|x| x.about.clone())))),
            (
                category("skills"),
                Box::new(|p| div().font_family(MONO).text_xs().line_height(px(21.)).children(p.skills.iter().map(|x| &x.name).chain(&p.manual).map(|name| div().child(name.clone())))),
            ),
            (word(words::details("tokens")), Box::new(|p| p.tokens.map_or_else(|| quiet(category("notKnown").into()), |t| div().child(words::figure_tokens(t.value, t.exact))))),
            (
                category("needs"),
                Box::new(|p| {
                    if p.requires.is_empty() {
                        return quiet(category("nothingExtra").into());
                    }
                    div().flex().flex_col().gap_1p5().children(p.requires.iter().enumerate().map(|(i, r)| need(format!("compare-need-{}-{i}", p.id), r, needs, cx)))
                }),
            ),
            (
                word(words::details("licence")),
                Box::new(|p| {
                    let mut all: Vec<&str> = Vec::new();
                    for x in &p.skills {
                        if !all.contains(&x.licence.as_str()) {
                            all.push(&x.licence);
                        }
                    }
                    div().child(all.join(", "))
                }),
            ),
            (category("tested"), Box::new(|p| div().children(p.check.as_ref().map(|k| k.date.clone())))),
            (category("notes"), Box::new(|p| p.check.as_ref().map_or_else(div, |k| quiet(k.note.clone())))),
        ];
        let label = |text: &str| div().w(px(136.)).flex_none().pl_5().pr_4().py_3().text_color(theme.muted_foreground).child(text.to_owned());
        let cell = || div().flex_1().min_w(px(190.)).px_4().py_3();
        let head = div().flex().child(label("")).children(compared.presets.iter().map(|p| {
            cell()
                .id(SharedString::from(format!("compare-{}", p.id)))
                .aria_label(p.title.clone())
                .font_weight(FontWeight::SEMIBOLD)
                .child(p.title.clone())
                .when(p.recommended, |d| d.child(div().mt_0p5().font_weight(FontWeight::MEDIUM).text_color(theme.success).child(category("recommended"))))
                .test_support()
        }));
        div()
            .id("compare-table")
            .overflow_x_scroll()
            .text_size(px(13.))
            .child(head)
            .children(rows.iter().map(|(name, of)| div().flex().border_t_1().border_color(theme.border).child(label(name)).children(compared.presets.iter().map(|p| cell().child(of(p))))))
            .into_any_element()
    }
}

impl Render for Compare {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let name = self.panel.read(cx).status().and_then(|s| s.stack.categories.iter().find(|c| c.id == self.id)).map(|c| c.title.clone()).unwrap_or_default();
        let body = match (&self.compared.error, &self.compared.value) {
            (Some(e), _) => div().px_5().child(problem("compare-error", e.clone(), cx)).into_any_element(),
            (None, Some(compared)) => self.table(compared, cx),
            (None, None) => div().p_5().child(Skeleton::new().h(px(240.))).into_any_element(),
        };
        let close = Button::new("compare-close").ghost().mr(px(-10.)).label(word(words::details("close"))).on_click(|_, window, cx| window.close_dialog(cx));
        frame(Some(words::figure_compare_title(&name).into()), body, vec![close.into_any_element()], window, cx)
    }
}
