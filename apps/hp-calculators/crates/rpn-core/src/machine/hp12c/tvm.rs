//! Time value of money: the registers n, i, PV, PMT and FV, solving any one
//! of them from the other four (after a 200 ms "running" pause), 12× and
//! 12÷, simple interest and amortization.
//!
//! A financial key stores X, unless the key before it was a financial key
//! too: then it solves for its register.
//!
//! The registers balance when the present value of all cash flows is zero:
//!
//! ```text
//! PV + (1 + i·b)·PMT·(1 − (1 + i)^−n)/i + FV·(1 + i)^−n = 0
//! ```
//!
//! with i the periodic rate (i/100) and b = 1 for payments at the beginning
//! of each period. A fractional n is an odd first period of n − ⌊n⌋,
//! charged simple interest (or compound interest in compound mode).

use super::super::numeric::{bounded, compound_factor, eq10, round_scaled, round_to};
use super::super::spec::{ErrorCode, VALUE_MAX, error};
use super::super::stack::Cell;
use super::super::status::Hold;
use super::super::{Event, Machine};
use crate::host::Host;
use crate::js::number::{js_max, js_min};

pub(crate) const N: usize = 0;
pub(crate) const I: usize = 1;
pub(crate) const PV: usize = 2;
pub(crate) const PMT: usize = 3;
pub(crate) const FV: usize = 4;

/// The "running" pause before a solve (none in fast mode).
pub(crate) const SOLVE_PAUSE_MS: f64 = 200.0;

/// Iteration limit of the searches (bracketing; bisection gets 3×).
pub(crate) const ITERATIONS: i32 = 100;

/// Relative tolerances of ten, eleven and twelve significant digits.
pub(crate) const TEN_DIGITS: f64 = 1e-9;
pub(crate) const ELEVEN_DIGITS: f64 = 1e-10;
const TWELVE_DIGITS: f64 = 1e-11;

/// Most payments AMORT works through. The calculation is a loop over the
/// payments; past this many it would keep the page busy for minutes.
const AMORT_MAX_PAYMENTS: f64 = 100_000_000.0;

/// When payments fall and how an odd first period is charged.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Terms {
    /// Payments at the beginning of each period.
    pub(crate) begin: bool,
    /// Compound interest for an odd first period (simple otherwise).
    pub(crate) compound: bool,
}

impl Machine {
    fn terms(&self) -> Terms {
        Terms {
            begin: self.modes.begin,
            compound: self.modes.compound,
        }
    }

    /// STO n, i, PV, PMT, FV: stores X; the next financial key solves.
    pub(crate) fn store_financial(&mut self, k: usize) {
        let x = self.stack.x.re;
        self.fin.set(k, x);
        self.show_result();
        self.stack.lift_enabled = false;
        self.pending.solve_armed = true;
    }

    /// n, i, PV, PMT, FV: store, or solve right after a financial key.
    pub(crate) fn financial_key(&mut self, k: usize) {
        if !self.pending.solve_armed {
            self.store_financial(k);
            return;
        }
        self.show_running();
        self.lock_keys();
        self.hold(Hold::Busy);
        let delay = if self.modes.fast { 0.0 } else { SOLVE_PAUSE_MS };
        self.after(delay, Event::SolveFinancial(k));
    }

    /// The end of the "running" pause: solves register `k`.
    pub(crate) fn solve_financial(&mut self, k: usize) {
        self.unlock_keys();
        self.release_hold();
        let mut regs: [f64; 5] = std::array::from_fn(|r| self.fin.get(r));
        let solved = solve_tvm(self.host.as_ref(), k, self.terms(), &mut regs);
        self.fin.set(k, regs[k]);
        match solved {
            Ok(()) => {
                self.stack.x = Cell::real(regs[k]);
                self.show_result();
            }
            Err(code) => self.error(code),
        }
    }

    /// g 12×: n = 12 × X.
    pub(crate) fn times_twelve(&mut self) {
        let r = self.stack.x.re * 12.0;
        if r.abs() > VALUE_MAX {
            self.error(error::BAD_ARGUMENT);
            return;
        }
        self.stack.x = Cell::real(r);
        self.store_financial(N);
    }

