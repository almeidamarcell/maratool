//! Numeric helpers with the semantics the calculators need: saturation at
//! the largest value, cancellation of tiny sums, rounding to the digits
//! shown, comparisons at ten significant digits, and (1 + r)^n.

use super::Machine;
use super::spec::VALUE_MAX;
use crate::host::Host;
use crate::js::number::{js_max, js_min, math_round};

/// Significant digits the comparisons below look at (a little over ten).
const COMPARE_DIGITS: f64 = 10.3;

/// NaN or infinite.
pub(crate) fn not_finite(v: f64) -> bool {
    !v.is_finite()
}

/// Saturates to ±VALUE_MAX; NaN and -0 become 0.
pub(crate) fn saturate(v: f64) -> f64 {
    let v = if v == 0.0 || v.is_nan() { 0.0 } else { v };
    let v = js_max(v, -VALUE_MAX);
    js_min(v, VALUE_MAX)
}

/// NaN and −0 become +0.
pub(crate) fn nan_to_zero(v: f64) -> f64 {
    if v == 0.0 || v.is_nan() { 0.0 } else { v }
}

/// Sign as ±1, with +1 for zero (and -1 for NaN).
pub(crate) fn sign_of(v: f64) -> f64 {
    if v >= 0.0 { 1.0 } else { -1.0 }
}

/// Bounds the iterates of the solvers to ±1e95 (NaN passes through).
pub(crate) fn bounded(v: f64) -> f64 {
    v.clamp(-1e95, 1e95)
}

/// (1 + r)^n. For a tiny r it is e^(n·(r − r²/2)), the first two terms of
/// n·ln(1 + r), which keeps the digits 1 + r would lose.
pub(crate) fn compound_factor(host: &dyn Host, r: f64, n: f64) -> f64 {
    if r.abs() > 0.000001 {
        return host.pow(1.0 + r, n);
    }
    let t = (-0.5 * r + 1.0) * r;
    host.exp(n * t)
}

/// Rounds to `d` decimals (RND, AMORT), halves away from zero.
pub(crate) fn round_to(host: &dyn Host, v: f64, d: f64) -> f64 {
    round_scaled(v, host.pow(10.0, d))
}

/// `round_to` with the power of ten already computed.
pub(crate) fn round_scaled(v: f64, scale: f64) -> f64 {
    (math_round(v.abs() * scale) / scale) * sign_of(v)
}

/// A sum or difference `r` of `a` and `b` that is 12 orders of magnitude
/// below the larger operand is 0 (what is left of a cancellation is noise).
/// Operands (0, 0) turn this off (× and ÷ pass them).
pub(crate) fn cancel_tiny(host: &dyn Host, r: f64, a: f64, b: f64) -> f64 {
    if r == 0.0 || r.is_nan() {
        return r;
    }
    if a == 0.0 && b == 0.0 {
        return r;
    }
    let mut mag = -999999999.0;
    if a != 0.0 {
        mag = (host.log(a.abs()) / host.log(10.0)).floor();
    }
    if b != 0.0 {
        mag = js_max(mag, (host.log(b.abs()) / host.log(10.0)).floor());
    }
    let eps = host.pow(10.0, mag - 12.0);
    if r.abs() < eps { 0.0 } else { r }
}

/// `|a - b| <= tol`, false for NaN or infinite operands.
pub(crate) fn within(a: f64, b: f64, tol: f64) -> bool {
    if not_finite(a) || not_finite(b) {
        return false;
    }
    (a - b).abs() <= tol
}

/// Tolerance for comparing `a` and `b` at ten significant digits.
fn tolerance10(host: &dyn Host, a: f64, b: f64) -> f64 {
    if a == 0.0 || b == 0.0 {
        return 1e-100;
    }
    let lb = host.log(b.abs()) / host.log(10.0);
    let la = host.log(a.abs()) / host.log(10.0);
    let mag = js_max(lb, la).floor() + 1.0;
    let t = host.pow(10.0, mag - COMPARE_DIGITS);
    if t == 0.0 || t.is_nan() { 1e-100 } else { t }
}

