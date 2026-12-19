//! Deploy targets: where projects deploy and where each secret lives. A
//! secret is only ever a reference: the form checks every field with the CLI's
//! own rules (`status.deployRules`) before anything leaves it, and what it says
//! about a refused field never repeats the value. Saving and removing show
//! their steps first. The twin of the web panel's components/deploy-targets.tsx.

use std::collections::BTreeMap;

use gpui_kit::{
    component::{
        ActiveTheme, Disableable, Icon, IconName, IndexPath, Sizable, WindowExt as _,
        button::*,
        input::{Input, InputEvent, InputState, Textarea, TextareaState},
        select::{SearchableVec, Select, SelectEvent, SelectState},
    },
    http_client::Url,
    prelude::FluentBuilder as _,
    *,
};
use serde_json::{Value, json};

use crate::actions::Command;
use crate::agents::code;
use crate::dialog::{closing, field, frame_with, hint, show};
use crate::model::{DeployRules, DeployShown, SecretRef, Status, Target, matches};
use crate::page::{Row, block, list, plain_text, problem, scroll, title};
use crate::panel::{Ask, Ended, Panel, RowRead};
use crate::ui::word;
use crate::words;

fn say(key: &str) -> &'static str {
    word(words::deploy(key))
}

/// The places a secret may live, in the web panel's order (`words::secret_*` keys).
const KINDS: [&str; 4] = ["env", "gh", "keychain", "file"];

/// A reference's kind and what follows it: `file:~/.ssh/id` is a `file` at `~/.ssh/id`.
fn place(reference: &str) -> Option<(usize, &str)> {
    let (kind, at) = reference.split_once(':')?;
    Some((KINDS.iter().position(|k| *k == kind)?, at))
}

pub struct DeployPage {
    panel: Entity<Panel>,
    /// Each target as agents read it, asked for while its row shows it.
    shown: BTreeMap<String, Entity<RowRead<DeployShown>>>,
    /// Why the last action's steps couldn't be read.
    refused: Option<String>,
}

impl DeployPage {
    pub fn new(panel: Entity<Panel>, cx: &mut Context<Self>) -> Self {
        cx.observe(&panel, |page: &mut Self, _, cx| page.read(cx)).detach();
        let mut page = Self { panel, shown: BTreeMap::new(), refused: None };
        page.read(cx);
        page
    }

    fn read(&mut self, cx: &mut Context<Self>) {
        let names: Vec<String> = self.panel.read(cx).status().iter().flat_map(|s| &s.deploy).map(|d| d.name.clone()).collect();
        self.shown.retain(|name, _| names.contains(name));
        for name in names {
            let row = self.shown.entry(name.clone()).or_insert_with(|| RowRead::new(cx)).clone();
            if row.read(cx).open {
                RowRead::ask(&row, &self.panel, &["deploy", "show", &name], cx);
            }
        }
        cx.notify();
    }

    fn remove(&mut self, name: &str, cx: &mut Context<Self>) {
        self.refused = None;
        let ask = Ask::new(word(words::details("remove"))).body(say("removeNote")).refused_in(cx.weak_entity(), |page| &mut page.refused);
        self.panel.update(cx, |p, cx| p.act(Command::send("deploy-remove", json!({ "name": name })), ask, cx));
    }

