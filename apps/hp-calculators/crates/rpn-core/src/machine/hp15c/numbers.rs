//! 15C number functions: polar/rectangular and hours/H.MS conversions,
//! degrees/radians, π, x! (Γ(x + 1) for numbers that aren't whole),
//! permutations and combinations, and the random number generator.
//!
//! RAN# is a decimal linear congruential generator,
//! s' = (1574352261·s + 1017980433) mod 10¹⁰, computed digit by digit on
//! decimal strings; X gets s'/10¹⁰.

use super::super::Machine;
use super::super::numeric::{not_finite, saturate, sign_of};
use super::super::spec::{VALUE_MAX, VALUE_MIN, error};
use super::super::stack::{Cell, Slot};
use super::complex;
use super::trig::{self, degrees_to_radians, from_radians, radians_to_degrees};
use crate::host::Host;
use crate::js::number::{js_max, js_min, parse_int10, to_fixed};
use std::f64::consts::PI;

/// Lanczos approximation of Γ with g = 7: the constant and its nine
/// coefficients.
const LANCZOS_G: f64 = 7.0;
const LANCZOS: [f64; 9] = [
    0.9999999999998099,
    676.5203681218851,
    -1259.1392167224028,
    771.3234287776531,
    -176.6150291621406,
    12.507343278686905,
    -0.13857109526572012,
    0.000009984369578019572,
    1.5056327351493116e-7,
];

/// Largest argument of x! (above it, x! shows the largest value).
const FACTORIAL_MAX: f64 = 69.95;

/// Hours to hours.minutes-seconds (H.MMSS).
fn hours_to_hms(v: f64) -> f64 {
    let s = sign_of(v);
    let h = v.abs().floor();
    let mut f = v.abs() - h;
    f *= 60.0;
    let m = (f + 1e-8).floor();
    f = js_max(f - m, 0.0);
    let sec = f * 60.0;
    s * (h + m / 100.0 + sec / 10000.0)
}

/// Hours.minutes-seconds (H.MMSS) to hours.
fn hms_to_hours(v: f64) -> f64 {
    let s = sign_of(v);
    let h = v.abs().floor();
    let mut f = v.abs() - h;
    f *= 100.0;
    let m = (f + 1e-7).floor();
    f = js_max(f - m, 0.0);
    let sec = f * 100.0;
    s * (h + m / 60.0 + sec / 3600.0)
}

/// n! by repeated multiplication (stops once the product overflows).
pub(crate) fn factorial(n: f64) -> f64 {
    let mut r = 1.0;
    let mut n = n;
    while n > 1.0 && !not_finite(r) {
        r *= n;
        n -= 1.0;
    }
    r
}

/// Γ(z): the Lanczos approximation, with the reflection
/// Γ(z) = π/(sin(πz)·Γ(1 − z)) below 1/2. After the reflection the argument
/// is above 1/2, so it never reflects twice.
fn gamma(host: &dyn Host, z: f64) -> f64 {
    if z < 0.5 {
        return PI / (host.sin(PI * z) * gamma_from_half(host, 1.0 - z));
    }
    gamma_from_half(host, z)
}

/// Γ(z) for z ≥ 1/2: √(2π)·t^(z−1/2)·e^−t·A(z), with t = z − 1/2 + g and A
/// the Lanczos series.
fn gamma_from_half(host: &dyn Host, z: f64) -> f64 {
    let z = z - 1.0;
    let mut sum = LANCZOS[0];
    for (i, p) in LANCZOS.iter().enumerate().skip(1) {
        sum += p / (z + i as f64);
    }
    let t = z + LANCZOS_G + 0.5;
    (2.0 * PI).sqrt() * host.pow(t, z + 0.5) * host.exp(-t) * sum
}

/// x! for any x: products for whole numbers, NaN for negative whole
/// numbers (the poles), Γ(x + 1) otherwise.
fn factorial_of(host: &dyn Host, x: f64) -> f64 {
    if x >= 0.0 && x.floor() == x {
        return factorial(x);
    }
    if x < 0.0 && x.floor() == x {
        return f64::NAN;
    }
    gamma(host, x + 1.0)
}

/// `parseInt(c, 10)` of one character.
fn digit(c: u8) -> f64 {
    if c.is_ascii_digit() {
        f64::from(c - b'0')
    } else {
        f64::NAN
    }
}

/// Low-order characters kept of the decimal strings below. The generator
/// only reads the last ten characters of its result, and carries only move
/// toward the high end, so the low end is exact whatever is dropped. Valid
/// states never come close; states a memory file could hold (negative,
/// huge or not a number) make the strings grow without bound otherwise.
const KEEP: usize = 64;

/// A decimal string, possibly cut down to its low-order end.
#[derive(Debug, Clone)]
struct Decimal {
    s: String,
    cut: bool,
}

impl Decimal {
    fn of(s: &str) -> Self {
        Decimal {
            s: s.to_string(),
            cut: false,
        }
    }

