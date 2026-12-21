//! hashstack's own files: where they live, reading and writing them as JSON,
//! and the timestamp ids backups are named by. A syntax error names only the
//! file, never its text.

use crate::fs::{self, R};
use crate::js;
use crate::json::{self, Json};
use crate::join;

/// `~/.config/hashstack`.
pub fn config_dir(home: &str) -> String { join!(home, ".config", "hashstack") }

pub fn parse_json(text: &str, at: &str) -> R<Json> { json::parse(text).ok_or_else(|| format!("{at}: not valid JSON").into()) }
pub fn read_json(p: &str) -> R<Json> { parse_json(&fs::read(p)?, p) }
/// A JSON file that may be missing or broken: either way, None.
pub fn try_json(p: &str) -> Option<Json> { json::parse(&fs::read(p).ok()?) }

/// Writes `text` through a `.part` file and a rename, so a crash never leaves half a file.
pub fn write_text(path: &str, text: &str) -> R<()> {
    fs::mkdirs_for(path)?;
    let part = format!("{path}.part");
    fs::write(&part, text)?;
    fs::rename(&part, path)
}
/// JSON with every object's keys sorted, so one value hashes the same however its keys were ordered.
pub fn canonical(v: &Json) -> String {
    match v {
        Json::Arr(l) => format!("[{}]", l.iter().map(canonical).collect::<Vec<_>>().join(",")),
        Json::Obj(o) => {
            let mut keys: Vec<String> = o.keys().cloned().collect();
            js::sort(&mut keys);
            format!("{{{}}}", keys.iter().map(|k| format!("{}:{}", json::quote(k), o.get(k).map_or(String::new(), canonical))).collect::<Vec<_>>().join(","))
        }
        _ => v.compact(),
    }
}

pub fn write_json(path: &str, value: impl Into<Json>) -> R<()> { write_text(path, &format!("{}\n", value.into().pretty())) }

/// A timestamp id (`2026-12-15T10-00-00-000Z`, plus `suffix`) that no entry in `dir` has yet.
pub fn stamp_id(dir: &str, suffix: &str) -> String {
    let mut ms = js::now_ms();
    loop {
        let id = format!("{}{suffix}", js::iso(ms).replace([':', '.'], "-"));
        if !fs::exists(&join!(dir, id)) { return id }
        ms = js::now_ms() + 1;
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn one_value_hashes_the_same_however_its_keys_are_ordered() {
        let a = crate::json::parse(r#"{"b":[{"y":1,"x":null}],"a":"z"}"#).unwrap();
        assert_eq!(super::canonical(&a), r#"{"a":"z","b":[{"x":null,"y":1}]}"#);
    }
}
