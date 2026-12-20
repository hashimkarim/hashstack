//! Where each agent reads skills: src/readers.ts, the same data.

/// A skills folder, relative to HOME for user roots or to a project for project roots.
pub const ROOTS: [(&str, &str); 8] = [
    ("claude", ".claude/skills"),
    ("agents", ".agents/skills"),
    ("codex", ".codex/skills"),
    ("gemini", ".gemini/skills"),
    ("cursor", ".cursor/skills"),
    ("gemini-config", ".gemini/config/skills"),
    ("antigravity", ".gemini/antigravity-cli/skills"),
    ("claude-synced", ".claude/skills/synced"),
];
/// The root the skills CLI keeps real skill folders in; it links them into the others. Its lockfile tracks only these.
pub const CLI_ROOT: &str = "agents";
/// A skill inside a Claude plugin, rather than in one of the roots.
pub const PLUGIN_ROOT: &str = "plugin";

pub type Reads = &'static [(&'static str, &'static str)];
pub struct Reader { pub agent: &'static str, pub user: Reads, pub project: Reads, pub plugins: Option<&'static str> }
const D: &str = "documented";
const P: &str = "probed";
const U: &str = "unconfirmed";
pub const READERS: [Reader; 5] = [
    Reader { agent: "claude", user: &[("claude", D), ("claude-synced", D)], project: &[("claude", D)], plugins: Some(D) },
    Reader { agent: "codex", user: &[("agents", D), ("codex", U)], project: &[("agents", D)], plugins: None },
    Reader { agent: "gemini", user: &[("gemini", P), ("agents", P)], project: &[("gemini", D), ("agents", D)], plugins: None },
    Reader { agent: "agy", user: &[("gemini-config", U), ("agents", U), ("antigravity", U), ("gemini", U)], project: &[("agents", U)], plugins: None },
    Reader { agent: "cursor", user: &[("cursor", U), ("agents", U)], project: &[("agents", U), ("cursor", U)], plugins: None },
];
/// How sure a reader is: probed, then documented, then unconfirmed.
pub fn strength(confidence: &str) -> u8 { match confidence { P => 3, D => 2, _ => 1 } }

/// The known root a name is, or None.
pub fn root(name: &str) -> Option<&'static str> { ROOTS.iter().find(|(r, _)| *r == name).map(|(r, _)| *r) }
/// `<base>/<the root's folder>`.
pub fn root_dir(base: &str, root: &str) -> String { crate::join!(base, ROOTS.iter().find(|(r, _)| *r == root).map_or("", |(_, d)| d)) }
fn read_in(of: impl Fn(&Reader) -> Reads) -> Vec<&'static str> { ROOTS.iter().map(|(r, _)| *r).filter(|r| READERS.iter().any(|x| of(x).iter().any(|(k, _)| k == r))).collect() }
/// The roots some agent reads in HOME, and in a project folder, in ROOTS order.
pub fn user_roots() -> Vec<&'static str> { read_in(|r| r.user) }
pub fn project_roots() -> Vec<&'static str> { read_in(|r| r.project) }
