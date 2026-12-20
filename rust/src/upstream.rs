//! The upstream list cache (src/upstream.ts): every skill the pinned skills CLI
//! finds in a source at its pinned commit, kept in
//! `~/.cache/hashstack/upstream/<owner>__<repo>@<sha>.json`. The key is a
//! commit, so an entry never expires. Reading never fetches.

use crate::fs::R;
use crate::json::{Json, Map};
use crate::manifest::{offer_of, Source};
use crate::skills_cli::{list_available, Listed};
use crate::store::{try_json, write_json};
use crate::types::arr;
use crate::{bail, join, obj, pat};

/// `<owner>__<repo>@<sha>`, a pinned source's name in hashstack's caches.
pub fn pinned(repo: &str, pin: &str) -> R<String> {
    if !pat::repo(repo) || !pat::commit(pin) { bail!("not a pinned GitHub source: {repo}@{pin}") }
    Ok(format!("{}@{pin}", repo.replacen('/', "__", 1)))
}
pub fn cache_root(home: &str) -> String { join!(home, ".cache", "hashstack") }
fn cache_path(home: &str, repo: &str, pin: &str) -> R<String> { Ok(join!(cache_root(home), "upstream", format!("{}.json", pinned(repo, pin)?))) }

/// The cached listing, or None when it was never fetched (or can't be read, which counts the same).
pub fn cached(home: &str, repo: &str, pin: &str) -> Option<Vec<Listed>> {
    let v = try_json(&cache_path(home, repo, pin).ok()?)?;
    let text = |x: &Json, k: &str| x.get(k).and_then(Json::as_str).map(String::from);
    v.as_arr()?.iter().map(|x| Some(Listed { name: text(x, "name")?, description: text(x, "description")? })).collect()
}

/// The listing from the cache, or fetched once with the skills CLI and cached. A failed fetch caches nothing.
pub fn cached_available(home: &str, repo: &str, pin: &str) -> R<Vec<Listed>> {
    if let Some(have) = cached(home, repo, pin) { return Ok(have) }
    let listed = list_available(repo, pin)?;
    write_json(&cache_path(home, repo, pin)?, arr(&listed, |l| obj! { "name" => &l.name, "description" => &l.description }.into()))?;
    Ok(listed)
}

/// A ref whose name is in its skills-cli source's cached listing at the pin: a show-all pick. Never fetches.
pub fn in_listing(home: &str, sources: &Map<Source>, r: &str) -> bool {
    offer_of(sources, r).is_some_and(|h| pat::skill_name(h.name) && cached(home, &h.source.repo, &h.source.pin).is_some_and(|l| l.iter().any(|x| x.name == h.name)))
}
/// A ref a person may pick: offered, or in its source's cached listing. An install record doesn't vouch for a new pick.
pub fn is_pickable(home: &str, sources: &Map<Source>, r: &str) -> bool { offer_of(sources, r).is_some_and(|h| h.offer.is_some()) || in_listing(home, sources, r) }
