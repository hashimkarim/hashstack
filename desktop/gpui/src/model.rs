//! What the window shows, as plain data: parsed from `hashstack status --json`
//! and grouped the same way the web panel groups it. No UI code here, so all
//! of it is covered by `cargo test`.

use serde_json::Value;

#[derive(Clone, Debug, PartialEq)]
pub struct Agent {
    pub name: String,
    pub found: bool,
    pub rules: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Bundle,
    Connector,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub kind: Kind,
    pub name: String,
    pub title: String,
    pub description: String,
    pub coming_soon: bool,
    pub on: bool,
    /// True when something installs from here; false when every step is manual.
    pub installs_something: bool,
    /// Curated skills and whether each is installed.
    pub skills: Vec<(String, bool)>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct State {
    pub agents: Vec<Agent>,
    pub core_bytes: u64,
    pub overlay_bytes: u64,
    pub skills: Vec<(String, u64)>,
    pub bundles: Vec<Entry>,
    pub connectors: Vec<Entry>,
}

fn s(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_owned()
}

fn entries(v: &Value, kind: Kind) -> Vec<Entry> {
    v.as_array()
        .into_iter()
        .flatten()
        .map(|b| {
            let installs = b["installs"].as_array().cloned().unwrap_or_default();
            Entry {
                kind,
                name: s(&b["name"]),
                title: s(&b["title"]),
                description: s(&b["description"]),
                coming_soon: b["comingSoon"] == true,
                on: b["on"] == true,
                installs_something: installs.iter().any(|e| e["kind"] != "manual"),
                skills: installs
                    .iter()
                    .flat_map(|e| e["skills"].as_array().cloned().unwrap_or_default())
                    .map(|sk| (s(&sk["name"]), sk["present"] == true))
                    .collect(),
            }
        })
        .collect()
}

pub fn parse(json: &str) -> Result<State, String> {
    let v: Value = serde_json::from_str(json).map_err(|e| format!("hashstack status --json returned something unreadable: {e}"))?;
    if !v["bundles"].is_array() {
        return Err("hashstack status --json has no bundles; is this an older hashstack?".into());
    }
    Ok(State {
        agents: v["agents"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|a| Agent { name: s(&a["name"]), found: a["found"] == true, rules: a["rules"].as_str().map(String::from) })
            .collect(),
        core_bytes: v["core"]["bytes"].as_u64().unwrap_or(0),
        overlay_bytes: v["core"]["overlayBytes"].as_u64().unwrap_or(0),
        skills: v["skills"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|sk| (s(&sk["name"]), sk["bytes"].as_u64().unwrap_or(0)))
            .collect(),
        bundles: entries(&v["bundles"], Kind::Bundle),
        connectors: entries(&v["connectors"], Kind::Connector),
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LayerKind {
    Core,
    Overlay,
    Bundle,
    Connector,
    Own,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Layer {
    pub label: String,
    pub kind: LayerKind,
    pub bytes: u64,
    pub skills: Option<usize>,
}

/// Always-on bytes grouped by who put them there, base first: the core, the
/// overlay, then each bundle, connector or "your own skills", largest first.
pub fn layers(state: &State) -> Vec<Layer> {
    let mut groups: Vec<Layer> = Vec::new();
    for (name, bytes) in &state.skills {
        let owner = state
            .bundles
            .iter()
            .chain(&state.connectors)
            .find(|e| e.skills.iter().any(|(sk, _)| sk == name));
        let (label, kind) = match owner {
            Some(e) if e.kind == Kind::Bundle => (e.title.clone(), LayerKind::Bundle),
            Some(e) => (e.title.clone(), LayerKind::Connector),
            None => ("Your own skills".to_owned(), LayerKind::Own),
        };
        match groups.iter_mut().find(|g| g.label == label && g.kind == kind) {
            Some(g) => {
                g.bytes += bytes;
                g.skills = g.skills.map(|n| n + 1);
            }
            None => groups.push(Layer { label, kind, bytes: *bytes, skills: Some(1) }),
        }
    }
    groups.sort_by(|a, b| b.bytes.cmp(&a.bytes));
    let mut out = vec![Layer { label: "Core rules".into(), kind: LayerKind::Core, bytes: state.core_bytes, skills: None }];
    if state.overlay_bytes > 0 {
        out.push(Layer { label: "Your overlay".into(), kind: LayerKind::Overlay, bytes: state.overlay_bytes, skills: None });
    }
    out.extend(groups);
    out
}

/// A rough token count: about four bytes of English per token.
pub fn tokens(bytes: u64) -> u64 {
    (bytes + 2) / 4
}

pub fn thousands(n: u64) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

pub fn agent_label(name: &str) -> &str {
    match name {
        "claude" => "Claude Code",
        "codex" => "Codex",
        "gemini" => "Gemini CLI",
        "cursor" => "Cursor",
        other => other,
    }
}

pub fn rules_label(rules: &str) -> &str {
    match rules {
        "wired" => "rules wired",
        "not wired" => "rules not wired",
        "missing" => "no rules file",
        "project-level" => "project rules only",
        other => other,
    }
}

pub fn rules_ok(rules: &str) -> bool {
    matches!(rules, "wired" | "project-level")
}

/// The button text for an entry, matching the web panel's words.
pub fn verb(e: &Entry) -> &'static str {
    match (e.kind, e.on, e.installs_something) {
        (Kind::Bundle, true, _) => "Turn off",
        (Kind::Connector, true, _) => "Disconnect",
        (Kind::Bundle, false, true) => "Turn on",
        (Kind::Connector, false, true) => "Connect",
        (Kind::Bundle, false, false) => "Mark as on",
        (Kind::Connector, false, false) => "Mark as connected",
    }
}

pub fn state_label(e: &Entry) -> &'static str {
    match (e.coming_soon, e.on, e.kind) {
        (true, _, _) => "Coming soon",
        (false, true, Kind::Bundle) => "On",
        (false, true, Kind::Connector) => "Connected",
        (false, false, _) => "Off",
    }
}

/// The CLI arguments that flip an entry; the same command a person would type.
pub fn command(e: &Entry) -> Vec<String> {
    let sub = match (e.kind, e.on) {
        (Kind::Bundle, false) => "enable",
        (Kind::Bundle, true) => "disable",
        (Kind::Connector, false) => "connect",
        (Kind::Connector, true) => "disconnect",
    };
    vec![sub.into(), e.name.clone(), "--yes".into()]
}

/// What confirming will do, in the same words as the web panel's dialog.
pub fn confirm_text(e: &Entry) -> String {
    if e.on {
        return "This removes it from your hashstack config. Installed skills stay until you remove them; the output will show the command to do that.".into();
    }
    if e.installs_something {
        let n = e.skills.len();
        if n > 0 {
            return format!("Installs {n} skills into ~/.agents/skills, for every agent.");
        }
        return "Runs its install command.".into();
    }
    "Nothing is installed from here. hashstack records it as on; follow the steps in its README yourself.".into()
}
