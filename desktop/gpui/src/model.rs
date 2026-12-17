//! What the window shows, as plain data: parsed from `hashstack status --json`,
//! which already names each category's mode and groups the token bill. No UI
//! code here, so all of it is covered by `cargo test`.

use serde_json::Value;

#[derive(Clone, Debug, PartialEq)]
pub struct Agent {
    pub name: String,
    pub found: bool,
    pub rules: Option<String>,
    /// The rules need nothing (the CLI's `rulesOk`): wired, or read per project.
    pub rules_ok: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Category,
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
    /// A category's current choice as the CLI names it (`modeTitle`): a preset's title, "Custom" or "Off".
    pub mode: String,
    /// A category's recommended preset (id, title): what its switch turns on.
    pub recommended: Option<(String, String)>,
    /// True when something installs from here; false when every step is manual.
    pub installs_something: bool,
    /// Selected skills by installed folder, and whether each is installed.
    pub skills: Vec<(String, bool)>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct State {
    pub agents: Vec<Agent>,
    pub core_bytes: u64,
    pub overlay_bytes: u64,
    pub skills: Vec<(String, u64)>,
    pub categories: Vec<Entry>,
    pub connectors: Vec<Entry>,
    pub layers: Vec<Layer>,
}

fn s(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_owned()
}

fn list(v: &Value) -> impl Iterator<Item = &Value> {
    v.as_array().into_iter().flatten()
}

/// Skills of a source that `wanted` keeps, as (folder, installed).
fn skills_of(source: &Value, wanted: impl Fn(&Value) -> bool) -> Vec<(String, bool)> {
    list(&source["skills"]).filter(|sk| wanted(sk)).map(|sk| (s(&sk["dir"]), sk["state"] == "installed")).collect()
}

fn categories(v: &Value) -> Vec<Entry> {
    list(v)
        .map(|c| {
            let picks: Vec<&str> = list(&c["picks"]).filter_map(Value::as_str).collect();
            let presets: Vec<&Value> = list(&c["presets"]).collect();
            Entry {
                kind: Kind::Category,
                name: s(&c["id"]),
                title: s(&c["title"]),
                description: s(&c["description"]),
                coming_soon: c["comingSoon"] == true,
                on: c["mode"] != "off",
                mode: s(&c["modeTitle"]),
                recommended: presets.iter().find(|p| p["recommended"] == true).map(|p| (s(&p["id"]), s(&p["title"]))),
                installs_something: true,
                skills: list(&c["sources"]).flat_map(|src| skills_of(src, |sk| picks.contains(&sk["ref"].as_str().unwrap_or_default()))).collect(),
            }
        })
        .collect()
}

fn connectors(v: &Value) -> Vec<Entry> {
    list(v)
        .map(|c| {
            let on = c["on"] == true;
            Entry {
                kind: Kind::Connector,
                name: s(&c["name"]),
                title: s(&c["title"]),
                description: s(&c["description"]),
                coming_soon: false,
                on,
                mode: if on { "Connected" } else { "Off" }.to_owned(),
                recommended: None,
                installs_something: c["source"]["kind"] != "manual",
                skills: skills_of(&c["source"], |_| true),
            }
        })
        .collect()
}

fn layer(l: &Value) -> Layer {
    let kind = match l["kind"].as_str() {
        Some("core") => LayerKind::Core,
        Some("overlay") => LayerKind::Overlay,
        Some("category") => LayerKind::Category,
        Some("connector") => LayerKind::Connector,
        _ => LayerKind::Own,
    };
    Layer {
        label: s(&l["label"]),
        kind,
        bytes: l["bytes"].as_u64().unwrap_or(0),
        tokens: l["tokens"].as_u64().unwrap_or(0),
        skills: l["skills"].as_u64().map(|n| n as usize),
    }
}

pub fn parse(json: &str) -> Result<State, String> {
    let v: Value = serde_json::from_str(json).map_err(|e| format!("hashstack status --json returned something unreadable: {e}"))?;
    if !v["stack"]["categories"].is_array() {
        return Err("hashstack status --json has no stack categories; is this an older hashstack?".into());
    }
    Ok(State {
        agents: list(&v["agents"])
            .map(|a| Agent { name: s(&a["name"]), found: a["found"] == true, rules: a["rules"].as_str().map(String::from), rules_ok: a["rulesOk"] == true })
            .collect(),
        core_bytes: v["core"]["bytes"].as_u64().unwrap_or(0),
        overlay_bytes: v["core"]["overlayBytes"].as_u64().unwrap_or(0),
        skills: list(&v["skills"]).map(|sk| (s(&sk["name"]), sk["bytes"].as_u64().unwrap_or(0))).collect(),
        categories: categories(&v["stack"]["categories"]),
        connectors: connectors(&v["connectors"]),
        layers: list(&v["layers"]).map(layer).collect(),
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LayerKind {
    Core,
    Overlay,
    Category,
    Connector,
    Own,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Layer {
    pub label: String,
    pub kind: LayerKind,
    pub bytes: u64,
    /// The CLI's token count for these bytes; the ruler's total is their sum.
    pub tokens: u64,
    pub skills: Option<usize>,
}

/// Always-on bytes grouped by who put them there, base first: the core, the
/// overlay, then each category, connector or "your own skills", largest first.
/// The CLI groups them (`status --json` `layers`); this only hands them out.
pub fn layers(state: &State) -> Vec<Layer> {
    state.layers.clone()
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

/// The button text for an entry, matching the web panel's words; None when there is nothing to switch.
pub fn verb(e: &Entry) -> Option<&'static str> {
    match (e.kind, e.on, e.installs_something) {
        (Kind::Category, _, _) if e.coming_soon || e.recommended.is_none() => None,
        (Kind::Category, true, _) => Some("Turn off"),
        (Kind::Category, false, _) => Some("Turn on"),
        (Kind::Connector, true, _) => Some("Disconnect"),
        (Kind::Connector, false, true) => Some("Connect"),
        (Kind::Connector, false, false) => Some("Mark as connected"),
    }
}

pub fn state_label(e: &Entry) -> String {
    if e.coming_soon { "Coming soon".into() } else { e.mode.clone() }
}

/// The CLI arguments the switch runs; the same command a person would type.
/// A category switches between its recommended preset and Off.
pub fn command(e: &Entry) -> Vec<String> {
    match (e.kind, e.on) {
        (Kind::Category, true) => vec!["stack".into(), "set".into(), e.name.clone(), "off".into(), "--yes".into()],
        (Kind::Category, false) => {
            let preset = e.recommended.as_ref().map(|(id, _)| id.clone()).unwrap_or_default();
            vec!["stack".into(), "set".into(), e.name.clone(), preset, "--yes".into()]
        }
        (Kind::Connector, false) => vec!["connect".into(), e.name.clone(), "--yes".into()],
        (Kind::Connector, true) => vec!["disconnect".into(), e.name.clone(), "--yes".into()],
    }
}

/// What confirming will do, in the same words as the web panel's dialog.
pub fn confirm_text(e: &Entry) -> String {
    match (e.kind, e.on, e.installs_something) {
        (_, true, true) => "Its skills are parked: moved where no agent reads them, so turning it on again is instant and works offline.".into(),
        (_, true, false) => "This removes it from your hashstack config. Undo its steps the way you did them.".into(),
        (Kind::Category, false, _) => format!(
            "Installs the recommended preset, {}, into ~/.agents/skills, for every agent. Other presets and single skills are in the web panel.",
            e.recommended.as_ref().map(|(_, t)| t.as_str()).unwrap_or_default()
        ),
        (Kind::Connector, false, true) => format!("Installs {} skills into ~/.agents/skills, for every agent.", e.skills.len()),
        (Kind::Connector, false, false) => "Nothing is installed from here. hashstack records it as connected; follow the steps in its README yourself.".into(),
    }
}
