//! The program editor: a listing of program memory with a mnemonic for
//! every step, and the edits an editor window can make (store a step,
//! insert, delete, move the line pointer, run/stop and single step).
//!
//! Edits are only accepted in run mode with nothing running. The 15C's
//! program grows and shrinks with them; the 12C's 99 lines are fixed.

use std::collections::HashMap;
use std::sync::OnceLock;

use super::super::display::zeropad;
use super::super::keys::Prefix;
use super::super::runs::RunEnd;
use super::super::{Event, Machine};
use super::Step;
use crate::js::number::to_fixed;
use crate::{
    AngleMode, EditorCommand, Model, ProgramListing, ProgramMode, RegisterView, StepTable,
};

/// The steps each model can store, with their mnemonics, in the order the
/// editor lists them (the 12C's GTO nn steps are added in code).
const MNEMONICS_12C: &str = include_str!("mnemonics_12c.tsv");
const MNEMONICS_15C: &str = include_str!("mnemonics_15c.tsv");

/// Shown for a step that is not in the table.
pub(crate) const UNKNOWN_MNEMONIC: &str = "???";

/// The step table plus lookups.
pub(crate) struct Tables {
    pub(crate) table: StepTable,
    by_step: HashMap<String, usize>,
    by_key: HashMap<String, usize>,
}

impl Tables {
    fn build(model: Model) -> Self {
        let (text, lines, line_digits, max_tokens) = match model {
            Model::Hp12c => (MNEMONICS_12C, 100, 2, 3),
            Model::Hp15c => (MNEMONICS_15C, 448, 3, 4),
        };
        let mut entries: Vec<(String, String)> = text
            .lines()
            .filter_map(|l| l.split_once('\t'))
            .map(|(o, m)| (o.to_string(), m.to_string()))
            .collect();
        if model == Model::Hp12c {
            let goto = Prefix::GotoLine.keys(model);
            for n in 0..lines {
                let line = zeropad(&to_fixed(f64::from(n), 0), line_digits);
                entries.push((Step::keyed(goto, n as u8).text(), format!("GTO {line}")));
            }
        }
        let by_step = entries
            .iter()
            .enumerate()
            .map(|(i, (o, _))| (o.clone(), i))
            .collect();
        let by_mnemonic: Vec<(String, String, String)> = entries
            .iter()
            .map(|(o, m)| (mnemonic_key(m), o.clone(), m.clone()))
            .collect();
        let by_key = by_mnemonic
            .iter()
            .enumerate()
            .map(|(i, (k, _, _))| (k.clone(), i))
            .collect();
        Tables {
            table: StepTable {
                entries,
                by_mnemonic,
                lines: lines as usize,
                key_digits: 2,
                line_digits,
                max_keys: max_tokens,
            },
            by_step,
            by_key,
        }
    }

    /// The mnemonic of a stored step, or `???`.
    pub(crate) fn mnemonic(&self, step: &str) -> &str {
        self.by_step
            .get(step)
            .map_or(UNKNOWN_MNEMONIC, |&i| self.table.entries[i].1.as_str())
    }

    pub(crate) fn is_step(&self, step: &str) -> bool {
        self.by_step.contains_key(step)
    }

    /// The step of a mnemonic as a person types it (any case, extra spaces
    /// collapsed).
    pub(crate) fn step_of(&self, mnemonic: &str) -> Option<&str> {
        self.by_key
            .get(&mnemonic_key(mnemonic))
            .map(|&i| self.table.by_mnemonic[i].1.as_str())
    }
}

/// The tables of a model, built once.
pub(crate) fn tables(model: Model) -> &'static Tables {
    static T12: OnceLock<Tables> = OnceLock::new();
    static T15: OnceLock<Tables> = OnceLock::new();
    match model {
        Model::Hp12c => T12.get_or_init(|| Tables::build(Model::Hp12c)),
        Model::Hp15c => T15.get_or_init(|| Tables::build(Model::Hp15c)),
    }
}

