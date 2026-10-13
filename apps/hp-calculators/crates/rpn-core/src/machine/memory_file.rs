//! Memory files: the calculator's memory as versioned JSON text.
//!
//! ```text
//! {
//!   "format": "hp-calculators/1",
//!   "model": "12c" | "15c",
//!   "stack": {"x", "y", "z", "t", "lastx"},
//!   "imaginary": {"x", "y", "z", "t", "lastx"},          15C
//!   "settings": {"notation": "fix" | "sci" | "eng", "digits": 0..10,
//!                "separator": "point" | "comma" | "indian",
//!                "begin", "dmy", "compound",               12C, booleans
//!                "angle": "deg" | "rad" | "grad", "user",  15C
//!                "fast", "feedback"},
//!   "flags": [bool; 10],                                   15C
//!   "registers": [...],
//!   "financial": {"n", "i", "pv", "pmt", "fv"},            12C
//!   "cash_flow_counts": [...],                             12C
//!   "index": ..., "random_seed": ...,                      15C
//!   "matrices": {"A": {"rows", "cols", "values"}, ...},    15C
//!   "result_matrix": "A" .. "E",                           15C
//!   "program": ["step", ...]
//! }
//! ```
//!
//! A stack or storage register holding a matrix descriptor (15C) is written
//! `"matrix A"` .. `"matrix E"`. The program lists the steps from line 1:
//! all 99 lines on the 12C, the lines in use on the 15C.
//!
//! Loading checks the format and the model and then applies each field it
//! knows. A field that is missing, of the wrong type or out of range leaves
//! the current value alone, so a hand-edited file loads as much as it can;
//! numbers that are not finite load as 0. The register count is the
//! calculator's own: extra registers in a file are ignored. The program
//! replaces program memory as a whole.

use super::Machine;
use super::hp15c::matrix::MatrixName;
use super::program::Step;
use super::settings::Separator;
use super::stack::{Cell, Slot, set_at};
use crate::js::json::{self, Value};
use crate::js::number::trim_js;
use crate::{AngleMode, LoadError, Model, Notation};

/// The format id written into every file.
pub const FORMAT: &str = "hp-calculators/1";

const STACK: [(&str, Slot); 5] = [
    ("x", Slot::X),
    ("y", Slot::Y),
    ("z", Slot::Z),
    ("t", Slot::T),
    ("lastx", Slot::LastX),
];
const FINANCIAL: [&str; 5] = ["n", "i", "pv", "pmt", "fv"];
const NOTATIONS: [(Notation, &str); 3] = [
    (Notation::Fix, "fix"),
    (Notation::Sci, "sci"),
    (Notation::Eng, "eng"),
];
const SEPARATORS: [(Separator, &str); 3] = [
    (Separator::Point, "point"),
    (Separator::Comma, "comma"),
    (Separator::Indian, "indian"),
];
const ANGLES: [(AngleMode, &str); 3] = [
    (AngleMode::Degrees, "deg"),
    (AngleMode::Radians, "rad"),
    (AngleMode::Grads, "grad"),
];
const MAX_DIGITS: i32 = 10;

fn model_name(model: Model) -> &'static str {
    match model {
        Model::Hp12c => "12c",
        Model::Hp15c => "15c",
    }
}

fn object(entries: Vec<(&str, Value)>) -> Value {
    Value::Object(
        entries
            .into_iter()
            .map(|(k, v)| (k.to_string(), v))
            .collect(),
    )
}

fn text(s: &str) -> Value {
    Value::Str(s.to_string())
}

