//! The one unsaved-changes store, and everything a page asks of it: the twin
//! of the web panel's lib/unsaved.ts and lib/category.ts. It holds the intents
//! the pages collect, in the order they were made, until they are applied as
//! one batch. The functions below only read them back over `status`, or give
//! the list a press leaves; what applying them does (a skill that takes
//! another's place, what is installed) is the CLI's, and the Apply steps show it.

use crate::model::{CardSkill, CardSource, Category, Connector, Intent, Mode, Preset, Status};
use crate::words;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Unsaved(Vec<Intent>);

impl Unsaved {
    /// In the order they were made; the top bar shows how many.
    pub fn intents(&self) -> &[Intent] {
        &self.0
    }

    pub fn add(&mut self, intent: Intent) {
        self.0.push(intent);
    }

    /// A page's rewrite of the list: a later choice or switch takes the place of the one it undoes.
    pub fn set(&mut self, intents: Vec<Intent>) {
        self.0 = intents;
    }

    /// After an apply: drops the changes it sent.
    pub fn drop_sent(&mut self, sent: &[Intent]) {
        for x in sent {
            if let Some(i) = self.0.iter().position(|y| y == x) {
                self.0.remove(i);
            }
        }
    }

    /// After a skill was removed: drops its own switch, which would have the whole batch refused.
    pub fn forget(&mut self, removed: &str) {
        self.0.retain(|x| !matches!(x, Intent::Disk { id, .. } if id == removed));
    }
}

// ---------------------------------------------------------------- one thing's own switch

/// Whether a switch's intents are all unsaved already.
pub fn is_unsaved(intents: &[Intent], of: &[Intent]) -> bool {
    !of.is_empty() && of.iter().all(|x| intents.contains(x))
}

/// Adds the changes that aren't there yet: a fix, or a plugin's or an app's switch.
pub fn added(intents: &[Intent], more: &[Intent]) -> Vec<Intent> {
    intents.iter().chain(more.iter().filter(|x| !intents.contains(x))).cloned().collect()
}

/// A switch put back before Apply: drops the intents it added.
pub fn undone(intents: &[Intent], of: &[Intent]) -> Vec<Intent> {
    intents.iter().filter(|x| !of.contains(x)).cloned().collect()
}

// ---------------------------------------------------------------- a connected app

/// Whether an app is on once the unsaved changes are read over it, the same on its page and in Setup.
pub fn app_on(app: &Connector, intents: &[Intent]) -> bool {
    let last = intents.iter().rev().find_map(|x| if let Intent::Connector { id, on } = x { (*id == app.name).then_some(*on) } else { None });
    last.unwrap_or(app.on)
}

/// The changes once its one switch is turned; switching it back leaves none.
pub fn turn_app(app: &Connector, on: bool, intents: &[Intent]) -> Vec<Intent> {
    let mut list: Vec<Intent> = intents.iter().filter(|x| !matches!(x, Intent::Connector { id, .. } if *id == app.name)).cloned().collect();
    if on != app.on {
        list.push(Intent::Connector { id: app.name.clone(), on });
    }
    list
}

// ---------------------------------------------------------------- a category

/// The category an intent is in, if it is in one.
fn category_of(x: &Intent) -> Option<&str> {
    match x {
        Intent::Choose { category, .. } | Intent::Skill { category, .. } | Intent::Source { category, .. } => Some(category),
        Intent::Connector { .. } | Intent::Plugin { .. } | Intent::Disk { .. } => None,
    }
}

fn inside(c: &Category, x: &Intent) -> bool {
    category_of(x) == Some(&c.id)
}

fn source_of(skill: &str) -> &str {
    skill.split(':').next().unwrap_or_default()
}

/// The skills a category's page lists, in its order.
pub fn skills_of(c: &Category) -> impl Iterator<Item = &CardSkill> {
    c.sources.iter().flat_map(|s| if let CardSource::SkillsCli { skills, .. } = s { skills.as_slice() } else { &[] })
}

pub fn preset_of<'a>(c: &'a Category, to: &Mode) -> Option<&'a Preset> {
    match to {
        Mode::Preset(id) => c.presets.iter().find(|p| p.id == *id),
        Mode::Off | Mode::OwnMix => None,
    }
}