    /// g 12÷: i = X / 12.
    pub(crate) fn divide_twelve(&mut self) {
        let r = self.stack.x.re / 12.0;
        self.stack.x = Cell::real(r);
        self.store_financial(I);
    }

    /// RCL n, i, PV, PMT, FV; RCL g n and RCL g i recall n/12 and i×12.
    pub(crate) fn recall_financial(&mut self, k: usize, per_year: bool) {
        self.stack.lift_if_enabled();
        let mut v = self.fin.get(k);
        if per_year {
            if k == N {
                v /= 12.0;
            } else if k == I {
                v *= 12.0;
            }
        }
        self.stack.x = Cell::real(v);
        self.show_result();
    }

    /// f INT: simple interest over n days on the principal PV at the annual
    /// rate i: on a 360-day year in X, on a 365-day year in Z, and −PV in
    /// Y.
    pub(crate) fn simple_interest(&mut self) {
        let n = self.fin.get(N);
        let r = self.fin.get(I) / 100.0;
        let pv = self.fin.get(PV);
        self.stack.lift();
        self.stack.lift();
        self.stack.lift();
        self.stack.x = Cell::real((n / 360.0) * -pv * r);
        self.stack.y = Cell::real(-pv);
        self.stack.z = Cell::real((n / 365.0) * -pv * r);
        self.show_result();
    }

    /// f AMORT: the interest (X) and principal (Y) of the next X payments;
    /// n and PV move on. PV and PMT are first rounded to the digits shown,
    /// and so is each period's interest.
    pub(crate) fn amortize(&mut self) {
        let k = self.stack.x.re;
        let n = self.fin.get(N);
        let r = self.fin.get(I) / 100.0;
        let digits = f64::from(self.format.digits);
        let pv = round_to(self.host.as_ref(), self.fin.get(PV), digits);
        self.fin.set(PV, pv);
        let pmt = round_to(self.host.as_ref(), self.fin.get(PMT), digits);
        self.fin.set(PMT, pmt);
        let schedule = Schedule {
            n,
            rate: r,
            pv,
            pmt,
            digits,
            begin: self.modes.begin,
        };
        let Some((interest, principal)) =
            schedule.payments(self.host.as_ref(), k, AMORT_MAX_PAYMENTS)
        else {
            self.error(error::FINANCE);
            return;
        };
        self.stack.lift();
        self.stack.lift();
        self.stack.x = Cell::real(interest);
        self.stack.y = Cell::real(principal);
        self.stack.z = Cell::real(k);
        self.fin.set(N, self.fin.get(N) + k);
        self.fin.set(PV, self.fin.get(PV) + principal);
        self.show_result();
    }
}

/// An amortization schedule from payment n + 1 on.
struct Schedule {
    /// Payments already made.
    n: f64,
    /// Periodic rate (i / 100).
    rate: f64,
    pv: f64,
    pmt: f64,
    /// Digits each period's interest is rounded to.
    digits: f64,
    begin: bool,
}

impl Schedule {
    /// Interest and principal paid over the next `k` payments, or `None`
    /// (Error 5); also `None` past `limit` payments unless the balance has
    /// stopped changing. Each payment pays the interest on the balance,
    /// rounded, and the rest goes to the principal. A first payment at the
    /// beginning of the first period pays no interest.
    fn payments(&self, host: &dyn Host, k: f64, limit: f64) -> Option<(f64, f64)> {
        if k <= 0.0 || k != k.floor() || self.rate <= -1.0 {
            return None;
        }
        let scale = host.pow(10.0, self.digits);
        let mut balance = self.pv;
        let mut interest = 0.0;
        let mut principal = 0.0;
        let mut t = 1.0;
        while t <= k {
            let mut due = round_scaled(-balance * self.rate, scale);
            if t == 1.0 && self.begin && self.n <= 0.0 {
                due = 0.0;
            }
            let paid = self.pmt - due;
            let next = (interest + due, principal + paid, balance + paid);
            // Once a payment changes nothing, the remaining ones don't either.
            let settled = t > 1.0
                && same(next.0, interest)
                && same(next.1, principal)
                && same(next.2, balance);
            (interest, principal, balance) = next;
            if settled {
                break;
            }
            t += 1.0;
            if t > limit && t <= k {
                return None;
            }
        }
        Some((interest, principal))
    }
}

