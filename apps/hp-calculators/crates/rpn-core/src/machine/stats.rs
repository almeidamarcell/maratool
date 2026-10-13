//! Two-variable statistics in six registers (n, Σx, Σx², Σy, Σy², Σxy:
//! R1 to R6 on the 12C, R2 to R7 on the 15C): Σ+ and Σ−, the means, the
//! sample standard deviations, the mean of y weighted by x (12C), the
//! linear estimates with the correlation coefficient, and (15C) the
//! regression line and RCL Σ+. Error 2 when the sums can't give a result.
//!
//! With Sxx = Σx² − (Σx)²/n, Syy = Σy² − (Σy)²/n and Sxy = Σxy − ΣxΣy/n,
//! the least-squares line has slope Sxy/Sxx and passes through the means,
//! and the correlation coefficient is Sxy/√(Sxx·Syy).

use super::Machine;
use super::numeric::{bounded, eq10_near_zero, nan_to_zero, sign_of};
use super::spec::error;
use super::stack::{Cell, Slot};
use crate::host::Host;

/// The sums, by their offset from the first statistics register.
#[derive(Debug, Clone, Copy)]
enum Sum {
    N = 0,
    X = 1,
    X2 = 2,
    Y = 3,
    Y2 = 4,
    Xy = 5,
}

/// The six sums.
struct Sums {
    n: f64,
    x: f64,
    x2: f64,
    y: f64,
    y2: f64,
    xy: f64,
}

/// The intercept and slope of the least-squares line, if there is one.
fn regression_line(host: &dyn Host, s: &Sums) -> Option<(f64, f64)> {
    if s.n.abs() <= 1.0 {
        return None;
    }
    let sxx = s.x2 - (s.x * s.x) / s.n;
    if eq10_near_zero(host, sxx, 0.0) {
        return None;
    }
    let mean_x = s.x / s.n;
    let mean_y = s.y / s.n;
    let mut slope = s.xy - (s.x * s.y) / s.n;
    slope /= sxx;
    slope = nan_to_zero(bounded(slope));
    let intercept = mean_y - slope * mean_x;
    Some((intercept, slope))
}

/// The estimate of x (`of_x`) or y for `v` on the regression line, and the
/// correlation coefficient.
fn estimate(host: &dyn Host, s: &Sums, of_x: bool, v: f64) -> Option<(f64, f64)> {
    let (intercept, slope) = regression_line(host, s)?;
    let syy = s.y2 - (s.y * s.y) / s.n;
    if eq10_near_zero(host, syy, 0.0) {
        return None;
    }
    let sxy = s.xy - (s.x * s.y) / s.n;
    let sxx = s.x2 - (s.x * s.x) / s.n;
    if sxx * syy < 0.0 {
        return None;
    }
    let mut den = (sxx * syy).sqrt();
    den *= sign_of(s.n);
    let r = sxy / den;
    let estimate = if of_x {
        if eq10_near_zero(host, slope, 0.0) {
            return None;
        }
        (v - intercept) / slope
    } else {
        intercept + slope * v
    };
    Some((nan_to_zero(bounded(estimate)), nan_to_zero(bounded(r))))
}

impl Machine {
    fn sum_register(&self, sum: Sum) -> usize {
        self.spec.stats_first + sum as usize
    }

    fn sums(&self) -> Sums {
        let at = |sum: Sum| self.regs.get(self.sum_register(sum));
        Sums {
            n: at(Sum::N),
            x: at(Sum::X),
            x2: at(Sum::X2),
            y: at(Sum::Y),
            y2: at(Sum::Y2),
            xy: at(Sum::Xy),
        }
    }

    fn add_to_sum(&mut self, sum: Sum, v: f64) {
        let k = self.sum_register(sum);
        let r = self.regs.get(k);
        self.regs.set(k, r + v);
    }

