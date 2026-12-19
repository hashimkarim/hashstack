//! What an action runs: the command line src/actions.ts gives the same
//! action, for the ones this app sends. `Panel::act` adds `--dry-run --json`
//! or `--yes`. `tests/cli.rs` checks each against src/actions.ts.

use serde_json::{Map, Value};

use crate::model::{Changes, Intent};

#[derive(Clone, Debug, PartialEq)]
pub struct Command {
    pub args: Vec<String>,
    /// What the command and its dry run both read on stdin.
    pub input: Option<String>,
}

impl Command {
    /// The command of an action the CLI's JSON names (`Fix`), or None for one this app doesn't run.
    pub fn of(action: &str, body: &Map<String, Value>) -> Option<Self> {
        let plain = |args: &[&str]| Some(Self { args: args.iter().map(|a| a.to_string()).collect(), input: None });
        let text = |key: &str| body.get(key).and_then(Value::as_str);
        match action {
            "stack-apply" => plain(&["stack", "apply"]),
            "rules-refresh" => plain(&["rules", "refresh"]),
            "rules-setup" => plain(&["rules", "setup", "--backup"]),
            "rules-profiles" => plain(&["profile", "split"]),
            "agent-install" => plain(&["agents", "install", body.get("name")?.as_str()?]),
            "backup" => plain(&["backup"]),
            "backup-restore" => plain(&["restore", text("backup")?]),
            "profile-use" => plain(&["profile", "use", text("name")?]),
            "profile-save" => plain(&["profile", "save", text("name")?]),
            "profile-new" => plain(&["profile", "new", text("name")?]),
            "profile-remove" => plain(&["profile", "remove", text("name")?]),
            "projects-add" => plain(&["projects", "add", text("dir")?]),
            "projects-remove" => plain(&["projects", "remove", text("dir")?]),
            "try" => {
                let what = match text("preset") {
                    Some(preset) => vec![preset],
                    None => body.get("picks")?.as_array()?.iter().map(Value::as_str).collect::<Option<_>>()?,
                };
                plain(&[&["try", text("category")?], what.as_slice(), &["--project", text("project")?]].concat())
            }
            "skill-update-all" => plain(&["skill", "update", "--all"]),
            "skill-update" => plain(&["skill", "update", body.get("id")?.as_str()?]),
            "stack-manage" => plain(&["stack", "manage", body.get("id")?.as_str()?]),
            "skill-remove" => plain(&["remove", body.get("id")?.as_str()?]),
            "changes-apply" => serde_json::from_value(body.get("intents")?.clone()).ok().map(Self::changes),
            _ => None,
        }
    }

    /// The command of an action a page sends itself; `body` is the one the web panel sends.
    pub fn send(action: &str, body: Value) -> Self {
        body.as_object().and_then(|b| Self::of(action, b)).unwrap_or_else(|| panic!("no command for {action}"))
    }

    /// One batch of intents, applied under one lock.
    pub fn changes(intents: Vec<Intent>) -> Self {
        Self {
            args: ["stack", "apply", "--changes", "-"].map(String::from).to_vec(),
            input: Some(serde_json::to_string(&Changes::new(intents)).expect("intents serialize")),
        }
    }

    /// The skill it removes, if that is what it does.
    pub fn removes(&self) -> Option<&str> {
        match self.args.as_slice() {
            [cmd, id] if cmd == "remove" => Some(id),
            _ => None,
        }
    }
}