/// A mnemonic as a lookup key: trimmed, upper case, and every run of two or
/// more spaces made one.
pub(crate) fn mnemonic_key(text: &str) -> String {
    let mut out = String::new();
    let mut run = String::new();
    for c in text.trim().chars() {
        if c.is_whitespace() {
            run.push(c);
            continue;
        }
        flush_space(&mut out, &mut run);
        out.extend(c.to_uppercase());
    }
    flush_space(&mut out, &mut run);
    out
}

fn flush_space(out: &mut String, run: &mut String) {
    match run.chars().count() {
        0 => {}
        1 => out.push_str(run),
        _ => out.push(' '),
    }
    run.clear();
}

/// The step an inserted line gets.
fn zero_step() -> Step {
    Step::Keys(vec![0])
}

impl Machine {
    /// Runs an editor command; false when it was refused.
    pub(crate) fn editor(&mut self, cmd: &EditorCommand) -> bool {
        match cmd {
            EditorCommand::RunStop => self.editor_run_stop(),
            EditorCommand::Step => self.editor_step(),
            EditorCommand::Store { line, step } => self.editor_store(*line, step),
            EditorCommand::SetLine(line) => self.editor_set_line(*line),
            EditorCommand::Insert(line) => self.editor_insert(*line),
            EditorCommand::Delete(line) => self.editor_delete(*line),
        }
    }

    /// R/S in run mode; stops a running program (or a pending step).
    fn editor_run_stop(&mut self) -> bool {
        if self.run.mode == ProgramMode::Run {
            self.run_stop();
            true
        } else if self.run.mode.is_active() {
            self.stop(RunEnd::Interrupted);
            true
        } else {
            false
        }
    }

    /// SST in run mode, without waiting for a key: the step runs right after.
    fn editor_step(&mut self) -> bool {
        if self.run.mode != ProgramMode::Run {
            return false;
        }
        self.step_forward();
        self.next_tick(Event::EditorStep);
        true
    }

    pub(crate) fn editor_step_finish(&mut self) {
        if self.run.mode == ProgramMode::StepPending {
            self.run_pending_step();
        }
    }

    fn editor_store(&mut self, line: i32, step: &str) -> bool {
        let lines = self.spec.lines as i32;
        if line <= 0 || line >= lines || self.run.mode != ProgramMode::Run {
            return false;
        }
        if self.model == Model::Hp15c {
            let last = self.last_line();
            if line > last + 1 {
                return false;
            }
            // Just past the end the program grows by one step, even when the
            // step turns out to be invalid.
            if line == last + 1 {
                self.program.len += 1;
                self.program.set(line, zero_step());
            }
        }
        if !tables(self.model).is_step(step) {
            return false;
        }
        self.program.set(line, Step::parse(step));
        true
    }

    fn editor_set_line(&mut self, line: i32) -> bool {
        if line < 0 || line > self.last_line() || self.run.mode != ProgramMode::Run {
            return false;
        }
        self.program.line = line;
        true
    }

    /// Inserts a 0 step at `line`, shifting the rest down (the last line of
    /// memory is lost).
    fn editor_insert(&mut self, line: i32) -> bool {
        if line <= 0 || line > self.last_line() || self.run.mode != ProgramMode::Run {
            return false;
        }
        let lines = self.spec.lines as i32;
        if self.model == Model::Hp15c && self.program.len < lines {
            self.program.len += 1;
        }
        let mut i = lines - 1;
        while i > line {
            let previous = self.program.step_at(i - 1);
            self.program.set(i, previous);
            i -= 1;
        }
        self.program.set(line, zero_step());
        true
    }

    /// Deletes the step at `line`, shifting the rest up.
    fn editor_delete(&mut self, line: i32) -> bool {
        let last = self.last_line();
        if line <= 0 || line > last || self.run.mode != ProgramMode::Run {
            return false;
        }
        for i in line..last {
            let next = self.program.step_at(i + 1);
            self.program.set(i, next);
        }
        let empty = self.empty_step();
        self.program.set(last, empty);
        if self.model == Model::Hp15c {
            self.program.len -= 1;
        }
        true
    }