/// The same value, NaN included.
fn same(a: f64, b: f64) -> bool {
    a.to_bits() == b.to_bits() || (a.is_nan() && b.is_nan())
}

/// The present value of all flows at `i` percent per period: zero when the
/// registers balance. With `whole_periods` (solving n) n counts as a whole
/// number of periods.
pub(crate) fn balance(host: &dyn Host, regs: &[f64; 5], whole_periods: bool, terms: Terms) -> f64 {
    let [n, i, pv, pmt, fv] = *regs;
    let b = if terms.begin { 1.0 } else { 0.0 };
    if n == n.floor() || whole_periods {
        return pv
            + (1.0 + (i / 100.0) * b) * pmt * annuity_factor(host, i, n)
            + fv * compound_factor(host, i / 100.0, -n);
    }
    let whole = n.floor();
    let first = if !terms.compound {
        pv * (1.0 + (i / 100.0) * (n - whole))
    } else {
        pv * compound_factor(host, i / 100.0, n - whole)
    };
    first
        + (1.0 + (i / 100.0) * b) * pmt * annuity_factor(host, i, whole)
        + fv * compound_factor(host, i / 100.0, -whole)
}

/// The present value of `n` payments of 1 at `i` percent:
/// (1 − (1 + i)^−n) / i, or n at a zero rate.
fn annuity_factor(host: &dyn Host, i: f64, n: f64) -> f64 {
    if i.abs() < ELEVEN_DIGITS {
        return n;
    }
    (1.0 - compound_factor(host, i / 100.0, -n)) / (i / 100.0)
}

/// Solves register `k` of `regs` = [n, i, PV, PMT, FV] in place; on an
/// error the register keeps its value.
///
/// i is found by bisection (see [`solve_rate`]); the others by the secant
/// method, from 1 (or the sum of the known flows) and a first step of 1,
/// until the balance is within twelve digits of the flows. A solved n
/// rounds up to the next whole period unless it is within 0.003 of one.
pub(crate) fn solve_tvm(
    host: &dyn Host,
    k: usize,
    terms: Terms,
    regs: &mut [f64; 5],
) -> Result<(), ErrorCode> {
    let a = *regs;
    let impossible = match k {
        N => {
            let (mut pmt, mut interest, mut fv) = (a[PMT], (-a[PV] * a[I]) / 100.0, a[FV]);
            if pmt < 0.0 {
                pmt = -pmt;
                interest = -interest;
                fv = -fv;
            }
            // Payments that never cover the interest never pay off PV.
            a[I] <= -100.0 || (fv == 0.0 && (pmt <= interest || eq10(host, pmt, interest)))
        }
        I => {
            // The flows must change sign.
            let payments = a[PMT] * a[N];
            a[N] < 0.0
                || (payments >= 0.0 && a[PV] >= 0.0 && a[FV] >= 0.0)
                || (payments <= 0.0 && a[PV] <= 0.0 && a[FV] <= 0.0)
        }
        PV | FV => a[I] <= -100.0,
        _ => a[I] <= -100.0 || a[N] == 0.0,
    };
    if impossible {
        return Err(error::FINANCE);
    }

    // Tolerances relative to the size of the known flows.
    let mut tolerance12 = TWELVE_DIGITS;
    let mut sum12 = 0.0;
    let mut tolerance10 = TEN_DIGITS;
    let mut sum10 = 0.0;
    if k != PV {
        sum12 += a[PV].abs();
        sum10 += a[PV].abs();
    }
    if k != PMT {
        sum12 += a[PMT].abs();
        sum10 += a[PMT].abs();
    }
    if k != N && k != PMT {
        sum12 += (a[N] * a[PMT]).abs();
    }
    if k != FV {
        sum12 += a[FV].abs();
        sum10 += a[FV].abs();
    }
    if sum12 > 0.0 {
        tolerance12 *= sum12;
    }
    if sum10 > 0.0 {
        tolerance10 *= sum10;
    }
    if k == I {
        return solve_rate(host, terms, regs, tolerance12);
    }

    let mut kept = regs[k];
    let mut x = if k == N || sum12 <= 0.0 { 1.0 } else { sum12 };
    let mut previous: Option<(f64, f64)> = None;
    let mut result = Err(error::FINANCE);
    for _ in 0..ITERATIONS {
        regs[k] = x;
        let f = balance(host, regs, k == N, terms);
        if f.abs() < tolerance12 {
            if k == N {
                regs[k] = if x - x.floor() > 0.003 {
                    regs[k].floor() + 1.0
                } else {
                    regs[k].floor()
                };
            } else if regs[k].abs() < tolerance10 {
                regs[k] = 0.0;
            }
            kept = regs[k];
            result = Ok(());
            break;
        }
        // The secant through the last two points meets zero here.
        let mut next = x + 1.0;
        if let Some((x0, f0)) = previous {
            let slope = (f - f0) / (x - x0);
            next = f0 - x0 * slope;
            next /= -slope;
            next = bounded(next);
        }
        previous = Some((x, f));
        x = next;
    }
    regs[k] = kept;
    result
}

