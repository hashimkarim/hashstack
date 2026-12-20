//! Coding agents (src/agents.ts): the catalog the setup wizard knows about,
//! which agents are on this computer, and whether their rules are set up.

use crate::fs::{self, R};
use crate::needs::locate;
use crate::path::{resolve, WIN};
use crate::run::Env;
use crate::shipped::Root;
use crate::{join, words};

/// The rule file hashstack sets up for each agent that has one, relative to HOME: the one rule-path table.
pub const RULE_FILES: [(&str, &str); 3] = [("claude", ".claude/CLAUDE.md"), ("codex", ".codex/AGENTS.md"), ("gemini", ".gemini/GEMINI.md")];
pub fn rule_file(agent: &str) -> Option<&'static str> { RULE_FILES.iter().find(|(a, _)| *a == agent).map(|(_, f)| *f) }

/// The agents whose rules hashstack looks after: the folder in HOME that says
/// one is installed, and its program. One without a rule file (Cursor) reads
/// rules per project.
pub const AGENTS: [(&str, &str, &str); 4] = [("claude", ".claude", "claude"), ("codex", ".codex", "codex"), ("gemini", ".gemini", "gemini"), ("cursor", ".cursor", "cursor-agent")];

/// Where the rules come from: HOME, the shipped files, and the core file agents import.
pub struct RulePaths { pub home: String, pub root: Root, pub core: String }

/// The block hashstack writes into the rule files of agents that can't import.
pub const MARK_BEGIN: &str = "<!-- hashstack:begin -->";
pub const MARK_END: &str = "<!-- hashstack:end -->";

/// A Claude Code import line. In imports a backslash escapes a space, so
/// Windows paths are written with forward slashes and spaces are escaped.
pub fn import_of(path: &str) -> String { format!("@{}", path.replace('\\', "/").replace(' ', "\\ ")) }

/// The hashstack checkout whose core these rules import, when this copy isn't it.
pub fn checkout_set_up_in(rules: &str, root: &Root) -> Option<String> {
    let mine = root.0.as_ref().map(|r| import_of(r));
    rules.split(['\n', '\r', '\u{2028}', '\u{2029}']).filter_map(|l| l.strip_prefix('@')?.strip_suffix("/core/AGENTS.md")).filter(|p| !p.is_empty())
        .map(|p| p.replace("\\ ", " "))
        .find(|other| Some(import_of(other)) != mine && fs::exists(&join!(other, ".git")) && fs::exists(&join!(other, "src", "cli.ts")))
        .map(|other| resolve(&[&other]))
}

/// Whether an agent's rules are set up: they import the core, hold the block, or import another checkout's core (that checkout owns them).
pub fn rules_state(agent: &str, p: &RulePaths) -> R<&'static str> {
    let Some(rel) = rule_file(agent) else { return Ok("projectLevel") };
    let f = join!(p.home, rel);
    if !fs::exists(&f) { return Ok("missing") }
    let t = fs::read(&f)?;
    Ok(if t.contains(&import_of(&p.core)) || t.contains(MARK_BEGIN) || checkout_set_up_in(&t, &p.root).is_some() { "setUp" } else { "notSetUp" })
}

