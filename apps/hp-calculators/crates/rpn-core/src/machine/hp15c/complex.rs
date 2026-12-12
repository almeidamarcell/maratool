//! Complex mode (flag 8): the complex function library, and the keys that
//! enter complex mode and show the imaginary part.
//!
//! Every function works on (re, im) pairs with plain double arithmetic,
//! written out in the order the results depend on. Sines, cosines and their
//! relatives of complex values work in radians. Functions that can fail return `None`, which the
//! keys show as Error 0.
//!
//! The library builds on the polar form: ln z = ln|z| + i·arg z,
//! z^w = e^(w·ln z), and sin, cos from the real functions with
//! sin(a + ib) = sin a·cosh b + i·cos a·sinh b. The inverse functions use
//! their logarithm forms, e.g. asin z = −i·ln(iz + √(1 − z²)).

use super::super::numeric::{cancel_tiny, saturate};
use super::super::spec::{FLAG_COMPLEX, error};
use super::super::stack::Cell;
use super::super::status::Hold;
use super::super::{Event, Machine};
use super::trig;
use crate::host::Host;

/// Time the imaginary part stays on the display in a running program.
const IMAGINARY_PAUSE_MS: f64 = 1000.0;

/// A complex number.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct C {
    pub(crate) r: f64,
    pub(crate) i: f64,
}

const fn c(r: f64, i: f64) -> C {
    C { r, i }
}

const ZERO: C = c(0.0, 0.0);
const I: C = c(0.0, 1.0);
const TWO_I: C = c(0.0, 2.0);
const MINUS_I: C = c(0.0, -1.0);
const ONE: C = c(1.0, 0.0);
const TEN: C = c(10.0, 0.0);
const HALF: C = c(0.5, 0.0);

impl C {
    pub(crate) fn of(cell: Cell) -> C {
        c(cell.re, cell.im)
    }

    pub(crate) fn cell(self) -> Cell {
        Cell {
            re: self.r,
            im: self.i,
            matrix: false,
        }
    }
}

pub(crate) fn plus(a: C, b: C) -> C {
    c(a.r + b.r, a.i + b.i)
}

pub(crate) fn minus(a: C, b: C) -> C {
    c(a.r - b.r, a.i - b.i)
}

pub(crate) fn multiply(a: C, b: C) -> C {
    c(a.r * b.r - a.i * b.i, a.r * b.i + a.i * b.r)
}

/// a / b as (a·conj b)/|b|², whatever comes out.
fn quotient(a: C, b: C) -> C {
    let mut re = a.r * b.r + a.i * b.i;
    let mut im = a.i * b.r - a.r * b.i;
    let d = b.r * b.r + b.i * b.i;
    re /= d;
    im /= d;
    c(re, im)
}

/// a / b; fails when a part isn't finite.
pub(crate) fn divide(a: C, b: C) -> Option<C> {
    let q = quotient(a, b);
    (q.r.is_finite() && q.i.is_finite()).then_some(q)
}

pub(crate) fn abs(z: C) -> C {
    c((z.r * z.r + z.i * z.i).sqrt(), 0.0)
}

/// (|z|, arg z).
pub(crate) fn to_polar(host: &dyn Host, z: C) -> C {
    let r = abs(z).r;
    c(r, host.atan2(z.i, z.r))
}

/// ln z = ln|z| + i·arg z; fails at 0.
pub(crate) fn ln(host: &dyn Host, z: C) -> Option<C> {
    let p = to_polar(host, z);
    if p.r == 0.0 {
        return None;
    }
    Some(c(host.log(p.r), p.i))
}

pub(crate) fn log10(host: &dyn Host, z: C) -> Option<C> {
    divide(ln(host, z)?, c(host.log(10.0), 0.0))
}

/// e^z = e^re·(cos im + i·sin im).
pub(crate) fn exp(host: &dyn Host, z: C) -> C {
    let e = host.exp(z.r);
    c(
        e * saturate(trig::cos(host, z.i)),
        e * saturate(trig::sin(host, z.i)),
    )
}

/// base^ex = e^(ex·ln base); 0 to any power but 0 is 0, and 0^0 fails.
pub(crate) fn power(host: &dyn Host, base: C, ex: C) -> Option<C> {
    let p = to_polar(host, base);
    if p.r == 0.0 {
        return if ex.r == 0.0 && ex.i == 0.0 {
            None
        } else {
            Some(ZERO)
        };
    }
    let l = multiply(c(host.log(p.r), p.i), ex);
    Some(exp(host, l))
}

pub(crate) fn square(z: C) -> C {
    multiply(z, z)
}

/// √z = z^½ (never fails: the exponent isn't 0).
pub(crate) fn sqrt(host: &dyn Host, z: C) -> C {
    power(host, z, HALF).unwrap_or(ZERO)
}

pub(crate) fn reciprocal(z: C) -> Option<C> {
    divide(ONE, z)
}

/// 10^z (never fails: the base isn't 0).
pub(crate) fn power10(host: &dyn Host, z: C) -> C {
    power(host, TEN, z).unwrap_or(ZERO)
}

/// (r, θ) to r·(cos θ + i·sin θ).
pub(crate) fn to_rectangular(host: &dyn Host, z: C) -> C {
    c(z.r * trig::cos(host, z.i), z.r * trig::sin(host, z.i))
}

pub(crate) fn sin(host: &dyn Host, z: C) -> C {
    c(
        trig::sin(host, z.r) * trig::cosh(host, z.i),
        trig::cos(host, z.r) * trig::sinh(host, z.i),
    )
}