    fn keep_low_end(mut self) -> Self {
        if self.s.len() > KEEP {
            self.s = self.s[self.s.len() - KEEP..].to_string();
            self.cut = true;
        }
        self
    }

    /// Appends `n` zeros (multiplies by 10^n).
    fn shifted(mut self, n: usize) -> Self {
        self.s.push_str(&"0".repeat(n.min(KEEP)));
        self.keep_low_end()
    }
}

/// Decimal string addition, digit by digit. A character that is not a
/// digit gives a "NaN" digit, and every carry above it is NaN too.
fn add(a: &Decimal, b: &Decimal) -> Decimal {
    let len = a.s.len().max(b.s.len());
    let pa = format!("{}{}", "0".repeat(len - a.s.len()), a.s);
    let pb = format!("{}{}", "0".repeat(len - b.s.len()), b.s);
    let (pa, pb) = (pa.as_bytes(), pb.as_bytes());
    let mut carry = 0.0;
    let mut digits: Vec<String> = Vec::with_capacity(len + 1);
    for i in 0..len {
        let sum = digit(pa[len - 1 - i]) + digit(pb[len - 1 - i]) + carry;
        digits.push(to_fixed(sum % 10.0, 0));
        carry = (sum / 10.0).floor();
    }
    digits.push(to_fixed(carry, 0));
    let out: String = digits.iter().rev().map(String::as_str).collect();
    let cut = a.cut || b.cut;
    let out = if cut {
        out
    } else {
        let bytes = out.as_bytes();
        let mut start = 0;
        while start < bytes.len().saturating_sub(1) && bytes[start] == b'0' {
            start += 1;
        }
        out[start..].to_string()
    };
    Decimal { s: out, cut }.keep_low_end()
}

/// A decimal string times one digit (as a character).
fn times_digit(a: &Decimal, d: u8) -> Decimal {
    let mut acc = Decimal::of("0");
    let bytes = a.s.as_bytes();
    for i in 0..bytes.len() {
        let p = Decimal::of(&to_fixed(digit(bytes[bytes.len() - 1 - i]) * digit(d), 0)).shifted(i);
        acc = add(&acc, &p);
    }
    acc
}

/// Long multiplication of decimal strings.
fn multiply(a: &Decimal, b: &Decimal) -> Decimal {
    let mut acc = Decimal::of("0");
    let bytes = b.s.as_bytes();
    for i in 0..bytes.len() {
        let p = times_digit(a, bytes[bytes.len() - 1 - i]).shifted(i);
        acc = add(&acc, &p);
    }
    acc
}

/// `s.substr(start)` with JavaScript's handling of a negative start.
fn tail_from(s: &str, start: i64) -> &str {
    let len = s.len() as i64;
    let start = if start < 0 {
        (len + start).max(0)
    } else {
        start.min(len)
    };
    &s[start as usize..]
}

/// The generator's next state.
pub(crate) fn next_random(s: f64) -> f64 {
    let product = multiply(&Decimal::of("1574352261"), &Decimal::of(&to_fixed(s, 0)));
    let t = add(&product, &Decimal::of("1017980433"));
    parse_int10(tail_from(&t.s, t.s.len() as i64 - 10))
}

/// The state a seed sets: its first ten significant digits.
fn seed_from(host: &dyn Host, v: f64) -> f64 {
    let v = v.abs();
    if v <= VALUE_MIN {
        return 0.0;
    }
    let e = js_max(-1.0, (host.log(v) / host.log(10.0)).floor());
    let v = (v * host.pow(10.0, 10.0 - 1.0 - e)).floor();
    js_min(9999999999.0, js_max(0.0, v))
}

impl Machine {
    /// f →RAD.
    pub(crate) fn convert_to_radians(&mut self) {
        if self.reject_matrix_in_x() {
            let r = degrees_to_radians(self.stack.x.re);
            self.finish_unary(r);
        }
    }

    /// g →DEG.
    pub(crate) fn convert_to_degrees(&mut self) {
        if self.reject_matrix_in_x() {
            let r = radians_to_degrees(self.stack.x.re);
            self.finish_unary(r);
        }
    }

    /// f →H.MS.
    pub(crate) fn convert_to_hms(&mut self) {
        if self.reject_matrix_in_x() {
            let r = hours_to_hms(self.stack.x.re);
            self.finish_unary(r);
        }
    }

    /// g →H.
    pub(crate) fn convert_to_hours(&mut self) {
        if self.reject_matrix_in_x() {
            let r = hms_to_hours(self.stack.x.re);
            self.finish_unary(r);
        }
    }

    /// g π.
    pub(crate) fn pi(&mut self) {
        self.stack.lift_if_enabled();
        self.stack.x = Cell::real(PI);
        self.show_result();
    }

