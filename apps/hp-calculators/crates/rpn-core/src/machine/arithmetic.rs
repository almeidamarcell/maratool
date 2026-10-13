//! The stack, arithmetic and the functions of X shared by both models, the
//! display format and the mode keys.

use super::display::zeropad;
use super::hp15c::complex::{self, C};
use super::numeric::{cancel_tiny, floor10, frac10, not_finite, round_to, saturate, sign_of};
use super::spec::{DISPLAY_DIGITS, PAUSE_MS, VALUE_MAX, error};
use super::stack::{Cell, Slot};
use super::status::Hold;
use super::{Event, Machine};
use crate::js::number::{to_fixed, to_string};
use crate::{AngleMode, Model, Notation, ProgramMode};

const ZERO: C = C { r: 0.0, i: 0.0 };

/// Typing one of these and pressing ENTER turns fast program execution on
/// or off.
const FAST_ON: f64 = 256209187.0;
const FAST_OFF: f64 = 256209186.0;

/// What STO ON leaves in X.
const TEST_VALUE: f64 = 141.0;

impl Machine {
    pub(crate) fn enter(&mut self) {
        let x = self.stack.x.re;
        if x == FAST_ON {
            self.modes.fast = true;
        } else if x == FAST_OFF {
            self.modes.fast = false;
        }
        self.stack.lift();
        self.show_result();
        self.stack.lift_enabled = false;
    }

    pub(crate) fn clear_x(&mut self) {
        if self.complex_mode() {
            self.set_x_keeping_imaginary(0.0);
        } else {
            self.stack.x = Cell::default();
        }
        self.show_result();
        self.stack.lift_enabled = false;
        self.stack.keep_imaginary = true;
    }

    /// Ends a two-number operation: LAST X, drop, the result in X. `a` and
    /// `b` are the operands of + and − (zero for the others), whose tiny
    /// differences cancel to 0.
    fn finish_binary(&mut self, r: f64, a: f64, b: f64) {
        self.stack.save_last_x();
        self.stack.lower();
        let v = cancel_tiny(self.host.as_ref(), r, a, b);
        self.stack.x = Cell::real(v);
        self.show_result();
    }

    fn matrix_in_x_or_y(&self) -> bool {
        self.matrix_in(Slot::X).is_some() || self.matrix_in(Slot::Y).is_some()
    }

    fn x_and_y(&self) -> (f64, f64) {
        (self.stack.x.re, self.stack.y.re)
    }

    pub(crate) fn add(&mut self) {
        if self.matrix_in_x_or_y() {
            self.matrix_add();
            return;
        }
        if self.complex_mode() {
            let (x, y) = (self.x_complex(), self.y_complex());
            self.finish_binary_complex(complex::plus(x, y), x, y);
            return;
        }
        let (x, y) = self.x_and_y();
        self.finish_binary(y + x, x, y);
    }

    pub(crate) fn subtract(&mut self) {
        if self.matrix_in_x_or_y() {
            self.matrix_subtract();
            return;
        }
        if self.complex_mode() {
            let (x, y) = (self.x_complex(), self.y_complex());
            self.finish_binary_complex(complex::minus(y, x), x, y);
            return;
        }
        let (x, y) = self.x_and_y();
        self.finish_binary(y - x, x, y);
    }

    pub(crate) fn multiply(&mut self) {
        if self.matrix_in_x_or_y() {
            self.matrix_multiply();
            return;
        }
        if self.complex_mode() {
            let (x, y) = (self.x_complex(), self.y_complex());
            self.finish_binary_complex(complex::multiply(x, y), ZERO, ZERO);
            return;
        }
        let (x, y) = self.x_and_y();
        self.finish_binary(y * x, 0.0, 0.0);
    }

    pub(crate) fn divide(&mut self) {
        if self.matrix_in_x_or_y() {
            self.matrix_divide();
            return;
        }
        if self.complex_mode() {
            let (x, y) = (self.x_complex(), self.y_complex());
            match complex::divide(y, x) {
                Some(z) => self.finish_binary_complex(z, ZERO, ZERO),
                None => self.error(error::MATH),
            }
            return;
        }
        let r = self.stack.y.re / self.stack.x.re;
        if not_finite(r) {
            self.error(error::MATH);
        } else {
            self.finish_binary(r, 0.0, 0.0);
        }
    }

