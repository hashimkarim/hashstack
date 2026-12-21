//! Device sync (specs/device-sync): what this computer holds that can sync.

use super::*;
use crate::agents::RULE_FILES;
use crate::sync::model::items_of;

/// Without any hashstack copy's core import (the shape `checkout_set_up_in` reads): each names a folder on one computer.
fn without_core_imports(text: &str) -> String {
    js::lines(text).into_iter().filter(|l| { let t = js::trim(l); !(t.len() > "@/core/AGENTS.md".len() && t.starts_with('@') && t.ends_with("/core/AGENTS.md")) }).collect::<Vec<_>>().join("\n")
}

impl Cli {
    /// Rule text that syncs: each file's own lines, kept only when there are some. `at`: where the rule files are.
    fn own_rules(&self, at: &str, personal: Option<String>) -> R<Obj> {
        let mut r = Obj::new();
        if let Some(p) = personal.filter(|p| !js::trim(p).is_empty()) { r.set("personal", p) }
        for (agent, rel) in RULE_FILES {
            let f = join!(at, rel);
            let own = if fs::exists(&f) { self.without_ours(&without_core_imports(&fs::read(&f)?)) } else { String::new() };
            if !js::trim(&own).is_empty() { r.set(agent, own) }
        }
        Ok(r)
    }

    /// What this computer holds that can sync, read from disk (`homeState` in src/cli.ts).
    fn home_state(&self) -> R<Json> {
        let s = self.config()?.stack;
        let stack = obj! { "categories" => s.categories_json(), "connected" => &s.connected, "disabled" => s.disabled_json(), "plugins" => s.plugins_json() };
        let mut profiles = Obj::new();
        for (name, _) in profiles::profiles(&self.profiles_dir)?.list {
            let stack = profiles::read_stack(&self.profiles_dir, &name)?.map_or(Json::Null, |p| Json::Obj(p.fields(p.stack.disabled_json())));
            profiles.set(name.clone(), obj! { "stack" => stack, "rules" => self.own_rules(&join!(self.profiles_dir, name), None)? });
        }
        Ok(Json::Obj(obj! { "stack" => stack, "rules" => self.own_rules(self.home(), self.overlay_now()?)?, "profiles" => profiles, "deploy" => deploy::load(&self.deploy_files().path)? }))
    }

    /// `sync items [--json]`: this computer's items and their hashes. No network.
    pub(super) fn cmd_sync_items(&self, json: bool) -> R<()> {
        let items = items_of(&self.home_state()?);
        if json { print_json(arr(&items, |i| obj! { "id" => &i.id, "hash" => &i.hash }.into())); return Ok(()) }
        for i in items { out!("  {}  {}", &i.hash[..12], i.id) }
        Ok(())
    }
}
