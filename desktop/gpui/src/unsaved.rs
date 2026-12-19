//! The one unsaved-changes store: the intents the pages collect, in the order
//! they were made, until they are applied as one batch. It holds them and
//! never computes what they do; the CLI's preview says that.

use crate::model::Intent;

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

    /// After a skill was removed: drops its own switch, which would have the whole batch refused.
    pub fn forget(&mut self, removed: &str) {
        self.0.retain(|x| !matches!(x, Intent::Disk { id, .. } if id == removed));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