    fn target(&self, d: &Target, acting: bool, window: &Window, cx: &Context<Self>) -> Row {
        let row = self.shown.get(&d.name).map(|row| row.read(cx));
        let open = row.is_some_and(|row| row.open);
        let ssh = d.host.as_ref().map(|host| {
            let user = d.user.as_ref().map(|u| format!("{u}@")).unwrap_or_default();
            let port = d.port.map(|p| format!(":{p}")).unwrap_or_default();
            format!("{user}{host}{port}")
        });
        let nowhere = ssh.is_none() && d.url.is_none();
        let lives = |x: &SecretRef| match place(&x.reference) {
            Some((kind, _)) => format!("{} ({})", x.key, word(words::secret_long(KINDS[kind]))),
            None => x.key.clone(),
        };
        let secrets = (!d.secrets.is_empty()).then(|| format!("{}: {}", say("secrets"), d.secrets.iter().map(lives).collect::<Vec<_>>().join(", ")));
        let sub = div()
            .child(div().flex().flex_wrap().items_center().gap_x_3().children(d.kind.clone()).children(ssh.map(code)).children(d.url.clone().map(code)).children(nowhere.then(|| say("noAddress"))))
            .children(secrets.map(|x| div().id(SharedString::from(format!("target-secrets-{}", d.name))).aria_label(x.clone()).child(x).test_support()));

        let button = |what: &str, label: &'static str| Button::new(SharedString::from(format!("target-{what}-{}", d.name))).ghost().small().label(label).accessibility_label(format!("{label} {}", d.name));
        let (name, name_of, target, panel) = (d.name.clone(), d.name.clone(), d.clone(), self.panel.clone());
        let read = button("read", word(words::agents(if open { "hide" } else { "read" }))).on_click(cx.listener(move |page, _, _, cx| {
            if let Some(row) = page.shown.get(&name) {
                row.update(cx, |row, _| row.open = !row.open);
            }
            page.read(cx);
        }));
        let edit = button("edit", say("edit")).disabled(acting).on_click(move |_, window, cx| TargetForm::open(&panel, Some(&target), window, cx));
        let remove = button("remove", word(words::details("remove"))).disabled(acting).on_click(cx.listener(move |page, _, _, cx| page.remove(&name_of, cx)));
        let below = row.filter(|row| row.open).map(|row| {
            let error = row.read.error.as_ref().map(|e| div().px_5().child(problem(SharedString::from(format!("target-error-{}", d.name)), e.clone(), cx)));
            let text = row.read.value.as_ref().map(|shown| plain_text(format!("target-text-{}", d.name), &shown.text, window, cx));
            div().children(error).children(text).into_any_element()
        });
        Row {
            id: format!("target-{}", d.name).into(),
            name: d.name.clone().into(),
            sub: Some(sub.into_any_element()),
            action: Some(div().mr(px(-10.)).flex().child(read).child(edit).child(remove).into_any_element()),
            below,
            ..Default::default()
        }
    }
}

impl Render for DeployPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let acting = self.panel.read(cx).acting();
        let Some(s) = self.panel.read(cx).status().cloned() else { return div().into_any_element() };
        let add = Button::new("deploy-add").outline().label(say("add")).disabled(acting).on_click({
            let panel = self.panel.clone();
            move |_, window, cx| TargetForm::open(&panel, None, window, cx)
        });
        let nothing = s.deploy.is_empty().then(|| Row { id: "no-targets".into(), name: say("none").into(), ..Default::default() });
        let rows: Vec<Row> = s.deploy.iter().map(|d| self.target(d, acting, window, cx)).chain(nothing).collect();
        let secrets_go = div().max_w(px(540.)).text_size(px(13.5)).text_color(cx.theme().muted_foreground).child(say("secretsGoNote"));
        let children = [
            Some(title(word(words::page("deploy")), say("lede"), Some(add.into_any_element()), cx).mb_7().into_any_element()),
            self.refused.clone().map(|why| problem("refused", why, cx)),
            Some(list(rows, cx).into_any_element()),
            Some(block(say("secretsGo"), None, [secrets_go.into_any_element()]).into_any_element()),
        ];
        scroll("deploy", children.into_iter().flatten()).into_any_element()
    }
}

// ---------------------------------------------------------------- what may be saved

/// Every field of a target but its secrets: Save replaces the whole target, so each has an input.
const FIELDS: [&str; 7] = ["name", "kind", "host", "user", "port", "url", "notes"];

/// An input of the form, by its place in `FIELDS` or its secret's id.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Place {
    Field(usize),
    SecretName(usize),
    SecretAt(usize),
}

/// One secret as the form has it: its id there, its name, the kind of place, and the name or path there.
struct SecretTyped {
    id: usize,
    key: String,
    kind: usize,
    at: String,
}

