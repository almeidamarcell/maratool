//! Everything a user can observe of a calculator, under stable names: the
//! display, the stack, the registers, program memory and the modes. Session
//! fixtures record this snapshot after every command and the tests compare
//! it; a host can use it to inspect the machine.

use serde::Serialize;
use serde::ser::SerializeMap;

/// One observable value.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum Value {
    Null,
    Bool(bool),
    Num(f64),
    Text(String),
    List(Vec<Value>),
}

impl Value {
    pub fn nums(values: &[f64]) -> Value {
        Value::List(values.iter().map(|v| Value::Num(*v)).collect())
    }

    /// The fixture encoding: JSON, with the numbers JSON can't carry (NaN,
    /// the infinities and negative zero) written as strings.
    pub fn to_fixture_json(&self) -> String {
        match self {
            Value::Null => "null".to_string(),
            Value::Bool(b) => b.to_string(),
            Value::Num(x) if x.is_nan() => "\"NaN\"".to_string(),
            Value::Num(x) if *x == f64::INFINITY => "\"Infinity\"".to_string(),
            Value::Num(x) if *x == f64::NEG_INFINITY => "\"-Infinity\"".to_string(),
            Value::Num(x) if *x == 0.0 && x.is_sign_negative() => "\"-0\"".to_string(),
            Value::Num(x) => crate::js::number::to_string(*x),
            Value::Text(s) => json_string(s),
            Value::List(items) => {
                let inner: Vec<String> = items.iter().map(Value::to_fixture_json).collect();
                format!("[{}]", inner.join(","))
            }
        }
    }
}

fn json_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// The observable state as named values, in a fixed order.
///
/// Both models: `display.text`, `display.segments`, `display.blink`,
/// `ann.prefix`, `ann.prgm`, `error` (the error number shown, or null),
/// `stack.x` `stack.y` `stack.z` `stack.t` `stack.lastx`, `regs`,
/// `program` (the steps from line 1), `program.line`, `mode.program`,
/// `mode.notation`, `mode.digits`, `mode.separator`, `mode.fast`.
///
/// 12C: `ann.begin`, `ann.date`, `fin.n` `fin.i` `fin.pv` `fin.pmt`
/// `fin.fv`, `fin.nj` (cash flow counts), `mode.begin`, `mode.dmy`,
/// `mode.compound`.
///
/// 15C: `ann.user`, `ann.angle`, `ann.complex`, `imag.x` .. `imag.lastx`
/// (only in complex mode), `reg_i`, `mode.angle`, `mode.user`,
/// `mode.complex`, `flags`, `random_seed`, `matrix.<A-E>.dims`,
/// `matrix.<A-E>.values`, `matrix.result`. Only the lines in use are listed
/// in `program`. A stack or storage register holding a matrix descriptor
/// reads `"matrix A"` .. `"matrix E"`.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Snapshot {
    pub fields: Vec<(&'static str, Value)>,
}

impl Snapshot {
    pub fn get(&self, key: &str) -> Option<&Value> {
        self.fields.iter().find(|(k, _)| *k == key).map(|(_, v)| v)
    }

    /// A numeric field.
    pub fn num(&self, key: &str) -> Option<f64> {
        match self.get(key) {
            Some(Value::Num(v)) => Some(*v),
            _ => None,
        }
    }

    pub(crate) fn push(&mut self, key: &'static str, value: Value) {
        self.fields.push((key, value));
    }
}

impl Serialize for Snapshot {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(Some(self.fields.len()))?;
        for (k, v) in &self.fields {
            map.serialize_entry(k, v)?;
        }
        map.end()
    }
}

#[cfg(test)]
mod tests {
    use super::Value;

    #[test]
    fn numbers_json_cannot_carry_are_strings() {
        let negative_nan = f64::from_bits(0xfff8_0000_0000_0000);
        for nan in [f64::NAN, negative_nan] {
            assert_eq!(Value::Num(nan).to_fixture_json(), "\"NaN\"");
        }
        assert_eq!(Value::Num(-0.0).to_fixture_json(), "\"-0\"");
        assert_eq!(Value::Num(f64::INFINITY).to_fixture_json(), "\"Infinity\"");
        assert_eq!(Value::Num(1e21).to_fixture_json(), "1e+21");
        assert_eq!(Value::Num(0.1).to_fixture_json(), "0.1");
        assert_eq!(
            Value::List(vec![
                Value::Text("a\"b".into()),
                Value::Null,
                Value::Bool(true)
            ])
            .to_fixture_json(),
            "[\"a\\\"b\",null,true]"
        );
    }
}
