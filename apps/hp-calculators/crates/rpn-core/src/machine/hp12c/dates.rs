//! Calendar dates. A number is read as M.DDYYYY (or D.MMYYYY in D.MY mode)
//! and becomes a local-time date at noon; all calendar work goes through
//! the host's dates, so results follow the user's timezone rules. Dates are
//! timestamps here, and NaN is an invalid date.

use super::super::display::{spacepad, zeropad};
use super::super::spec::error;
use super::super::stack::Cell;
use super::super::status::Hold;
use super::super::{Event, Machine};
use crate::host::{DateParts, Host};
use crate::js::number::{math_round, to_string};

const MS_PER_DAY: f64 = 86400000.0;

/// How long a running program pauses on the date DATE shows.
const DATE_PAUSE_MS: f64 = 1000.0;

/// Whether day `d` of month `m` of year `y` exists (years 1 to 9999). NaN
/// fields pass, as they do in the comparisons that check them.
fn exists(y: f64, m: f64, d: f64) -> bool {
    let mut days = 31.0;
    if m == 4.0 || m == 6.0 || m == 9.0 || m == 11.0 {
        days = 30.0;
    } else if m == 2.0 {
        days = 28.0;
        if y % 4.0 == 0.0 && (y % 100.0 != 0.0 || y % 400.0 == 0.0) {
            days = 29.0;
        }
    }
    !(d <= 0.0 || d > days || y <= 0.0 || y > 9999.0 || m <= 0.0 || m > 12.0)
}

/// The date a number stands for, at local noon; `None` when its digits
/// don't form a valid date. (The host's date constructor takes years 0 to
/// 99 as 1900 to 1999.)
pub(crate) fn read_date(host: &dyn Host, v: f64, day_first: bool) -> Option<f64> {
    let v = math_round(v.abs() * 1000000.0);
    let mut a = math_round(v / 1000000.0) % 100.0;
    let mut b = math_round(v / 10000.0) % 100.0;
    let year = math_round(v % 10000.0);
    if !day_first {
        std::mem::swap(&mut a, &mut b);
    }
    // Now `a` is the day and `b` the month.
    if !exists(year, b, a) {
        return None;
    }
    Some(host.date_at_noon(year, b - 1.0, a))
}

/// Whole days from `a` to `b`.
pub(crate) fn day_count(a: f64, b: f64) -> f64 {
    math_round((b - a) / MS_PER_DAY)
}

/// Days from `a` to `b` counting 30-day months and 360-day years: a 31st
/// counts as the 30th, and so does a final 31st after a 30th or 31st.
fn day_count_30_360(a: &DateParts, b: &DateParts) -> f64 {
    let (day1, day2) = (a.day, b.day);
    let mut d1 = day1;
    let mut d2 = day2;
    if day1 == 31.0 {
        d1 = 30.0;
    }
    if day2 == 31.0 && day1 >= 30.0 {
        d2 = 30.0;
    }
    let from = 360.0 * a.year + 30.0 * (a.month0 + 1.0) + d1;
    let to = 360.0 * b.year + 30.0 * (b.month0 + 1.0) + d2;
    to - from
}

/// A date as a number in the date mode (D.MMYYYY or M.DDYYYY).
fn date_number(d: &DateParts, day_first: bool) -> f64 {
    if day_first {
        d.day + (d.month0 + 1.0) / 100.0 + d.year / 1000000.0
    } else {
        d.month0 + 1.0 + d.day / 100.0 + d.year / 1000000.0
    }
}

/// A date as the display shows it: day, month and four-digit year in the
/// date mode's order, then the weekday (1 Monday to 7 Sunday).
fn date_text(d: &DateParts, day_first: bool) -> String {
    let weekday = if d.weekday == 0.0 { 7.0 } else { d.weekday };
    let day = to_string(d.day);
    let month = to_string(d.month0 + 1.0);
    let year = zeropad(&to_string(d.year), 4);
    let date = if day_first {
        format!(" {}.{}.{}", spacepad(&day, 2), zeropad(&month, 2), year)
    } else {
        format!(" {}.{}.{}", spacepad(&month, 2), zeropad(&day, 2), year)
    };
    format!("{date} {}", to_string(weekday))
}

impl Machine {
    /// g DATE: the date X days after the date in Y, shown with its weekday
    /// (for a moment in a running program).
    pub(crate) fn date_add(&mut self) {
        let day_first = self.modes.day_first;
        let host = self.host.as_ref();
        let Some(start) = read_date(host, self.stack.y.re, day_first) else {
            self.error(error::DATE);
            return;
        };
        let days = self.stack.x.re;
        let day = host.date_parts(start).day;
        let date = host.date_set_day(start, day + days);
        let parts = host.date_parts(date);
        self.stack.save_last_x();
        self.stack.lower();
        self.stack.x = Cell::real(date_number(&parts, day_first));
        // Number entry ends; stack lift stays as it is.
        self.end_entry();
        self.show_result_text(date_text(&parts, day_first));
        if self.run.mode.is_active() {
            self.lock_keys();
            self.hold(Hold::Pause);
            self.after(DATE_PAUSE_MS, Event::PauseEnd);
        }
    }

    /// g ΔDYS: the actual days from the date in Y to the date in X, and in Y
    /// the days on the 30/360 basis.
    pub(crate) fn days_between(&mut self) {
        let day_first = self.modes.day_first;
        let host = self.host.as_ref();
        let to = read_date(host, self.stack.x.re, day_first);
        let from = read_date(host, self.stack.y.re, day_first);
        let (Some(from), Some(to)) = (from, to) else {
            self.error(error::DATE);
            return;
        };
        let days30 = day_count_30_360(&host.date_parts(from), &host.date_parts(to));
        let days = day_count(from, to);
        self.stack.save_last_x();
        self.stack.x = Cell::real(days);
        self.stack.y = Cell::real(days30);
        self.show_result();
    }
}