/// An agent's official installer, run as `bash -c` / `sh -c` or PowerShell.
pub struct Installer { pub shell: &'static str, pub unix: &'static str, pub windows: &'static str }
impl Installer { pub fn command(&self) -> &'static str { if WIN { self.windows } else { self.unix } } }
pub struct AgentSpec {
    pub id: &'static str, pub blurb: &'static str, pub bin: &'static str, pub docs: &'static str, pub featured: bool,
    /// The rule file it reads, by the agent it belongs to in RULE_FILES.
    pub rules: Option<&'static str>,
    /// Where the official installer puts the program, for when it isn't on this process's PATH yet.
    pub path: Option<String>,
    pub install: Option<Installer>,
    /// Exits 0 when signed in. Only the exit code is read: the output can hold an email address.
    pub auth: Option<&'static [&'static str]>,
    pub sign_in: Option<&'static str>,
}
impl AgentSpec {
    pub fn label(&self) -> &'static str { words::agent(self.id) }
    /// Its program: on PATH, or where its official installer puts it.
    pub fn locate(&self, path: &str) -> Option<String> { locate(self.bin, path).or_else(|| self.path.clone().filter(|p| fs::exists(p))) }
}

/// The catalog for this HOME and environment.
pub fn catalog(home: &str, env: &Env) -> Vec<AgentSpec> {
    let app_data = env.get("LOCALAPPDATA").map_or_else(|| join!(home, "AppData", "Local"), String::from);
    let local = |bin: &str, windows: &[&str]| Some(if WIN { windows.iter().fold(String::new(), |at, p| if at.is_empty() { p.to_string() } else { join!(at, p) }) } else { join!(home, ".local", "bin", bin) });
    let listed = |id, blurb, bin, docs, rules| AgentSpec { id, blurb, bin, docs, featured: false, rules, path: None, install: None, auth: None, sign_in: None };
    vec![
        AgentSpec {
            id: "claude", blurb: "Anthropic's coding agent", bin: "claude", docs: "https://code.claude.com/docs/en/setup", featured: true, rules: Some("claude"),
            path: local("claude", &[home, ".local", "bin", "claude.exe"]),
            install: Some(Installer { shell: "bash", unix: "curl -fsSL https://claude.ai/install.sh | bash", windows: "irm https://claude.ai/install.ps1 | iex" }),
            auth: Some(&["auth", "status"]), sign_in: Some("claude"),
        },
        AgentSpec {
            id: "codex", blurb: "OpenAI's coding agent", bin: "codex", docs: "https://learn.chatgpt.com/docs/codex/cli", featured: true, rules: Some("codex"),
            path: local("codex", &[&app_data, "Programs", "OpenAI", "Codex", "bin", "codex.exe"]),
            install: Some(Installer { shell: "sh", unix: "curl -fsSL https://chatgpt.com/codex/install.sh | sh", windows: "irm https://chatgpt.com/codex/install.ps1 | iex" }),
            auth: Some(&["login", "status"]), sign_in: Some("codex login"),
        },
        AgentSpec {
            id: "agy", blurb: "Google's coding agent (agy)", bin: "agy", docs: "https://antigravity.google/docs/cli/install", featured: true, rules: Some("gemini"),
            path: local("agy", &[&app_data, "agy", "bin", "agy.exe"]),
            install: Some(Installer { shell: "bash", unix: "curl -fsSL https://antigravity.google/cli/install.sh | bash", windows: "irm https://antigravity.google/cli/install.ps1 | iex" }),
            // `agy login --status` exits 0 even on a fresh profile, so it can't tell us.
            auth: None, sign_in: Some("agy login"),
        },
        listed("gemini", "Google's earlier CLI agent", "gemini", "https://github.com/google-gemini/gemini-cli", Some("gemini")),
        listed("grok", "xAI's coding agent", "grok", "https://docs.grok.com/build/overview", None),
        listed("copilot", "GitHub's coding agent", "copilot", "https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli", None),
        listed("opencode", "Open-source coding agent", "opencode", "https://opencode.ai/docs/", None),
        listed("amp", "Sourcegraph's coding agent", "amp", "https://ampcode.com/docs/cli", None),
        listed("qwen", "Alibaba's coding agent", "qwen", "https://qwenlm.github.io/qwen-code-docs/en/users/overview/", None),
        listed("droid", "Factory's coding agent", "droid", "https://app.factory.ai/cli", None),
        listed("kilo", "Open-source coding agent", "kilo", "https://kilo.ai/docs/cli", None),
        listed("goose", "Open-source coding agent", "goose", "https://goose-docs.ai/docs/getting-started/installation", None),
        listed("cursor", "Cursor's agent in the terminal", "cursor-agent", "https://cursor.com/cli", None),
    ]
}

/// Which of AGENTS are on this computer: its folder in HOME, its program on
/// PATH, or a catalog agent that shares its rules installed.
pub fn detect_agents(home: &str, env: &Env) -> Vec<(&'static str, bool)> {
    let (all, path) = (catalog(home, env), env.path());
    AGENTS.iter().map(|(name, dir, bin)| (*name, fs::exists(&join!(home, dir)) || locate(bin, path).is_some() || all.iter().any(|s| s.rules == Some(name) && s.locate(path).is_some()))).collect()
}
