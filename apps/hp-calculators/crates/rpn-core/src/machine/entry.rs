//! Number entry: digits, the decimal point, EEX, CHS and backspace.
//!
//! While a number is keyed in, X is recomputed after every keystroke from
//! the digits typed: the integer and fraction digits read as one decimal
//! number, times ten to the exponent.

use super::Machine;
use super::display::Content;
use super::spec::DISPLAY_DIGITS;
use super::stack::Cell;
use crate::Model;
use crate::js::number::{parse_float, parse_int10, to_fixed};

/// Which part of the number the next digit goes to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum EntryPart {
    Integer,
    Fraction,
    Exponent,
}

/// The number being keyed in.
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct Entry {
    /// `None` when no number is being keyed in.
    pub(crate) part: Option<EntryPart>,
    pub(crate) negative: bool,
    pub(crate) integer: String,
    pub(crate) fraction: String,
    /// The two exponent digits; a new digit shifts in from the right.
    pub(crate) exponent: [u8; 2],
    pub(crate) exponent_negative: bool,
}

impl Entry {
    pub(crate) fn exponent_value(&self) -> f64 {
        f64::from(self.exponent[0]) * 10.0 + f64::from(self.exponent[1])
    }

    fn sign(negative: bool) -> f64 {
        if negative { -1.0 } else { 1.0 }
    }
}

impl Machine {
    /// Starts a new number: lifts the stack when lift is on.
    fn start_entry(&mut self) {
        self.stack.lift_if_enabled();
        self.end_entry();
    }

    pub(crate) fn digit(&mut self, d: u8) {
        if d >= 10 {
            return;
        }
        let digit = char::from(b'0' + d);
        let e = &mut self.entry;
        match e.part {
            None => {
                self.start_entry();
                self.entry.integer.push(digit);
                self.entry.part = Some(EntryPart::Integer);
            }
            Some(EntryPart::Integer) => {
                if e.integer.len() < DISPLAY_DIGITS {
                    e.integer.push(digit);
                }
            }
            Some(EntryPart::Fraction) => {
                if e.integer.len() + e.fraction.len() < DISPLAY_DIGITS {
                    e.fraction.push(digit);
                }
            }
            Some(EntryPart::Exponent) => e.exponent = [e.exponent[1], d],
        }
        self.show_entry();
    }

    /// Sets X from the digits typed and shows them.
    pub(crate) fn show_entry(&mut self) {
        self.stack.lift_enabled = true;
        let e = &self.entry;
        let mantissa = parse_float(&format!("{}.{}0", e.integer, e.fraction));
        let exponent = e.exponent_value() * Entry::sign(e.exponent_negative);
        let v = Entry::sign(e.negative) * mantissa * self.host.pow(10.0, exponent);
        if self.stack.keep_imaginary {
            self.set_x_keeping_imaginary(v);
        } else {
            self.stack.x = Cell::real(v);
        }
        self.set_content(Content::Entry(self.entry.clone(), self.format), false);
    }

    /// Backspace. With no number being keyed in it clears X (keeping the
    /// imaginary part in complex mode) and turns stack lift off.
    pub(crate) fn backspace(&mut self) {
        if self.model == Model::Hp15c {
            self.set_overflow(false);
        }
        let Some(part) = self.entry.part else {
            let im = if self.complex_mode() {
                self.stack.x.im
            } else {
                0.0
            };
            self.stack.x = Cell {
                re: 0.0,
                im,
                matrix: false,
            };
            self.stack.lift_enabled = false;
            self.stack.keep_imaginary = true;
            self.show_number(self.stack.x.re);
            return;
        };
        let e = &mut self.entry;
        match part {
            EntryPart::Integer => {
                e.integer.pop();
            }
            EntryPart::Fraction => {
                if e.fraction.is_empty() {
                    e.part = Some(EntryPart::Integer);
                } else {
                    e.fraction.pop();
                }
            }
            EntryPart::Exponent => {
                if e.exponent_value() == 0.0 {
                    e.exponent = [0, 0];
                    e.exponent_negative = false;
                    e.part = Some(if e.fraction.is_empty() {
                        EntryPart::Integer
                    } else {
                        EntryPart::Fraction
                    });
                } else {
                    e.exponent = [0, e.exponent[0]];
                }
            }
        }
        self.show_entry();
    }

    /// EEX. Ignored when the mantissa leaves no room for the exponent.
    pub(crate) fn exponent_key(&mut self) {
        match self.entry.part {
            None => {
                self.start_entry();
                self.entry.integer = "1".to_string();
            }
            Some(EntryPart::Exponent) => {}
            Some(_) => {
                let e = &mut self.entry;
                if e.integer.len() > DISPLAY_DIGITS - 3 {
                    return;
                }
                if parse_int10(&format!("0{}", e.integer)) == 0.0 {
                    e.integer = "0".to_string();
                    let fraction = parse_int10(&format!("0{}", e.fraction));
                    if fraction == 0.0 {
                        e.integer = "1".to_string();
                    } else {
                        // The leading zeros of the fraction take room too.
                        let shown = to_fixed(fraction, 0);
                        let zeros = e.fraction.len() as f64 - shown.len() as f64;
                        let zeros = if zeros > 0.0 { zeros } else { 0.0 };
                        if e.integer.len() as f64 + zeros >= (DISPLAY_DIGITS - 3) as f64 {
                            return;
                        }
                    }
                }
            }
        }
        self.entry.part = Some(EntryPart::Exponent);
        self.show_entry();
    }

    pub(crate) fn point(&mut self) {
        if self.entry.part.is_none() {
            self.start_entry();
        }
        if self.entry.integer.is_empty() {
            self.entry.integer = "0".to_string();
        }
        self.entry.part = Some(EntryPart::Fraction);
        self.show_entry();
    }

    /// CHS: negates X, or the mantissa or exponent being keyed in.
    pub(crate) fn change_sign(&mut self) {
        if let Some(m) = self.matrix_in(super::stack::Slot::X) {
            self.negate_matrix(m);
            return;
        }
        match self.entry.part {
            None => {
                let v = -self.stack.x.re;
                if self.complex_mode() {
                    self.set_x_keeping_imaginary(v);
                } else {
                    self.stack.x = Cell::real(v);
                }
                self.show_result();
                return;
            }
            Some(EntryPart::Exponent) => {
                self.entry.exponent_negative = !self.entry.exponent_negative;
            }
            Some(_) => self.entry.negative = !self.entry.negative,
        }
        self.show_entry();
    }

    /// Ends number entry; true if a number was being keyed in.
    pub(crate) fn end_entry(&mut self) -> bool {
        let was_typing = self.entry.part.is_some();
        self.entry = Entry::default();
        was_typing
    }

    /// Sets X's real part; in complex mode X keeps its imaginary part.
    pub(crate) fn set_x_keeping_imaginary(&mut self, v: f64) {
        let im = if self.complex_mode() {
            self.stack.x.im
        } else {
            0.0
        };
        self.stack.x = Cell {
            re: v,
            im,
            matrix: false,
        };
    }
}
