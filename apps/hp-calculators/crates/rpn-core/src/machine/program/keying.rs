//! Program mode: keys store steps after the current line. Some keys keep
//! their own meaning there (moving between lines, P/R, CLEAR PRGM, MEM,
//! deleting a line on the 15C), and GTO, GSB and LBL collect their label
//! before the step is stored.

use super::super::Machine;
use super::super::keys::{INDEX_LABEL, Lookup, Prefix};
use super::super::spec::error;
use super::Step;
use crate::js::number::parse_int10;
use crate::{KeyCode, Model, ProgramMode};

impl Machine {
    /// A key pressed in program mode.
    pub(crate) fn key_in_program_mode(&mut self, key: KeyCode) {
        let handled = match self.model {
            Model::Hp12c => self.program_key_12c(key),
            Model::Hp15c => self.program_key_15c(key),
        };
        if handled {
            return;
        }
        if self.prefix_key(key) {
            self.show_current_step();
            return;
        }
        if self.lookup(key, Lookup::Record).is_none() {
            match self.model {
                Model::Hp12c => {
                    self.show_current_step();
                    self.clear_prefix(true);
                }
                Model::Hp15c => {
                    self.clear_prefix(true);
                    self.show_current_step();
                }
            }
            return;
        }
        let step = Step::keyed(self.pending.prefix.keys(self.model), key);
        let stored = match self.model {
            Model::Hp12c => {
                let stored = self.store_step(step);
                self.clear_prefix(true);
                stored
            }
            Model::Hp15c => {
                self.clear_prefix(true);
                self.store_step(step)
            }
        };
        if stored {
            self.show_current_step();
        }
    }

    /// Stores a step after the current line, which moves to it. The 12C
    /// overwrites the next line; the 15C inserts a line. Error 4 when
    /// memory is full.
    fn store_step(&mut self, step: Step) -> bool {
        let lines = self.spec.lines as i32;
        match self.model {
            Model::Hp12c => {
                if self.program.line + 1 >= lines {
                    self.error(error::LINE);
                    self.program.line = 0;
                    return false;
                }
                self.program.line += 1;
                self.program.set(self.program.line, step);
            }
            Model::Hp15c => {
                if self.program.line + 1 >= lines || self.program.len >= lines {
                    self.error(error::LINE);
                    return false;
                }
                self.program.line += 1;
                self.program.len += 1;
                let mut i = lines - 1;
                while i > self.program.line {
                    let previous = self.program.step_at(i - 1);
                    self.program.set(i, previous);
                    i -= 1;
                }
                self.program.set(self.program.line, step);
            }
        }
        true
    }

    /// Deletes the current line (15C backspace in program mode).
    fn delete_line(&mut self) {
        let last = self.last_line();
        if self.program.line <= 0 || self.program.line > last {
            self.program.line = 0;
            return;
        }
        for i in self.program.line..last {
            let next = self.program.step_at(i + 1);
            self.program.set(i, next);
        }
        let empty = self.empty_step();
        self.program.set(last, empty);
        self.program.line -= 1;
        self.program.len -= 1;
    }

    /// Keys with their own meaning in 12C program mode; true when `key` was
    /// one of them.
    fn program_key_12c(&mut self, key: KeyCode) -> bool {
        use Prefix as P;
        match (self.pending.prefix, key) {
            (P::F, 31) => self.leave_program_mode(),
            (P::None, 32) => self.next_line(),
            (P::G, 32) | (P::None, 98) => self.previous_line(),
            (P::F, 33) => self.clear_program(),
            (P::GotoLine, 48) => {
                self.set_prefix(P::MoveToLine);
                self.show_current_step();
            }
            (P::G, 33) => {
                self.set_prefix(P::GotoLine);
                self.pending.line_digits.clear();
                self.show_current_step();
            }
            (P::G, 9) => {
                self.clear_prefix(true);
                self.memory_info();
            }
            (P::MoveToLine, 0..=9) => self.move_to_line_digit(key),
            (P::GotoLine, 0..=9) => {
                self.pending.line_digits.push_str(&key.to_string());
                if self.pending.line_digits.len() >= self.spec.line_digits {
                    let n = parse_int10(&self.pending.line_digits);
                    self.pending.line_digits.clear();
                    self.clear_prefix(true);
                    if n >= self.spec.lines as f64 {
                        self.error(error::LINE);
                        return true;
                    }
                    let goto = Step::keyed(P::GotoLine.keys(self.model), n as KeyCode);
                    self.store_step(goto);
                }
                self.show_current_step();
            }
            _ => return false,
        }
        true
    }

