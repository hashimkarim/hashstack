//! Skills a custom folder gets as copies of what is on this computer, because
//! nothing pins them: your own skills, and those inside Claude plugins
//! (src/folder-copies.ts; specs/folders, "Asking for more"). Only with a person's yes.

use crate::fs::{self, R};
use crate::js::{self, sha256};
use crate::json::{Json, Obj};
use crate::manifest::folder_of;
use crate::path::dirname;
use crate::store::canonical;
use crate::types::arr;
use crate::{bail, join, obj};

/// What a person may add to a folder: their own skills, connected apps' skills, Claude plugins' skills. In this order everywhere.
pub const INCLUDES: [&str; 3] = ["own", "apps", "plugins"];
pub fn include(name: &str) -> Option<&'static str> { INCLUDES.into_iter().find(|i| *i == name) }

/// `from`: "own", or the plugin's id. `sha256` covers every file's path, size and content.
pub struct Copied { pub name: String, pub folder: String, pub from: String, pub sha256: String, pub path: String, pub files: Vec<String> }
/// A skill's folder on this computer.
pub struct Found { pub name: String, pub from: String, pub path: String, pub description: String }

const MAX_FILES: usize = 2000;
const MAX_BYTES: u64 = 32 * 1024 * 1024;
/// Never copied: what a tool made, and files that usually hold secrets.
fn skipped(name: &str) -> bool { [".git", "node_modules", "__pycache__", ".DS_Store", ".env"].contains(&name) || name.starts_with(".env.") }

/// The files a copy takes, sorted. The error is the reason a skill can't be copied.
fn listing(root: &str) -> R<Vec<(String, Json)>> {
    fn walk(at: &str, rel: &str, bytes: &mut u64, out: &mut Vec<(String, Json)>) -> R<()> {
        for name in fs::read_dir(at)? {
            if skipped(&name) { continue }
            let (p, r) = (join!(at, name), if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") });
            let st = fs::lstat(&p)?;
            if st.is_dir() { walk(&p, &r, bytes, out)?; continue }
            if !st.is_file() { bail!("{r} in it is a link or something else that isn't a plain file") }
            *bytes += st.len();
            if out.len() == MAX_FILES || *bytes > MAX_BYTES { bail!("it has more than 2,000 files or 32 MiB") }
            let entry: Obj = obj! { "path" => &r, "sha256" => sha256(&fs::read_bytes(&p)?), "bytes" => st.len() as f64 };
            out.push((r, entry.into()));
        }
        Ok(())
    }
    let mut out = Vec::new();
    walk(root, "", &mut 0, &mut out)?;
    out.sort_by(|a, b| js::order(&a.0, &b.0));
    Ok(out)
}

/// What copying `s` takes, or why it can't be. `claimed` holds the folders already in use, and gets this one.
pub fn copy_of_skill(s: &Found, claimed: &mut std::collections::HashMap<String, String>) -> Result<Copied, String> {
    let folder = folder_of(&s.name);
    if folder.chars().all(|c| c == '.') || folder.len() > 64 { return Err("its name can't be used for a folder".into()) }
    if let Some(other) = claimed.get(&folder) { return Err(format!("uses the same folder as {other}")) }
    if js::trim(&s.description).is_empty() { return Err("its SKILL.md has no description, so an agent couldn't tell when to use it".into()) }
    let read = || -> R<Copied> {
        let path = fs::real(&s.path)?;
        let (files, entries): (Vec<String>, Vec<Json>) = listing(&path)?.into_iter().unzip();
        Ok(Copied { name: s.name.clone(), folder: folder.clone(), from: s.from.clone(), sha256: sha256(canonical(&Json::Arr(entries)).as_bytes()), path, files })
    };
    let c = read().map_err(|e| e.msg)?;
    claimed.insert(folder, s.name.clone());
    Ok(c)
}

/// Writes the copies to `<to>/skills/`, private to this user. Returns the full paths of the executable ones.
pub fn write_copies(to: &str, copied: &[Copied]) -> R<Vec<String>> {
    let mut executable = Vec::new();
    for c in copied {
        for f in &c.files {
            let (from, at) = (join!(c.path, f), join!(to, "skills", c.folder, f));
            if !fs::lstat(&from)?.is_file() { bail!("{from} changed while it was being copied; try again") }
            fs::mkdirs_private(&dirname(&at))?;
            let runs = fs::mode(&from).is_some_and(|m| m & 0o100 != 0);
            crate::folders::write_file(&at, &fs::read_bytes(&from)?, runs)?;
            if runs { executable.push(at) }
        }
    }
    Ok(executable)
}
/// How the copies are listed in hashstack.json or manifest.json.
pub fn copies_json(copied: &[Copied]) -> Json { arr(copied, |c| obj! { "name" => &c.name, "folder" => &c.folder, "from" => &c.from, "sha256" => &c.sha256 }.into()) }
