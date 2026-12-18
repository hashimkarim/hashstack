use hashstack_desktop::model::{self, Kind, LayerKind};
use hashstack_desktop::words;

// The goldens the CLI generates (tests/panel-contract.test.ts): the model reads what `status --json` really prints.
const FIXTURE: &str = include_str!("../../../tests/fixtures/panel/scenarios/populated/status.json");
const SCENARIOS: [(&str, &str); 6] = [
    ("fresh", include_str!("../../../tests/fixtures/panel/scenarios/fresh/status.json")),
    ("populated", FIXTURE),
    ("conflicts", include_str!("../../../tests/fixtures/panel/scenarios/conflicts/status.json")),
    ("interrupted", include_str!("../../../tests/fixtures/panel/scenarios/interrupted/status.json")),
    ("offline", include_str!("../../../tests/fixtures/panel/scenarios/offline/status.json")),
    ("protected", include_str!("../../../tests/fixtures/panel/scenarios/protected/status.json")),
];

#[test]
fn parses_status_json() {
    let s = model::parse(FIXTURE).unwrap();
    let design = s.categories.iter().find(|c| c.name == "design").unwrap();
    assert!(design.on);
    assert_eq!(design.mode, "frontend-design + unslop");
    assert_eq!(design.recommended, Some(("frontend-design-unslop".into(), "frontend-design + unslop".into())));
    assert_eq!(design.skills, [("frontend-design".to_string(), true), ("unslop".to_string(), true)]);
    let coding = s.categories.iter().find(|c| c.name == "coding").unwrap();
    assert_eq!(coding.mode, "Your own mix");
    assert_eq!(coding.skills.len(), 2);
    let hardware = s.categories.iter().find(|c| c.name == "hardware").unwrap();
    assert!(!hardware.on && hardware.mode == "Off");
    let release = s.categories.iter().find(|c| c.name == "release").unwrap();
    assert!(!release.coming_soon);
    assert_eq!(release.recommended, Some(("ci-optimization".into(), "ci-optimization".into())));
    // No shipped category is coming soon today, so flip the first one (design) to check the flag parses.
    let soon = model::parse(&FIXTURE.replacen("\"comingSoon\": false", "\"comingSoon\": true", 1)).unwrap();
    assert!(soon.categories.iter().find(|c| c.name == "design").unwrap().coming_soon);
    assert!(s.connectors.iter().all(|c| c.kind == Kind::Connector));
    assert!(!s.connectors.iter().find(|c| c.name == "themespace").unwrap().installs_something, "themespace is manual-only");
    assert!(s.core_bytes > 0);
    let claude = s.agents.iter().find(|a| a.name == "claude").unwrap();
    assert!(claude.found && claude.rules_ok, "populated set up Claude's rules");
}

#[test]
fn parses_every_scenario() {
    for (name, json) in SCENARIOS {
        let s = model::parse(json).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert!(!s.categories.is_empty() && !s.connectors.is_empty(), "{name}");
        assert_eq!(s.layers[0].kind, LayerKind::Core, "{name}");
        // An agent that isn't found has no rules to be fine.
        assert!(s.agents.iter().all(|a| a.found || !a.rules_ok), "{name}");
    }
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
    assert_eq!(model::verb(&get("release")), Some("Turn on"));
    assert_eq!(model::state_label(&get("release")), "Off");
    // No shipped category is coming soon today; the label and the missing switch still hold for one.
    let mut soon = get("release");
    soon.coming_soon = true;
    assert_eq!(model::verb(&soon), None, "a coming-soon category has no switch");
    assert_eq!(model::state_label(&soon), "Coming soon");
    let themespace = get("themespace");
    assert_eq!(model::verb(&themespace), Some("Mark as connected"));
    assert_eq!(model::command(&themespace), ["connector", "on", "themespace", "--yes"]);
    assert_eq!(model::verb(&get("android-agent-lab")), Some("Turn off"));
    assert_eq!(model::state_label(&get("android-agent-lab")), "On");
    assert_eq!(model::command(&get("android-agent-lab")), ["connector", "off", "android-agent-lab", "--yes"]);
    // Labels come from the generated words (src/words.ts), not hand-kept strings.
    assert_eq!(model::agent_label("gemini"), words::agent("gemini").unwrap());
    assert_eq!(model::agent_label("agy"), "Antigravity");
    assert_eq!(model::rules_label("setUp"), words::rules("setUp").unwrap());
    assert_eq!(model::rules_label("projectLevel"), "Rules live in each project");
    assert!(!model::confirm_text(&design).contains("parked"), "{}", model::confirm_text(&design));
}

#[test]
fn numbers_read_like_the_web_panel() {
    assert_eq!(model::thousands(3464), "3,464");
    assert_eq!(model::thousands(783), "783");
    assert_eq!(model::thousands(1_234_567), "1,234,567");
}

#[test]
fn layer_tokens_are_the_clis() {
    let s = model::parse(FIXTURE).unwrap();
    let core = &model::layers(&s)[0];
    // The CLI's count (about four bytes a token), passed through, not recomputed.
    assert_eq!((core.bytes, core.tokens), (s.core_bytes, (s.core_bytes as f64 / 4.0).round() as u64));
    assert!(model::layers(&s).iter().all(|l| l.tokens > 0));
}

/// Parses `json` as `T`, and proves `T` holds every field: writing it back gives the same JSON.
fn round_trip<T: serde::de::DeserializeOwned + serde::Serialize>(path: &std::path::Path, json: &str) {
    let typed: T = serde_json::from_str(json).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let original: serde_json::Value = serde_json::from_str(json).unwrap();
    assert_eq!(serde_json::to_value(&typed).unwrap(), original, "{} has a field the model doesn't keep", path.display());
}

#[test]
fn parses_every_golden() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/panel/scenarios");
    let mut read = 0;
    for scenario in std::fs::read_dir(&root).unwrap() {
        for file in std::fs::read_dir(scenario.unwrap().path()).unwrap() {
            let path = file.unwrap().path();
            let json = std::fs::read_to_string(&path).unwrap();
            let name = path.file_stem().unwrap().to_str().unwrap();
            // A golden with no type here fails: a new CLI output gets its model first.
            match name {
                "status" => round_trip::<model::Status>(&path, &json),
                "skills" => round_trip::<Vec<model::ListedRow>>(&path, &json),
                "plugins" => round_trip::<Vec<model::PluginListed>>(&path, &json),
                "sources" => round_trip::<Vec<model::SourceListing>>(&path, &json),
                n if n.starts_with("sources-") => round_trip::<model::SourceListing>(&path, &json),
                n if n.starts_with("compare-") => round_trip::<model::Compared>(&path, &json),
                n if n.starts_with("steps-") => round_trip::<model::Steps>(&path, &json),
                n if n.starts_with("show-") => round_trip::<model::SkillShown>(&path, &json),
                "health" => round_trip::<model::Health>(&path, &json),
                other => panic!("{}: no model type for the golden {other}", path.display()),
            }
            read += 1;
        }
    }
    assert!(read >= 36, "every scenario's goldens were read ({read})");
}
