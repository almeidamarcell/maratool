//! Cash flows: CF0, CFj and Nj kept in the storage registers (n is the
//! number of the last flow), NPV, and IRR (after a 200 ms "running" pause,
//! optionally from a guess).
//!
//! Flow j (amount CFj, repeated Nj times) is worth, at rate r per period,
//!
//! ```text
//! CFj · (1 + r)·(1 − (1 + r)^−Nj)/r · (1 + r)^−p
//! ```
//!
//! where p counts the periods of the flows before it. NPV sums these; IRR is
//! the rate at which they sum to zero.
//!
//! The flow loops run up to n, which is not limited; past the end of the
//! registers every flow reads as a missing value (NaN) and the sum stays
//! NaN, so the loops stop once nothing more can change.

use super::super::numeric::compound_factor;
use super::super::spec::{ErrorCode, error};
use super::super::stack::{Cell, Slot};
use super::super::status::Hold;
use super::super::{Event, Machine};
use super::tvm::{I, ITERATIONS, N, PV, SOLVE_PAUSE_MS, TEN_DIGITS};
use crate::host::Host;
use crate::js::number::{js_max, js_min};

/// Flow numbers go up to this, exclusive.
const FLOWS: f64 = 20.0;

/// The cash flows as stored: amounts in the storage registers, counts in
/// the Nj registers, and the number of the last flow.
#[derive(Clone, Copy)]
struct Flows<'a> {
    last: f64,
    amounts: &'a [f64],
    counts: &'a [f64],
}

/// A register value, NaN past the end (like a missing value).
fn at(v: &[f64], j: usize) -> f64 {
    v.get(j).copied().unwrap_or(f64::NAN)
}

/// Whether flow `j` still needs visiting: up to the last flow, and no
/// further than two past the end of the registers (from there on every
/// value is missing and the sums don't change).
fn visit(j: f64, last: f64, len: usize) -> bool {
    j <= last && j <= len as f64 + 2.0
}

/// A flow number in 0..20, as the register index.
fn flow_index(n: f64) -> Option<usize> {
    if n != n.floor() || !(0.0..FLOWS).contains(&n) {
        None
    } else {
        Some(n as usize)
    }
}

impl Machine {
    fn flows(&self) -> Flows<'_> {
        Flows {
            last: self.fin.get(N),
            amounts: &self.regs.values,
            counts: &self.fin.counts,
        }
    }

    /// g CF0.
    pub(crate) fn cash_flow_zero(&mut self) {
        self.store_flow(0);
    }

    /// g CFj: the next flow.
    pub(crate) fn cash_flow(&mut self) {
        match flow_index(self.fin.get(N)) {
            Some(n) => self.store_flow(n + 1),
            None => self.error(error::FLOW_NUMBER),
        }
    }

    fn store_flow(&mut self, n: usize) {
        self.fin.set(N, n as f64);
        self.regs.set(n, self.stack.x.re);
        self.fin.set_count(n, 1.0);
        self.show_result();
    }

    /// RCL g CFj: recalls flow n and steps n back.
    pub(crate) fn recall_cash_flow(&mut self) {
        let n = self.fin.get(N);
        let Some(j) = flow_index(n) else {
            self.error(error::FLOW_NUMBER);
            return;
        };
        self.stack.lift_if_enabled();
        self.recall_to(j, Slot::X);
        self.fin.set(N, n - 1.0);
        self.show_result();
    }

    /// RCL g Nj.
    pub(crate) fn recall_cash_flow_count(&mut self) {
        let Some(j) = flow_index(self.fin.get(N)) else {
            self.error(error::FLOW_NUMBER);
            return;
        };
        self.stack.lift_if_enabled();
        let v = at(&self.fin.counts, j);
        self.stack.x = Cell::real(v);
        self.show_result();
    }

    /// g Nj: how many times flow n repeats (a whole number up to 500).
    pub(crate) fn cash_flow_count(&mut self) {
        let x = self.stack.x.re;
        match flow_index(self.fin.get(N)) {
            Some(j) if x == x.floor() && (0.0..=500.0).contains(&x) => {
                self.fin.set_count(j, x);
                self.show_result();
            }
            _ => self.error(error::FLOW_NUMBER),
        }
    }

    /// f NPV: also stored into PV.
    pub(crate) fn npv(&mut self) {
        self.stack.lift_if_enabled();
        let v = npv(self.host.as_ref(), self.flows(), self.fin.get(I));
        self.stack.x = Cell::real(v);
        self.fin.set(PV, v);
        self.show_result();
    }

    /// f IRR (`from_guess`: RCL g R/S, starting from X).
    pub(crate) fn irr(&mut self, from_guess: bool) {
        self.show_running();
        self.lock_keys();
        self.hold(Hold::Busy);
        let delay = if self.modes.fast { 0.0 } else { SOLVE_PAUSE_MS };
        self.after(delay, Event::SolveIrr(from_guess));
    }

    /// The end of the "running" pause: solves the internal rate of return
    /// into i and X.
    pub(crate) fn solve_irr(&mut self, from_guess: bool) {
        self.unlock_keys();
        self.release_hold();
        let guess = if from_guess { self.stack.x.re } else { 0.0 };
        match irr(self.host.as_ref(), self.flows(), guess) {
            Ok(v) => {
                self.fin.set(I, v);
                self.stack.lift_if_enabled();
                self.stack.x = Cell::real(v);
                self.show_result();
            }
            Err(code) => self.error(code),
        }
    }
}