    /// Keys with their own meaning in 15C program mode; true when `key` was
    /// one of them.
    fn program_key_15c(&mut self, key: KeyCode) -> bool {
        use Prefix as P;
        let prefix = self.pending.prefix;
        let is_label_key = matches!(key, 0..=9 | 11..=15);
        match (prefix, key) {
            (P::G, 31) => self.leave_program_mode(),
            (P::None, 21) => self.next_line(),
            (P::G, 21) => self.previous_line(),
            (P::None, 35) => {
                self.delete_line();
                self.clear_prefix(true);
                self.show_current_step();
            }
            (P::F, 33) => self.clear_program(),
            (P::Goto, 16) => {
                self.set_prefix(P::MoveToLine);
                self.show_current_step();
            }
            (P::None, 22) => self.label_prefix(P::Goto),
            (P::None, 32) => self.label_prefix(P::Gosub),
            (P::F, 21) => self.label_prefix(P::Label),
            (P::Goto, 48) => self.label_prefix(P::GotoDot),
            (P::Gosub, 48) => self.label_prefix(P::GosubDot),
            (P::Label, 48) => self.label_prefix(P::LabelDot),
            (P::G, 45) => {
                self.clear_prefix(true);
                self.memory_info();
            }
            (P::F, 45) => {
                self.clear_prefix(true);
                self.toggle_user();
            }
            (P::MoveToLine, 0..=9) => self.move_to_line_digit(key),
            (P::Goto | P::Gosub, _) if is_label_key || key == INDEX_LABEL => {
                self.store_label_step(prefix, key)
            }
            (P::Label, _) if is_label_key => self.store_label_step(prefix, key),
            (P::GotoDot | P::GosubDot | P::LabelDot, 0..=9) => self.store_label_step(prefix, key),
            _ => return false,
        }
        true
    }

    /// GTO, GSB or LBL (or their . forms) waiting for a label.
    fn label_prefix(&mut self, prefix: Prefix) {
        self.set_prefix(prefix);
        self.show_current_step();
    }

    /// Stores GTO, GSB or LBL with its label key.
    fn store_label_step(&mut self, prefix: Prefix, key: KeyCode) {
        self.clear_prefix(true);
        if self.store_step(Step::keyed(prefix.keys(self.model), key)) {
            self.show_current_step();
        }
    }

    /// P/R in program mode: back to run mode (the 12C also goes to line 0).
    fn leave_program_mode(&mut self) {
        self.clear_prefix(true);
        self.run.mode = ProgramMode::Run;
        if self.model == Model::Hp12c {
            self.program.line = 0;
        }
        self.show_program_status();
        self.show_prefix();
        self.show_x();
    }

    /// SST in program mode, wrapping past the last line to line 0.
    fn next_line(&mut self) {
        self.program.line += 1;
        if self.program.line > self.last_line() {
            self.program.line = 0;
        }
        self.clear_prefix(true);
        self.show_current_step();
    }

    /// BST in program mode, wrapping from line 0 to the last line.
    fn previous_line(&mut self) {
        self.program.line -= 1;
        if self.program.line < 0 {
            self.program.line = self.last_line();
        }
        self.clear_prefix(true);
        self.show_current_step();
    }

    /// CLEAR PRGM in program mode.
    fn clear_program(&mut self) {
        self.clear_program_memory();
        self.clear_prefix(true);
        self.show_current_step();
    }

    /// A digit of GTO . nn (12C) or GTO CHS nnn (15C) in program mode: moves
    /// the line pointer once all digits are in.
    fn move_to_line_digit(&mut self, digit: KeyCode) {
        self.pending.line_digits.push_str(&digit.to_string());
        if self.pending.line_digits.len() >= self.spec.line_digits {
            let n = parse_int10(&self.pending.line_digits);
            self.pending.line_digits.clear();
            self.clear_prefix(true);
            if n > f64::from(self.last_line()) {
                self.error(error::LINE);
                return;
            }
            self.program.line = n as i32;
        }
        self.show_current_step();
    }
}
