//! Apps (src/apps.ts): which repository goes where, and how
//! (specs/deploy/README.md). Kept beside the deploy targets, never in the
//! repository being deployed. An app has environments; each has one build
//! place, one method and one server.

use crate::fs::{self, R};
use crate::json::{Json, Obj};
use crate::{js, join};

fn file(dir: &str) -> String { join!(dir, "apps.json") }
pub fn load(dir: &str) -> R<Obj> {
    let path = file(dir);
    if fs::exists(&path) && let Json::Obj(o) = crate::store::read_json(&path)? { return Ok(o) }
    Ok(Obj::new())
}
pub fn save(dir: &str, apps: &Obj) -> R<()> {
    let path = file(dir);
    let part = format!("{path}.{}.part", std::process::id());
    fs::mkdirs_private(dir)?;
    fs::write_mode(&part, &format!("{}\n", Json::from(apps).pretty()), 0o600)?;
    fs::chmod(&part, 0o600)?;
    fs::rename(&part, &path)
}

/// The entries that are objects, by name.
pub fn sorted(o: &Obj) -> Vec<(&String, &Obj)> {
    let mut l: Vec<_> = o.iter().filter_map(|(k, v)| Some((k, v.as_obj()?))).collect();
    l.sort_by(|a, b| js::order(a.0, b.0));
    l
}
pub fn environments(app: &Obj) -> Obj { app.get("environments").and_then(Json::as_obj).cloned().unwrap_or_default() }
/// A text that says something.
pub fn some<'a>(o: &'a Obj, key: &str) -> Option<&'a str> { o.str(key).filter(|v| !v.is_empty()) }

pub fn route_of(e: &Obj) -> String { [Some(e.text("build")), Some(e.text("method")), some(e, "on").map(String::from)].into_iter().flatten().collect::<Vec<_>>().join(" → ") }

pub fn render_app(name: &str, app: &Obj) -> String {
    let mut lines = vec![format!("## {name}"), String::new(), format!("- repository: {}", app.text("repo"))];
    for (env, e) in sorted(&environments(app)) {
        lines.push(format!("- {env}: {}", route_of(e)));
        lines.push(format!("  - builds on {}, from {}", e.text("needs"), some(e, "branch").map_or("the default branch".into(), |b| format!("the branch {b}"))));
        if let Some(w) = some(e, "with") { lines.push(format!("  - follow the skill {w}")) }
        if let Some(u) = some(e, "url") { lines.push(format!("  - url: {u}")) }
        let secrets = e.get("secrets").and_then(Json::as_obj).cloned().unwrap_or_default();
        let mut keys: Vec<String> = secrets.keys().cloned().collect();
        js::sort(&mut keys);
        lines.extend(keys.iter().map(|k| format!("  - secret {k}: {}", secrets.text(k))));
    }
    lines.join("\n")
}
/// What DEPLOY.md says after the targets; nothing while there are no apps.
pub fn render(apps: &Obj) -> String {
    if apps.is_empty() { return String::new() }
    let mut lines: Vec<String> = ["# Apps", "", "How each app is built and where it goes: build → method → server.", "`hashstack deploy routes <app>` says which other ways work, and why others don't.", ""].map(String::from).into();
    for (name, app) in sorted(apps) { lines.extend([render_app(name, app), String::new()]) }
    lines.join("\n")
}

/// The environments, as "shop production", that `uses` says yes to.
pub fn used_by(apps: &Obj, uses: impl Fn(&Obj) -> bool) -> Vec<String> {
    sorted(apps).into_iter().flat_map(|(name, app)| sorted(&environments(app)).into_iter().filter(|(_, e)| uses(e)).map(|(env, _)| format!("{name} {env}")).collect::<Vec<_>>()).collect()
}