/// The target to send (`deploy-save`'s body), or the first field the CLI's
/// rules refuse and why. The CLI checks it all again.
fn check(rules: &DeployRules, values: &[String; 7], secrets: &[SecretTyped], taken: &[String]) -> Result<Value, (Place, &'static str)> {
    let looks_secret = |text: &str| matches(&rules.looks_secret, text);
    let [name, _, _, _, port, url, _] = values;
    let refuse = |field: usize, why: &str| Err((Place::Field(field), say(why)));
    if let Some(field) = values.iter().position(|v| looks_secret(v)) {
        return refuse(field, "looksSecret");
    }
    if !matches(&rules.name, name) {
        return refuse(0, "badName");
    }
    if taken.contains(name) {
        return refuse(0, "taken");
    }
    let number = port.parse::<u16>().ok().filter(|n| *n > 0 && port.bytes().all(|b| b.is_ascii_digit()));
    if !port.is_empty() && number.is_none() {
        return refuse(4, "badPort");
    }
    if Url::parse(url).is_ok_and(|url| url.password().is_some_and(|p| !p.is_empty())) {
        return refuse(5, "urlPassword");
    }
    let mut sent: Vec<(&str, String)> = Vec::new();
    for s in secrets {
        let (key, at) = (s.key.trim(), s.at.trim());
        if key.is_empty() && at.is_empty() {
            continue;
        }
        let reference = format!("{}:{at}", KINDS[s.kind]);
        if looks_secret(key) || !matches(&rules.secret_key, key) {
            return Err((Place::SecretName(s.id), say("badSecretName")));
        }
        if sent.iter().any(|(k, _)| *k == key) {
            return Err((Place::SecretName(s.id), say("sameSecretName")));
        }
        if looks_secret(&reference) || !rules.refs.iter().any(|r| matches(&r.pattern, &reference)) {
            return Err((Place::SecretAt(s.id), say("badSecretAt")));
        }
        sent.push((key, reference));
    }
    let mut target: serde_json::Map<String, Value> = FIELDS.iter().zip(values).map(|(f, v)| (f.to_string(), json!(v))).collect();
    target.insert("port".into(), json!(number.map(|n| n.to_string()).unwrap_or_default()));
    target.insert("secrets".into(), sent.into_iter().map(|(key, reference)| json!({ "key": key, "ref": reference })).collect());
    Ok(Value::Object(target))
}

// ---------------------------------------------------------------- the form

struct SecretRow {
    id: usize,
    key: Entity<InputState>,
    kind: Entity<SelectState<SearchableVec<String>>>,
    at: Entity<InputState>,
}

struct TargetForm {
    panel: Entity<Panel>,
    /// The target being edited, None for a new one.
    editing: Option<String>,
    /// `FIELDS` but the notes, which may hold several lines.
    inputs: [Entity<InputState>; 6],
    notes: Entity<TextareaState>,
    secrets: Vec<SecretRow>,
    last_id: usize,
    /// Why it wasn't sent or was refused, with the input to blame when it is one.
    invalid: Option<(Option<Place>, String)>,
}

impl TargetForm {
    fn open(panel: &Entity<Panel>, editing: Option<&Target>, window: &mut Window, cx: &mut App) {
        let form = cx.new(|cx| {
            let placeholders = ["my-site", say("kindHint"), "example.com", "deploy", "22", "https://example.com"];
            let values = editing.map(|d| [Some(d.name.clone()), d.kind.clone(), d.host.clone(), d.user.clone(), d.port.map(|p| p.to_string()), d.url.clone()]).unwrap_or_default().map(Option::unwrap_or_default);
            let mut filled = placeholders.into_iter().zip(values);
            let inputs = std::array::from_fn(|_| {
                let (placeholder, value) = filled.next().expect("a placeholder and a value for each input");
                Self::input(placeholder, value, window, cx)
            });
            let notes = editing.and_then(|d| d.notes.clone()).unwrap_or_default();
            let notes = cx.new(|cx| TextareaState::new(window, cx).rows(2).placeholder(say("notesHint")).default_value(notes));
            cx.subscribe(&notes, |form: &mut Self, _, e: &InputEvent, cx| form.edited(e, cx)).detach();
            let mut form = Self { panel: panel.clone(), editing: editing.map(|d| d.name.clone()), inputs, notes, secrets: Vec::new(), last_id: 0, invalid: None };
            for secret in editing.iter().flat_map(|d| &d.secrets) {
                let (kind, at) = place(&secret.reference).unwrap_or((0, ""));
                form.add_secret(&secret.key, kind, at, window, cx);
            }
            form
        });
        let weak = form.downgrade();
        let enter = move |window: &mut Window, cx: &mut App| {
            let _ = weak.update(cx, |form, cx| form.submit(window, cx));
        };
        show(&form, px(600.), |_, _| true, enter, window, cx);
        let first = form.read(cx).inputs[usize::from(editing.is_some())].clone();
        first.update(cx, |input, cx| input.focus(window, cx));
    }

