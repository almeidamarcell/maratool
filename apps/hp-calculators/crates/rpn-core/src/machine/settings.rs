//! How numbers are shown, and the modes the user sets.

use crate::{AngleMode, Notation};

/// The decimal separator style of the display.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Separator {
    /// 1,234.56
    Point,
    /// 1.234,56
    Comma,
    /// 12,34,567.89 (groups of two above the thousands)
    Indian,
}

impl Separator {
    /// The style ON switches to.
    pub(crate) fn next(self) -> Separator {
        match self {
            Separator::Point => Separator::Comma,
            Separator::Comma => Separator::Indian,
            Separator::Indian => Separator::Point,
        }
    }
}

/// How results are formatted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct DisplaySettings {
    pub(crate) notation: Notation,
    /// Digits after the point (FIX) or of the mantissa (SCI, ENG); 10 after
    /// the 12C's f . (scientific with all digits).
    pub(crate) digits: u8,
    pub(crate) separator: Separator,
}

impl Default for DisplaySettings {
    fn default() -> Self {
        DisplaySettings {
            notation: Notation::Fix,
            digits: 2,
            separator: Separator::Point,
        }
    }
}

/// Modes other than the display format.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Modes {
    /// 12C: payments at the beginning of each period.
    pub(crate) begin: bool,
    /// 12C: dates are D.MMYYYY (otherwise M.DDYYYY).
    pub(crate) day_first: bool,
    /// 12C: compound interest for an odd first period.
    pub(crate) compound: bool,
    /// 15C angle mode.
    pub(crate) angle: AngleMode,
    /// 15C USER mode: A to E run their labels.
    pub(crate) user: bool,
    /// Programs run without the per-step delay and show "running".
    pub(crate) fast: bool,
    /// Key feedback; kept in memory files, the engine shows nothing for it.
    pub(crate) feedback: bool,
}

impl Default for Modes {
    fn default() -> Self {
        Modes {
            begin: false,
            day_first: false,
            compound: false,
            angle: AngleMode::Degrees,
            user: false,
            fast: false,
            feedback: true,
        }
    }
}
