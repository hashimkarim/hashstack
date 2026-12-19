//! Updates: skills behind their tested version, and hashstack itself, whose
//! version is asked for only on a press (D22). Which rows have an update and
//! what updating does are the CLI's; each button previews its action first.

use gpui_kit::{
    component::{ActiveTheme, Disableable, Sizable, button::*},
    *,
};
use serde_json::Map;

use crate::actions::Command;
use crate::model::{ListedRow, UpdateCheck};
use crate::page::{Row, card, heading, list, problem, row, scroll, title, with_code};
use crate::panel::{Ask, Ended, Panel, Read};
use crate::ui::{MONO, word};
use crate::words;

fn say(key: &str) -> &'static str {
    word(words::updates(key))
}

/// A commit, short.
fn short(commit: &str) -> &str {
    commit.get(..7).unwrap_or(commit)
}

fn couldnt_check(why: &str) -> String {
    format!("{}: {why}", word(words::home("couldntCheck")))
}

pub struct UpdatesPage {
    panel: Entity<Panel>,
    skills: Read<Vec<ListedRow>>,
    /// What `update --check` last said, or why it couldn't; gone when this page closes.
    check: Option<Result<UpdateCheck, String>>,
    asking: bool,
    /// Why the last action's steps couldn't be read.
    refused: Option<String>,
}

impl UpdatesPage {
    pub fn new(panel: Entity<Panel>, cx: &mut Context<Self>) -> Self {
        cx.observe(&panel, |page, _, cx| page.read(cx)).detach();
        let mut page = Self { panel, skills: Read::default(), check: None, asking: false, refused: None };
        page.read(cx);
        page
    }

    /// Global skills only: Update all leaves a project's copy at the commit it was tried at (B08-5).
    fn read(&mut self, cx: &mut Context<Self>) {
        let panel = self.panel.clone();
        if self.skills.due(panel.read(cx)) {
            Read::ask(self, |page| &mut page.skills, &panel, &["skills", "--scope", "global"], cx);
        }
        cx.notify();
    }

    /// The one read that reaches a remote: only its button asks it.
    fn ask(&mut self, cx: &mut Context<Self>) {
        self.asking = true;
        cx.notify();
        let cli = self.panel.read(cx).cli().clone();
        cx.spawn(async move |this, cx| {
            let args = ["update", "--check", "--json"].map(String::from);
            let answer = cx.background_spawn(async move { cli.json::<UpdateCheck>(&args, None) }).await;
            let _ = this.update(cx, |page, cx| {
                page.asking = false;
                page.check = Some(answer.map_err(|e| e.0));
                cx.notify();
            });
        })
        .detach();
    }

    fn run(&mut self, action: &'static str, id: Option<&str>, label: &'static str, cx: &mut Context<Self>) {
        let body = Map::from_iter(id.map(|id| ("id".to_owned(), id.into())));
        let Some(command) = Command::of(action, &body) else { return };
        self.refused = None;
        let page = cx.weak_entity();
        let ask = Ask::new(label).ended(move |ended, cx| {
            let _ = page.update(cx, |page, cx| {
                match ended {
                    Ended::Refused(why) => page.refused = Some(why),
                    // The version it had is gone once it updated: what is newest has to be asked again.
                    Ended::Ran(0) if action == "hashstack-update" => page.check = None,
                    Ended::Ran(_) => {}
                }
                cx.notify();
            });
        });
        self.panel.update(cx, |p, cx| p.act(command, ask, cx));
        cx.notify();
    }

    // ---------------------------------------------------------------- pieces

    fn hashstack(&self, busy: bool, cx: &Context<Self>) -> Row {
        let found = self.check.as_ref().and_then(|c| c.as_ref().ok());
        let clone = found.is_some_and(|c| c.install == "clone");
        let newer = found.filter(|c| c.newer).and_then(|c| Some((c.have.as_str(), c.latest.as_deref()?)));
        let version = |v| if clone { short(v) } else { v };
        let plain = |text: String| (text.clone(), text.into_any_element());
        let (label, state) = match (&self.check, newer) {
            _ if self.asking => plain(say("asking").into()),
            (None, _) => plain(say("unchecked").into()),
            (Some(Err(why)), _) => plain(couldnt_check(why)),
            (_, Some((have, latest))) => {
                let text = format!("{} {} ", say(if clone { "newer" } else { "newerPackage" }), say("have"));
                let parts = [(text.as_str(), false), (version(have), true), (", ", false), (say("latest"), false), (" ", false), (version(latest), true)];
                (parts.iter().map(|p| p.0).collect(), with_code(&parts).into_any_element())
            }
            (Some(Ok(c)), None) if c.latest.is_none() => plain(couldnt_check(c.why.as_deref().unwrap_or_default())),
            _ => plain(say("current").into()),
        };
        let action = if newer.is_some() && clone {
            Button::new("hashstack-update").label(say("update")).disabled(busy).on_click(cx.listener(|page, _, _, cx| page.run("hashstack-update", None, say("update"), cx)))
        } else {
            Button::new("check-updates").label(say("check")).disabled(self.asking).on_click(cx.listener(|page, _, _, cx| page.ask(cx)))
        };
        Row {
            id: "hashstack-version".into(),
            name: say("self").into(),
            sub: Some(div().id("update-state").role(Role::Status).aria_label(label).child(state).test_support().into_any_element()),
            action: Some(action.outline().small().h(px(28.)).into_any_element()),
            ..Default::default()
        }
    }

