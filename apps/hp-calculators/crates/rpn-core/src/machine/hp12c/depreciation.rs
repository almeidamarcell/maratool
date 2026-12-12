//! Depreciation for year X of an asset costing PV with salvage value FV
//! over a life of n years. The depreciation of the year goes to X and the
//! value left to depreciate to Y.
//!
//! - Straight line: (PV − FV)/n each year.
//! - Sum of the years' digits: year t takes (PV − FV)·(n − t + 1)/S, with
//!   S = n(n + 1)/2.
//! - Declining balance at a factor of i percent: year t takes the book
//!   value times (i/100)/n, never going below the salvage value; the last
//!   year takes what is left.
//!
//! Each method steps through the years one by one. A year that would take
//! more than `MAX_YEARS_STEPPED` steps is refused with Error 5: stepping
//! further would keep the page busy for minutes (or forever, for an
//! infinite year with an undefined life).

use super::super::Machine;
use super::super::spec::error;
use super::super::stack::Cell;
use super::tvm::{FV, I, N, PV};

/// Longest life accepted.
const MAX_LIFE: f64 = 10000000000.0;

/// Most years a method steps through.
const MAX_YEARS_STEPPED: f64 = 10_000_000.0;

#[derive(Clone, Copy)]
enum Method {
    StraightLine,
    SumOfDigits,
    /// Declining balance with this factor (i / 100).
    DecliningBalance(f64),
}

/// A whole, non-negative year of a life between 0 (excluded) and the
/// longest life.
fn valid(n: f64, j: f64) -> bool {
    !(j < 0.0 || j != j.floor() || n <= 0.0 || n > MAX_LIFE)
}

/// (depreciation, value left) for year `j`, or `None` (Error 5).
fn depreciation(method: Method, pv: f64, fv: f64, n: f64, j: f64) -> Option<(f64, f64)> {
    if !valid(n, j) {
        return None;
    }
    let mut amount = 0.0;
    let mut left = pv - fv;
    match method {
        Method::StraightLine => {
            if j > n {
                return Some((0.0, 0.0));
            }
            if j > MAX_YEARS_STEPPED {
                return None;
            }
            let mut years = j;
            while years > 0.0 {
                amount = (pv - fv) / n;
                left -= amount;
                years -= 1.0;
            }
        }
        Method::SumOfDigits => {
            if j > n {
                return Some((0.0, 0.0));
            }
            if j > MAX_YEARS_STEPPED {
                return None;
            }
            let mut t = 0.0;
            let sum_of_years = (n * (n + 1.0)) / 2.0;
            while t < j {
                t += 1.0;
                amount = ((pv - fv) * (n - t + 1.0)) / sum_of_years;
                left -= amount;
            }
        }
        Method::DecliningBalance(factor) => {
            if j > n || left < 0.0 {
                return Some((0.0, 0.0));
            }
            if j > MAX_YEARS_STEPPED {
                return None;
            }
            let mut t = 0.0;
            while t < j {
                t += 1.0;
                amount = if t < n {
                    ((left + fv) * factor) / n
                } else {
                    left
                };
                left -= amount;
                if left < 0.0 {
                    amount += left;
                    left = 0.0;
                }
            }
        }
    }
    Some((amount, left))
}

impl Machine {
    fn depreciate(&mut self, method: Method) {
        let pv = self.fin.get(PV);
        let fv = self.fin.get(FV);
        let n = self.fin.get(N);
        let j = self.stack.x.re;
        let Some((amount, left)) = depreciation(method, pv, fv, n, j) else {
            self.error(error::FINANCE);
            return;
        };
        self.stack.lift();
        self.stack.lift();
        self.stack.x = Cell::real(amount);
        self.stack.y = Cell::real(left);
        self.show_result();
    }

    /// f SL.
    pub(crate) fn depreciation_straight_line(&mut self) {
        self.depreciate(Method::StraightLine);
    }

    /// f SOYD.
    pub(crate) fn depreciation_sum_of_digits(&mut self) {
        self.depreciate(Method::SumOfDigits);
    }

    /// f DB.
    pub(crate) fn depreciation_declining_balance(&mut self) {
        let factor = self.fin.get(I) / 100.0;
        self.depreciate(Method::DecliningBalance(factor));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const METHODS: [Method; 3] = [
        Method::StraightLine,
        Method::SumOfDigits,
        Method::DecliningBalance(2.0),
    ];

    #[test]
    fn huge_or_infinite_years_are_refused_instead_of_looping() {
        for m in METHODS {
            // A NaN life never compares greater than the year, so only the
            // year bound stops these.
            assert_eq!(
                depreciation(m, 1000.0, 100.0, f64::NAN, f64::INFINITY),
                None
            );
            assert_eq!(depreciation(m, 1000.0, 100.0, f64::NAN, 1e12), None);
            assert_eq!(depreciation(m, 1000.0, 100.0, 1e10, 1e9), None);
        }
    }

    #[test]
    fn years_within_the_bound_still_compute() {
        for m in METHODS {
            assert!(depreciation(m, 1000.0, 100.0, 1e10, 1e6).is_some());
            // A year past the life is answered without stepping, as before.
            assert_eq!(depreciation(m, 1000.0, 100.0, 5.0, 1e12), Some((0.0, 0.0)));
        }
    }
}