    fn input(placeholder: &'static str, value: impl Into<SharedString>, window: &mut Window, cx: &mut Context<Self>) -> Entity<InputState> {
        let input = cx.new(|cx| InputState::new(window, cx).placeholder(placeholder).default_value(value));
        cx.subscribe(&input, |form: &mut Self, _, e: &InputEvent, cx| form.edited(e, cx)).detach();
        input
    }

    /// What was said about a field goes once something is typed.
    fn edited(&mut self, e: &InputEvent, cx: &mut Context<Self>) {
        if let InputEvent::Change = e {
            self.invalid = None;
            cx.notify();
        }
    }

    fn add_secret(&mut self, key: &str, kind: usize, at: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.last_id += 1;
        let example = |kind: usize| word(words::secret_placeholder(KINDS[kind]));
        let key = Self::input("SSH_KEY", key.to_owned(), window, cx);
        let at = Self::input(example(kind), at.to_owned(), window, cx);
        let kinds = SearchableVec::new(KINDS.map(|k| word(words::secret_label(k)).to_owned()).to_vec());
        let kind = cx.new(|cx| SelectState::new(kinds, Some(IndexPath::new(kind)), window, cx));
        cx.subscribe_in(&kind, window, {
            let at = at.clone();
            move |form: &mut Self, kind, _: &SelectEvent<_>, window, cx| {
                form.invalid = None;
                let kind = kind.read(cx).selected_index(cx).map_or(0, |i| i.row);
                at.update(cx, |at, cx| at.set_placeholder(example(kind), window, cx));
                cx.notify();
            }
        })
        .detach();
        self.secrets.push(SecretRow { id: self.last_id, key, kind, at });
        cx.notify();
    }

