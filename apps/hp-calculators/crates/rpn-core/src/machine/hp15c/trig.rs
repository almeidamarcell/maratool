//! Sine, cosine, tangent, their inverses and the hyperbolic functions on
//! the 15C, in degrees, radians and grads.
//!
//! Sine and cosine reduce the angle modulo 2π first and flush results within
//! 2.5e-16 of zero to zero, so sin 180° is exactly 0; the tangent divides
//! them and saturates. Degrees convert to radians as (v·π)/180, grads as
//! v·(π/200). The hyperbolic functions use their exponential and logarithm
//! forms: sinh x = (eˣ − e⁻ˣ)/2, asinh x = ln(x + √(x² + 1)), ...

use super::super::Machine;
use super::super::numeric::{not_finite, saturate};
use super::super::spec::{VALUE_MAX, error};
use super::complex;
use crate::AngleMode;
use crate::host::Host;
use std::f64::consts::PI;

/// Results this close to zero are zero.
const FLUSH: f64 = 2.5e-16;

pub(crate) fn sin(host: &dyn Host, x: f64) -> f64 {
    let x = x % (2.0 * PI);
    let r = host.sin(x);
    if r.abs() <= FLUSH { 0.0 } else { r }
}

pub(crate) fn cos(host: &dyn Host, x: f64) -> f64 {
    let x = x % (2.0 * PI);
    let r = host.cos(x);
    if r.abs() <= FLUSH { 0.0 } else { r }
}

pub(crate) fn tan(host: &dyn Host, x: f64) -> f64 {
    let x = x % PI;
    let r = sin(host, x) / cos(host, x);
    // Saturates (NaN stays NaN).
    r.clamp(-VALUE_MAX, VALUE_MAX)
}

pub(crate) fn sinh(host: &dyn Host, x: f64) -> f64 {
    (host.exp(x) - host.exp(-x)) / 2.0
}

pub(crate) fn cosh(host: &dyn Host, x: f64) -> f64 {
    (host.exp(x) + host.exp(-x)) / 2.0
}

fn tanh(host: &dyn Host, x: f64) -> f64 {
    (host.exp(x) - host.exp(-x)) / (host.exp(x) + host.exp(-x))
}

fn asinh(host: &dyn Host, x: f64) -> f64 {
    host.log(x + (x * x + 1.0).sqrt())
}

fn acosh(host: &dyn Host, x: f64) -> f64 {
    host.log(x + (x * x - 1.0).sqrt())
}

fn atanh(host: &dyn Host, x: f64) -> f64 {
    0.5 * host.log((1.0 + x) / (1.0 - x))
}

pub(crate) fn degrees_to_radians(v: f64) -> f64 {
    (v * PI) / 180.0
}

pub(crate) fn radians_to_degrees(v: f64) -> f64 {
    (v * 180.0) / PI
}

/// An angle in `mode`, in radians.
pub(crate) fn to_radians(v: f64, mode: AngleMode) -> f64 {
    match mode {
        AngleMode::Degrees => degrees_to_radians(v),
        AngleMode::Grads => v * (PI / 200.0),
        AngleMode::Radians => v,
    }
}

/// An angle in radians, in `mode`.
pub(crate) fn from_radians(v: f64, mode: AngleMode) -> f64 {
    match mode {
        AngleMode::Degrees => radians_to_degrees(v),
        AngleMode::Grads => v * (200.0 / PI),
        AngleMode::Radians => v,
    }
}

/// Sine, cosine and tangent, by key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TrigFn {
    Sin,
    Cos,
    Tan,
}

impl Machine {
    /// SIN, COS, TAN. Complex values ignore the angle mode.
    pub(crate) fn trig(&mut self, f: TrigFn) {
        if !self.reject_matrix_in_x() {
            return;
        }
        let host = self.host.as_ref();
        if self.complex_mode() {
            let z = self.x_complex();
            let outcome = match f {
                TrigFn::Sin => Some(complex::sin(host, z)),
                TrigFn::Cos => Some(complex::cos(host, z)),
                TrigFn::Tan => complex::tan(host, z),
            };
            self.finish_unary_complex_checked(outcome);
            return;
        }
        let a = to_radians(self.stack.x.re, self.modes.angle);
        let r = match f {
            TrigFn::Sin => sin(host, a),
            TrigFn::Cos => cos(host, a),
            TrigFn::Tan => tan(host, a),
        };
        let r = saturate(r);
        self.finish_unary(r);
    }

    /// SIN⁻¹, COS⁻¹, TAN⁻¹: the angle in the current angle mode.
    pub(crate) fn arc_trig(&mut self, f: TrigFn) {
        if !self.reject_matrix_in_x() {
            return;
        }
        let host = self.host.as_ref();
        if self.complex_mode() {
            let z = self.x_complex();
            let outcome = match f {
                TrigFn::Sin => complex::asin(host, z),
                TrigFn::Cos => complex::acos(host, z),
                TrigFn::Tan => complex::atan(host, z),
            };
            self.finish_unary_complex_checked(outcome);
            return;
        }
        let x = self.stack.x.re;
        let r = match f {
            TrigFn::Sin => host.asin(x),
            TrigFn::Cos => host.acos(x),
            TrigFn::Tan => host.atan(x),
        };
        if not_finite(r) {
            self.error(error::MATH);
            return;
        }
        let r = from_radians(r, self.modes.angle);
        self.finish_unary(r);
    }

    /// HYP SIN, HYP COS, HYP TAN.
    pub(crate) fn hyperbolic(&mut self, f: TrigFn) {
        if !self.reject_matrix_in_x() {
            return;
        }
        let host = self.host.as_ref();
        if self.complex_mode() {
            let z = self.x_complex();
            let outcome = match f {
                TrigFn::Sin => Some(complex::sinh(host, z)),
                TrigFn::Cos => Some(complex::cosh(host, z)),
                TrigFn::Tan => complex::tanh(host, z),
            };
            self.finish_unary_complex_checked(outcome);
            return;
        }
        let x = self.stack.x.re;
        let r = match f {
            TrigFn::Sin => sinh(host, x),
            TrigFn::Cos => cosh(host, x),
            TrigFn::Tan => tanh(host, x),
        };
        let r = saturate(r);
        self.finish_unary(r);
    }

    /// HYP⁻¹ SIN, COS, TAN.
    pub(crate) fn arc_hyperbolic(&mut self, f: TrigFn) {
        if !self.reject_matrix_in_x() {
            return;
        }
        let host = self.host.as_ref();
        if self.complex_mode() {
            let z = self.x_complex();
            let outcome = match f {
                TrigFn::Sin => complex::asinh(host, z),
                TrigFn::Cos => complex::acosh(host, z),
                TrigFn::Tan => complex::atanh(host, z),
            };
            self.finish_unary_complex_checked(outcome);
            return;
        }
        let x = self.stack.x.re;
        let r = match f {
            TrigFn::Sin => asinh(host, x),
            TrigFn::Cos => acosh(host, x),
            TrigFn::Tan => atanh(host, x),
        };
        if not_finite(r) {
            self.error(error::MATH);
            return;
        }
        self.finish_unary(r);
    }
}