    /// The listing: every line's step and mnemonic (line 0 has neither).
    pub(crate) fn program_listing(&self) -> ProgramListing {
        let t = tables(self.model);
        let steps: Vec<String> = (0..self.spec.lines)
            .map(|i| {
                if i == 0 {
                    String::new()
                } else {
                    self.program
                        .steps
                        .get(i)
                        .map(Step::text)
                        .unwrap_or_default()
                }
            })
            .collect();
        let mnemonics = steps
            .iter()
            .enumerate()
            .map(|(i, o)| {
                if i == 0 {
                    String::new()
                } else {
                    t.mnemonic(o).to_string()
                }
            })
            .collect();
        ProgramListing {
            steps,
            mnemonics,
            line: self.program.line,
            len: self.program.len,
            mode: self.run.mode,
        }
    }

    /// Registers and modes as the editor shows them.
    pub(crate) fn register_view(&self) -> RegisterView {
        let hp12c = self.model == Model::Hp12c;
        let mut modes = String::new();
        for (on, letter) in [
            (self.modes.begin, 'B'),
            (self.modes.day_first, 'D'),
            (self.modes.compound, 'C'),
        ] {
            if on {
                modes.push(letter);
            }
        }
        if !hp12c {
            match self.modes.angle {
                AngleMode::Radians => modes.push('r'),
                AngleMode::Grads => modes.push('g'),
                AngleMode::Degrees => {}
            }
        }
        let at = |v: &[f64], n: usize| v.get(n).copied().unwrap_or(0.0);
        RegisterView {
            x: self.stack.x.re,
            y: self.stack.y.re,
            z: self.stack.z.re,
            t: self.stack.t.re,
            last_x: self.stack.last_x.re,
            storage: (0..self.spec.registers)
                .map(|n| at(&self.regs.values, n))
                .collect(),
            flow_counts: if hp12c {
                (0..self.spec.registers)
                    .map(|n| at(&self.fin.counts, n))
                    .collect()
            } else {
                Vec::new()
            },
            financial: if hp12c {
                (0..5).map(|n| at(&self.fin.tvm, n)).collect()
            } else {
                Vec::new()
            },
            index: self.regs.index.re,
            flags: (0..self.spec.flags).map(|n| self.regs.flag(n)).collect(),
            modes,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tables_round_trip_for_every_step() {
        for model in [Model::Hp12c, Model::Hp15c] {
            let t = tables(model);
            assert!(!t.table.entries.is_empty());
            for (step, mnemonic) in &t.table.entries {
                assert_eq!(t.mnemonic(step), mnemonic, "{model:?} {step}");
                assert_eq!(
                    t.step_of(mnemonic),
                    Some(step.as_str()),
                    "{model:?} {mnemonic}"
                );
                assert_eq!(
                    t.step_of(&format!("  {}  ", mnemonic.to_lowercase())),
                    Some(step.as_str())
                );
            }
            assert_eq!(t.by_step.len(), t.table.entries.len(), "steps unique");
            assert_eq!(
                t.by_key.len(),
                t.table.by_mnemonic.len(),
                "mnemonics unique"
            );
        }
    }

    #[test]
    fn tables_sizes_and_unknown_steps() {
        let t12 = tables(Model::Hp12c);
        assert_eq!(t12.table.entries.len(), 279);
        assert_eq!(t12.mnemonic("43.33.07"), "GTO 07");
        assert_eq!(t12.mnemonic("43.33.100"), UNKNOWN_MNEMONIC);
        assert_eq!(t12.mnemonic(""), UNKNOWN_MNEMONIC);
        assert_eq!(t12.mnemonic("constructor"), UNKNOWN_MNEMONIC);
        let t15 = tables(Model::Hp15c);
        assert_eq!(t15.table.entries.len(), 711);
        assert_eq!(t15.mnemonic("42.21.11"), "LBL a");
        assert_eq!(t15.step_of("lbl A"), Some("42.21.11"));
        assert_eq!(t15.step_of("toString"), None);
    }

    #[test]
    fn mnemonic_keys_collapse_space_runs_only() {
        assert_eq!(mnemonic_key("  sto  +   1 "), "STO + 1");
        assert_eq!(mnemonic_key("sto\t1"), "STO\t1");
        assert_eq!(mnemonic_key(""), "");
    }
}
