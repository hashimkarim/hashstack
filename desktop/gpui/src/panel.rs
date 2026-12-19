//! What every page shares: the CLI's last answers, the open page and what is
//! open over it, the unsaved changes, and `act`, the only way this app writes. An action is previewed,
//! asked about with its steps (`confirm.rs`), then run, one at a time.

use std::collections::{BTreeMap, VecDeque};

use futures::{StreamExt as _, channel::mpsc};
use gpui_kit::{App, AppContext as _, Context, Entity, SharedString, WeakEntity};
use serde::de::DeserializeOwned;

use crate::actions::Command;
use crate::cli::{Cli, CliError};
use crate::model::{Health, Intent, SourceListing, Status, Steps};
use crate::unsaved::Unsaved;
use crate::words;

pub const HOME: &str = "home";

/// How an action that wasn't cancelled ended.
#[derive(Clone)]
pub enum Ended {
    /// Its preview was refused, with the CLI's message; nothing ran.
    Refused(String),
    /// It ran, with this exit code.
    Ran(i32),
}

type Then<T> = Box<dyn FnOnce(T, &mut App)>;

/// What `act` asks with. The title and the steps are the preview's own.
pub struct Ask {
    /// The confirm button's label.
    pub ok: SharedString,
    /// Said under the title, above what the CLI leaves alone and the steps.
    pub body: Option<SharedString>,
    /// Said when the preview has no step.
    pub empty: SharedString,
    confirmed: Then<()>,
    ended: Then<Ended>,
}

impl Ask {
    pub fn new(ok: impl Into<SharedString>) -> Self {
        Self { ok: ok.into(), body: None, empty: SharedString::default(), confirmed: Box::new(|_, _| {}), ended: Box::new(|_, _| {}) }
    }

    pub fn body(mut self, say: impl Into<SharedString>) -> Self {
        self.body = Some(say.into());
        self
    }

    pub fn empty(mut self, say: impl Into<SharedString>) -> Self {
        self.empty = say.into();
        self
    }

    /// After a yes, before anything runs: what is open closes, so the output shows.
    pub fn confirmed(mut self, then: impl FnOnce(&mut App) + 'static) -> Self {
        self.confirmed = Box::new(|_, cx| then(cx));
        self
    }

    /// Keeps why its steps couldn't be read where `at` finds it in the view that asked, for the page to show.
    pub fn refused_in<V: 'static>(self, view: WeakEntity<V>, at: fn(&mut V) -> &mut Option<String>) -> Self {
        self.ended(move |ended, cx| {
            if let Ended::Refused(why) = ended {
                let _ = view.update(cx, |v, cx| {
                    *at(v) = Some(why);
                    cx.notify();
                });
            }
        })
    }

    /// Once it ended, unless it was cancelled; after what was asked for before. The view that asked may be gone by then.
    pub fn ended(mut self, then: impl FnOnce(Ended, &mut App) + 'static) -> Self {
        let before = self.ended;
        self.ended = Box::new(move |ended, cx| {
            before(ended.clone(), cx);
            then(ended, cx);
        });
        self
    }
}

/// Previewed actions waiting for one yes; mostly there is one.
pub struct Pending {
    pub commands: Vec<Command>,
    /// Every step of all of them, in run order.
    pub steps: Steps,
    pub ask: Ask,
}

/// Several previews as one: the first one's title, and what each says in run order.
fn together(previews: Vec<Steps>) -> Option<Steps> {
    previews.into_iter().reduce(|mut all, next| {
        all.steps.extend(next.steps);
        all.warnings.extend(next.warnings);
        all.notices.extend(next.notices);
        all.excluded.extend(next.excluded);
        all.kept.extend(next.kept);
        all.nothing_to_do &= next.nothing_to_do;
        all
    })
}

/// The running (or last) action's output so far; `code` is None while it runs.
#[derive(Clone)]
pub struct Output {
    pub command: String,
    pub code: Option<i32>,
    pub text: String,
    /// Closed by its button; what runs still runs.
    hidden: bool,
}

/// What is known of a source's listing at its pin.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Listing<'a> {
    /// Not asked for yet, or on its way.
    Waiting,
    Failed,
    Read(&'a SourceListing),
}