    /// Σ+ (`sign` 1) and Σ− (`sign` −1): adds or removes the pair (X, Y)
    /// and shows n.
    pub(crate) fn sigma(&mut self, sign: f64) {
        if self.matrix_in(Slot::X).is_some() || self.matrix_in(Slot::Y).is_some() {
            self.error(error::MATRIX_OPERATION);
            return;
        }
        let x = self.stack.x.re;
        let y = self.stack.y.re;
        self.add_to_sum(Sum::N, sign);
        self.add_to_sum(Sum::X, sign * x);
        self.add_to_sum(Sum::X2, sign * x * x);
        self.add_to_sum(Sum::Y, sign * y);
        self.add_to_sum(Sum::Y2, sign * y * y);
        self.add_to_sum(Sum::Xy, sign * x * y);
        self.stack.save_last_x();
        self.recall_to(self.sum_register(Sum::N), Slot::X);
        self.show_result();
        self.stack.lift_enabled = false;
    }

    /// f CLEAR Σ: clears the statistics registers and the stack (not LAST
    /// X).
    pub(crate) fn clear_statistics(&mut self) {
        for sum in [Sum::N, Sum::X, Sum::X2, Sum::Y, Sum::Y2, Sum::Xy] {
            let k = self.sum_register(sum);
            self.regs.set(k, 0.0);
        }
        for slot in [Slot::X, Slot::Y, Slot::Z, Slot::T] {
            *self.stack.get_mut(slot) = Cell::default();
        }
        self.show_result();
    }

    /// x̄: the mean of x in X, of y in Y.
    pub(crate) fn mean(&mut self) {
        let s = self.sums();
        if s.n == 0.0 {
            self.error(error::STATISTICS);
            return;
        }
        self.stack.lift_if_enabled();
        self.stack.lift();
        self.stack.x = Cell::real(s.x / s.n);
        self.stack.y = Cell::real(s.y / s.n);
        self.show_result();
    }

    /// s: the sample standard deviations of x (X) and y (Y),
    /// √((nΣx² − (Σx)²)/(n(n − 1))).
    pub(crate) fn std_dev(&mut self) {
        let s = self.sums();
        if s.n.abs() <= 1.0 || s.n * s.x2 - s.x * s.x < 0.0 || s.n * s.y2 - s.y * s.y < 0.0 {
            self.error(error::STATISTICS);
            return;
        }
        let host = self.host.as_ref();
        let sx = host.pow((s.n * s.x2 - s.x * s.x) / (s.n * (s.n - 1.0)), 0.5);
        let sy = host.pow((s.n * s.y2 - s.y * s.y) / (s.n * (s.n - 1.0)), 0.5);
        self.stack.lift_if_enabled();
        self.stack.lift();
        self.stack.x = Cell::real(sx);
        self.stack.y = Cell::real(sy);
        self.show_result();
    }

    /// x̄w: the mean of y weighted by x, Σxy/Σx.
    pub(crate) fn weighted_mean(&mut self) {
        let s = self.sums();
        if s.x == 0.0 {
            self.error(error::STATISTICS);
            return;
        }
        self.stack.lift_if_enabled();
        self.stack.x = Cell::real(s.xy / s.x);
        self.show_result();
    }

    /// x̂,r (`of_x`) and ŷ,r: the estimate for X in X, the correlation
    /// coefficient in Y.
    pub(crate) fn estimate(&mut self, of_x: bool) {
        if self.matrix_in(Slot::X).is_some() {
            self.error(error::MATRIX_OPERATION);
            return;
        }
        let s = self.sums();
        let v = self.stack.x.re;
        let Some((value, r)) = estimate(self.host.as_ref(), &s, of_x, v) else {
            self.error(error::STATISTICS);
            return;
        };
        self.stack.save_last_x();
        self.stack.lift();
        self.stack.x = Cell::real(value);
        self.stack.y = Cell::real(r);
        self.show_result();
    }

    /// 15C RCL Σ+: Σx in X, Σy in Y.
    pub(crate) fn recall_sums(&mut self) {
        self.stack.lift_if_enabled();
        self.stack.lift();
        self.recall_to(self.sum_register(Sum::X), Slot::X);
        self.recall_to(self.sum_register(Sum::Y), Slot::Y);
        self.show_result();
    }

    /// 15C L.R.: the intercept in X, the slope in Y.
    pub(crate) fn linear_regression(&mut self) {
        let s = self.sums();
        let Some((intercept, slope)) = regression_line(self.host.as_ref(), &s) else {
            self.error(error::STATISTICS);
            return;
        };
        self.stack.lift_if_enabled();
        self.stack.lift();
        self.stack.x = Cell::real(intercept);
        self.stack.y = Cell::real(slope);
        self.show_result();
    }
}
