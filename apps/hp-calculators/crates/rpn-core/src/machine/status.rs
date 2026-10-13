//! Showing results and errors, holding the display until the next key or a
//! timer, the prefix, and the annunciators that follow the modes.

use super::keys::Prefix;
use super::runs::RunEnd;
use super::spec::{ErrorCode, FLAG_COMPLEX, FLAG_OVERFLOW, VALUE_MAX};
use super::stack::Slot;
use super::{Event, Machine};
use crate::display::Annunciator;
use crate::{AngleMode, Model, ProgramMode};

/// Something other than X holds the display; the next key only releases
/// it (a pause releases itself).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Hold {
    None,
    /// PSE (and the 12C's DATE or the 15C's imaginary part in a running
    /// program): the keyboard is locked until the pause ends.
    Pause,
    /// A value shown until the next key: the mantissa, MEM, a matrix
    /// descriptor, the step BST went back to, the imaginary part.
    UntilKey,
    /// "running" before a financial solve starts.
    Busy,
    Error(ErrorCode),
}

impl ProgramMode {
    /// A program is running, a single step runs, or a single step waits
    /// for its key.
    pub(crate) fn is_active(self) -> bool {
        matches!(
            self,
            ProgramMode::Running | ProgramMode::Step | ProgramMode::StepPending
        )
    }
}

impl Machine {
    /// Shows X as a result: number entry ends and stack lift is on.
    pub(crate) fn show_result(&mut self) {
        self.end_entry();
        self.stack.lift_enabled = true;
        self.stack.keep_imaginary = false;
        self.show_x_after_entry();
    }

    /// Shows X. Stack lift stays as it is, unless a number was being keyed
    /// in (that turns it on).
    pub(crate) fn show_x(&mut self) {
        if self.end_entry() {
            self.stack.lift_enabled = true;
            self.stack.keep_imaginary = false;
        }
        self.show_x_after_entry();
    }

    fn show_x_after_entry(&mut self) {
        let x = self.draw_x();
        if self.model == Model::Hp15c && (x >= VALUE_MAX || x <= -VALUE_MAX) {
            self.set_overflow(true);
        }
    }

    /// Puts X on the display (a descriptor shows the matrix) and returns
    /// its real part.
    pub(crate) fn draw_x(&mut self) -> f64 {
        let x = self.stack.x;
        match self.matrix_in(Slot::X) {
            Some(m) => self.show_descriptor(m),
            None => self.show_number(x.re),
        }
        x.re
    }

    /// Shows `ERROR code` until the next key, and stops a running program.
    pub(crate) fn error(&mut self, code: ErrorCode) {
        self.end_entry();
        self.hold(Hold::Error(code));
        if self.run.mode.is_active() {
            self.stop(RunEnd::Failed);
        }
    }

    /// An error other than Error 0 is shown.
    pub(crate) fn nonzero_error_shown(&self) -> bool {
        matches!(self.hold, Hold::Error(code) if code != 0)
    }

    pub(crate) fn hold(&mut self, hold: Hold) {
        self.hold = hold;
        self.refresh_lcd();
    }

    /// Ends a hold and shows what belongs on the display again.
    pub(crate) fn release_hold(&mut self) {
        self.hold = Hold::None;
        match self.run.mode {
            ProgramMode::Run => self.show_x(),
            ProgramMode::Program => self.show_current_step(),
            _ => self.refresh_lcd(),
        }
        let resume_program = std::mem::take(&mut self.run.waiting_for_hold);
        self.next_tick(Event::HoldEnded { resume_program });
    }

    pub(crate) fn show_prefix(&mut self) {
        self.show_prefix_label(self.pending.prefix);
    }

    pub(crate) fn set_prefix(&mut self, prefix: Prefix) {
        self.pending.prefix = prefix;
        if prefix.takes_line_digits() {
            self.pending.line_digits.clear();
        }
        self.show_prefix();
    }

    /// Clears the prefix; `disarm_solve` also ends the 12C's "the next
    /// financial key solves".
    pub(crate) fn clear_prefix(&mut self, disarm_solve: bool) {
        if disarm_solve {
            self.pending.solve_armed = false;
        }
        self.pending.prefix = Prefix::None;
        self.show_prefix();
    }

    pub(crate) fn show_begin(&mut self) {
        let text = if self.modes.begin { "BEGIN" } else { "" };
        self.lcd.set_annunciator(Annunciator::Begin, text);
    }

    pub(crate) fn show_date_flags(&mut self) {
        let mut text = String::new();
        if self.modes.day_first {
            text.push_str("D.MY");
        }
        if self.modes.compound {
            text.push_str("\u{a0}\u{a0}C");
        }
        self.lcd.set_annunciator(Annunciator::Date, &text);
    }

    pub(crate) fn show_program_status(&mut self) {
        let text = match self.run.mode {
            ProgramMode::Program => "PRGM".to_string(),
            mode if mode.is_active() => {
                format!(
                    "RUN {}",
                    super::display::zeropad(&self.program.line.to_string(), 2)
                )
            }
            _ => String::new(),
        };
        self.lcd.set_annunciator(Annunciator::Program, &text);
    }

    pub(crate) fn show_angle(&mut self) {
        if self.model == Model::Hp15c {
            let text = match self.modes.angle {
                AngleMode::Radians => "RAD",
                AngleMode::Grads => "GRD",
                AngleMode::Degrees => "",
            };
            self.lcd.set_annunciator(Annunciator::Angle, text);
        }
    }

    pub(crate) fn show_user(&mut self) {
        if self.model == Model::Hp15c {
            let text = if self.modes.user { "USER" } else { "" };
            self.lcd.set_annunciator(Annunciator::User, text);
        }
    }

    /// The flags the display shows: overflow blinks, complex lights C.
    pub(crate) fn show_flags(&mut self) {
        if self.model == Model::Hp15c {
            let on = self.regs.flag(FLAG_OVERFLOW);
            self.set_blink(on);
            let text = if self.regs.flag(FLAG_COMPLEX) {
                "C"
            } else {
                ""
            };
            self.lcd.set_annunciator(Annunciator::Complex, text);
        }
    }

    pub(crate) fn raise_flag(&mut self, n: usize) {
        self.regs.set_flag(n, true);
        self.show_flags();
    }

    /// Clears a flag. Leaving complex mode zeroes the imaginary stack.
    pub(crate) fn lower_flag(&mut self, n: usize) {
        self.regs.set_flag(n, false);
        if self.model == Model::Hp15c && n == FLAG_COMPLEX {
            for slot in Slot::ALL {
                self.stack.get_mut(slot).im = 0.0;
            }
        }
        self.show_flags();
    }

    /// Sets or clears the 15C overflow flag (the 12C has none).
    pub(crate) fn set_overflow(&mut self, on: bool) {
        if self.model == Model::Hp15c {
            if on {
                self.raise_flag(FLAG_OVERFLOW);
            } else {
                self.lower_flag(FLAG_OVERFLOW);
            }
        }
    }

    pub(crate) fn complex_mode(&self) -> bool {
        self.model == Model::Hp15c && self.regs.flag(FLAG_COMPLEX)
    }

    /// Redraws the display and every annunciator.
    pub(crate) fn redraw_all(&mut self) {
        self.draw_x();
        self.show_prefix();
        self.show_begin();
        self.show_date_flags();
        self.show_program_status();
        self.show_angle();
        self.show_user();
        self.show_flags();
    }
}
