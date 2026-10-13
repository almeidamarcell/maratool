//! Program memory: its steps, keying steps in program mode, running them,
//! and the program editor.
//!
//! A step is the sequence of keys that keys it in: the keys of the pending
//! prefix, then the final key. It is shown and saved as two-digit key codes
//! joined by dots (STO . 3 is `44.48.03`). Running a step presses its keys,
//! except for the steps a program carries out itself (jumps, subroutine
//! calls and returns, R/S), which are decoded into an [`Instruction`].

pub(crate) mod editor;
mod keying;
mod run;

use super::Machine;
use super::display::zeropad;
use super::keys::{self, KeyPath, Prefix, StepStyle};
use crate::js::number::{parse_int10, to_fixed};
use crate::{KeyCode, Model};

/// One line of program memory.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Step {
    /// The keys of a step keyed in, prefix keys first.
    Keys(Vec<KeyCode>),
    /// A step read from a memory file that isn't written as such keys,
    /// kept as written. It runs as the keys its parts name.
    Text(String),
}

impl Step {
    /// The step of `key` under a prefix with these keys.
    pub(crate) fn keyed(prefix: KeyPath, key: KeyCode) -> Step {
        let mut keys = prefix.as_slice().to_vec();
        keys.push(key);
        Step::Keys(keys)
    }

    /// A step as written: two-digit key codes joined by dots are keys,
    /// anything else is kept as text.
    pub(crate) fn parse(text: &str) -> Step {
        let parts: Option<Vec<KeyCode>> = text
            .split('.')
            .map(|part| {
                let b = part.as_bytes();
                (b.len() == 2 && b.iter().all(u8::is_ascii_digit))
                    .then(|| (b[0] - b'0') * 10 + (b[1] - b'0'))
            })
            .collect();
        match parts {
            Some(keys) => Step::Keys(keys),
            None => Step::Text(text.to_string()),
        }
    }

    /// The step as written: shown in program mode (12C), listed and saved.
    pub(crate) fn text(&self) -> String {
        match self {
            Step::Keys(keys) => {
                let mut text = String::with_capacity(keys.len() * 3);
                for (i, k) in keys.iter().enumerate() {
                    if i > 0 {
                        text.push('.');
                    }
                    text.push_str(&format!("{k:02}"));
                }
                text
            }
            Step::Text(text) => text.clone(),
        }
    }

    /// The parts of the step as numbers (NaN for a part that isn't one).
    pub(crate) fn tokens(&self) -> Vec<f64> {
        match self {
            Step::Keys(keys) => keys.iter().map(|k| f64::from(*k)).collect(),
            Step::Text(text) => text.split('.').map(parse_int10).collect(),
        }
    }
}

/// A token as a key code, when it can name one.
pub(crate) fn token_key(t: f64) -> Option<KeyCode> {
    if t.is_finite() && t == t.trunc() && (0.0..=255.0).contains(&t) {
        Some(t as KeyCode)
    } else {
        None
    }
}

/// Program memory: the steps, how many lines are in use, the line pointer
/// and the subroutine returns.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ProgramMemory {
    /// One step per line; line 0 is the top of memory and has none.
    pub(crate) steps: Vec<Step>,
    /// Lines in use plus one (15C); always 1 on the 12C, whose lines are
    /// fixed.
    pub(crate) len: i32,
    pub(crate) line: i32,
    /// Lines to return to from subroutines (15C), innermost last.
    pub(crate) returns: Vec<i32>,
}

impl ProgramMemory {
    pub(crate) fn new() -> Self {
        ProgramMemory {
            steps: Vec::new(),
            len: 1,
            line: 0,
            returns: Vec::new(),
        }
    }

    pub(crate) fn get(&self, line: i32) -> Option<&Step> {
        usize::try_from(line).ok().and_then(|i| self.steps.get(i))
    }

    pub(crate) fn set(&mut self, line: i32, step: Step) {
        if let Some(slot) = usize::try_from(line)
            .ok()
            .and_then(|i| self.steps.get_mut(i))
        {
            *slot = step;
        }
    }

    /// A copy of the step at `line` (the top line's empty step past the
    /// end).
    pub(crate) fn step_at(&self, line: i32) -> Step {
        self.get(line)
            .cloned()
            .unwrap_or_else(|| Step::Text(String::new()))
    }
}

impl Machine {
    /// The step that fills empty program memory.
    pub(crate) fn empty_step(&self) -> Step {
        Step::parse(self.spec.empty_step)
    }

    /// The last line a program can use.
    pub(crate) fn last_line(&self) -> i32 {
        let lines = self.spec.lines as i32;
        match self.model {
            Model::Hp12c => lines - 1,
            Model::Hp15c => (lines - 1).min(self.program.len - 1),
        }
    }

