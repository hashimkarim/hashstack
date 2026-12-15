use hashstack_desktop::model::{self, Kind, LayerKind};

const FIXTURE: &str = include_str!("fixtures/state.json");

#[test]
fn parses_status_json() {
    let s = model::parse(FIXTURE).unwrap();
    let design = s.categories.iter().find(|c| c.name == "design").unwrap();
    assert!(design.on);
    assert_eq!(design.mode, "frontend-design + unslop");
    assert_eq!(design.recommended, Some(("frontend-design-unslop".into(), "frontend-design + unslop".into())));
    assert_eq!(design.skills, [("frontend-design".to_string(), true), ("unslop".to_string(), true)]);
    let coding = s.categories.iter().find(|c| c.name == "coding").unwrap();
    assert_eq!(coding.mode, "Custom");
    assert_eq!(coding.skills.len(), 2);
    let hardware = s.categories.iter().find(|c| c.name == "hardware").unwrap();
    assert!(!hardware.on && hardware.mode == "Off");
    assert!(s.categories.iter().find(|c| c.name == "release").unwrap().coming_soon);
    assert!(s.connectors.iter().all(|c| c.kind == Kind::Connector));
    assert!(!s.connectors.iter().find(|c| c.name == "themespace").unwrap().installs_something, "themespace is manual-only");
    assert!(s.core_bytes > 0);
}

#[test]
fn unreadable_or_foreign_json_is_an_error_not_a_panic() {
    assert!(model::parse("not json").is_err());
    assert!(model::parse("{}").is_err());
    assert!(model::parse(r#"{"bundles": []}"#).is_err(), "the old shape is refused, not misread");
}

#[test]
fn layers_put_the_core_first_and_account_for_every_byte() {
    let s = model::parse(FIXTURE).unwrap();
    let layers = model::layers(&s);
    assert_eq!(layers[0].kind, LayerKind::Core);
    let skill_bytes: u64 = s.skills.iter().map(|(_, b)| b).sum();
    let total: u64 = layers.iter().map(|l| l.bytes).sum();
    assert_eq!(total, s.core_bytes + s.overlay_bytes + skill_bytes);
    let design = layers.iter().find(|l| l.label == "Design").unwrap();
    assert_eq!(design.kind, LayerKind::Category);
    assert_eq!(design.skills, Some(2));
    let connector = layers.iter().find(|l| l.label == "Android Agent Lab").unwrap();
    assert_eq!((connector.kind, connector.skills), (LayerKind::Connector, Some(2)));
    // Groups after the core and overlay are largest first.
    let groups: Vec<u64> = layers.iter().skip_while(|l| matches!(l.kind, LayerKind::Core | LayerKind::Overlay)).map(|l| l.bytes).collect();
    assert!(groups.windows(2).all(|w| w[0] >= w[1]));
}

#[test]
fn words_and_commands_match_the_web_panel() {
    let s = model::parse(FIXTURE).unwrap();
    let get = |n: &str| s.categories.iter().chain(&s.connectors).find(|e| e.name == n).unwrap().clone();
    let design = get("design");
    assert_eq!(model::verb(&design), Some("Turn off"));
    assert_eq!(model::command(&design), ["stack", "set", "design", "off", "--yes"]);
    let academic = get("academic");
    assert_eq!(model::verb(&academic), Some("Turn on"));
    assert_eq!(model::command(&academic), ["stack", "set", "academic", "thesis-skills", "--yes"]);
    assert_eq!(model::state_label(&academic), "Off");
    assert_eq!(model::verb(&get("release")), None, "a coming-soon category has no switch");
    assert_eq!(model::state_label(&get("release")), "Coming soon");
    let themespace = get("themespace");
    assert_eq!(model::verb(&themespace), Some("Mark as connected"));
    assert_eq!(model::command(&themespace), ["connect", "themespace", "--yes"]);
    assert_eq!(model::state_label(&get("android-agent-lab")), "Connected");
    assert_eq!(model::command(&get("android-agent-lab")), ["disconnect", "android-agent-lab", "--yes"]);
}

#[test]
fn numbers_read_like_the_web_panel() {
    assert_eq!(model::thousands(3464), "3,464");
    assert_eq!(model::thousands(783), "783");
    assert_eq!(model::thousands(1_234_567), "1,234,567");
    assert_eq!(model::tokens(13_856), 3464);
}