/// The choice the page shows selected: the last one chosen, or your own mix once a skill was switched after it.
pub fn choice_of(c: &Category, intents: &[Intent]) -> Mode {
    match intents.iter().rfind(|x| inside(c, x)) {
        None => c.mode.clone(),
        Some(Intent::Choose { to, .. }) => to.clone(),
        Some(_) => Mode::OwnMix,
    }
}

/// Whether a skill's switch is on as it is now, before any unsaved change.
pub fn is_on(c: &Category, skill: &CardSkill) -> bool {
    match skill.toggle.first() {
        Some(x) => !turns_on(x),
        None => c.picks.contains(&skill.skill),
    }
}

/// The `on` of an intent that has one.
fn turns_on(x: &Intent) -> bool {
    match x {
        Intent::Skill { on, .. } | Intent::Source { on, .. } | Intent::Connector { on, .. } | Intent::Plugin { on, .. } | Intent::Disk { on, .. } => *on,
        Intent::Choose { to, .. } => *to != Mode::Off,
    }
}

/// Whether a skill's switch is on once the unsaved changes are read back over it.
pub fn will_be_on(c: &Category, skill: &CardSkill, intents: &[Intent]) -> bool {
    let mut on = is_on(c, skill);
    // A choice decides only the skills it has or had; a hand disable wins over any choice.
    let by_hand = !skill.toggle.is_empty() && skill.toggle.iter().all(|x| matches!(x, Intent::Disk { .. }));
    let mut chosen = c.picks.contains(&skill.skill);
    for x in intents {
        match x {
            Intent::Disk { id, on: to } if Some(id) == skill.id.as_ref() => on = *to,
            _ if !inside(c, x) => {}
            Intent::Skill { skill: at, on: to, .. } if *at == skill.skill => (on, chosen) = (*to, *to),
            Intent::Source { source, on: to, .. } if source == source_of(&skill.skill) => {
                chosen = *to;
                if !by_hand {
                    on = *to;
                }
            }
            Intent::Choose { to, .. } if *to != Mode::OwnMix => {
                let has = preset_of(c, to).is_some_and(|p| p.picks.contains(&skill.skill));
                if has != chosen && !by_hand {
                    on = has;
                }
                chosen = has;
            }
            _ => {}
        }
    }
    on
}

/// The changes without the ones `gone` picks in this category. A dropped
/// switch takes its other half with it: the CLI refuses a skill's `disk` half alone.
fn without(c: &Category, intents: &[Intent], gone: impl Fn(&Intent) -> bool) -> Vec<Intent> {
    let goes = |x: &Intent| inside(c, x) && gone(x);
    let switched = |k: &CardSkill| intents.iter().any(|x| goes(x) && matches!(x, Intent::Skill { skill, .. } if *skill == k.skill));
    let halves: Vec<&Intent> = skills_of(c).filter(|k| switched(k)).flat_map(|k| &k.toggle).collect();
    intents.iter().filter(|x| !goes(x) && !halves.contains(x)).cloned().collect()
}

/// Chooses in a category. It replaces the category's other unsaved changes; going back to the saved choice leaves none.
pub fn choose(c: &Category, to: Mode, intents: &[Intent]) -> Vec<Intent> {
    if to == choice_of(c, intents) {
        return intents.to_vec();
    }
    let rest = without(c, intents, |_| true);
    if to == c.mode {
        return rest;
    }
    // Picking your own starts from what is on the page, so a choice made before it stays.
    let mut list = if to == Mode::OwnMix { intents.to_vec() } else { rest };
    list.push(Intent::Choose { category: c.id.clone(), to });
    list
}

/// A category's one On/Off switch, the same on the rail, Home and Setup.
#[derive(Clone, Debug, PartialEq)]
pub struct CategorySwitch<'a> {
    pub on: bool,
    /// The preset it is on, or would be.
    pub preset: Option<&'a Preset>,
    /// What it will be on, in words; None while it is off.
    pub title: Option<&'a str>,
    pub unsaved: bool,
}

fn recommended(c: &Category) -> Option<&Preset> {
    c.presets.iter().find(|p| p.recommended).or(c.presets.first())
}