/// A view's own read of a `--json` command. An answer that a newer question
/// overtook is dropped; after a failure the last value stays beside the error.
pub struct Read<T> {
    pub value: Option<T>,
    pub error: Option<String>,
    /// How many times it was asked, and which of them answered last.
    asked: u64,
    answered: u64,
    /// The status read it was asked after.
    after: Option<u64>,
}

impl<T> Default for Read<T> {
    fn default() -> Self {
        Self { value: None, error: None, asked: 0, answered: 0, after: None }
    }
}

impl<T: DeserializeOwned + Send + 'static> Read<T> {
    /// Whether the status was read again since it was asked (an action ran).
    pub fn due(&self, panel: &Panel) -> bool {
        self.after != Some(panel.read)
    }

    /// Whether the newest ask is still unanswered: until then `value` is an earlier answer.
    pub fn waiting(&self) -> bool {
        self.answered != self.asked
    }

    /// Runs `hashstack <args> --json` for the `Read` that `at` finds in the view.
    pub fn ask<V: 'static>(view: &mut V, at: fn(&mut V) -> &mut Self, panel: &Entity<Panel>, args: &[&str], cx: &mut Context<V>) {
        let (cli, after) = (panel.read(cx).cli.clone(), panel.read(cx).read);
        let read = at(view);
        read.asked += 1;
        read.after = Some(after);
        let asked = read.asked;
        let args: Vec<String> = args.iter().copied().chain(["--json"]).map(String::from).collect();
        cx.spawn(async move |this, cx| {
            let answer = cx.background_spawn(async move { cli.json::<T>(&args, None) }).await;
            let _ = this.update(cx, |view, cx| {
                let read = at(view);
                if read.asked != asked {
                    return;
                }
                read.answered = asked;
                match answer {
                    Ok(value) => (read.value, read.error) = (Some(value), None),
                    Err(e) => read.error = Some(e.0),
                }
                cx.notify();
            });
        })
        .detach();
    }
}

/// What one row of a list reads for itself, and whether it shows it: a view of its own, so each row has its own `Read`.
pub struct RowRead<T> {
    pub read: Read<T>,
    pub open: bool,
}

impl<T: DeserializeOwned + Send + 'static> RowRead<T> {
    /// A row's read that the page `cx` is for shows.
    pub fn new<V: 'static>(cx: &mut Context<V>) -> Entity<Self> {
        let row = cx.new(|_| Self { read: Read::default(), open: false });
        cx.observe(&row, |_, _, cx| cx.notify()).detach();
        row
    }

    /// Runs `hashstack <args> --json`, unless its answer is still about the last status.
    pub fn ask(row: &Entity<Self>, panel: &Entity<Panel>, args: &[&str], cx: &mut App) {
        if row.read(cx).read.due(panel.read(cx)) {
            row.update(cx, |row, cx| Read::ask(row, |row| &mut row.read, panel, args, cx));
        }
    }
}

pub struct Panel {
    cli: Cli,
    route: SharedString,
    /// Whether a page was opened, by a press or as the first run's Setup: the first run opens it once.
    landed: bool,
    /// The step Setup is on, kept while you look at another page.
    pub setup_step: usize,
    /// The skill whose details are open over the page: a row id or a ref.
    skill: Option<SharedString>,
    /// Whether the Unsaved-changes drawer is open.
    drawer: bool,
    /// Whether the search palette is open.
    palette: bool,
    pub unsaved: Unsaved,
    status: Option<Status>,
    error: Option<String>,
    /// How many status reads were asked for, and which one `status` is from.
    asked: u64,
    read: u64,
    /// The last health answer and the read it was asked after.
    health: Option<(u64, Health)>,
    /// Why the check after a read failed.
    unchecked: Option<(u64, String)>,
    /// The read a health check is under way (or done) for.
    checking: Option<u64>,
    /// What each source asked for offers, None when it couldn't be read: each is asked once while the window is open.
    listings: BTreeMap<String, Option<SourceListing>>,
    /// The source being read, and the status read that follows it once it answered.
    listing: Option<(String, Option<u64>)>,
    /// From a press until its action ends: no second one starts meanwhile.
    acting: bool,
    pending: Option<Pending>,
    output: Option<Output>,
    /// Whether the window was asked to close while an action runs.
    closing: bool,
}