    fn skill(&self, i: usize, r: &ListedRow, busy: bool, cx: &Context<Self>) -> Option<AnyElement> {
        let theme = cx.theme();
        let update = r.update_available.as_ref()?;
        let (open, id, ring) = (self.panel.clone(), SharedString::from(r.id.clone()), theme.ring);
        let name = div().flex().child(
            div()
                .id(SharedString::from(format!("skill-{}", r.id)))
                .role(Role::Link)
                .aria_label(r.name.clone())
                .tab_index(0)
                .cursor_pointer()
                .font_family(MONO)
                .text_size(px(13.5))
                .mx(px(-1.))
                .border_1()
                .border_color(transparent_black())
                .hover(|d| d.text_decoration_1())
                .focus_visible(move |s| s.border_color(ring))
                .on_click(move |_, _, cx| open.update(cx, |p, cx| p.open_details(id.clone(), cx)))
                .child(r.name.clone())
                .test_support(),
        );
        let owner = format!("{}. {} ", r.owner_label, say("have"));
        let tested = format!(", {} ", say("tested"));
        let sub = with_code(&[(&owner, false), (short(&update.have), true), (&tested, false), (short(&update.pin), true)]);
        let skill = r.id.clone();
        let button = Button::new(SharedString::from(format!("update-{}", r.id)))
            .outline()
            .small()
            .h(px(28.))
            .label(say("update"))
            .disabled(busy)
            .on_click(cx.listener(move |page, _, _, cx| page.run("skill-update", Some(&skill), say("update"), cx)));
        let r = Row { id: format!("behind-{}", r.name).into(), name: r.name.clone().into(), sub: Some(sub.into_any_element()), action: Some(button.into_any_element()), ..Default::default() };
        Some(row(i, name, r, cx))
    }

    fn skills(&self, busy: bool, cx: &Context<Self>) -> AnyElement {
        let behind: Option<Vec<&ListedRow>> = self.skills.value.as_ref().map(|all| all.iter().filter(|r| r.update_available.is_some()).collect());
        if let Some(e) = &self.skills.error {
            return problem("updates-error", couldnt_check(e), cx);
        }
        let quiet = match &behind {
            None => say("reading"),
            Some(rows) if rows.is_empty() => say("none"),
            Some(rows) => return card(cx).children(rows.iter().enumerate().filter_map(|(i, r)| self.skill(i, r, busy, cx))).into_any_element(),
        };
        let name = div().font_weight(FontWeight::NORMAL).text_color(cx.theme().muted_foreground).child(quiet);
        card(cx).child(row(0, name, Row { id: "updates-none".into(), name: quiet.into(), ..Default::default() }, cx)).into_any_element()
    }
}

impl Render for UpdatesPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let busy = self.panel.read(cx).acting();
        let behind = self.skills.value.iter().flatten().filter(|r| r.update_available.is_some()).count();
        let all = (behind > 1 && self.skills.error.is_none()).then(|| {
            Button::new("skill-update-all").primary().small().label(say("updateAll")).disabled(busy).on_click(cx.listener(|page, _, _, cx| page.run("skill-update-all", None, say("updateAll"), cx)))
        });
        let parts = [
            Some(title(word(words::page("updates")), say("lede"), None, cx).mb_7().into_any_element()),
            self.refused.clone().map(|why| problem("updates-refused", why, cx)),
            Some(list([self.hashstack(busy, cx)], cx).into_any_element()),
            Some(div().mt_8().mb_2p5().min_h(px(26.)).flex().items_center().justify_between().gap_4().child(heading(say("skills"))).children(all).into_any_element()),
            Some(self.skills(busy, cx)),
        ];
        scroll("updates", parts.into_iter().flatten())
    }
}