    /// g →P: the magnitude √(x² + y²) in X, the angle in Y (complex mode:
    /// of X, angle in the imaginary part).
    pub(crate) fn convert_to_polar(&mut self) {
        if !self.no_matrix_in(true) {
            return;
        }
        let host = self.host.as_ref();
        if self.complex_mode() {
            let mut p = complex::to_polar(host, self.x_complex());
            p.i = from_radians(p.i, self.modes.angle);
            self.stack.save_last_x();
            self.stack.x = p.cell();
            self.show_result();
            return;
        }
        let x = self.stack.x.re;
        let y = self.stack.y.re;
        let angle = host.atan2(y, x);
        let r = saturate((x * x + y * y).sqrt());
        self.stack.save_last_x();
        self.stack.x = Cell::real(r);
        let angle = from_radians(angle, self.modes.angle);
        self.stack.y = Cell::real(angle);
        self.show_result();
    }

    /// f →R: the magnitude X and angle Y to x = r·cos θ (X) and
    /// y = r·sin θ (Y) (complex mode: of X).
    pub(crate) fn convert_to_rectangular(&mut self) {
        if !self.no_matrix_in(true) {
            return;
        }
        let host = self.host.as_ref();
        if self.complex_mode() {
            let mut z = self.x_complex();
            z.i = trig::to_radians(z.i, self.modes.angle);
            let c = complex::to_rectangular(host, z);
            self.stack.save_last_x();
            self.stack.x = c.cell();
            self.show_result();
            return;
        }
        let x = self.stack.x.re;
        let angle = trig::to_radians(self.stack.y.re, self.modes.angle);
        let re = saturate(x * trig::cos(host, angle));
        let im = saturate(x * trig::sin(host, angle));
        self.stack.save_last_x();
        self.stack.x = Cell::real(re);
        self.stack.y = Cell::real(im);
        self.show_result();
    }

    /// The 15C's x!: Γ(x + 1) for numbers that aren't whole, Error 0 at the
    /// poles.
    pub(crate) fn factorial_or_gamma(&mut self) {
        if !self.reject_matrix_in_x() {
            return;
        }
        let x = self.stack.x.re;
        if x > FACTORIAL_MAX {
            self.finish_unary(VALUE_MAX);
            return;
        }
        let r = factorial_of(self.host.as_ref(), x);
        if not_finite(r) {
            self.error(error::MATH);
            return;
        }
        self.finish_unary(r);
    }

    /// f Py,x = y!/(y − x)! and (`combinations`) g Cy,x = y!/((y − x)!·x!),
    /// for whole numbers up to 69; on a matrix, the complex form
    /// conversions.
    pub(crate) fn permutations(&mut self, combinations: bool) {
        if let Some(m) = self.matrix_in(Slot::X) {
            self.convert_complex_matrix(m, !combinations);
            return;
        }
        let x = self.stack.x.re;
        let y = self.stack.y.re;
        let bad = |v: f64| v < 0.0 || v != v.floor() || v >= 70.0;
        if bad(x) || bad(y) || y < x {
            self.error(error::MATH);
            return;
        }
        self.stack.save_last_x();
        let mut r = factorial(y) / factorial(y - x);
        if combinations {
            r /= factorial(x);
        }
        self.stack.lower();
        self.stack.x = Cell::real(r);
        self.show_result();
    }

    /// f RAN#.
    pub(crate) fn random(&mut self) {
        self.stack.lift_if_enabled();
        self.random_seed = next_random(self.random_seed);
        self.stack.x = Cell::real(self.random_seed / 10000000000.0);
        self.show_result();
    }

    /// STO RAN#: seeds the generator from X (and shows the seed).
    pub(crate) fn store_random(&mut self) {
        self.random_seed = seed_from(self.host.as_ref(), self.stack.x.re);
        self.stack.x = Cell::real(self.random_seed / 10000000000.0);
        self.show_result();
    }

    /// RCL RAN#.
    pub(crate) fn recall_random(&mut self) {
        self.stack.lift_if_enabled();
        self.stack.x = Cell::real(self.random_seed / 10000000000.0);
        self.show_result();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generator_matches_the_exact_recurrence() {
        let mut s = 0.0;
        let mut exact: u128 = 0;
        for _ in 0..50 {
            s = next_random(s);
            exact = (1574352261 * exact + 1017980433) % 10_000_000_000;
            assert_eq!(s, exact as f64);
        }
        assert_eq!(next_random(0.0) / 1e10, 0.1017980433);
    }

    #[test]
    fn string_arithmetic_handles_odd_states() {
        // States only a memory file can hold, with the calculator's results.
        assert!(next_random(-5.0).is_nan());
        assert_eq!(next_random(0.5), 2592332694.0);
        assert_eq!(next_random(2.5), 5741037216.0);
        assert!(next_random(1e300).is_nan());
        let _ = next_random(f64::NAN);
        let _ = next_random(f64::INFINITY);
        assert_eq!(add(&Decimal::of("999"), &Decimal::of("1")).s, "1000");
        assert_eq!(multiply(&Decimal::of("12"), &Decimal::of("34")).s, "408");
    }
}