pub fn category_switch<'a>(c: &'a Category, intents: &[Intent]) -> CategorySwitch<'a> {
    let to = choice_of(c, intents);
    let on = to != Mode::Off;
    let preset = preset_of(c, &to);
    CategorySwitch {
        on,
        preset: if on { preset } else { recommended(c) },
        title: on.then(|| preset.map_or_else(|| words::mode("ownMix").unwrap_or_default(), |p| &p.title)),
        unsaved: intents.iter().any(|x| inside(c, x)),
    }
}

/// On takes the choice in use, or else the recommended one.
pub fn turn_category(c: &Category, on: bool, intents: &[Intent]) -> Vec<Intent> {
    let to = match (on, &c.mode, recommended(c)) {
        (false, ..) => Mode::Off,
        (true, Mode::Off, Some(p)) => Mode::Preset(p.id.clone()),
        (true, mode, _) => mode.clone(),
    };
    choose(c, to, intents)
}

// ---------------------------------------------------------------- a skill, a source

/// The changes once one skill is switched: its own unsaved switch undone when that is enough, else the CLI's intents for it added.
pub fn switch_skill(c: &Category, skill: &CardSkill, on: bool, intents: &[Intent]) -> Vec<Intent> {
    let own = |x: &Intent| inside(c, x) && matches!(x, Intent::Skill { skill: at, .. } if *at == skill.skill);
    let mut rest: Vec<Intent> = intents.iter().filter(|x| !skill.toggle.contains(x) && !own(x)).cloned().collect();
    if will_be_on(c, skill, &rest) == on {
        return rest;
    }
    if skill.toggle.first().is_some_and(|x| turns_on(x) == on) {
        rest.extend(skill.toggle.iter().cloned());
    } else {
        rest.push(Intent::Skill { category: c.id.clone(), skill: skill.skill.clone(), on });
    }
    rest
}

/// Enable all with the source's whole listing closed: the switch of each skill shown, so none installs that isn't on the page.
pub fn enable_shown(c: &Category, source: &str, shown: &[CardSkill], intents: &[Intent]) -> Vec<Intent> {
    let rest = without(c, intents, |x| matches!(x, Intent::Source { source: at, on: false, .. } if at == source));
    shown.iter().fold(rest, |list, k| if will_be_on(c, k, &list) { list } else { switch_skill(c, k, true, &list) })
}

/// The whole source, shown in full or not: one `source` intent, in place of the source's other switches.
pub fn switch_source(c: &Category, source: &str, on: bool, intents: &[Intent]) -> Vec<Intent> {
    let mut list = without(c, intents, |x| match x {
        Intent::Skill { skill, .. } => source_of(skill) == source,
        Intent::Source { source: at, .. } => at == source,
        _ => false,
    });
    list.push(Intent::Source { category: c.id.clone(), source: source.into(), on });
    list
}

/// Cancels the change at `at`, with the other half of the switch it belongs to.
pub fn cancel(s: &Status, at: usize, intents: &[Intent]) -> Vec<Intent> {
    let Some(gone) = intents.get(at) else { return intents.to_vec() };
    let whole = s.stack.categories.iter().flat_map(skills_of).map(|k| k.toggle.as_slice()).find(|t| t.len() > 1 && t.contains(gone)).unwrap_or_default();
    intents.iter().enumerate().filter(|(i, x)| *i != at && !whole.contains(x)).map(|(_, x)| x.clone()).collect()
}

/// A skill's switch away from its category's page (All skills, its details).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SkillSwitch {
    pub on: bool,
    /// It differs from what is applied.
    pub unsaved: bool,
}

/// The categories whose page decides a skill, `skill` being its row id or ref:
/// while it is on, the ones that choose it keep it on and the others have no say.
fn deciding<'a>(s: &'a Status, skill: &str, toggle: &[Intent]) -> Vec<(&'a Category, &'a CardSkill)> {
    let was = toggle.first().is_some_and(|x| !turns_on(x));
    let cards: Vec<_> =
        s.stack.categories.iter().flat_map(|c| skills_of(c).map(move |k| (c, k))).filter(|(_, k)| !k.toggle.is_empty() && (k.id.as_deref() == Some(skill) || k.skill == skill)).collect();
    let choosing: Vec<_> = cards.iter().copied().filter(|(c, k)| c.picks.contains(&k.skill)).collect();
    if was && !choosing.is_empty() { choosing } else { cards }
}

