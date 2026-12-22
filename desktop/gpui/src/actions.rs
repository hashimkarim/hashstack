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
            "folder-add" => {
                let mut args = vec!["folder", "add", text("dir")?, "--profile", text("profile")?];
                args.extend(text("agent").iter().flat_map(|a| ["--agent", a]));
                let with = body.get("with")?.as_array()?.iter().map(Value::as_str).collect::<Option<Vec<_>>>()?.join(",");
                args.extend(["--with", if with.is_empty() { "none" } else { &with }]);
                args.extend((body.get("follow") == Some(&Value::Bool(true))).then_some("--follow"));
                plain(&args)
            }
            "folder-apply" => plain(&["folder", "apply", text("dir")?]),
            "folder-follow" => plain(&["folder", "follow", text("dir")?, if body.get("on") == Some(&Value::Bool(true)) { "on" } else { "off" }]),
            "folder-remove" => plain(&["folder", "remove", text("dir")?]),
            "try" => {
                let what = match text("preset") {
                    Some(preset) => vec![preset],
                    None => body.get("picks")?.as_array()?.iter().map(Value::as_str).collect::<Option<_>>()?,
                };
                plain(&[&["try", text("category")?], what.as_slice(), &["--project", text("project")?]].concat())
            }
            "deploy-save" => Self::deploy_save(body.get("target")?),
            "deploy-remove" => plain(&["deploy", "remove", text("name")?]),
            "skill-update-all" => plain(&["skill", "update", "--all"]),
            "skill-update" => plain(&["skill", "update", body.get("id")?.as_str()?]),
            "hashstack-update" => plain(&["update"]),
            "setup-done" => plain(&["init", "--done"]),
            "plugin-update" => plain(&["plugin", "update", body.get("id")?.as_str()?]),
            "stack-manage" => plain(&["stack", "manage", body.get("id")?.as_str()?]),
            "skill-restore" => plain(&["restore", body.get("backup")?.as_str()?]),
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

    /// Replaces the whole target: every field that isn't empty, then where each secret lives.
    fn deploy_save(target: &Value) -> Option<Self> {
        let text = |of: &Value, key: &str| of.get(key)?.as_str().map(String::from);
        let mut args: Vec<String> = vec!["deploy".into(), "add".into(), text(target, "name")?, "--replace".into()];
        for key in ["kind", "host", "user", "url", "notes", "port"] {
            if let Some(value) = text(target, key).filter(|v| !v.is_empty()) {
                args.extend([format!("--{key}"), value]);
            }
        }
        for secret in target.get("secrets")?.as_array()? {
            args.extend(["--secret".into(), format!("{}={}", text(secret, "key")?, text(secret, "ref")?)]);
        }
        Some(Self { args, input: None })
    }

    /// What running it takes after a yes: `--yes`, unless the command never asks (`yes: false` in src/actions.ts).
    pub fn confirmed_args(&self) -> Vec<String> {
        let words: Vec<&str> = self.args.iter().map(String::as_str).collect();
        let never_asks = matches!(words[..], ["backup"] | ["profile", "save" | "new" | "remove", ..] | ["deploy", "remove", _] | ["init", "--done"]);
        self.args.iter().cloned().chain((!never_asks).then(|| "--yes".into())).collect()
    }

    /// The command line the window shows: a saved target's fields aren't echoed.
    pub fn shown(&self) -> String {
        match saved_target(&self.args) {
            Some(name) => format!("hashstack deploy add {name}"),
            None => format!("hashstack {}", self.confirmed_args().join(" ")),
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

/// The deploy target these arguments save, if that is what they do: its fields are never shown.
pub fn saved_target(args: &[String]) -> Option<&str> {
    match args {
        [deploy, add, name, ..] if deploy == "deploy" && add == "add" => Some(name),
        _ => None,
    }
}
