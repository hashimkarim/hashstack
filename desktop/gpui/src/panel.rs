//! What every page shares: the CLI's last answers, the open page, the unsaved
//! changes, and `act`, the only way this app writes. An action is previewed,
//! asked about with its steps (`confirm.rs`), then run, one at a time.

use gpui_kit::{App, AppContext as _, Context, SharedString};

use crate::actions::Command;
use crate::cli::{Cli, CliError};
use crate::model::{Health, Status, Steps};
use crate::unsaved::Unsaved;
use crate::words;

pub const HOME: &str = "home";

/// How an action that wasn't cancelled ended.
pub enum Ended {
    /// Its preview was refused, with the CLI's message; nothing ran.
    Refused(String),
    /// It ran, with this exit code.
    Ran(i32),
}

/// What `act` asks with. The title and the steps are the preview's own.
pub struct Ask {
    /// The confirm button's label.
    pub ok: SharedString,
    /// Said when the preview has no step.
    pub empty: SharedString,
    pub ended: Box<dyn FnOnce(Ended, &mut App)>,
}

/// A previewed action waiting for a yes.
pub struct Pending {
    pub command: Command,
    pub steps: Steps,
    pub ask: Ask,
}

/// The running (or last) action's output; `code` is None while it runs.
#[derive(Clone)]
pub struct Output {
    pub command: String,
    pub code: Option<i32>,
    pub text: String,
}

pub struct Panel {
    cli: Cli,
    route: SharedString,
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
    /// From a press until its action ends: no second one starts meanwhile.
    acting: bool,
    pending: Option<Pending>,
    output: Option<Output>,
}

impl Panel {
    /// The app's panel: reads the status at once.
    pub fn new(cli: Cli, cx: &mut Context<Self>) -> Self {
        let mut panel = Self {
            cli,
            route: HOME.into(),
            unsaved: Unsaved::default(),
            status: None,
            error: None,
            asked: 0,
            read: 0,
            health: None,
            unchecked: None,
            checking: None,
            acting: false,
            pending: None,
            output: None,
        };
        panel.reload(cx);
        panel
    }

    // ---------------------------------------------------------------- what the pages read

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
        self.output.as_ref()
    }

    /// The open page: a `words::page` key, or `cat-<category>`.
    pub fn route(&self) -> &SharedString {
        &self.route
    }

    // ---------------------------------------------------------------- the open page

    /// Opens a page; a route that isn't one is Home.
    pub fn go(&mut self, route: impl Into<SharedString>, cx: &mut Context<Self>) {
        let route = route.into();
        let category = route.strip_prefix("cat-").is_some_and(|id| self.status.as_ref().is_some_and(|s| s.stack.categories.iter().any(|c| c.id == id)));
        self.route = if category || words::page(&route).is_some() { route } else { HOME.into() };
        self.check(cx);
        cx.notify();
    }

    // ---------------------------------------------------------------- reading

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
                self.check(cx);
            }
            Err(e) => self.error = Some(e.0),
        }
        cx.notify();
    }

    /// `health --json`, after each status read while a page shows it. It may start `claude`, so status never waits for it.
    fn check(&mut self, cx: &mut Context<Self>) {
        if self.route != HOME || self.status.is_none() || self.checking == Some(self.read) {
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
                self.checking = None; // opening Home again asks again
            }
        }
        cx.notify();
    }

    // ---------------------------------------------------------------- writing

    /// Reads the action's steps, then asks; `settle` runs it. A press while another action is under way does nothing.
    pub fn act(&mut self, command: Command, ask: Ask, cx: &mut Context<Self>) {
        if self.acting {
            return;
        }
        self.acting = true;
        cx.notify();
        let cli = self.cli.clone();
        cx.spawn(async move |this, cx| {
            let (command, answer) = cx
                .background_spawn(async move {
                    let answer = cli.preview(&command.args, command.input.as_deref());
                    (command, answer)
                })
                .await;
            let _ = this.update(cx, |p, cx| {
                match answer {
                    Ok(steps) => p.pending = Some(Pending { command, steps, ask }),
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
        let Some(Pending { command, ask, .. }) = self.pending.take() else { return };
        cx.notify();
        if !yes {
            self.acting = false;
            return;
        }
        let args = [command.args.clone(), vec!["--yes".into()]].concat();
        self.output = Some(Output { command: format!("hashstack {}", args.join(" ")), code: None, text: String::new() });
        let cli = self.cli.clone();
        cx.spawn(async move |this, cx| {
            let (command, ran) = cx
                .background_spawn(async move {
                    let ran = cli.run(&args, command.input.as_deref());
                    (command, ran)
                })
                .await;
            let _ = this.update(cx, |p, cx| {
                if let Some(out) = p.output.as_mut() {
                    out.code = Some(ran.code);
                    out.text = ran.output;
                }
                if let (0, Some(id)) = (ran.code, command.removes()) {
                    p.unsaved.forget(id);
                }
                // Before the reread: a button that looks ready has to answer.
                p.acting = false;
                cx.defer(move |cx| (ask.ended)(Ended::Ran(ran.code), cx));
                p.reload(cx);
                cx.notify();
            });
        })
        .detach();
    }

    pub fn close_output(&mut self, cx: &mut Context<Self>) {
        self.output = None;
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
        let cli = Cli { node: Err("no CLI in this test".into()), script: "/nonexistent".into() };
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