impl Panel {
    /// The app's panel: reads the status at once.
    pub fn new(cli: Cli, cx: &mut Context<Self>) -> Self {
        let mut panel = Self {
            cli,
            route: HOME.into(),
            landed: false,
            setup_step: 0,
            skill: None,
            drawer: false,
            palette: false,
            unsaved: Unsaved::default(),
            status: None,
            error: None,
            asked: 0,
            read: 0,
            health: None,
            unchecked: None,
            checking: None,
            listings: BTreeMap::new(),
            listing: None,
            acting: false,
            pending: None,
            output: None,
            closing: false,
        };
        panel.reload(cx);
        panel
    }

    // ---------------------------------------------------------------- what the pages read

    /// For a view's own reads and previews; `act` is the only way to write.
    pub fn cli(&self) -> &Cli {
        &self.cli
    }

    pub fn status(&self) -> Option<&Status> {
        self.status.as_ref()
    }

    /// Why the last status read failed; the status before it stays.
    pub fn error(&self) -> Option<&str> {
        self.error.as_deref()
    }

    /// The last health answer; while `checking` a newer one is on its way.
    pub fn health(&self) -> Option<&Health> {
        self.health.as_ref().map(|(_, h)| h)
    }

    pub fn health_error(&self) -> Option<&str> {
        self.unchecked.as_ref().filter(|(after, _)| *after == self.read).map(|(_, e)| e.as_str())
    }

    pub fn checking(&self) -> bool {
        self.health_error().is_none() && self.health.as_ref().is_none_or(|(after, _)| *after != self.read)
    }

    /// Whether an action is being read, asked about or run.
    pub fn acting(&self) -> bool {
        self.acting
    }

    pub fn pending(&self) -> Option<&Pending> {
        self.pending.as_ref()
    }

    pub fn output(&self) -> Option<&Output> {
        self.output.as_ref().filter(|o| !o.hidden)
    }

    /// Whether an action is running, its output shown or not.
    pub fn running(&self) -> bool {
        self.output.as_ref().is_some_and(|o| o.code.is_none())
    }

    /// Whether the window waits for the running action to close.
    pub fn closing(&self) -> bool {
        self.closing
    }

    /// Whether the window may close now. Closing ends the CLI, so a running action finishes first.
    pub fn may_close(&mut self, cx: &mut Context<Self>) -> bool {
        self.closing = self.running();
        if let Some(out) = self.output.as_mut().filter(|o| o.code.is_none()) {
            out.hidden = false; // it says why the window is still there
        }
        cx.notify();
        !self.closing
    }

    /// The open page: a `words::page` key, or `cat-<category>`.
    pub fn route(&self) -> &SharedString {
        &self.route
    }

    /// The skill whose details are open over the page.
    pub fn skill(&self) -> Option<&SharedString> {
        self.skill.as_ref()
    }

    pub fn drawer(&self) -> bool {
        self.drawer
    }

    pub fn palette(&self) -> bool {
        self.palette
    }