    fn submit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let p = self.panel.read(cx);
        let Some(s) = p.status().filter(|_| !p.acting()) else { return };
        let typed = |input: &Entity<InputState>| input.read(cx).value().trim().to_owned();
        let [name, kind, host, user, port, url] = self.inputs.each_ref().map(typed);
        let values = [name, kind, host, user, port, url, self.notes.read(cx).value().trim().to_owned()];
        let secrets: Vec<SecretTyped> =
            self.secrets.iter().map(|r| SecretTyped { id: r.id, key: typed(&r.key), kind: r.kind.read(cx).selected_index(cx).map_or(0, |i| i.row), at: typed(&r.at) }).collect();
        match check(&s.deploy_rules, &values, &secrets, &self.taken(s)) {
            Err((at, why)) => {
                self.invalid = Some((Some(at), why.to_owned()));
                self.focus(at, window, cx);
            }
            Ok(target) => {
                self.invalid = None;
                // The form stays under the steps, so a Cancel or a refusal loses nothing typed.
                let form = cx.weak_entity();
                let ask = Ask::new(say("save")).confirmed(closing(window)).ended(move |ended, cx| {
                    if let Ended::Refused(why) = ended {
                        let _ = form.update(cx, |form, cx| {
                            form.invalid = Some((None, why));
                            cx.notify();
                        });
                    }
                });
                self.panel.update(cx, |p, cx| p.act(Command::send("deploy-save", json!({ "target": target })), ask, cx));
            }
        }
        cx.notify();
    }

    /// The names a new target can't have: Save would replace that target.
    fn taken(&self, s: &Status) -> Vec<String> {
        if self.editing.is_some() { Vec::new() } else { s.deploy.iter().map(|d| d.name.clone()).collect() }
    }

    fn focus(&self, at: Place, window: &mut Window, cx: &mut Context<Self>) {
        let secret = |id: usize| self.secrets.iter().find(|r| r.id == id);
        let input = match at {
            Place::Field(6) => return self.notes.update(cx, |notes, cx| notes.focus(window, cx)),
            Place::Field(i) => Some(&self.inputs[i]),
            Place::SecretName(id) => secret(id).map(|r| &r.key),
            Place::SecretAt(id) => secret(id).map(|r| &r.at),
        };
        if let Some(input) = input {
            input.update(cx, |input, cx| input.focus(window, cx));
        }
    }

    /// One secret's inputs. A refused one has the focus: its own red edge shows in place of the focus ring.
    fn secret(&self, r: &SecretRow, cx: &Context<Self>) -> impl IntoElement + use<> {
        let (id, danger) = (r.id, cx.theme().danger);
        let refused = |at: Place| self.invalid.as_ref().is_some_and(|(x, _)| *x == Some(at));
        let input = |what: &str, label: &str, state: &Entity<InputState>, at: Place| {
            Input::new(state).id(SharedString::from(format!("secret-{what}-{id}"))).aria_label(say(label)).when(refused(at), |x| x.focus_bordered(false).border_color(danger))
        };
        let remove = Button::new(SharedString::from(format!("secret-remove-{id}"))).ghost().icon(IconName::Close).accessibility_label(say("removeSecret")).on_click(cx.listener(move |form, _, _, cx| {
            form.invalid = None;
            form.secrets.retain(|r| r.id != id);
            cx.notify();
        }));
        div()
            .flex()
            .items_center()
            .gap_2()
            .child(div().w(px(157.)).flex_none().child(input("name", "secretName", &r.key, Place::SecretName(id))))
            .child(div().w(px(144.)).flex_none().child(Select::new(&r.kind).id(SharedString::from(format!("secret-kind-{id}"))).accessibility_label(say("secretWhere"))))
            .child(div().flex_1().min_w_0().child(input("at", "secretAt", &r.at, Place::SecretAt(id))))
            .child(remove)
    }
}

impl Render for TargetForm {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = self.panel.read(cx);
        let (acting, first) = (p.acting(), p.status().is_some_and(|s| s.deploy.is_empty()));
        let (muted, danger) = (cx.theme().muted_foreground, cx.theme().danger);
        let refused = |field: usize| self.invalid.as_ref().is_some_and(|(at, _)| *at == Some(Place::Field(field)));
        let input = |i: usize| {
            let fixed = i == 0 && self.editing.is_some();
            let input = Input::new(&self.inputs[i]).id(SharedString::from(format!("target-field-{}", FIELDS[i]))).aria_label(say(FIELDS[i])).readonly(fixed);
            let input = input.when(fixed, |x| x.text_color(muted)).when(refused(i), |x| x.focus_bordered(false).border_color(danger));
            div().flex_1().min_w_0().child(field(say(FIELDS[i]), None, input, cx))
        };
        let pair = |a: usize, b: usize| div().flex().gap_3().child(input(a)).child(input(b));
        let notes = Textarea::new(&self.notes).aria_label(say("notes")).when(refused(6), |x| x.border_color(danger));
        let head = match &self.editing {
            Some(name) => format!("{} {name}", say("edit")),
            None => say("add").to_owned(),
        };
        let fields = div().flex().flex_col().gap_3p5().child(pair(0, 1)).child(pair(2, 3)).child(pair(4, 5)).child(field(say("notes"), None, notes, cx));
        let add = Button::new("secret-add").outline().small().icon(Icon::new(IconName::Plus)).label(say("addSecret")).on_click(cx.listener(|form, _, window, cx| form.add_secret("", 0, "", window, cx)));
        let secrets = div()
            .flex()
            .flex_col()
            .gap_2p5()
            .child(div().child(div().text_sm().font_weight(FontWeight::MEDIUM).child(say("secrets"))).child(hint(say("secretsNote"), cx).mt_1()))
            .children(self.secrets.iter().map(|r| self.secret(r, cx)))
            .child(div().flex().child(add));
        let body = div()
            .flex()
            .flex_col()
            .gap_5()
            .px_5()
            .pt(px(18.))
            .pb_5()
            .child(
                div()
                    .child(div().id("target-title").role(Role::Heading).aria_label(head.clone()).text_size(px(16.)).font_weight(FontWeight::SEMIBOLD).child(head).test_support())
                    .child(div().mt_1().text_size(px(13.5)).text_color(muted).child(say("formNote"))),
            )
            .child(fields)
            .child(secrets)
            .children(first.then(|| hint(say("pointer"), cx)));
        let error = self.invalid.as_ref().map(|(_, why)| problem("target-error", why.clone(), cx));
        let buttons = vec![
            Button::new("target-cancel").ghost().label(word(words::ui("cancel"))).on_click(|_, window, cx| window.close_dialog(cx)).into_any_element(),
            Button::new("target-save").primary().label(say("save")).disabled(acting).on_click(cx.listener(|form, _, window, cx| form.submit(window, cx))).into_any_element(),
        ];
        frame_with(None, body, error, buttons, window, cx)
    }
}