/// Solves i: widens a bracket around 0 (down toward −100%, up by tens)
/// until the balance changes sign across it, then bisects.
fn solve_rate(
    host: &dyn Host,
    terms: Terms,
    regs: &mut [f64; 5],
    tolerance: f64,
) -> Result<(), ErrorCode> {
    let kept = regs[I];
    let mut lo = -1.0;
    let mut hi = 1.0;
    let mut f_lo = 0.0;
    let mut bracketed = false;
    for _ in 0..ITERATIONS {
        regs[I] = hi;
        let f_hi = balance(host, regs, false, terms);
        regs[I] = lo;
        f_lo = balance(host, regs, false, terms);
        if f_hi * f_lo < 0.0 {
            bracketed = true;
            break;
        }
        lo = js_max(-99.99999999, lo - 1.1);
        hi = js_min(hi * 10.0, 1e99);
    }
    if bracketed {
        for _ in 0..ITERATIONS * 3 {
            let mid = (lo + hi) / 2.0;
            regs[I] = mid;
            let f_mid = balance(host, regs, false, terms);
            if f_mid.abs() < tolerance {
                return Ok(());
            }
            if f_lo * f_mid < 0.0 {
                hi = mid;
            } else {
                f_lo = f_mid;
                lo = mid;
            }
        }
    }
    regs[I] = kept;
    Err(error::FINANCE)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::PortableHost;

    fn schedule(rate: f64, pv: f64, pmt: f64) -> Schedule {
        Schedule {
            n: 0.0,
            rate,
            pv,
            pmt,
            digits: 2.0,
            begin: false,
        }
    }

    #[test]
    fn amortization_stops_once_payments_change_nothing() {
        // No interest and no payment: every payment after the first leaves
        // everything as it is, so even an astronomic count returns at once.
        let r = schedule(0.0, 1000.0, 0.0).payments(&PortableHost, 1e300, 10.0);
        assert_eq!(r, Some((0.0, 0.0)));
    }

    #[test]
    fn amortization_gives_up_past_its_payment_limit() {
        let h = PortableHost;
        let r = 0.5416666666666666 / 100.0;
        let loan = schedule(r, 200000.0, -1264.14);
        let exact = loan.payments(&h, 12.0, 12.0);
        assert_eq!(exact.map(|(i, _)| i), Some(-12934.18));
        assert_eq!(loan.payments(&h, 13.0, 12.0), None);
        let huge = schedule(0.0, 0.0, -1.0).payments(&h, 1e15, 1000.0);
        assert_eq!(huge, None);
    }
}