    /// Moves the line pointer by `n`, within the program.
    pub(crate) fn move_line(&mut self, n: i32) {
        self.program.line = 0.max(self.last_line().min(self.program.line.saturating_add(n)));
    }

    /// The steps from line 1: all lines on the 12C, the lines in use on the
    /// 15C.
    pub(crate) fn used_steps(&self) -> &[Step] {
        let lines = match self.model {
            Model::Hp15c => (self.program.len.max(1) as usize).min(self.program.steps.len()),
            Model::Hp12c => self.program.steps.len(),
        };
        self.program.steps.get(1..lines).unwrap_or(&[])
    }

    /// Erases every step (CLEAR PRGM in program mode, and power-on).
    pub(crate) fn clear_program_memory(&mut self) {
        let empty = self.empty_step();
        self.program.steps = vec![Step::Text(String::new())];
        self.program.steps.resize(self.spec.lines, empty);
        self.program.len = 1;
        self.program.line = 0;
    }

    /// The display of the step at `line`: the line number, a dash and the
    /// step (`07-44.01`, `012-42.21.a`).
    pub(crate) fn step_display(&self, line: i32) -> String {
        let step = self.program.step_at(line);
        let shown = match self.model {
            Model::Hp12c => step.text(),
            Model::Hp15c => self.abbreviated(&step.text()),
        };
        format!(
            "{}-{}",
            zeropad(&to_fixed(f64::from(line), 0), self.spec.line_digits),
            shown
        )
    }

    pub(crate) fn show_current_step(&mut self) {
        let text = self.step_display(self.program.line);
        self.show_text(text);
    }

    /// How the 15C shows a step: the point and digit of a . label as `o`
    /// and the digit, the A to E keys as the letters a to e, and STO and RCL
    /// before A to E or (i) marked `u` when keyed in USER mode. The step's
    /// command, found from its keys, says which applies.
    fn abbreviated(&self, step: &str) -> String {
        let mut parts: Vec<String> = step.split('.').map(str::to_string).collect();
        let last = parts.last().map(|t| parse_int10(t)).unwrap_or(f64::NAN);
        // The prefix keys read as one number, two digits per key.
        let mut number: Option<u64> = Some(0);
        for t in &parts[..parts.len().saturating_sub(1)] {
            let v = parse_int10(t);
            number = match (number, token_key(v)) {
                (Some(n), Some(k)) => n.checked_mul(100).and_then(|n| n.checked_add(u64::from(k))),
                _ => None,
            };
        }
        let prefix = number
            .filter(|n| u32::try_from(*n).is_ok())
            .and_then(|n| Prefix::with_number(self.model, n));
        let found = match (token_key(last), prefix) {
            (Some(key), Some(prefix)) => {
                keys::binding(self.model, prefix, key).map(|b| (key, b.style))
            }
            _ => None,
        };
        let Some((key, style)) = found else {
            return parts.join(".");
        };
        if style == StepStyle::DotDigit
            && parts.len() >= 2
            && parse_int10(&parts[parts.len() - 2]) == 48.0
        {
            let head = parts[..parts.len() - 2].join(".");
            return format!("{head}.o{}", to_fixed(last, 0));
        }
        let lettered = matches!(style, StepStyle::Letter | StepStyle::LetterUser);
        if lettered
            && (11..=16).contains(&key)
            && let Some(slot) = parts.last_mut()
        {
            *slot = format!("{:x}", key - 1);
        }
        if style == StepStyle::LetterUser {
            let first = parse_int10(&parts[0]);
            parts[0] = match first {
                55.0 => "45".to_string(),
                54.0 => "44".to_string(),
                45.0 => "45u".to_string(),
                44.0 => "44u".to_string(),
                _ => parts[0].clone(),
            };
        }
        parts.join(".")
    }
}

#[cfg(test)]
mod tests {
    use super::Step;

    #[test]
    fn steps_written_as_two_digit_keys_are_keys() {
        assert_eq!(Step::parse("44.48.03"), Step::Keys(vec![44, 48, 3]));
        assert_eq!(Step::parse("44.48.03").text(), "44.48.03");
        for text in ["43.33.7", "", "x.y", "123", "44..03", "4a"] {
            assert_eq!(Step::parse(text), Step::Text(text.to_string()));
            assert_eq!(Step::parse(text).text(), text);
        }
        assert_eq!(Step::parse("22.016").tokens(), vec![22.0, 16.0]);
        assert!(Step::parse("43.33.x").tokens()[2].is_nan());
    }
}
