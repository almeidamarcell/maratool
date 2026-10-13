#![allow(dead_code)]
//! Replays the session fixtures (fixtures/sessions) through the Rust engine
//! and compares the observable state after every command.
//!
//! A fixture is JSON lines: a header (model, session, timezone, the
//! settle time after power-on, the table of host math results and, for
//! editor sessions, the opcode table), then one record per command. The
//! first record lists every observable value (see `rpn_core::snapshot`); later
//! records list what changed (`set`) and what is no longer shown (`unset`).
//! `save` records carry the memory file text and editor records the program
//! listing.
//!
//! Host math comes from the fixture's table, so native replays are exact
//! whatever the platform's own math library does. A call missing from the
//! table is reported as a divergence.

use rpn_core::host::{DateParts, Host, PortableHost};
use rpn_core::snapshot::Snapshot;
use rpn_core::{Calculator, EditorCommand, Model};
use serde_json::{Map, Value};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::rc::Rc;

pub fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// Answers host-math calls from a fixture's table.
pub struct FixtureHost {
    table: HashMap<String, u64>,
    misses: Rc<RefCell<Vec<String>>>,
    used: Rc<RefCell<HashSet<String>>>,
}

impl FixtureHost {
    fn lookup(&self, name: &str, args: &[f64]) -> f64 {
        let key = format!(
            "{name}:{}",
            args.iter()
                .map(|a| {
                    // The table writes every NaN as the canonical one.
                    let bits = if a.is_nan() {
                        0x7ff8_0000_0000_0000
                    } else {
                        a.to_bits()
                    };
                    format!("{bits:016x}")
                })
                .collect::<Vec<_>>()
                .join(",")
        );
        match self.table.get(&key) {
            Some(bits) => {
                self.used.borrow_mut().insert(key);
                f64::from_bits(*bits)
            }
            None => {
                self.misses.borrow_mut().push(key);
                f64::NAN
            }
        }
    }
}

impl Host for FixtureHost {
    fn log(&self, x: f64) -> f64 {
        self.lookup("log", &[x])
    }
    fn exp(&self, x: f64) -> f64 {
        self.lookup("exp", &[x])
    }
    fn pow(&self, x: f64, y: f64) -> f64 {
        self.lookup("pow", &[x, y])
    }
    fn sin(&self, x: f64) -> f64 {
        self.lookup("sin", &[x])
    }
    fn cos(&self, x: f64) -> f64 {
        self.lookup("cos", &[x])
    }
    fn atan2(&self, y: f64, x: f64) -> f64 {
        self.lookup("atan2", &[y, x])
    }
    fn asin(&self, x: f64) -> f64 {
        self.lookup("asin", &[x])
    }
    fn acos(&self, x: f64) -> f64 {
        self.lookup("acos", &[x])
    }
    fn atan(&self, x: f64) -> f64 {
        self.lookup("atan", &[x])
    }
    // Native replays cover the UTC fixtures; the portable host computes UTC
    // dates.
    fn date_at_noon(&self, year: f64, month0: f64, day: f64) -> f64 {
        PortableHost.date_at_noon(year, month0, day)
    }
    fn date_parts(&self, t: f64) -> DateParts {
        PortableHost.date_parts(t)
    }
    fn date_set_day(&self, t: f64, day: f64) -> f64 {
        PortableHost.date_set_day(t, day)
    }
}

fn hex_bits(v: &Value) -> u64 {
    u64::from_str_radix(v.as_str().expect("hex string"), 16).expect("hex bits")
}

pub fn model_dir(model: Model) -> &'static str {
    match model {
        Model::Hp12c => "12c",
        Model::Hp15c => "15c",
    }
}

/// Rewrites every JSON number as an f64 so `100` and `100.0` compare equal.
fn norm(v: &Value) -> Value {
    match v {
        Value::Number(n) => serde_json::json!(n.as_f64().expect("finite")),
        Value::Array(a) => Value::Array(a.iter().map(norm).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), norm(v))).collect()),
        other => other.clone(),
    }
}

/// An engine value in the fixture encoding.
pub fn encoded(v: &rpn_core::snapshot::Value) -> Value {
    serde_json::from_str(&v.to_fixture_json()).expect("valid json")
}