    /// y^x; 0^0 is Error 0.
    pub(crate) fn power(&mut self) {
        if self.matrix_in_x_or_y() {
            self.error(error::MATRIX_OPERATION);
            return;
        }
        if self.complex_mode() {
            let (x, y) = (self.x_complex(), self.y_complex());
            match complex::power(self.host.as_ref(), y, x) {
                Some(z) => self.finish_binary_complex(z, ZERO, ZERO),
                None => self.error(error::MATH),
            }
            return;
        }
        let (x, y) = self.x_and_y();
        let mut r = self.host.pow(y, x);
        if x == 0.0 && y == 0.0 {
            r = f64::NAN;
        }
        if not_finite(r) {
            self.error(error::MATH);
        } else {
            self.finish_binary(r, 0.0, 0.0);
        }
    }

    /// Ends a one-number operation: LAST X, the result in X.
    pub(crate) fn finish_unary(&mut self, r: f64) {
        self.stack.save_last_x();
        self.stack.x = Cell::real(r);
        self.show_result();
    }

    /// Error 1 for a matrix in X; true when the operation may go on.
    pub(crate) fn reject_matrix_in_x(&mut self) -> bool {
        if self.matrix_in(Slot::X).is_some() {
            self.error(error::MATRIX_OPERATION);
            return false;
        }
        true
    }

    /// A one-number operation with a real result that fails (Error 0) when
    /// the result is not finite.
    fn finish_unary_checked(&mut self, r: f64) {
        if not_finite(r) {
            self.error(error::MATH);
        } else {
            self.finish_unary(r);
        }
    }

    pub(crate) fn reciprocal(&mut self) {
        if let Some(m) = self.matrix_in(Slot::X) {
            self.invert_matrix(m);
            return;
        }
        if self.complex_mode() {
            let res = complex::reciprocal(self.x_complex());
            self.finish_unary_complex_checked(res);
            return;
        }
        self.finish_unary_checked(1.0 / self.stack.x.re);
    }

    pub(crate) fn square(&mut self) {
        if !self.reject_matrix_in_x() {
            return;
        }
        if self.complex_mode() {
            let z = complex::square(self.x_complex());
            self.finish_unary_complex(z);
            return;
        }
        let r = saturate(self.host.pow(self.stack.x.re, 2.0));
        self.finish_unary(r);
    }

    pub(crate) fn square_root(&mut self) {
        if !self.reject_matrix_in_x() {
            return;
        }
        if self.complex_mode() {
            let z = complex::sqrt(self.host.as_ref(), self.x_complex());
            self.finish_unary_complex(z);
            return;
        }
        self.finish_unary_checked(self.stack.x.re.sqrt());
    }

    pub(crate) fn exp(&mut self) {
        if !self.reject_matrix_in_x() {
            return;
        }
        if self.complex_mode() {
            let z = complex::exp(self.host.as_ref(), self.x_complex());
            self.finish_unary_complex(z);
            return;
        }
        let r = saturate(self.host.exp(self.stack.x.re));
        self.finish_unary(r);
    }

    pub(crate) fn ln(&mut self) {
        if !self.reject_matrix_in_x() {
            return;
        }
        if self.complex_mode() {
            let res = complex::ln(self.host.as_ref(), self.x_complex());
            self.finish_unary_complex_checked(res);
            return;
        }
        self.finish_unary_checked(self.host.log(self.stack.x.re));
    }

    /// log10 x, as ln x / ln 10.
    pub(crate) fn log10(&mut self) {
        if !self.reject_matrix_in_x() {
            return;
        }
        if self.complex_mode() {
            let res = complex::log10(self.host.as_ref(), self.x_complex());
            self.finish_unary_complex_checked(res);
            return;
        }
        let r = self.host.log(self.stack.x.re) / self.host.log(10.0);
        self.finish_unary_checked(r);
    }

    pub(crate) fn ten_to_x(&mut self) {
        if !self.reject_matrix_in_x() {
            return;
        }
        if self.complex_mode() {
            let z = complex::power10(self.host.as_ref(), self.x_complex());
            self.finish_unary_complex(z);
            return;
        }
        let r = saturate(self.host.pow(10.0, self.stack.x.re));
        self.finish_unary(r);
    }

