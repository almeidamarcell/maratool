//! Bonds with semiannual coupons on an actual/actual day basis: PRICE (the
//! price in X, the accrued interest in Y; the price is also stored into n)
//! and YTM (the yield, found by bracketing and bisection).
//!
//! Settlement is read from Y and maturity from X; the annual coupon rate
//! is PMT and the yield i, both in percent. Coupon dates step back from
//! maturity six months at a time, on maturity's day of the month.
//!
//! With E the days of the coupon period holding settlement, DSC the days
//! from settlement to the next coupon, A = E − DSC the days since the last
//! one and N the coupons left, a bond paying 100 at maturity is worth, per
//! 100 and at a yield y (per year),
//!
//! ```text
//! 100/(1 + y/2)^(N−1+DSC/E) + Σk=1..N (cpn/2)/(1 + y/2)^(k−1+DSC/E) − (cpn/2)·A/E
//! ```
//!
//! and, within the last coupon period, (100 + cpn/2)/(1 + (DSM/E)·y/2) −
//! (cpn/2)·A/E, with DSM the days from settlement to maturity.

use super::super::Machine;
use super::super::numeric::{bounded, compound_factor, nan_to_zero};
use super::super::spec::{ErrorCode, error};
use super::super::stack::Cell;
use super::dates::{day_count, read_date};
use super::tvm::{ELEVEN_DIGITS, I, ITERATIONS, N, PMT, PV};
use crate::host::Host;
use crate::js::number::{js_max, js_min};

/// The coupon dates around settlement: the coupon before it, the one after
/// it and how many coupons remain. `None` when a coupon date would fall on a
/// day its month doesn't have.
fn coupons_around(host: &dyn Host, settlement: f64, maturity: f64) -> Option<(f64, f64, f64)> {
    let day = host.date_parts(maturity).day;
    let mut count = 0.0;
    let mut d = maturity;
    let mut next = f64::NAN;
    while d > settlement {
        next = d;
        count += 1.0;
        d = host.date_set_day(d, 1.0);
        // Six months back on the 1st, at noon. (`d` is a local-noon date in
        // a year from 100 on, so this is the date the 1st six months earlier
        // gets when only its month changes.)
        let first = host.date_parts(d);
        d = host.date_at_noon(first.year, first.month0 - 6.0, 1.0);
        let month = host.date_parts(d).month0;
        d = host.date_set_day(d, day);
        if host.date_parts(d).month0 != month {
            return None;
        }
    }
    Some((d, next, count))
}

/// The part of a bond's price that doesn't depend on the yield.
struct Bond {
    /// Days from settlement to maturity.
    to_maturity: f64,
    /// Days in the coupon period holding settlement.
    period: f64,
    /// Days from settlement to the next coupon.
    to_coupon: f64,
    /// Coupons remaining.
    coupons: f64,
    /// Days from the last coupon to settlement.
    accrued_days: f64,
}

impl Bond {
    /// `None` (Error 8) when maturity isn't after settlement or a coupon
    /// date doesn't exist.
    fn new(host: &dyn Host, settlement: f64, maturity: f64) -> Option<Self> {
        let to_maturity = day_count(settlement, maturity);
        if to_maturity <= 0.0 {
            return None;
        }
        let (previous, next, coupons) = coupons_around(host, settlement, maturity)?;
        let period = day_count(previous, next);
        let to_coupon = day_count(settlement, next);
        Some(Bond {
            to_maturity,
            period,
            to_coupon,
            coupons,
            accrued_days: period - to_coupon,
        })
    }

    /// The price per 100 (accrued interest taken off) and the accrued
    /// interest, at a yield of `yld` percent with an annual coupon of `cpn`.
    fn price(&self, host: &dyn Host, yld: f64, cpn: f64) -> (f64, f64) {
        let e = self.period;
        let mut price;
        if self.to_maturity <= e {
            price = (100.0 * (100.0 + cpn / 2.0)) / (100.0 + ((self.to_maturity / e) * yld) / 2.0);
        } else {
            price =
                100.0 / compound_factor(host, yld / 200.0, self.coupons - 1.0 + self.to_coupon / e);
            let mut k = 1.0;
            while k <= self.coupons {
                price +=
                    cpn / 2.0 / compound_factor(host, yld / 200.0, k - 1.0 + self.to_coupon / e);
                k += 1.0;
            }
        }
        let accrued = ((cpn / 2.0) * self.accrued_days) / e;
        price -= accrued;
        (nan_to_zero(bounded(price)), nan_to_zero(bounded(accrued)))
    }
}

/// The yield to maturity that prices the bond at `pv`: a bracket around 0
/// widens until the price error changes sign, then bisection to within
/// eleven digits of the price.
fn yield_to_maturity(
    host: &dyn Host,
    cpn: f64,
    settlement: Option<f64>,
    maturity: Option<f64>,
    pv: f64,
) -> Result<f64, ErrorCode> {
    let (Some(settlement), Some(maturity)) = (settlement, maturity) else {
        return Err(error::DATE);
    };
    if pv <= 0.0 {
        return Err(error::FINANCE);
    }
    let tolerance = ELEVEN_DIGITS * pv.abs();
    let bond = Bond::new(host, settlement, maturity).ok_or(error::DATE)?;
    let gap = |yld: f64| bond.price(host, yld, cpn).0 - pv;
    let mut lo = -1.0;
    let mut hi = 1.0;
    let mut f_lo = 0.0;
    let mut bracketed = false;
    for _ in 0..ITERATIONS {
        f_lo = gap(lo);
        let f_hi = gap(hi);
        if f_hi * f_lo < 0.0 {
            bracketed = true;
            break;
        }
        lo = js_max(-199.99999999, lo * 1.5);
        hi = js_min(hi * 10.0, 1e99);
    }
    if bracketed {
        for _ in 0..ITERATIONS * 3 {
            let mid = (lo + hi) / 2.0;
            let f_mid = gap(mid);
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
    Err(error::FINANCE)
}

impl Machine {
    /// f PRICE.
    pub(crate) fn bond_price(&mut self) {
        let yld = self.fin.get(I);
        if yld <= -100.0 {
            self.error(error::FINANCE);
            return;
        }
        let cpn = self.fin.get(PMT);
        let day_first = self.modes.day_first;
        let host = self.host.as_ref();
        let Some(settlement) = read_date(host, self.stack.y.re, day_first) else {
            self.error(error::DATE);
            return;
        };
        let Some(maturity) = read_date(host, self.stack.x.re, day_first) else {
            self.error(error::DATE);
            return;
        };
        let Some(bond) = Bond::new(host, settlement, maturity) else {
            self.error(error::DATE);
            return;
        };
        let (price, accrued) = bond.price(host, yld, cpn);
        self.stack.lift();
        self.stack.lift();
        self.fin.set(N, price);
        self.stack.x = Cell::real(price);
        self.stack.y = Cell::real(accrued);
        self.show_result();
    }

    /// f YTM.
    pub(crate) fn bond_yield(&mut self) {
        let cpn = self.fin.get(PMT);
        let day_first = self.modes.day_first;
        let host = self.host.as_ref();
        let settlement = read_date(host, self.stack.y.re, day_first);
        let maturity = read_date(host, self.stack.x.re, day_first);
        let pv = self.fin.get(PV);
        match yield_to_maturity(host, cpn, settlement, maturity, pv) {
            Ok(yld) => {
                self.stack.lift();
                self.fin.set(I, yld);
                self.stack.x = Cell::real(yld);
                self.show_result();
            }
            Err(code) => self.error(code),
        }
    }
}