    /// What `sources <id> --all --json` said, if `list_sources` asked for it.
    pub fn listing(&self, source: &str) -> Listing<'_> {
        match self.listings.get(source) {
            _ if self.listing.as_ref().is_some_and(|(id, _)| id == source) => Listing::Waiting,
            None => Listing::Waiting,
            Some(None) => Listing::Failed,
            Some(Some(listing)) => Listing::Read(listing),
        }
    }

    /// Whether a source is being read, and the status after it.
    pub fn listing_now(&self) -> bool {
        self.listing.is_some()
    }

    // ---------------------------------------------------------------- the open page

    /// Opens a page; a route that isn't one is Home. `<page>/<id or ref>` opens that skill's details over the page.
    pub fn go(&mut self, route: impl Into<SharedString>, cx: &mut Context<Self>) {
        let route = route.into();
        let (route, skill) = match route.split_once('/') {
            Some((page, skill)) => (SharedString::from(page.to_owned()), Some(SharedString::from(skill.to_owned()))),
            None => (route, None),
        };
        self.skill = skill;
        self.landed = true;
        let category = route.strip_prefix("cat-").is_some_and(|id| self.status.as_ref().is_some_and(|s| s.stack.categories.iter().any(|c| c.id == id)));
        self.route = if category || words::page(&route).is_some() { route } else { HOME.into() };
        self.check(cx);
        cx.notify();
    }

    /// Opens a skill's details over the page, by its row id or ref.
    pub fn open_details(&mut self, skill: impl Into<SharedString>, cx: &mut Context<Self>) {
        self.skill = Some(skill.into());
        cx.notify();
    }

    pub fn close_details(&mut self, cx: &mut Context<Self>) {
        self.skill = None;
        cx.notify();
    }

    /// Opens or closes the Unsaved-changes drawer; with nothing unsaved it stays closed.
    pub fn set_drawer(&mut self, open: bool, cx: &mut Context<Self>) {
        self.drawer = open && !self.unsaved.intents().is_empty();
        cx.notify();
    }

    /// Opens or closes the search palette; there is nothing to find before the status is read.
    pub fn set_palette(&mut self, open: bool, cx: &mut Context<Self>) {
        self.palette = open && self.status.is_some();
        cx.notify();
    }

    // ---------------------------------------------------------------- the unsaved changes

    /// A press that changes the unsaved changes: `to` gives the list after it
    /// (src/unsaved.rs). Ignored while an action is under way, which may be
    /// sending the very change it would take back.
    pub fn edit(&mut self, to: impl FnOnce(&Status, &[Intent]) -> Vec<Intent>, cx: &mut Context<Self>) {
        let Some(status) = self.status.as_ref().filter(|_| !self.acting) else { return };
        self.unsaved.set(to(status, self.unsaved.intents()));
        self.drawer &= !self.unsaved.intents().is_empty();
        cx.notify();
    }

    /// Applies every unsaved change after one confirm, as one `changes-apply`; what was sent leaves the store once all of it worked.
    pub fn apply_unsaved(&mut self, ask: Ask, cx: &mut Context<Self>) {
        self.apply_unsaved_then(vec![], ask, cx);
    }

    /// The same, with `then` run after it behind the same confirm.
    pub fn apply_unsaved_then(&mut self, then: Vec<Command>, ask: Ask, cx: &mut Context<Self>) {
        let sent = self.unsaved.intents().to_vec();
        let commands = std::iter::once(Command::changes(sent.clone())).chain(then).collect();
        let (panel, asker) = (cx.weak_entity(), ask.ended);
        let ended = move |ended: Ended, cx: &mut App| {
            if let Ended::Ran(0) = ended {
                let _ = panel.update(cx, |p, cx| {
                    p.unsaved.drop_sent(&sent);
                    cx.notify();
                });
            }
            asker(ended, cx);
        };
        self.act_all(commands, Ask { ended: Box::new(ended), ..ask }, cx);
    }

    // ---------------------------------------------------------------- reading

    /// Reads what each source offers (`sources <id> --all --json`), one at a
    /// time, each once while the window is open. One that wasn't cached is now:
    /// the status is read again after it, so its descriptions fill in. A page
    /// calls this with what it shows each time the panel changes.
    pub fn list_sources(&mut self, sources: &[String], cx: &mut Context<Self>) {
        if self.listing.is_some() {
            return;
        }
        let Some(id) = sources.iter().find(|id| !self.listings.contains_key(*id)).cloned() else { return };
        self.listing = Some((id.clone(), None));
        let cli = self.cli.clone();
        cx.notify();
        cx.spawn(async move |this, cx| {
            let args = ["sources", &id, "--all", "--json"].map(String::from);
            let answer = cx.background_spawn(async move { cli.json::<SourceListing>(&args, None) }).await;
            let _ = this.update(cx, |p, cx| {
                let listing = answer.ok().filter(|l| l.state != "failed");
                let reread = listing.is_some() && p.uncached(&id);
                p.listings.insert(id.clone(), listing);
                p.listing = None;
                if reread {
                    p.reload(cx);
                    p.listing = Some((id, Some(p.asked)));
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// Asks again for a source that couldn't be read.
    pub fn retry_listing(&mut self, source: &str, cx: &mut Context<Self>) {
        if self.listings.get(source) == Some(&None) {
            self.listings.remove(source);
            cx.notify();
        }
    }

    /// Whether the status still says a source's listing isn't cached.
    fn uncached(&self, source: &str) -> bool {
        let Some(s) = &self.status else { return false };
        s.stack.categories.iter().flat_map(|c| &c.sources).chain(s.connectors.iter().map(|app| &app.source)).any(|s| s.id() == source && s.uncached())
    }

    pub fn reload(&mut self, cx: &mut Context<Self>) {
        self.asked += 1;
        let read = self.asked;
        let cli = self.cli.clone();
        cx.spawn(async move |this, cx| {
            let answer = cx.background_spawn(async move { cli.status() }).await;
            let _ = this.update(cx, |p, cx| p.status_answered(read, answer, cx));
        })
        .detach();
    }

    /// A read asked before a later one may answer after it, with what was true then: it is dropped.
    fn status_answered(&mut self, read: u64, answer: Result<Status, CliError>, cx: &mut Context<Self>) {
        if read != self.asked {
            return;
        }
        match answer {
            Ok(status) => {
                self.status = Some(status);
                self.read = read;
                self.error = None;
                // The first run opens Setup. Only once: `setup.done` turns true at setup's first write, and must not close it.
                if !std::mem::replace(&mut self.landed, true) && self.status.as_ref().is_some_and(|s| !s.setup.done) {
                    self.route = "setup".into();
                }
                self.check(cx);
            }
            Err(e) => self.error = Some(e.0),
        }
        if self.listing.as_ref().is_some_and(|(_, after)| after.is_some_and(|after| after <= read)) {
            self.listing = None;
        }
        cx.notify();
    }

    /// Whether the open page shows something of `health --json`.
    fn shows_health(&self) -> bool {
        self.route.starts_with("cat-") || [HOME, "plugins", "connectors", "setup", "health"].contains(&self.route.as_ref())
    }

    /// `health --json`, after each status read while a page shows it. It may start `claude`, so status never waits for it.
    fn check(&mut self, cx: &mut Context<Self>) {
        if !self.shows_health() || self.status.is_none() || self.checking == Some(self.read) {
            return;
        }
        self.checking = Some(self.read);
        self.unchecked = None;
        let after = self.read;
        let cli = self.cli.clone();
        cx.spawn(async move |this, cx| {
            let answer = cx.background_spawn(async move { cli.health() }).await;
            let _ = this.update(cx, |p, cx| p.health_answered(after, answer, cx));
        })
        .detach();
    }

    /// An answer about an older read is dropped: one about the newer read is on its way.
    fn health_answered(&mut self, after: u64, answer: Result<Health, CliError>, cx: &mut Context<Self>) {
        if after != self.read {
            return;
        }
        match answer {
            Ok(health) => self.health = Some((after, health)),
            Err(e) => {
                self.unchecked = Some((after, e.0));
                self.checking = None; // opening the page again asks again
            }
        }
        cx.notify();
    }

    // ---------------------------------------------------------------- writing

    /// Reads the action's steps, then asks; `settle` runs it. A press while another action is under way does nothing.
    pub fn act(&mut self, command: Command, ask: Ask, cx: &mut Context<Self>) {
        self.act_all(vec![command], ask, cx);
    }

    /// `act` for several actions: each is previewed, they are asked about once with every step listed, then run in order, stopping at the first that fails.
    pub fn act_all(&mut self, commands: Vec<Command>, ask: Ask, cx: &mut Context<Self>) {
        if self.acting || commands.is_empty() {
            return;
        }
        self.acting = true;
        cx.notify();
        let cli = self.cli.clone();
        cx.spawn(async move |this, cx| {
            let (commands, answer) = cx
                .background_spawn(async move {
                    let answer: Result<Vec<Steps>, CliError> = commands.iter().map(|c| cli.preview(&c.args, c.input.as_deref())).collect();
                    (commands, answer)
                })
                .await;
            let _ = this.update(cx, |p, cx| {
                match answer {
                    Ok(previews) => p.pending = together(previews).map(|steps| Pending { commands, steps, ask }),
                    Err(e) => {
                        p.acting = false;
                        cx.defer(move |cx| (ask.ended)(Ended::Refused(e.0), cx));
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// Answers the pending confirm: a yes runs what its steps showed.
    pub fn settle(&mut self, yes: bool, cx: &mut Context<Self>) {
        let Some(Pending { commands, ask, .. }) = self.pending.take() else { return };
        cx.notify();
        if !yes {
            self.acting = false;
            return;
        }
        let Ask { confirmed, ended, .. } = ask;
        cx.defer(move |cx| confirmed((), cx));
        self.run(commands.into(), ended, cx);
    }

    /// Runs the first of `commands`, then the rest once it worked.
    fn run(&mut self, mut commands: VecDeque<Command>, ended: Then<Ended>, cx: &mut Context<Self>) {
        let Some(command) = commands.pop_front() else { return };
        let args = command.confirmed_args();
        self.output = Some(Output { command: command.shown(), code: None, text: String::new(), hidden: false });
        let cli = self.cli.clone();
        cx.spawn(async move |this, cx| {
            let (said, mut heard) = mpsc::unbounded();
            let running = cx.background_spawn(async move {
                let ran = cli.run(&args, command.input.as_deref(), |text| {
                    let _ = said.unbounded_send(text.to_owned());
                });
                (command, ran)
            });
            while let Some(text) = heard.next().await {
                let _ = this.update(cx, |p, cx| {
                    if let Some(out) = p.output.as_mut() {
                        out.text.push_str(&text);
                    }
                    cx.notify();
                });
            }
            let (command, ran) = running.await;
            let _ = this.update(cx, |p, cx| {
                if let Some(out) = p.output.as_mut() {
                    out.code = Some(ran.code);
                    out.text = ran.output;
                }
                if let (0, Some(id)) = (ran.code, command.removes()) {
                    p.unsaved.forget(id);
                }
                cx.notify();
                if ran.code == 0 && !commands.is_empty() {
                    return p.run(commands, ended, cx);
                }
                if ran.code != 0 {
                    p.closing = false; // the window stays, to say what went wrong
                }
                // Before the reread: a button that looks ready has to answer.
                p.acting = false;
                cx.defer(move |cx| ended(Ended::Ran(ran.code), cx));
                p.reload(cx);
            });
        })
        .detach();
    }

    pub fn close_output(&mut self, cx: &mut Context<Self>) {
        if let Some(out) = self.output.as_mut() {
            out.hidden = true;
        }
        cx.notify();
    }
}

#[cfg(test)]
mod tests {
    use gpui_kit::TestAppContext;

    use super::*;

    const STATUS: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/status.json");
    const HEALTH: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/health.json");

    /// Answers arrive by hand: the CLI itself never runs.
    #[gpui_kit::test]
    fn a_late_answer_never_replaces_a_newer_one(cx: &mut TestAppContext) {
        let cli = Cli::at("/nonexistent");
        let panel = cx.new(|cx| Panel::new(cli, cx));
        let status = |home: &str| Ok(Status { home: home.into(), ..serde_json::from_str(STATUS).unwrap() });
        let health = |at: &str| Ok(Health { checked_at: at.into(), ..serde_json::from_str(HEALTH).unwrap() });
        panel.update(cx, |p, cx| {
            p.reload(cx);
            p.status_answered(2, status("newer"), cx);
            p.status_answered(1, status("older"), cx);
            assert_eq!(p.status().unwrap().home, "newer");
            p.status_answered(1, Err(CliError("older".into())), cx);
            assert_eq!(p.error(), None, "a late failure is dropped too");

            p.health_answered(2, health("for 2"), cx);
            assert!(!p.checking());
            p.reload(cx);
            p.status_answered(3, status("newest"), cx);
            assert!(p.checking() && p.health().unwrap().checked_at == "for 2", "the last answer stays while a newer one is asked for");
            p.health_answered(3, health("for 3"), cx);
            p.health_answered(2, health("late, for 2"), cx);
            assert_eq!(p.health().unwrap().checked_at, "for 3");
            p.health_answered(2, Err(CliError("late".into())), cx);
            assert_eq!(p.health_error(), None);
        });
    }
}