    pub(crate) fn abs(&mut self) {
        if !self.reject_matrix_in_x() {
            return;
        }
        if self.complex_mode() {
            let z = complex::abs(self.x_complex());
            self.finish_unary_complex(z);
            return;
        }
        self.finish_unary(self.stack.x.re.abs());
    }

    /// %: Y × X / 100 (Y stays).
    pub(crate) fn percent(&mut self) {
        if self.matrix_in_x_or_y() {
            self.error(error::MATRIX_OPERATION);
            return;
        }
        let (x, y) = self.x_and_y();
        self.finish_unary(saturate((y * x) / 100.0));
    }

    /// Δ%: the change from Y to X in percent of Y.
    pub(crate) fn percent_change(&mut self) {
        if self.matrix_in_x_or_y() {
            self.error(error::MATRIX_OPERATION);
            return;
        }
        let (x, y) = self.x_and_y();
        self.finish_unary_checked(100.0 * (x / y) - 100.0);
    }

    /// %T: X as a percentage of Y.
    pub(crate) fn percent_of_total(&mut self) {
        let (x, y) = self.x_and_y();
        self.finish_unary_checked((100.0 * x) / y);
    }

    /// n!. The 12C takes whole numbers only and saturates above 69.
    pub(crate) fn factorial(&mut self) {
        if self.model == Model::Hp15c {
            self.factorial_or_gamma();
            return;
        }
        let x = self.stack.x.re;
        if x < 0.0 || x != x.floor() {
            self.error(error::MATH);
            return;
        }
        if x > 69.95 {
            self.finish_unary(VALUE_MAX);
            return;
        }
        let mut r = 1.0;
        let mut n = x;
        while n > 1.0 && !not_finite(r) {
            r *= n;
            n -= 1.0;
        }
        self.finish_unary_checked(r);
    }

    /// FRAC, consistent with INTG near whole numbers.
    pub(crate) fn fractional_part(&mut self) {
        if !self.reject_matrix_in_x() {
            return;
        }
        let x = self.stack.x.re;
        let r = sign_of(x) * frac10(self.host.as_ref(), x.abs());
        self.finish_unary(r);
    }

    /// INTG: the integer part; a value within ten digits of the next whole
    /// number rounds up to it.
    pub(crate) fn integer_part(&mut self) {
        if !self.reject_matrix_in_x() {
            return;
        }
        let x = self.stack.x.re;
        let r = floor10(self.host.as_ref(), x.abs()) * sign_of(x);
        self.finish_unary(r);
    }

    /// RND: X rounded to the digits shown (all ten in scientific).
    pub(crate) fn round(&mut self) {
        if !self.reject_matrix_in_x() {
            return;
        }
        let r = round_to(
            self.host.as_ref(),
            self.stack.x.re,
            f64::from(self.format.digits),
        );
        self.finish_unary(r);
    }

    pub(crate) fn roll_down(&mut self) {
        let s = &mut self.stack;
        let x = s.x;
        s.x = s.y;
        s.y = s.z;
        s.z = s.t;
        s.t = x;
        self.show_result();
    }

    pub(crate) fn roll_up(&mut self) {
        let s = &mut self.stack;
        let x = s.x;
        s.x = s.t;
        s.t = s.z;
        s.z = s.y;
        s.y = x;
        self.show_result();
    }

    pub(crate) fn swap_xy(&mut self) {
        let s = &mut self.stack;
        std::mem::swap(&mut s.x, &mut s.y);
        self.show_result();
    }

    pub(crate) fn last_x(&mut self) {
        self.stack.lift_if_enabled();
        self.stack.x = self.stack.last_x;
        self.show_result();
    }

    /// FIX, SCI or ENG with `digits` digits.
    pub(crate) fn set_display(&mut self, notation: Notation, digits: u8) {
        if digits > 9 {
            self.error(error::BAD_ARGUMENT);
            return;
        }
        self.format.notation = notation;
        self.format.digits = digits;
        self.show_x();
    }

    /// FIX, SCI or ENG with the digit count in I (at most 9).
    pub(crate) fn set_display_indexed(&mut self, notation: Notation) {
        use crate::js::number::js_min;
        let n = js_min(self.floor10(self.regs.index.re.abs()), 9.0);
        let digits = if n > 0.0 { n as u8 } else { 0 };
        self.set_display(notation, digits);
    }

