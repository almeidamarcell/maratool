mod common;

use rpn_core::Model;
use serde_json::Value;

#[test]
fn hp12c_sessions_replay() {
    common::replay_all(Model::Hp12c);
}

#[test]
fn hp15c_sessions_replay() {
    common::replay_all(Model::Hp15c);
}

/// Every fixture (also the ones for other timezones) runs exactly the
/// commands of its session script.
#[test]
fn fixtures_follow_their_session_scripts() {
    let root = common::repo_root().join("fixtures");
    let mut dirs = vec![root.join("sessions")];
    for zone in std::fs::read_dir(root.join("sessions-tz")).expect("sessions-tz") {
        dirs.push(zone.expect("entry").path());
    }
    let mut checked = 0;
    for dir in dirs {
        for model in [Model::Hp12c, Model::Hp15c] {
            let Ok(entries) = std::fs::read_dir(dir.join(common::model_dir(model))) else {
                continue;
            };
            for entry in entries {
                let path = entry.expect("entry").path();
                if path.extension().is_none_or(|x| x != "jsonl") {
                    continue;
                }
                let session = path.file_stem().unwrap().to_string_lossy().to_string();
                let text = std::fs::read_to_string(&path).expect("fixture");
                let recorded: Vec<String> = text
                    .lines()
                    .skip(1)
                    .map(|l| {
                        let v: Value = serde_json::from_str(l).expect("json");
                        v["cmd"].as_str().expect("cmd").to_string()
                    })
                    .collect();
                let script: Vec<String> = common::session_script(model, &session)
                    .into_iter()
                    .map(|(cmd, _)| cmd)
                    .collect();
                assert_eq!(recorded, script, "{}", path.display());
                checked += 1;
            }
        }
    }
    assert!(checked >= 47, "only {checked} fixtures");
}