pub(crate) fn cos(host: &dyn Host, z: C) -> C {
    c(
        trig::cos(host, z.r) * trig::cosh(host, z.i),
        -trig::sin(host, z.r) * trig::sinh(host, z.i),
    )
}

pub(crate) fn tan(host: &dyn Host, z: C) -> Option<C> {
    divide(sin(host, z), cos(host, z))
}

/// asin z = −i·ln(iz + √(1 − z²)).
pub(crate) fn asin(host: &dyn Host, z: C) -> Option<C> {
    let t = multiply(I, z);
    let u = sqrt(host, minus(ONE, multiply(z, z)));
    let v = ln(host, plus(t, u))?;
    Some(multiply(quotient(ONE, I), v))
}

/// acos z = −i·ln(z + i·√(1 − z²)).
pub(crate) fn acos(host: &dyn Host, z: C) -> Option<C> {
    let u = multiply(I, sqrt(host, minus(ONE, multiply(z, z))));
    let v = ln(host, plus(z, u))?;
    Some(multiply(quotient(ONE, I), v))
}

/// atan z = ln((1 + iz)/(1 − iz))/(2i).
pub(crate) fn atan(host: &dyn Host, z: C) -> Option<C> {
    let p = plus(ONE, multiply(I, z));
    let q = minus(ONE, multiply(I, z));
    let l = ln(host, divide(p, q)?)?;
    Some(multiply(quotient(ONE, TWO_I), l))
}

/// sinh z = −i·sin(iz).
pub(crate) fn sinh(host: &dyn Host, z: C) -> C {
    multiply(sin(host, multiply(z, I)), MINUS_I)
}

/// cosh z = cos(iz).
pub(crate) fn cosh(host: &dyn Host, z: C) -> C {
    cos(host, multiply(z, I))
}

/// tanh z = −i·tan(iz).
pub(crate) fn tanh(host: &dyn Host, z: C) -> Option<C> {
    let t = tan(host, multiply(z, I))?;
    Some(multiply(t, MINUS_I))
}

/// asinh z = ln(z + √(z² + 1)).
pub(crate) fn asinh(host: &dyn Host, z: C) -> Option<C> {
    let t = sqrt(host, plus(multiply(z, z), ONE));
    ln(host, plus(t, z))
}

/// acosh z = ln(z + √(z + 1)·√(z − 1)).
pub(crate) fn acosh(host: &dyn Host, z: C) -> Option<C> {
    let a = sqrt(host, plus(z, ONE));
    let b = sqrt(host, minus(z, ONE));
    ln(host, plus(multiply(a, b), z))
}

/// atanh z = ln((1 + z)/(1 − z))/2.
pub(crate) fn atanh(host: &dyn Host, z: C) -> Option<C> {
    let d = divide(plus(ONE, z), minus(ONE, z))?;
    let l = ln(host, d)?;
    Some(multiply(l, HALF))
}

impl Machine {
    /// f I: X becomes the imaginary part of Y, and complex mode starts.
    pub(crate) fn make_complex(&mut self) {
        if !self.complex_mode() {
            self.raise_flag(FLAG_COMPLEX);
        }
        let x = self.stack.x.re;
        self.stack.lower();
        self.stack.x.im = x;
        self.show_result();
    }

    /// f Re⇄Im (complex mode starts).
    pub(crate) fn swap_re_im(&mut self) {
        if !self.reject_matrix_in_x() {
            return;
        }
        if !self.complex_mode() {
            self.raise_flag(FLAG_COMPLEX);
        }
        let x = &mut self.stack.x;
        std::mem::swap(&mut x.re, &mut x.im);
        self.show_result();
    }

    /// f (i): shows the imaginary part until the next key (for a moment in
    /// a running program).
    pub(crate) fn show_imaginary(&mut self) {
        if !self.reject_matrix_in_x() {
            return;
        }
        let im = self.stack.x.im;
        self.show_number(im);
        if self.run.mode.is_active() {
            self.lock_keys();
            self.hold(Hold::Pause);
            self.after(IMAGINARY_PAUSE_MS, Event::ImaginaryShown);
        } else {
            self.hold(Hold::UntilKey);
        }
    }

    pub(crate) fn imaginary_shown(&mut self) {
        self.unlock_keys();
        self.release_hold();
        self.show_x();
    }

    /// Ends a complex two-number operation: LAST X, drop, the result in X
    /// (tiny differences of + and − cancel to 0, part by part).
    pub(crate) fn finish_binary_complex(&mut self, z: C, a: C, b: C) {
        self.stack.save_last_x();
        self.stack.lower();
        let host = self.host.as_ref();
        let r = cancel_tiny(host, z.r, a.r, b.r);
        let i = cancel_tiny(host, z.i, a.i, b.i);
        self.stack.x = c(r, i).cell();
        self.show_result();
    }

    /// Ends a complex one-number operation.
    pub(crate) fn finish_unary_complex(&mut self, z: C) {
        self.stack.save_last_x();
        self.stack.x = z.cell();
        self.show_result();
    }

    /// Ends a complex operation that can fail (Error 0).
    pub(crate) fn finish_unary_complex_checked(&mut self, z: Option<C>) {
        match z {
            Some(z) => self.finish_unary_complex(z),
            None => self.error(error::MATH),
        }
    }

    pub(crate) fn x_complex(&self) -> C {
        C::of(self.stack.x)
    }

    pub(crate) fn y_complex(&self) -> C {
        C::of(self.stack.y)
    }
}