/// A choice or "Disable all" made on a category's page counts here too, so every page shows the same switch.
pub fn skill_switch(s: &Status, skill: &str, toggle: &[Intent], intents: &[Intent]) -> SkillSwitch {
    let was = toggle.first().is_some_and(|x| !turns_on(x));
    let cards = deciding(s, skill, toggle);
    let on = if cards.is_empty() { was != is_unsaved(intents, toggle) } else { cards.iter().any(|(c, k)| will_be_on(c, k, intents)) };
    SkillSwitch { on, unsaved: on != was }
}

/// The changes once that switch is pressed.
pub fn flip_skill(s: &Status, skill: &str, toggle: &[Intent], intents: &[Intent]) -> Vec<Intent> {
    let now = skill_switch(s, skill, toggle, intents);
    match deciding(s, skill, toggle).first() {
        Some((c, k)) => switch_skill(c, k, !now.on, intents),
        None if now.unsaved => undone(intents, toggle),
        None => added(intents, toggle),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    fn status(scenario: &str) -> Status {
        let path = format!("{}/../../tests/fixtures/panel/scenarios/{scenario}/status.json", env!("CARGO_MANIFEST_DIR"));
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    fn category<'a>(s: &'a Status, id: &str) -> &'a Category {
        s.stack.categories.iter().find(|c| c.id == id).unwrap()
    }

    fn skill<'a>(c: &'a Category, skill: &str) -> &'a CardSkill {
        skills_of(c).find(|k| k.skill == skill).unwrap()
    }

    fn intents(list: Value) -> Vec<Intent> {
        serde_json::from_value(list).unwrap()
    }

    fn shown(c: &Category, source: &str) -> Vec<CardSkill> {
        skills_of(c).filter(|k| source_of(&k.skill) == source).cloned().collect()
    }

    fn on(c: &Category, list: &[Intent]) -> Vec<String> {
        skills_of(c).filter(|k| will_be_on(c, k, list)).map(|k| k.skill.clone()).collect()
    }

    #[test]
    fn a_removed_skill_takes_only_its_own_switch_with_it() {
        let disk = |id: &str| Intent::Disk { id: id.into(), on: false };
        let mut unsaved = Unsaved::default();
        for x in [disk("a"), Intent::Plugin { id: "a".into(), on: false }, disk("b")] {
            unsaved.add(x);
        }
        unsaved.forget("a");
        assert_eq!(unsaved.intents(), [Intent::Plugin { id: "a".into(), on: false }, disk("b")]);
    }

    #[test]
    fn an_apply_drops_only_what_it_sent() {
        let list = intents(json!([{ "kind": "plugin", "id": "a", "on": true }, { "kind": "connector", "id": "b", "on": true }]));
        let mut unsaved = Unsaved::default();
        unsaved.set(list.clone());
        unsaved.add(list[0].clone());
        unsaved.drop_sent(&list);
        assert_eq!(unsaved.intents(), &list[..1], "a change made again after it was sent stays");
    }

    #[test]
    fn a_category_switch_takes_the_recommended_choice_and_back_leaves_no_change() {
        let s = status("fresh");
        let c = category(&s, "academic");
        assert_eq!(category_switch(c, &[]), CategorySwitch { on: false, preset: c.presets.first(), title: None, unsaved: false });
        let list = turn_category(c, true, &[]);
        assert_eq!(list, intents(json!([{ "kind": "choose", "category": "academic", "to": { "preset": "thesis-skills" } }])));
        assert_eq!(category_switch(c, &list), CategorySwitch { on: true, preset: c.presets.first(), title: Some("thesis-skills"), unsaved: true });
        assert_eq!(turn_category(c, false, &list), []);

        // One that is on goes back to the choice it had, not the recommended one.
        let s = status("populated");
        let c = category(&s, "coding");
        assert_eq!(c.mode, Mode::OwnMix);
        let off = turn_category(c, false, &[]);
        assert_eq!(off, intents(json!([{ "kind": "choose", "category": "coding", "to": "off" }])));
        assert_eq!(category_switch(c, &off).preset, recommended(c));
        assert_eq!(turn_category(c, true, &off), []);
        assert_eq!(category_switch(c, &[]).title, words::mode("ownMix"));
        assert!(recommended(category(&s, "design")).unwrap().recommended);
    }

    #[test]
    fn an_app_switched_back_leaves_no_change() {
        let s = status("populated");
        let [lab, other] = ["android-agent-lab", "themespace"].map(|name| s.connectors.iter().find(|app| app.name == name).unwrap());
        assert!(app_on(lab, &[]) && !app_on(other, &[]));
        let off = turn_app(lab, false, &[]);
        assert_eq!(off, intents(json!([{ "kind": "connector", "id": "android-agent-lab", "on": false }])));
        assert!(!app_on(lab, &off) && !app_on(other, &off));
        assert_eq!(turn_app(lab, false, &off), off);
        let both = turn_app(other, true, &off);
        assert_eq!(turn_app(lab, true, &both), both[1..], "the other app's change stays");
    }

    #[test]
    fn a_skill_switched_back_leaves_no_change() {
        let s = status("fresh");
        let c = category(&s, "academic");
        let k = skill(c, "thesis-skills:thesis-presentation");
        let list = switch_skill(c, k, true, &[]);
        assert_eq!(list, k.toggle, "the CLI's own intents");
        assert!(will_be_on(c, k, &list) && !is_on(c, k));
        assert_eq!(switch_skill(c, k, false, &list), []);
    }

    #[test]
    fn a_switch_after_a_choice_makes_it_your_own_mix() {
        let s = status("fresh");
        let c = category(&s, "academic");
        let to = Mode::Preset("thesis-skills".into());
        let chosen = choose(c, to.clone(), &[]);
        assert_eq!(choice_of(c, &chosen), to);
        assert_eq!(on(c, &chosen), c.presets[0].picks, "a choice turns its skills on");
        let k = skill(c, "thesis-skills:thesis-presentation");
        let list = switch_skill(c, k, false, &chosen);
        assert_eq!(
            list,
            intents(json!([
                { "kind": "choose", "category": "academic", "to": { "preset": "thesis-skills" } },
                { "kind": "skill", "category": "academic", "ref": "thesis-skills:thesis-presentation", "on": false },
            ]))
        );
        assert_eq!(choice_of(c, &list), Mode::OwnMix);
        assert!(!will_be_on(c, k, &list));
        assert_eq!(switch_skill(c, k, true, &list), chosen, "switched back, the choice stays");
        assert_eq!(choose(c, to, &list), chosen, "chosen again, it takes the switch's place");
        assert_eq!(cancel(&s, 1, &list), chosen);
    }

    #[test]
    fn choosing_replaces_only_this_categorys_changes() {
        let s = status("populated");
        let c = category(&s, "design");
        let app = intents(json!([{ "kind": "connector", "id": "themespace", "on": true }]));
        let astryx = choose(c, Mode::Preset("astryx".into()), &app);
        assert_eq!(astryx.len(), 2);
        let off = choose(c, Mode::Off, &astryx);
        assert_eq!(off, [app[0].clone(), Intent::Choose { category: "design".into(), to: Mode::Off }]);
        assert_eq!(on(c, &off), [String::new(); 0]);
        assert_eq!(choose(c, Mode::Off, &off), off, "the choice shown does nothing");
        // Your own mix starts from what is on the page.
        let own = choose(c, Mode::OwnMix, &astryx);
        assert_eq!(own[..2], astryx);
        assert_eq!(on(c, &own), on(c, &astryx));
        assert_eq!(choose(c, c.mode.clone(), &own), app, "the saved choice leaves no change");
    }

    #[test]
    fn enable_all_takes_the_skills_shown_and_the_whole_list_is_one_change() {
        let s = status("fresh");
        let c = category(&s, "academic");
        let cards = shown(c, "thesis-skills");
        let list = enable_shown(c, "thesis-skills", &cards, &[]);
        assert_eq!(list, cards.iter().map(|k| Intent::Skill { category: "academic".into(), skill: k.skill.clone(), on: true }).collect::<Vec<_>>());
        assert_eq!(list.len(), 6);
        assert_eq!(enable_shown(c, "thesis-skills", &cards, &list), list, "pressed again it adds nothing");

        let whole = switch_source(c, "thesis-skills", true, &list);
        assert_eq!(whole, [Intent::Source { category: "academic".into(), source: "thesis-skills".into(), on: true }]);
        assert_eq!(on(c, &whole).len(), 6);
        let none = switch_source(c, "thesis-skills", false, &whole);
        assert_eq!(none.len(), 1);
        assert_eq!(on(c, &none), [String::new(); 0]);
        assert_eq!(enable_shown(c, "thesis-skills", &cards, &none), list, "a Disable all before it goes");
    }

    /// A skill the choice has and you disabled by hand: its switch, and what a choice does to it.
    #[test]
    fn a_hand_disable_wins_over_any_choice() {
        let mut s = status("fresh");
        let hand = Intent::Disk { id: "abcdefabcdef".into(), on: true };
        let c = s.stack.categories.iter_mut().find(|c| c.id == "academic").unwrap();
        (c.mode, c.picks) = (Mode::Preset("thesis-skills".into()), c.presets[0].picks.clone());
        let CardSource::SkillsCli { skills, .. } = &mut c.sources[0] else { panic!() };
        for k in skills.iter_mut() {
            k.toggle = vec![Intent::Skill { category: "academic".into(), skill: k.skill.clone(), on: false }];
        }
        (skills[0].id, skills[0].toggle) = (Some("abcdefabcdef".into()), vec![hand.clone()]);
        let c = category(&s, "academic");
        let k = skills_of(c).next().unwrap();
        assert!(!is_on(c, k));
        assert!(!will_be_on(c, k, &switch_source(c, "thesis-skills", true, &[])));
        assert_eq!(enable_shown(c, "thesis-skills", &shown(c, "thesis-skills"), &[]), [hand.clone()], "only what is off");
        assert!(will_be_on(c, k, &[hand]));
    }

    #[test]
    fn cancelling_one_half_of_a_switch_takes_the_other() {
        let mut s = status("fresh");
        let c = s.stack.categories.iter_mut().find(|c| c.id == "academic").unwrap();
        let CardSource::SkillsCli { skills, .. } = &mut c.sources[0] else { panic!() };
        let (a, disk) = (skills[0].skill.clone(), Intent::Disk { id: "abcdefabcdef".into(), on: true });
        skills[0].id = Some("abcdefabcdef".into());
        skills[0].toggle = vec![Intent::Skill { category: "academic".into(), skill: a.clone(), on: true }, disk.clone()];
        let c = category(&s, "academic");
        let other = Intent::Plugin { id: "p".into(), on: false };
        let list = switch_skill(c, skill(c, &a), true, std::slice::from_ref(&other));
        assert_eq!(list.len(), 3);
        for at in [1, 2] {
            assert_eq!(cancel(&s, at, &list), [other.clone()]);
        }
        assert_eq!(cancel(&s, 0, &list), list[1..]);
        assert_eq!(choose(c, Mode::Preset("thesis-skills".into()), &list).len(), 2, "a choice takes both halves too");
    }

    /// The same skill switched on All skills or in its details, and on its category's page.
    #[test]
    fn a_skills_switch_reads_the_same_on_every_page() {
        let s = status("populated");
        let c = category(&s, "design");
        let k = skills_of(c).find(|k| is_on(c, k)).unwrap();
        let id = k.id.as_deref().unwrap();
        assert_eq!(skill_switch(&s, id, &k.toggle, &[]), SkillSwitch { on: true, unsaved: false });
        let off = choose(c, Mode::Off, &[]);
        assert_eq!(skill_switch(&s, id, &k.toggle, &off), SkillSwitch { on: false, unsaved: true }, "a choice on the category's page counts");
        let list = flip_skill(&s, id, &k.toggle, &[]);
        assert_eq!(list, k.toggle);
        assert_eq!(skill_switch(&s, &k.skill, &k.toggle, &list), SkillSwitch { on: false, unsaved: true }, "by its ref as by its id");
        assert_eq!(flip_skill(&s, id, &k.toggle, &list), []);

        // One no category has: its own intents alone decide.
        let own = [Intent::Disk { id: "fedcbafedcba".into(), on: false }];
        let list = flip_skill(&s, "fedcbafedcba", &own, &[]);
        assert_eq!(list, own);
        assert_eq!(skill_switch(&s, "fedcbafedcba", &own, &list), SkillSwitch { on: false, unsaved: true });
        assert_eq!(flip_skill(&s, "fedcbafedcba", &own, &list), []);
    }
}
