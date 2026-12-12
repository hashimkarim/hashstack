use hashstack_desktop::model::{self, Kind, LayerKind};

const FIXTURE: &str = include_str!("fixtures/state.json");

#[test]
fn parses_status_json() {
    let s = model::parse(FIXTURE).unwrap();
    assert!(s.bundles.iter().any(|b| b.name == "coding" && b.on && b.installs_something));
    let hardware = s.bundles.iter().find(|b| b.name == "hardware").unwrap();
    assert!(!hardware.installs_something, "hardware is manual-only");
    assert!(s.connectors.iter().all(|c| c.kind == Kind::Connector));
    assert!(s.core_bytes > 0);
}

#[test]
fn unreadable_or_foreign_json_is_an_error_not_a_panic() {
    assert!(model::parse("not json").is_err());
    assert!(model::parse("{}").is_err());
}

#[test]
fn layers_put_the_core_first_and_account_for_every_byte() {
    let s = model::parse(FIXTURE).unwrap();
    let layers = model::layers(&s);
    assert_eq!(layers[0].kind, LayerKind::Core);
    let skill_bytes: u64 = s.skills.iter().map(|(_, b)| b).sum();
    let total: u64 = layers.iter().map(|l| l.bytes).sum();
    assert_eq!(total, s.core_bytes + s.overlay_bytes + skill_bytes);
    let coding = layers.iter().find(|l| l.label == "Coding workflow").unwrap();
    assert_eq!(coding.kind, LayerKind::Bundle);
    assert_eq!(coding.skills, Some(11));
    // Groups after the core and overlay are largest first.
    let groups: Vec<u64> = layers.iter().skip_while(|l| matches!(l.kind, LayerKind::Core | LayerKind::Overlay)).map(|l| l.bytes).collect();
    assert!(groups.windows(2).all(|w| w[0] >= w[1]));
}

#[test]
fn words_and_commands_match_the_web_panel() {
    let s = model::parse(FIXTURE).unwrap();
    let get = |n: &str| s.bundles.iter().chain(&s.connectors).find(|e| e.name == n).unwrap().clone();
    let coding = get("coding");
    assert_eq!(model::verb(&coding), "Turn off");
    assert_eq!(model::command(&coding), ["disable", "coding", "--yes"]);
    let academic = get("academic");
    assert_eq!(model::verb(&academic), "Mark as on");
    assert_eq!(model::command(&academic), ["enable", "academic", "--yes"]);
    let themespace = get("themespace");
    assert_eq!(model::verb(&themespace), "Mark as connected");
    assert_eq!(model::command(&themespace), ["connect", "themespace", "--yes"]);
    assert_eq!(model::state_label(&get("android-agent-lab")), "Connected");
}

#[test]
fn numbers_read_like_the_web_panel() {
    assert_eq!(model::thousands(3464), "3,464");
    assert_eq!(model::thousands(783), "783");
    assert_eq!(model::thousands(1_234_567), "1,234,567");
    assert_eq!(model::tokens(13_856), 3464);
}
