use hashstack_desktop::model::{self, CardSource, LayerKind, Mode, Status};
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

fn parse(json: &str) -> Result<Status, serde_json::Error> {
    serde_json::from_str(json)
}

#[test]
fn parses_status_json() {
    let s = parse(FIXTURE).unwrap();
    let category = |id: &str| s.stack.categories.iter().find(|c| c.id == id).unwrap();
    let design = category("design");
    assert_eq!((&design.mode, design.mode_title.as_str()), (&Mode::Preset("frontend-design-unslop".into()), "frontend-design + unslop"));
    assert_eq!(design.presets.iter().filter(|p| p.recommended).map(|p| p.id.as_str()).collect::<Vec<_>>(), ["frontend-design-unslop"]);
    let picked: Vec<_> = design
        .sources
        .iter()
        .flat_map(|x| if let CardSource::SkillsCli { skills, .. } = x { skills.as_slice() } else { &[] })
        .filter(|k| design.picks.contains(&k.skill))
        .map(|k| (k.dir.as_str(), k.state.as_str()))
        .collect();
    assert_eq!(picked, [("frontend-design", "enabled"), ("unslop", "enabled")]);
    let coding = category("coding");
    assert_eq!((&coding.mode, coding.mode_title.as_str(), coding.picks.len()), (&Mode::OwnMix, "Your own mix", 2));
    let hardware = category("hardware");
    assert_eq!((&hardware.mode, hardware.mode_title.as_str()), (&Mode::Off, "Off"));
    let release = category("release");
    assert!(!release.coming_soon);
    assert_eq!(release.presets.iter().find(|p| p.recommended).map(|p| (p.id.as_str(), p.title.as_str())), Some(("ci-optimization", "ci-optimization")));
    // No shipped category is coming soon today, so flip the first one (design) to check the flag parses.
    let soon = parse(&FIXTURE.replacen("\"comingSoon\": false", "\"comingSoon\": true", 1)).unwrap();
    assert!(soon.stack.categories.iter().find(|c| c.id == "design").unwrap().coming_soon);
    assert!(matches!(s.connectors.iter().find(|c| c.name == "themespace").unwrap().source, CardSource::Manual { .. }), "themespace is manual-only");
    assert!(s.core.bytes > 0);
    let claude = s.agents.iter().find(|a| a.name == "claude").unwrap();
    assert!(claude.found && claude.rules_ok == Some(true), "populated set up Claude's rules");
}

#[test]
fn parses_every_scenario() {
    for (name, json) in SCENARIOS {
        let s = parse(json).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert!(!s.stack.categories.is_empty() && !s.connectors.is_empty(), "{name}");
        assert_eq!(s.layers[0].kind, LayerKind::Core, "{name}");
        // An agent that isn't found has no rules to be fine.
        assert!(s.agents.iter().all(|a| a.found || a.rules_ok != Some(true)), "{name}");
    }
}

#[test]
fn the_clis_patterns_mean_the_same_here() {
    for (_, json) in SCENARIOS {
        let s = parse(json).unwrap();
        let rules = &s.deploy_rules;
        for pattern in [&s.profile_rules.name, &rules.name, &rules.secret_key, &rules.looks_secret].into_iter().chain(rules.refs.iter().map(|r| &r.pattern)) {
            assert!(!model::matches(pattern, " "), "{pattern}");
        }
        assert!(model::matches(&s.profile_rules.name, "client-x") && !model::matches(&s.profile_rules.name, "Client X"));
        let keychain = &rules.refs.iter().find(|r| r.pattern.contains("keychain")).unwrap().pattern;
        assert!(model::matches(keychain, "keychain:web/deploy") && !model::matches(keychain, "keychain:gerät"), "JavaScript's \\w is ASCII");
    }
}

#[test]
fn unreadable_or_foreign_json_is_an_error_not_a_panic() {
    assert!(parse("not json").is_err());
    assert!(parse("{}").is_err());
    assert!(parse(r#"{"bundles": []}"#).is_err(), "the old shape is refused, not misread");
}

#[test]
fn layers_put_the_core_first_and_account_for_every_byte() {
    let s = parse(FIXTURE).unwrap();
    let layers = &s.layers;
    assert_eq!(layers[0].kind, LayerKind::Core);
    let skill_bytes: u64 = s.skills.iter().map(|k| k.bytes).sum();
    let total: u64 = layers.iter().map(|l| l.bytes).sum();
    assert_eq!(total, s.core.bytes + s.core.overlay_bytes + skill_bytes);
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
fn labels_are_the_generated_words() {
    // The CLI sends the same words src/words.ts generates here, for every agent and rules state.
    for (name, json) in SCENARIOS {
        for a in parse(json).unwrap().agents {
            assert_eq!(words::agent(&a.name), Some(a.label.as_str()), "{name}");
            assert_eq!(a.rules.as_deref().and_then(words::rules), a.rules_label.as_deref(), "{name}");
        }
    }
    assert_eq!(words::agent("agy"), Some("Antigravity"));
    assert_eq!(words::rules("projectLevel"), Some("Rules live in each project"));
}

#[test]
fn numbers_read_like_the_web_panel() {
    assert_eq!(model::thousands(3464), "3,464");
    assert_eq!(model::thousands(783), "783");
    assert_eq!(model::thousands(1_234_567), "1,234,567");
}

#[test]
fn layer_tokens_are_the_clis() {
    let s = parse(FIXTURE).unwrap();
    let core = &s.layers[0];
    // The CLI's count (about four bytes a token), passed through, not recomputed.
    assert_eq!((core.bytes, core.tokens), (s.core.bytes, (s.core.bytes as f64 / 4.0).round() as u64));
    assert!(s.layers.iter().all(|l| l.tokens > 0));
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
                "folders" => round_trip::<Vec<model::FolderListed>>(&path, &json),
                other => panic!("{}: no model type for the golden {other}", path.display()),
            }
            read += 1;
        }
    }
    assert!(read >= 36, "every scenario's goldens were read ({read})");
}