/// A fixture number (decoding the strings used for NaN, the infinities and
/// negative zero).
pub fn decode_num(v: &Value) -> f64 {
    match v {
        Value::Number(n) => n.as_f64().expect("number"),
        Value::String(s) => match s.as_str() {
            "NaN" => f64::NAN,
            "Infinity" => f64::INFINITY,
            "-Infinity" => f64::NEG_INFINITY,
            "-0" => -0.0,
            other => panic!("not a number: {other}"),
        },
        other => panic!("not a number: {other}"),
    }
}

/// Differences between a snapshot and the expected observable state.
fn compare(snap: &Snapshot, want: &Map<String, Value>) -> Vec<String> {
    let mut diffs = Vec::new();
    for (k, v) in &snap.fields {
        let got = encoded(v);
        match want.get(*k) {
            Some(w) if norm(w) == norm(&got) => {}
            Some(w) => diffs.push(format!("{k}: expected {w}, got {got}")),
            None => diffs.push(format!("{k}: not expected, got {got}")),
        }
    }
    for k in want.keys() {
        if snap.get(k).is_none() {
            diffs.push(format!("{k}: missing, expected {}", want[k]));
        }
    }
    diffs
}

/// An `editor ...` fixture command as the engine's editor command.
pub fn editor_command(args: &str) -> EditorCommand {
    let parts: Vec<&str> = args.split(' ').collect();
    let addr = |i: usize| -> i32 { parts[i].parse().expect("editor address") };
    match parts[0] {
        "runstop" => EditorCommand::RunStop,
        "sst" => EditorCommand::Step,
        "poke" => EditorCommand::Store {
            line: addr(1),
            step: parts[2].to_string(),
        },
        "set_ip" => EditorCommand::SetLine(addr(1)),
        "ins" => EditorCommand::Insert(addr(1)),
        "del" => EditorCommand::Delete(addr(1)),
        other => panic!("unknown editor command {other}"),
    }
}

/// Differences between the engine's step table and a fixture header's
/// `opcode_table` (which names the sizes `ram_size`, `opcode_size`,
/// `addr_size` and `instr_tokens`).
pub fn compare_opcode_table(calc: &Calculator, want: &Value) -> Vec<String> {
    let t = calc.step_table();
    let mut diffs = Vec::new();
    let mut check = |what: &str, got: Value, want: &Value| {
        if norm(&got) != norm(want) {
            diffs.push(format!("opcode table {what}: expected {want}, got {got}"));
        }
    };
    check("ram_size", serde_json::json!(t.lines), &want["ram_size"]);
    check(
        "opcode_size",
        serde_json::json!(t.key_digits),
        &want["opcode_size"],
    );
    check(
        "addr_size",
        serde_json::json!(t.line_digits),
        &want["addr_size"],
    );
    check(
        "instr_tokens",
        serde_json::json!(t.max_keys),
        &want["instr_tokens"],
    );
    check("entries", serde_json::json!(t.entries), &want["entries"]);
    // The mnemonic map is a lookup table: its order carries no meaning.
    let sorted = |v: Value| {
        let mut a = v.as_array().cloned().unwrap_or_default();
        a.sort_by_key(|e| e.to_string());
        Value::Array(a)
    };
    check(
        "by_mnemonic",
        sorted(serde_json::json!(t.by_mnemonic)),
        &sorted(want["by_mnemonic"].clone()),
    );
    diffs
}

/// Differences between the engine's program listing and a record's
/// `listing` (the mnemonic of every line from line 1).
fn compare_listing(calc: &Calculator, want: &Value) -> Vec<String> {
    let got: Vec<Value> = calc
        .program_listing()
        .mnemonics
        .into_iter()
        .skip(1)
        .map(Value::String)
        .collect();
    let empty = Vec::new();
    let w = want.as_array().unwrap_or(&empty);
    if got == *w {
        return Vec::new();
    }
    let i = (0..got.len().max(w.len()))
        .find(|&i| got.get(i) != w.get(i))
        .unwrap_or(0);
    vec![format!(
        "listing line {}: expected {:?}, got {:?}",
        i + 1,
        w.get(i),
        got.get(i)
    )]
}

/// One replayed command: the fixture's record and the observable state it
/// expects, the engine's snapshot, and the differences found.
pub struct Step {
    pub index: usize,
    pub cmd: String,
    pub record: Value,
    pub want: Map<String, Value>,
    pub got: Snapshot,
    pub diffs: Vec<String>,
}

impl Step {
    /// The expected display text.
    pub fn want_display(&self) -> &str {
        self.want["display.text"].as_str().unwrap_or_default()
    }

    /// The engine's display text.
    pub fn got_display(&self) -> &str {
        match self.got.get("display.text") {
            Some(rpn_core::snapshot::Value::Text(s)) => s,
            _ => "",
        }
    }