/// Net present value at `i` percent; a value within ten digits of the
/// flows is 0.
fn npv(host: &dyn Host, flows: Flows, i: f64) -> f64 {
    let tolerance = ten_digits_of(flows);
    let v = present_value(host, flows, i);
    if v.abs() < tolerance { 0.0 } else { v }
}

/// 1e-9 times the sum of the flows' magnitudes.
fn ten_digits_of(flows: Flows) -> f64 {
    let mut tolerance = TEN_DIGITS;
    let mut sum = 0.0;
    let mut j = 0.0;
    while visit(j, flows.last, flows.amounts.len()) {
        sum += at(flows.amounts, j as usize).abs();
        j += 1.0;
    }
    if sum > 0.0 {
        tolerance *= sum;
    }
    tolerance
}

/// The sum of every flow's present value at `i` percent.
fn present_value(host: &dyn Host, flows: Flows, i: f64) -> f64 {
    let mut sum = 0.0;
    let mut period = 0.0;
    let r = i / 100.0;
    let len = flows.amounts.len().max(flows.counts.len());
    let mut j = 0.0;
    while visit(j, flows.last, len) {
        let amount = at(flows.amounts, j as usize);
        let k = at(flows.counts, j as usize);
        j += 1.0;
        if k == 0.0 {
            continue;
        }
        // The value of k payments of 1, the first one now.
        let group = if k == 1.0 {
            1.0
        } else if k == 2.0 {
            1.0 + 1.0 / (1.0 + r)
        } else if i.abs() < 0.005 {
            // ((1 + r)^k − 1)/r = k(1 + r(k−1)/2·(1 + r(k−2)/3·(...))), five
            // terms, over (1 + r)^(k−1): exact enough at a tiny rate, where
            // the closed form loses its digits.
            let f = k
                * (1.0
                    + r * ((k - 1.0) / 2.0)
                        * (1.0
                            + r * ((k - 2.0) / 3.0)
                                * (1.0 + r * ((k - 3.0) / 4.0) * (1.0 + r * ((k - 4.0) / 5.0)))));
            f / compound_factor(host, r, k - 1.0)
        } else {
            let f = (1.0 + r) / r;
            f * (1.0 - 1.0 / compound_factor(host, r, k))
        };
        sum += (group * amount) / compound_factor(host, r, period);
        period += k;
    }
    sum
}

/// How the counted flows' signs go.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Signs {
    /// Every counted flow is zero.
    AllZero,
    Change,
    NoChange,
}

fn signs(flows: Flows) -> Signs {
    let mut sign = 0;
    let mut j = 0.0;
    while visit(j, flows.last, flows.amounts.len().max(flows.counts.len())) {
        let idx = j as usize;
        j += 1.0;
        if at(flows.counts, idx) == 0.0 {
            continue;
        }
        let c = at(flows.amounts, idx);
        let t = if c > 0.0 {
            1
        } else if c < 0.0 {
            -1
        } else {
            0
        };
        if t != 0 {
            if sign != 0 && t != sign {
                return Signs::Change;
            }
            sign = t;
        }
    }
    if sign == 0 {
        Signs::AllZero
    } else {
        Signs::NoChange
    }
}

/// The internal rate of return in percent: widens a bracket around the
/// guess until the present value changes sign across it, then bisects to
/// within twelve digits of the flows.
fn irr(host: &dyn Host, flows: Flows, guess: f64) -> Result<f64, ErrorCode> {
    match signs(flows) {
        Signs::AllZero => return Ok(0.0),
        Signs::NoChange => return Err(error::IRR_NO_SIGN_CHANGE),
        Signs::Change => {}
    }
    let tolerance = ten_digits_of(flows) / 100.0;
    let guess = if guess <= -98.0 || guess > 10000000000.0 {
        0.0
    } else {
        guess
    };
    let mut lo = guess - 1.0;
    let mut hi = guess + 1.0;
    let mut f_lo = 0.0;
    let mut bracketed = false;
    for _ in 0..ITERATIONS {
        let f_hi = present_value(host, flows, hi);
        f_lo = present_value(host, flows, lo);
        if f_hi * f_lo < 0.0 {
            bracketed = true;
            break;
        }
        let width = hi - lo;
        lo = if lo < 0.0 {
            js_max(-99.99999999, lo * 1.5)
        } else {
            js_max(-99.99999999, lo - 5.0 * width)
        };
        hi = js_min(hi + 5.0 * width, 1e99);
    }
    if bracketed {
        for _ in 0..ITERATIONS * 3 {
            let mid = (lo + hi) / 2.0;
            let f_mid = present_value(host, flows, mid);
            if f_mid.abs() < tolerance {
                return Ok(mid);
            }
            if f_lo * f_mid < 0.0 {
                hi = mid;
            } else {
                f_lo = f_mid;
                lo = mid;
            }
        }
    }
    Err(error::IRR_NO_SOLUTION)
}