/// The name of a setting's value.
fn name_of<T: PartialEq + Copy>(names: &[(T, &'static str)], v: T) -> Value {
    text(
        names
            .iter()
            .find(|(t, _)| *t == v)
            .map_or(names[0].1, |(_, n)| n),
    )
}

/// A register as written: a number, or (15C) `"matrix A"` for a matrix
/// descriptor.
fn register_value(model: Model, cell: Cell) -> Value {
    match MatrixName::from_descriptor(cell.re) {
        Some(m) if model == Model::Hp15c && cell.matrix => {
            Value::Str(format!("matrix {}", m.letter()))
        }
        _ => Value::Num(cell.re),
    }
}

pub(super) fn save(m: &Machine) -> String {
    let hp15c = m.model == Model::Hp15c;
    let held = |cell: Cell| register_value(m.model, cell);
    let nums = |v: &[f64]| Value::Array(v.iter().map(|x| Value::Num(*x)).collect());

    let mut entries = vec![
        ("format", text(FORMAT)),
        ("model", text(model_name(m.model))),
    ];
    entries.push((
        "stack",
        object(
            STACK
                .iter()
                .map(|&(k, slot)| (k, held(m.stack.get(slot))))
                .collect(),
        ),
    ));
    if hp15c {
        entries.push((
            "imaginary",
            object(
                STACK
                    .iter()
                    .map(|&(k, slot)| (k, Value::Num(m.stack.get(slot).im)))
                    .collect(),
            ),
        ));
    }
    let mut settings = vec![
        ("notation", name_of(&NOTATIONS, m.format.notation)),
        ("digits", Value::Num(f64::from(m.format.digits))),
        ("separator", name_of(&SEPARATORS, m.format.separator)),
    ];
    if hp15c {
        settings.push(("angle", name_of(&ANGLES, m.modes.angle)));
        settings.push(("user", Value::Bool(m.modes.user)));
    } else {
        settings.push(("begin", Value::Bool(m.modes.begin)));
        settings.push(("dmy", Value::Bool(m.modes.day_first)));
        settings.push(("compound", Value::Bool(m.modes.compound)));
    }
    settings.push(("fast", Value::Bool(m.modes.fast)));
    settings.push(("feedback", Value::Bool(m.modes.feedback)));
    entries.push(("settings", object(settings)));
    if hp15c {
        entries.push((
            "flags",
            Value::Array(m.regs.flags.iter().map(|&f| Value::Bool(f)).collect()),
        ));
    }
    entries.push((
        "registers",
        Value::Array(
            (0..m.regs.values.len())
                .map(|n| held(m.regs.cell(n)))
                .collect(),
        ),
    ));
    if hp15c {
        entries.push(("index", held(m.regs.index)));
        entries.push(("random_seed", Value::Num(m.random_seed)));
        entries.push((
            "matrices",
            object(
                MatrixName::ALL
                    .iter()
                    .map(|&name| {
                        let [rows, cols] = m.matrices.dims[name.index()];
                        (
                            letter_key(name),
                            object(vec![
                                ("rows", Value::Num(rows)),
                                ("cols", Value::Num(cols)),
                                ("values", nums(&m.matrices.values[name.index()])),
                            ]),
                        )
                    })
                    .collect(),
            ),
        ));
        entries.push((
            "result_matrix",
            Value::Str(m.matrices.result.letter().to_string()),
        ));
    } else {
        let fin = |i: usize| Value::Num(m.fin.tvm.get(i).copied().unwrap_or(0.0));
        entries.push((
            "financial",
            object(
                FINANCIAL
                    .iter()
                    .enumerate()
                    .map(|(i, &k)| (k, fin(i)))
                    .collect(),
            ),
        ));
        entries.push(("cash_flow_counts", nums(&m.fin.counts)));
    }
    entries.push((
        "program",
        Value::Array(
            m.used_steps()
                .iter()
                .map(|s| Value::Str(s.text()))
                .collect(),
        ),
    ));
    json::stringify_pretty(&object(entries))
}

/// The key of a matrix in the file.
fn letter_key(m: MatrixName) -> &'static str {
    ["A", "B", "C", "D", "E"][m.index()]
}

/// A number as stored: anything not finite becomes 0.
fn finite(v: &Value) -> Option<f64> {
    match v {
        Value::Num(x) => Some(if x.is_finite() { *x } else { 0.0 }),
        _ => None,
    }
}

fn whole(v: &Value, lo: i32, hi: i32) -> Option<i32> {
    match v {
        Value::Num(x) if x.fract() == 0.0 && *x >= f64::from(lo) && *x <= f64::from(hi) => {
            Some(*x as i32)
        }
        _ => None,
    }
}

fn boolean(v: &Value) -> Option<bool> {
    match v {
        Value::Bool(b) => Some(*b),
        _ => None,
    }
}

fn one_of<T: Copy>(v: &Value, names: &[(T, &str)]) -> Option<T> {
    match v {
        Value::Str(s) => names.iter().find(|(_, n)| n == s).map(|(t, _)| *t),
        _ => None,
    }
}

fn array(v: Option<&Value>) -> &[Value] {
    match v {
        Some(Value::Array(items)) => items,
        _ => &[],
    }
}

pub(super) fn load(m: &mut Machine, text: &str) -> Result<(), LoadError> {
    let Some(file @ Value::Object(_)) = json::parse(text) else {
        return Err(LoadError::NotJson);
    };
    if file.get("format") != Some(&Value::Str(FORMAT.to_string())) {
        return Err(LoadError::WrongFormat);
    }
    let expected = model_name(m.model);
    match file.get("model") {
        Some(Value::Str(found)) if found == expected => {}
        found => {
            return Err(LoadError::WrongModel {
                expected,
                found: match found {
                    Some(Value::Str(s)) => s.clone(),
                    _ => String::new(),
                },
            });
        }
    }
    let hp15c = m.model == Model::Hp15c;
    // A register value: a number, or (15C) a matrix descriptor.
    let held = |v: &Value| -> Option<(f64, bool)> {
        if let Some(x) = finite(v) {
            return Some((x, false));
        }
        match v {
            Value::Str(s) if hp15c => {
                let letter = s.strip_prefix("matrix ")?;
                let name = MatrixName::from_letter(letter)?;
                Some((name.descriptor(), true))
            }
            _ => None,
        }
    };

    if let Some(stack) = file.get("stack") {
        for (k, slot) in STACK {
            if let Some((v, matrix)) = stack.get(k).and_then(held) {
                let cell = m.stack.get_mut(slot);
                cell.re = v;
                cell.matrix = matrix;
            }
        }
    }
    if hp15c && let Some(imaginary) = file.get("imaginary") {
        for (k, slot) in STACK {
            if let Some(v) = imaginary.get(k).and_then(finite) {
                m.stack.get_mut(slot).im = v;
            }
        }
    }
    if let Some(s) = file.get("settings") {
        if let Some(v) = s.get("notation").and_then(|v| one_of(v, &NOTATIONS)) {
            m.format.notation = v;
        }
        if let Some(v) = s.get("digits").and_then(|v| whole(v, 0, MAX_DIGITS)) {
            m.format.digits = v as u8;
        }
        if let Some(v) = s.get("separator").and_then(|v| one_of(v, &SEPARATORS)) {
            m.format.separator = v;
        }
        if let Some(v) = s.get("fast").and_then(boolean) {
            m.modes.fast = v;
        }
        if let Some(v) = s.get("feedback").and_then(boolean) {
            m.modes.feedback = v;
        }
        if hp15c {
            if let Some(v) = s.get("angle").and_then(|v| one_of(v, &ANGLES)) {
                m.modes.angle = v;
            }
            if let Some(v) = s.get("user").and_then(boolean) {
                m.modes.user = v;
            }
        } else {
            if let Some(v) = s.get("begin").and_then(boolean) {
                m.modes.begin = v;
            }
            if let Some(v) = s.get("dmy").and_then(boolean) {
                m.modes.day_first = v;
            }
            if let Some(v) = s.get("compound").and_then(boolean) {
                m.modes.compound = v;
            }
        }
    }
    let count = m.regs.values.len();
    for (n, item) in array(file.get("registers")).iter().enumerate().take(count) {
        if let Some((v, matrix)) = held(item) {
            m.regs.values[n] = v;
            set_at(&mut m.regs.matrix, n, matrix, false);
        }
    }

    if hp15c {
        for (slot, item) in m.regs.flags.iter_mut().zip(array(file.get("flags"))) {
            if let Some(b) = boolean(item) {
                *slot = b;
            }
        }
        if let Some((v, matrix)) = file.get("index").and_then(held) {
            m.regs.index.re = v;
            m.regs.index.matrix = matrix;
        }
        if let Some(v) = file.get("random_seed").and_then(finite) {
            m.random_seed = v;
        }
        if let Some(matrices) = file.get("matrices") {
            for name in MatrixName::ALL {
                let Some(matrix) = matrices.get(letter_key(name)) else {
                    continue;
                };
                for (k, key) in ["rows", "cols"].into_iter().enumerate() {
                    if let Some(v) = matrix.get(key).and_then(finite) {
                        m.matrices.dims[name.index()][k] = v;
                    }
                }
                let values = array(matrix.get("values"));
                let target = &mut m.matrices.values[name.index()];
                if target.len() < values.len() {
                    target.resize(values.len(), 0.0);
                }
                for (slot, item) in target.iter_mut().zip(values) {
                    if let Some(v) = finite(item) {
                        *slot = v;
                    }
                }
            }
        }
        if let Some(Value::Str(s)) = file.get("result_matrix")
            && let Some(name) = MatrixName::from_letter(s)
        {
            m.matrices.result = name;
        }
    } else {
        if let Some(fin) = file.get("financial") {
            for (i, k) in FINANCIAL.iter().enumerate() {
                if let Some(v) = fin.get(k).and_then(finite) {
                    m.fin.set(i, v);
                }
            }
        }
        for (slot, item) in m
            .fin
            .counts
            .iter_mut()
            .zip(array(file.get("cash_flow_counts")))
        {
            if let Some(v) = finite(item) {
                *slot = v;
            }
        }
    }

    if let Some(Value::Array(steps)) = file.get("program") {
        let empty = m.empty_step();
        for (n, slot) in m.program.steps.iter_mut().enumerate().skip(1) {
            *slot = match steps.get(n - 1) {
                Some(Value::Str(s)) => Step::parse(trim_js(s)),
                _ => empty.clone(),
            };
        }
        if hp15c {
            // The program ends at the first empty line.
            let used = m
                .program
                .steps
                .iter()
                .skip(1)
                .take_while(|s| **s != empty)
                .count();
            m.program.len = 1 + used as i32;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::FORMAT;
    use crate::host::PortableHost;
    use crate::js::json::{self, Value};
    use crate::{Calculator, LoadError, Model};

    fn calc(model: Model) -> Calculator {
        let mut c = Calculator::new(model, Box::new(PortableHost));
        c.advance(100.0, 1000);
        c
    }

    fn type_keys(c: &mut Calculator, keys: &[u8]) {
        for &k in keys {
            c.press(k);
            c.advance(60.0, 1000);
        }
    }

    fn file(model: &str, fields: &str) -> String {
        let sep = if fields.is_empty() { "" } else { ", " };
        format!("{{\"format\": \"{FORMAT}\", \"model\": \"{model}\"{sep}{fields}}}")
    }

    fn saved(c: &Calculator) -> Value {
        json::parse(&c.save_memory()).expect("saved memory is JSON")
    }

    fn num(v: Option<&Value>) -> f64 {
        match v {
            Some(Value::Num(x)) => *x,
            other => panic!("not a number: {other:?}"),
        }
    }

    #[test]
    fn load_rejects_other_formats_models_and_garbage() {
        for (model, other) in [(Model::Hp12c, Model::Hp15c), (Model::Hp15c, Model::Hp12c)] {
            let mut c = calc(model);
            type_keys(&mut c, &[4, 2, 36]);
            let before = c.save_memory();
            assert_eq!(c.load_memory("not json at all"), Err(LoadError::NotJson));
            assert_eq!(
                c.load_memory("{\"format\": \"hp-calculators/1\", oops"),
                Err(LoadError::NotJson)
            );
            assert_eq!(c.load_memory("[1, 2]"), Err(LoadError::NotJson));
            assert_eq!(c.load_memory("{\"x\": 5}"), Err(LoadError::WrongFormat));
            assert_eq!(
                c.load_memory("{\"format\": \"hp-calculators/2\", \"model\": \"12c\"}"),
                Err(LoadError::WrongFormat)
            );
            assert!(matches!(
                c.load_memory(&calc(other).save_memory()),
                Err(LoadError::WrongModel { .. })
            ));
            assert_eq!(c.save_memory(), before);
        }
    }

    #[test]
    fn save_then_load_round_trips() {
        for model in [Model::Hp12c, Model::Hp15c] {
            let mut c = calc(model);
            type_keys(&mut c, &[1, 2, 48, 5, 36, 3, 20]);
            let text = c.save_memory();
            assert!(text.starts_with("{\n  \"format\": \"hp-calculators/1\",\n  \"model\": \"1"));
            let mut fresh = calc(model);
            fresh.load_memory(&text).unwrap();
            assert_eq!(fresh.save_memory(), text);
        }
    }

    #[test]
    fn matrix_descriptors_round_trip() {
        let mut c = calc(Model::Hp15c);
        let text = file(
            "15c",
            r#""stack": {"x": "matrix B"}, "registers": [1, "matrix C"], "index": "matrix E",
               "matrices": {"B": {"rows": 1, "cols": 2, "values": [3, 4]}}, "result_matrix": "D""#,
        );
        c.load_memory(&text).unwrap();
        let s = saved(&c);
        assert_eq!(
            s.get("stack").and_then(|v| v.get("x")),
            Some(&Value::Str("matrix B".into()))
        );
        let Some(Value::Array(regs)) = s.get("registers") else {
            panic!()
        };
        assert_eq!(
            &regs[..2],
            &[Value::Num(1.0), Value::Str("matrix C".into())]
        );
        assert_eq!(s.get("index"), Some(&Value::Str("matrix E".into())));
        assert_eq!(s.get("result_matrix"), Some(&Value::Str("D".into())));
        let snap = c.snapshot();
        assert_eq!(
            snap.get("stack.x"),
            Some(&crate::snapshot::Value::Text("matrix B".into()))
        );
    }

    #[test]
    fn loader_applies_what_it_can() {
        let mut c = calc(Model::Hp15c);
        let text = file(
            "15c",
            r#""stack": {"x": 7, "y": null, "z": "text is ignored", "t": 1e999},
               "settings": {"digits": 4, "notation": "sci", "angle": "gradians", "user": 1},
               "registers": [1, 2, "skip", 4],
               "matrices": {"A": {"rows": 2, "cols": 2, "values": [1, 2, 3, 4]}},
               "program": ["  42.21.11  ", 7, "50", "31"],
               "unknown_field": 5"#,
        );
        c.load_memory(&text).unwrap();
        let s = saved(&c);
        let stack = s.get("stack").unwrap();
        assert_eq!(num(stack.get("x")), 7.0);
        assert_eq!(num(stack.get("y")), 0.0, "null keeps the current value");
        assert_eq!(
            num(stack.get("z")),
            0.0,
            "wrong type keeps the current value"
        );
        assert_eq!(num(stack.get("t")), 0.0, "a number out of range becomes 0");
        let settings = s.get("settings").unwrap();
        assert_eq!(num(settings.get("digits")), 4.0);
        assert_eq!(settings.get("notation"), Some(&Value::Str("sci".into())));
        assert_eq!(settings.get("angle"), Some(&Value::Str("deg".into())));
        assert_eq!(settings.get("user"), Some(&Value::Bool(false)));
        let Some(Value::Array(regs)) = s.get("registers") else {
            panic!()
        };
        assert_eq!(regs.len(), 66, "the register count is the calculator's");
        assert_eq!(&regs[..4], &[1.0, 2.0, 0.0, 4.0].map(Value::Num));
        let a = s.get("matrices").and_then(|m| m.get("A")).unwrap();
        assert_eq!(
            a.get("values"),
            Some(&Value::Array([1.0, 2.0, 3.0, 4.0].map(Value::Num).to_vec())),
            "matrix values grow to fit"
        );
        assert_eq!(
            s.get("program"),
            Some(&Value::Array(vec![Value::Str("42.21.11".into())])),
            "steps are trimmed; a step that isn't text is empty and ends the program"
        );
    }

    #[test]
    fn a_shorter_program_clears_the_lines_after_it() {
        let mut c = calc(Model::Hp12c);
        let steps: Vec<String> = (0..99).map(|_| "\"36\"".to_string()).collect();
        c.load_memory(&file("12c", &format!("\"program\": [{}]", steps.join(","))))
            .unwrap();
        c.load_memory(&file("12c", "\"program\": [\"20\"]"))
            .unwrap();
        let Some(Value::Array(program)) = saved(&c).get("program").cloned() else {
            panic!()
        };
        assert_eq!(program.len(), 99);
        assert_eq!(program[0], Value::Str("20".into()));
        assert!(
            program[1..]
                .iter()
                .all(|s| *s == Value::Str("43.33.00".into()))
        );
    }

    #[test]
    fn extreme_values_in_a_memory_file_never_crash() {
        let keys: Vec<u8> = (0..=9)
            .chain(10..=16)
            .chain(20..=26)
            .chain(30..=36)
            .chain(40..=49)
            .chain([98])
            .collect();
        for model in [Model::Hp12c, Model::Hp15c] {
            let name = if model == Model::Hp12c { "12c" } else { "15c" };
            for value in [
                "1e300",
                "-1e300",
                "2147483648",
                "-2147483649",
                "2.5",
                "-1",
                "1e21",
            ] {
                let fields = format!(
                    r#""stack": {{"x": {v}, "y": {v}, "z": {v}, "t": {v}, "lastx": {v}}},
                       "imaginary": {{"x": {v}, "y": {v}}},
                       "settings": {{"digits": {v}}},
                       "registers": [{v}, {v}], "index": {v}, "random_seed": {v},
                       "financial": {{"n": {v}, "i": {v}, "pv": {v}, "pmt": {v}, "fv": {v}}},
                       "cash_flow_counts": [{v}, {v}],
                       "matrices": {{"A": {{"rows": {v}, "cols": {v}, "values": [{v}]}}}}"#,
                    v = value
                );
                let mut c = calc(model);
                c.load_memory(&file(name, &fields)).unwrap();
                c.redraw();
                for &k in &keys {
                    c.press(k);
                    c.advance(60.0, 1000);
                    let _ = c.display();
                }
                let _ = c.save_memory();
            }
        }
    }

    #[test]
    fn malformed_program_from_file() {
        let weird = [
            "43.33.x",
            "x.y.z",
            "",
            ".",
            "..",
            "43.33.99999999999999999999",
            "-1",
            "1e400",
            "\u{1F600}",
            "42.21.",
            "32.11.11",
            "32.99",
            "22.16",
            "45.48.99",
            "44.40.-5",
            "31.31.31.31.31.31",
            "NaN",
            "Infinity",
        ];
        let long = "0".repeat(5000);
        for model in [Model::Hp12c, Model::Hp15c] {
            let (name, pr, sst): (&str, [u8; 2], u8) = match model {
                Model::Hp12c => ("12c", [42, 31], 32),
                Model::Hp15c => ("15c", [43, 31], 21),
            };
            for step in weird.iter().copied().chain([long.as_str()]) {
                // The malformed step is line 1; line 2 is a plain R/S.
                let text = file(name, &format!("\"program\": [{step:?}, \"31\"]"));
                let mut c = calc(model);
                c.load_memory(&text).unwrap();
                c.redraw();
                let press = |c: &mut Calculator, keys: &[u8]| {
                    for &k in keys {
                        c.press(k);
                        c.advance(60.0, 1000);
                    }
                };
                // Show line 1 in program mode.
                press(&mut c, &pr);
                press(&mut c, &[sst]);
                assert_eq!(c.line(), 1, "{model:?} {step:?}: line 1 was not shown");
                press(&mut c, &pr);
                // Run from the top and stop.
                if model == Model::Hp15c {
                    press(&mut c, &[22, 16, 0, 0, 0]);
                }
                press(&mut c, &[31]);
                c.advance(3000.0, 100_000);
                press(&mut c, &[31]);
                c.advance(500.0, 1000);
                assert_eq!(
                    c.program_mode(),
                    crate::ProgramMode::Run,
                    "{model:?} {step:?}: program still running"
                );
                let _ = c.display();
                let _ = c.save_memory();
            }
        }
    }
}