    /// 12C f .: scientific notation with all digits.
    pub(crate) fn display_scientific(&mut self) {
        self.format.notation = Notation::Sci;
        self.format.digits = 10;
        self.show_result();
    }

    /// PSE: shows X for a moment with the keyboard locked.
    pub(crate) fn pause(&mut self) {
        self.show_x();
        self.lock_keys();
        self.hold(Hold::Pause);
        self.after(PAUSE_MS, Event::PauseEnd);
    }

    pub(crate) fn pause_end(&mut self) {
        self.unlock_keys();
        self.release_hold();
    }

    /// ON: the next decimal separator style.
    pub(crate) fn next_separator(&mut self) {
        if self.model == Model::Hp15c {
            self.set_overflow(false);
        }
        self.format.separator = self.format.separator.next();
        self.show_result();
    }

    /// Shows all ten digits of X's mantissa until the next key.
    pub(crate) fn show_mantissa(&mut self) {
        let mut v = self.stack.x.re.abs();
        let mut e = self.host.log(v) / self.host.log(10.0);
        if not_finite(e) {
            e = 1.0;
        }
        v *= self.host.pow(10.0, DISPLAY_DIGITS as f64 - e.ceil());
        let digits: String = zeropad(&to_fixed(v, 0), DISPLAY_DIGITS)
            .chars()
            .take(DISPLAY_DIGITS)
            .collect();
        self.show_text(format!(" {digits}"));
        if !self.run.mode.is_active() {
            self.hold(Hold::UntilKey);
        }
    }

    /// MEM: free program lines and storage registers.
    pub(crate) fn memory_info(&mut self) {
        let text = match self.model {
            Model::Hp12c => {
                let free = 99.0;
                let regs = (self.regs.values.len() as f64 - 1.0) % 100.0;
                format!("P-{} R-{}", zeropad(&to_string(free), 2), to_fixed(regs, 0))
            }
            Model::Hp15c => {
                let free = 448.0 - f64::from(self.program.len);
                let regs = self.regs.values.len() as f64;
                format!("P-{} R-{}", zeropad(&to_string(free), 3), to_fixed(regs, 0))
            }
        };
        self.show_text(text);
        self.hold(Hold::UntilKey);
    }

    /// RCL ON: the self test's service code.
    pub(crate) fn recall_service_code(&mut self) {
        self.stack.lift();
        self.stack.x = Cell::real(self.spec.service_code);
        self.show_result();
    }

    pub(crate) fn recall_test_value(&mut self) {
        self.stack.lift();
        self.stack.x = Cell::real(TEST_VALUE);
        self.show_result();
    }

    pub(crate) fn toggle_feedback(&mut self) {
        self.modes.feedback = !self.modes.feedback;
    }

    /// CLEAR PRGM in run mode only moves the line pointer to the top.
    pub(crate) fn clear_program_pointer(&mut self) {
        self.show_result();
        self.program.line = 0;
    }

    pub(crate) fn clear_financial(&mut self) {
        for k in 0..5 {
            self.fin.set(k, 0.0);
        }
        self.show_result();
    }

    /// CLEAR REG. The 12C also clears the stack.
    pub(crate) fn clear_registers(&mut self) {
        if self.model == Model::Hp12c {
            self.stack.clear();
        }
        self.regs.index = Cell::default();
        self.clear_financial();
        self.clear_storage();
        self.show_x();
    }

    pub(crate) fn set_begin(&mut self, on: bool) {
        self.modes.begin = on;
        self.show_begin();
        self.show_result();
    }

    pub(crate) fn set_day_first(&mut self, on: bool) {
        self.modes.day_first = on;
        self.show_date_flags();
        self.show_result();
    }

    pub(crate) fn toggle_compound(&mut self) {
        self.modes.compound = !self.modes.compound;
        self.show_date_flags();
        self.show_x();
    }

    pub(crate) fn set_angle(&mut self, angle: AngleMode) {
        self.modes.angle = angle;
        self.show_angle();
        self.show_x();
    }

    pub(crate) fn toggle_user(&mut self) {
        self.modes.user = !self.modes.user;
        self.show_user();
        if self.run.mode == ProgramMode::Run {
            self.show_x();
        }
    }
}
