//! Limits, timings and error numbers, and what tells the two models apart
//! besides their keyboards.

use crate::Model;

/// Largest magnitude a result keeps (seven nines, then the exponent 99).
pub(crate) const VALUE_MAX: f64 = 9.999999 * 1e99;
/// Smallest magnitude shown as anything but zero.
pub(crate) const VALUE_MIN: f64 = 1e-99;

/// Largest number shown without an exponent.
pub(crate) const DISPLAY_MAX: f64 = 9999999999.0;
/// Digits of the display.
pub(crate) const DISPLAY_DIGITS: usize = 10;

/// 15C flag 8: complex mode.
pub(crate) const FLAG_COMPLEX: usize = 8;
/// 15C flag 9: overflow (the display blinks).
pub(crate) const FLAG_OVERFLOW: usize = 9;

/// The display goes blank this long after a result, keys wait meanwhile.
pub(crate) const FLICKER_MS: f64 = 25.0;
/// The overflow blink toggles this often.
pub(crate) const BLINK_MS: f64 = 250.0;
/// PSE shows X this long.
pub(crate) const PAUSE_MS: f64 = 1200.0;

/// The number after `ERROR` on the display.
pub(crate) type ErrorCode = u8;

/// Error numbers. Each model gives some numbers more than one meaning.
pub(crate) mod error {
    use super::ErrorCode;

    /// Improper math: division by zero, a logarithm of zero, ...
    pub(crate) const MATH: ErrorCode = 0;
    /// 12C: a number out of range for the operation.
    pub(crate) const BAD_ARGUMENT: ErrorCode = 1;
    /// 15C: an operation that doesn't take a matrix.
    pub(crate) const MATRIX_OPERATION: ErrorCode = 1;
    /// Statistics without enough data.
    pub(crate) const STATISTICS: ErrorCode = 2;
    /// 15C: the register I points to doesn't exist.
    pub(crate) const INDEX_RANGE: ErrorCode = 3;
    /// 12C IRR: the cash flows don't change sign.
    pub(crate) const IRR_NO_SIGN_CHANGE: ErrorCode = 3;
    /// A missing label, a line outside the program, program memory full.
    pub(crate) const LINE: ErrorCode = 4;
    /// 15C: subroutines nested too deep.
    pub(crate) const RETURNS_FULL: ErrorCode = 5;
    /// 12C: the financial registers have no solution.
    pub(crate) const FINANCE: ErrorCode = 5;
    /// 15C: no such flag.
    pub(crate) const FLAG: ErrorCode = 6;
    /// 12C: a cash flow number out of range.
    pub(crate) const FLOW_NUMBER: ErrorCode = 6;
    /// 12C IRR: no rate found.
    pub(crate) const IRR_NO_SOLUTION: ErrorCode = 7;
    /// 15C: SOLVE within SOLVE, or ∫ within ∫.
    pub(crate) const NESTED: ErrorCode = 7;
    /// 12C: not a valid date.
    pub(crate) const DATE: ErrorCode = 8;
    /// 15C SOLVE: no root found.
    pub(crate) const NO_ROOT: ErrorCode = 8;
    /// 15C: matrix dimensions that don't fit.
    pub(crate) const DIMENSIONS: ErrorCode = 10;
    /// 15C: a bad matrix element, operand or dimension.
    pub(crate) const MATRIX_ARGUMENT: ErrorCode = 11;
}

/// What differs between the models besides the keyboard.
#[derive(Debug)]
pub(crate) struct Spec {
    /// Storage registers.
    pub(crate) registers: usize,
    pub(crate) flags: usize,
    /// Program memory lines, line 0 included.
    pub(crate) lines: usize,
    /// Digits of a line number.
    pub(crate) line_digits: usize,
    /// The time a running program takes per step.
    pub(crate) step_ms: f64,
    /// The register holding n of the statistics (five sums follow).
    pub(crate) stats_first: usize,
    /// What RCL ON shows.
    pub(crate) service_code: f64,
    /// The step that fills empty program memory.
    pub(crate) empty_step: &'static str,
}

const HP12C: Spec = Spec {
    registers: 20,
    flags: 2,
    lines: 100,
    line_digits: 2,
    step_ms: 100.0,
    stats_first: 1,
    service_code: 63.6,
    empty_step: "43.33.00",
};

const HP15C: Spec = Spec {
    registers: 66,
    flags: 10,
    lines: 448,
    line_digits: 3,
    step_ms: 80.0,
    stats_first: 2,
    service_code: 63.4,
    empty_step: "50",
};

pub(crate) fn spec(model: Model) -> &'static Spec {
    match model {
        Model::Hp12c => &HP12C,
        Model::Hp15c => &HP15C,
    }
}