/// Equal at ten significant digits.
pub(crate) fn eq10(host: &dyn Host, a: f64, b: f64) -> bool {
    if not_finite(a) || not_finite(b) {
        return false;
    }
    let tol = tolerance10(host, a, b);
    within(a, b, tol)
}

/// Less than, and not equal at ten significant digits.
pub(crate) fn lt10(host: &dyn Host, a: f64, b: f64) -> bool {
    if not_finite(a) || not_finite(b) {
        return false;
    }
    let tol = tolerance10(host, a, b);
    !within(a, b, tol) && a < b
}

/// Less than or equal at ten significant digits.
pub(crate) fn le10(host: &dyn Host, a: f64, b: f64) -> bool {
    if not_finite(a) || not_finite(b) {
        return false;
    }
    let tol = tolerance10(host, a, b);
    within(a, b, tol) || a < b
}

/// Equal at ten digits; values within 1 of zero are compared as offsets
/// from 2, so that tiny values count as zero.
pub(crate) fn eq10_near_zero(host: &dyn Host, a: f64, b: f64) -> bool {
    let k = if (-1.0..=1.0).contains(&a) || (-1.0..=1.0).contains(&b) {
        2.0
    } else {
        0.0
    };
    eq10(host, k + a, k + b)
}

/// The floor, except that a value within ten digits of the next whole
/// number is that number.
pub(crate) fn floor10(host: &dyn Host, x: f64) -> f64 {
    let mut f = x.floor();
    if eq10(host, x, f + 1.0) {
        f += 1.0;
    }
    f
}

/// Fractional part, consistent with `floor10` (never negative).
pub(crate) fn frac10(host: &dyn Host, x: f64) -> f64 {
    js_max(x - floor10(host, x), 0.0)
}

impl Machine {
    pub(crate) fn eq10(&self, a: f64, b: f64) -> bool {
        eq10(self.host.as_ref(), a, b)
    }

    pub(crate) fn floor10(&self, x: f64) -> f64 {
        floor10(self.host.as_ref(), x)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::PortableHost;

    #[test]
    fn clamp_maps_nan_and_negative_zero_to_zero() {
        assert_eq!(saturate(f64::NAN).to_bits(), 0);
        assert_eq!(saturate(-0.0).to_bits(), 0);
        assert_eq!(saturate(1e300), VALUE_MAX);
        assert_eq!(saturate(-f64::INFINITY), -VALUE_MAX);
    }

    #[test]
    fn nan_to_zero_maps_nan_and_negative_zero_to_positive_zero() {
        assert_eq!(nan_to_zero(f64::NAN).to_bits(), 0);
        assert_eq!(nan_to_zero(-0.0).to_bits(), 0);
        assert_eq!(nan_to_zero(-2.5), -2.5);
    }

    #[test]
    fn bounded_bounds_but_keeps_nan() {
        assert_eq!(bounded(1e300), 1e95);
        assert_eq!(bounded(-f64::INFINITY), -1e95);
        assert!(bounded(f64::NAN).is_nan());
        assert_eq!(bounded(3.0), 3.0);
    }

    #[test]
    fn rounding_halves_away_from_zero() {
        let h = PortableHost;
        assert_eq!(round_to(&h, 2.5, 0.0), 3.0);
        assert_eq!(round_to(&h, -2.5, 0.0), -3.0);
        assert_eq!(round_to(&h, 2.3456, 2.0), 2.35);
        assert_eq!(sign_of(-0.0), 1.0);
        assert_eq!(sign_of(f64::NAN), -1.0);
    }

    #[test]
    fn ten_digit_comparisons() {
        let h = PortableHost;
        assert!(eq10(&h, 1.0, 1.000000000001));
        assert!(!eq10(&h, 1.0, 1.0001));
        assert!(!eq10(&h, f64::NAN, f64::NAN));
        assert_eq!(floor10(&h, 2.99999999999), 3.0);
        assert_eq!(floor10(&h, 2.75), 2.0);
        assert_eq!(frac10(&h, 2.99999999999), 0.0);
        assert!(eq10_near_zero(&h, 1e-12, 0.0));
        assert!(le10(&h, 1.0, 1.0) && !lt10(&h, 1.0, 1.0));
    }
}