    /// An expected value in the fixture encoding (null when not shown).
    pub fn want_field(&self, field: &str) -> Value {
        self.want.get(field).cloned().unwrap_or(Value::Null)
    }

    /// An engine value in the fixture encoding (null when not shown).
    pub fn got_field(&self, field: &str) -> Value {
        self.got.get(field).map_or(Value::Null, encoded)
    }

    /// An engine value that is a number.
    pub fn got_num(&self, field: &str) -> f64 {
        decode_num(&self.got_field(field))
    }

    /// An engine value that is a list of numbers.
    pub fn got_nums(&self, field: &str) -> Vec<f64> {
        match self.got_field(field) {
            Value::Array(items) => items.iter().map(decode_num).collect(),
            other => panic!("{field} is {other}"),
        }
    }
}

/// The commands of a session script (`fixtures/sessions/<model>/<name>.keys`)
/// with the comment of the line each comes from. One command per line, `#`
/// starts a comment:
///
/// ```text
/// key <code>      press a key (row and column, digits 0-9)
/// wait <ms>       advance virtual time
/// save            export memory (the record carries the file text)
/// load <file>     import memory from files/<file>
/// pace <ms>       from here on, follow every key with `wait <ms>`
/// editor <cmd>    a program editor command: runstop | sst |
///                 poke <line> <opcode> | set_ip <line> | ins <line> |
///                 del <line>
/// ```
pub fn session_script(model: Model, session: &str) -> Vec<(String, String)> {
    let path = repo_root()
        .join("fixtures/sessions")
        .join(model_dir(model))
        .join(format!("{session}.keys"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let mut out = Vec::new();
    let mut pace = 0.0;
    let number = |w: Option<&&str>| -> f64 {
        w.and_then(|w| w.parse().ok())
            .unwrap_or_else(|| panic!("{}: bad number in {w:?}", path.display()))
    };
    for raw in text.lines() {
        let (body, comment) = raw.split_once('#').unwrap_or((raw, ""));
        let words: Vec<&str> = body.split_whitespace().collect();
        let Some(&op) = words.first() else {
            continue;
        };
        let cmd = match op {
            "pace" => {
                pace = number(words.get(1));
                continue;
            }
            "key" | "wait" => format!("{op} {}", number(words.get(1))),
            _ => words.join(" "),
        };
        out.push((cmd, comment.trim().to_string()));
        if op == "key" && pace > 0.0 {
            out.push((format!("wait {pace}"), String::new()));
        }
    }
    out
}

/// Replays one fixture file and hands every step to `visit`. Returns the
/// entries of the fixture's math table the engine never asked for.
pub fn replay_steps(model: Model, path: &Path, mut visit: impl FnMut(Step)) -> Vec<String> {
    let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let mut lines = text
        .lines()
        .map(|l| serde_json::from_str::<Value>(l).expect("json line"));
    let header = lines.next().expect("header");
    let name = path.file_name().unwrap().to_string_lossy().to_string();
    assert_eq!(header["model"], model_dir(model), "{name}: model");
    assert_eq!(
        header["timezone"], "UTC",
        "{name}: native replays use UTC dates"
    );

    let mut table = HashMap::new();
    if let Some(math) = header["math"].as_object() {
        for (fname, entries) in math {
            for e in entries.as_array().expect("pairs") {
                table.insert(
                    format!("{fname}:{}", e[0].as_str().unwrap()),
                    hex_bits(&e[1]),
                );
            }
        }
    }
    let misses = Rc::new(RefCell::new(Vec::new()));
    let used = Rc::new(RefCell::new(HashSet::new()));
    let expected_calls: Vec<String> = table.keys().cloned().collect();
    let host = FixtureHost {
        table,
        misses: misses.clone(),
        used: used.clone(),
    };
    let mut calc = Calculator::new(model, Box::new(host));
    calc.advance(header["settle_ms"].as_f64().expect("settle_ms"), 10_000);
    if let Some(table) = header.get("opcode_table") {
        let diffs = compare_opcode_table(&calc, table);
        assert!(diffs.is_empty(), "{name}: {}", diffs.join("\n  "));
    }

    let mut want = Map::new();
    let files = repo_root()
        .join("fixtures/sessions")
        .join(model_dir(model))
        .join("files");
    for (i, record) in lines.enumerate() {
        let cmd = record["cmd"].as_str().expect("cmd").to_string();
        let (op, arg) = cmd.split_once(' ').unwrap_or((cmd.as_str(), ""));
        let mut memory = None;
        match op {
            "key" => calc.press(arg.parse().expect("key code")),
            "wait" => {
                calc.advance(arg.parse().expect("ms"), 10_000);
            }
            "save" => memory = Some(calc.save_memory()),
            "load" => {
                let text = std::fs::read_to_string(files.join(arg)).expect("memory file");
                // A refused file leaves the calculator as it was; the page
                // reports the error.
                let _ = calc.load_memory(&text);
            }
            "editor" => {
                calc.editor(&editor_command(arg));
            }
            other => panic!("{name}: unknown command {other}"),
        }
        calc.advance(0.0, 10_000);
        if let Some(set) = record.get("set").and_then(Value::as_object) {
            for (k, v) in set {
                want.insert(k.clone(), v.clone());
            }
        }
        if let Some(unset) = record.get("unset").and_then(Value::as_array) {
            for k in unset {
                want.remove(k.as_str().expect("key"));
            }
        }
        let got = calc.snapshot();
        let mut diffs = compare(&got, &want);
        if let Some(listing) = record.get("listing") {
            diffs.extend(compare_listing(&calc, listing));
        }
        if let (Some(got), Some(want)) = (&memory, record.get("memory"))
            && got != want.as_str().unwrap_or_default()
        {
            let want = want.as_str().unwrap_or_default();
            let line = want
                .lines()
                .zip(got.lines())
                .position(|(a, b)| a != b)
                .unwrap_or(want.lines().count().min(got.lines().count()));
            diffs.push(format!(
                "memory differs at line {}: expected {:?}, got {:?}",
                line + 1,
                want.lines().nth(line),
                got.lines().nth(line)
            ));
        }
        if !misses.borrow().is_empty() {
            diffs.push(format!(
                "math missing from the fixture's table: {:?}",
                misses.borrow()
            ));
            misses.borrow_mut().clear();
        }
        visit(Step {
            index: i,
            cmd,
            record,
            want: want.clone(),
            got,
            diffs,
        });
    }

    let used = used.borrow();
    let mut skipped: Vec<String> = expected_calls
        .into_iter()
        .filter(|k| !used.contains(k))
        .collect();
    skipped.sort();
    skipped
}

/// Replays one fixture file. Panics with a precise report on the first
/// diverging command.
pub fn replay_file(model: Model, path: &Path) {
    let name = path.file_name().unwrap().to_string_lossy().to_string();
    let mut failure: Option<String> = None;
    let skipped = replay_steps(model, path, |step| {
        if failure.is_none() && !step.diffs.is_empty() {
            failure = Some(format!(
                "{name} command #{} `{}`:\n  {}",
                step.index,
                step.cmd,
                step.diffs.join("\n  ")
            ));
        }
    });
    if let Some(f) = failure {
        panic!("{f}");
    }
    // Every entry in the math table is used: an unused one means a
    // computation the session expects was left out.
    assert!(
        skipped.is_empty(),
        "{name}: math in the fixture's table the engine never computed: {skipped:?}"
    );
}

/// The fixture file of a session.
pub fn fixture(model: Model, session: &str) -> PathBuf {
    repo_root()
        .join("fixtures/sessions")
        .join(model_dir(model))
        .join(format!("{session}.jsonl"))
}

/// The sessions of a model (or, with `REPLAY_ONLY=name,...`, only the named
/// ones), sorted.
pub fn sessions(model: Model) -> Vec<String> {
    let only: Option<Vec<String>> = std::env::var("REPLAY_ONLY")
        .ok()
        .map(|v| v.split(',').map(str::to_string).collect());
    let dir = repo_root().join("fixtures/sessions").join(model_dir(model));
    let mut names: Vec<String> = std::fs::read_dir(&dir)
        .unwrap_or_else(|e| panic!("{}: {e}", dir.display()))
        .map(|e| e.expect("entry").path())
        .filter(|p| p.extension().is_some_and(|x| x == "jsonl"))
        .map(|p| p.file_stem().unwrap().to_string_lossy().to_string())
        .filter(|n| only.as_ref().is_none_or(|names| names.contains(n)))
        .collect();
    names.sort();
    assert!(!names.is_empty(), "no fixtures in {}", dir.display());
    names
}

/// Replays every fixture of a model.
pub fn replay_all(model: Model) {
    for session in sessions(model) {
        replay_file(model, &fixture(model, &session));
    }
}