#[cfg(test)]
mod tests {
    use super::{Place, SecretTyped, check, say};
    use crate::model::Status;

    const STATUS: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/status.json");

    fn typed(id: usize, key: &str, kind: usize, at: &str) -> SecretTyped {
        SecretTyped { id, key: key.into(), kind, at: at.into() }
    }

    /// The order and the messages of the web form's `check`.
    #[test]
    fn the_first_field_the_clis_rules_refuse_is_named() {
        let rules = serde_json::from_str::<Status>(STATUS).unwrap().deploy_rules;
        // Made up, only shaped like one.
        let token = format!("ghp_{}", "a1B2".repeat(6));
        let with = |changes: &[(usize, &str)], secrets: &[SecretTyped]| {
            let mut values = ["site", "", "", "", "", "", ""].map(String::from);
            for (i, v) in changes {
                values[*i] = v.to_string();
            }
            check(&rules, &values, secrets, &["web".into()])
        };
        let refused = |changes: &[(usize, &str)], secrets: &[SecretTyped], at: Place, why: &str| {
            assert_eq!(with(changes, secrets), Err((at, say(why))), "{why}");
            assert!(!say(why).contains(&token));
        };
        for field in 0..7 {
            refused(&[(field, &token)], &[], Place::Field(field), "looksSecret");
        }
        refused(&[(0, "My Site")], &[], Place::Field(0), "badName");
        refused(&[(0, "web")], &[], Place::Field(0), "taken");
        for port in ["0", "65536", "22a", "+22", "-1"] {
            refused(&[(4, port)], &[], Place::Field(4), "badPort");
        }
        refused(&[(5, "https://me:hunter2@example.com")], &[], Place::Field(5), "urlPassword");
        refused(&[], &[typed(7, "1KEY", 0, "TOKEN")], Place::SecretName(7), "badSecretName");
        refused(&[], &[typed(7, &token, 0, "TOKEN")], Place::SecretName(7), "badSecretName");
        refused(&[], &[typed(1, "KEY", 0, "A"), typed(2, "KEY", 1, "B")], Place::SecretName(2), "sameSecretName");
        // A token is also a valid variable name.
        refused(&[], &[typed(3, "KEY", 0, &token)], Place::SecretAt(3), "badSecretAt");
        refused(&[], &[typed(3, "KEY", 3, "relative/path")], Place::SecretAt(3), "badSecretAt");

        let sent = with(&[(4, "0022"), (5, "https://me@example.com")], &[typed(1, "", 0, ""), typed(2, "KEY", 3, "~/.ssh/id")]).unwrap();
        assert_eq!((&sent["port"], &sent["url"]), (&"22".into(), &"https://me@example.com".into()));
        assert_eq!(sent["secrets"], serde_json::json!([{ "key": "KEY", "ref": "file:~/.ssh/id" }]), "a row left empty is dropped");
    }
}
