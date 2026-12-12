//! Pure-Rust host for native builds. Math comes from `libm` (close to, but not
//! guaranteed bit-identical with, browser engines). Dates follow the
//! ECMAScript `Date` algorithms with the local timezone fixed to UTC.

use super::{DateParts, Host};

pub struct PortableHost;

const MS_PER_DAY: f64 = 86_400_000.0;
const NOON_MS: f64 = 43_200_000.0;
const MAX_TIME: f64 = 8.64e15;

impl Host for PortableHost {
    fn log(&self, x: f64) -> f64 {
        libm::log(x)
    }
    fn exp(&self, x: f64) -> f64 {
        libm::exp(x)
    }
    fn pow(&self, x: f64, y: f64) -> f64 {
        libm::pow(x, y)
    }
    fn sin(&self, x: f64) -> f64 {
        libm::sin(x)
    }
    fn cos(&self, x: f64) -> f64 {
        libm::cos(x)
    }
    fn atan2(&self, y: f64, x: f64) -> f64 {
        libm::atan2(y, x)
    }
    fn asin(&self, x: f64) -> f64 {
        libm::asin(x)
    }
    fn acos(&self, x: f64) -> f64 {
        libm::acos(x)
    }
    fn atan(&self, x: f64) -> f64 {
        libm::atan(x)
    }

    fn date_at_noon(&self, year: f64, month0: f64, day: f64) -> f64 {
        let mut year = year;
        if !year.is_nan() {
            let y = to_integer(year);
            if (0.0..=99.0).contains(&y) {
                year = 1900.0 + y;
            }
        }
        time_clip(make_date(make_day(year, month0, day), NOON_MS))
    }

    fn date_parts(&self, t: f64) -> DateParts {
        if t.is_nan() {
            return DateParts {
                year: f64::NAN,
                month0: f64::NAN,
                day: f64::NAN,
                weekday: f64::NAN,
            };
        }
        let days = (t / MS_PER_DAY).floor() as i64;
        let (year, month, day) = civil_from_days(days);
        DateParts {
            year: year as f64,
            month0: (month - 1) as f64,
            day: day as f64,
            weekday: (days + 4).rem_euclid(7) as f64,
        }
    }

    fn date_set_day(&self, t: f64, day: f64) -> f64 {
        if t.is_nan() {
            return f64::NAN;
        }
        let parts = self.date_parts(t);
        let time_in_day = t.rem_euclid(MS_PER_DAY);
        time_clip(make_date(
            make_day(parts.year, parts.month0, day),
            time_in_day,
        ))
    }
}

/// ECMAScript ToIntegerOrInfinity for finite values (truncation).
fn to_integer(x: f64) -> f64 {
    if x.is_nan() { 0.0 } else { x.trunc() + 0.0 }
}

/// ECMAScript MakeDay: days since the epoch for (year, month, date).
fn make_day(year: f64, month: f64, date: f64) -> f64 {
    if !year.is_finite() || !month.is_finite() || !date.is_finite() {
        return f64::NAN;
    }
    let (y, m, dt) = (to_integer(year), to_integer(month), to_integer(date));
    let ym = y + (m / 12.0).floor();
    if ym.abs() > 400_000.0 {
        return f64::NAN;
    }
    let mn = m.rem_euclid(12.0);
    days_from_civil(ym as i64, mn as i64 + 1, 1) as f64 + dt - 1.0
}

fn make_date(day: f64, time: f64) -> f64 {
    if !day.is_finite() || !time.is_finite() {
        return f64::NAN;
    }
    day * MS_PER_DAY + time
}

fn time_clip(t: f64) -> f64 {
    if !t.is_finite() || t.abs() > MAX_TIME {
        f64::NAN
    } else {
        to_integer(t)
    }
}

/// Days since 1970-01-01 for a proleptic Gregorian date (month 1..=12).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Inverse of `days_from_civil`.
fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    (y, m, d)
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::Host;

    #[test]
    fn noon_dates_and_set_day() {
        let h = PortableHost;
        let t = h.date_at_noon(2023.0, 5.0, 15.0); // June 15 2023 12:00 UTC
        assert_eq!(t, 1_686_830_400_000.0);
        let p = h.date_parts(t);
        assert_eq!(
            (p.year, p.month0, p.day, p.weekday),
            (2023.0, 5.0, 15.0, 4.0)
        );
        let later = h.date_set_day(t, 15.0 + 120.0);
        let p = h.date_parts(later);
        assert_eq!((p.year, p.month0, p.day), (2023.0, 9.0, 13.0));
        // Two-digit years map to 19xx.
        assert_eq!(h.date_parts(h.date_at_noon(99.0, 0.0, 1.0)).year, 1999.0);
        // setDate truncates toward zero: Jan 1 2000 + (-1.5) -> Dec 31 1999.
        let p = h.date_parts(h.date_set_day(h.date_at_noon(2000.0, 0.0, 1.0), 1.0 - 1.5));
        assert_eq!((p.year, p.month0, p.day), (1999.0, 11.0, 31.0));
        assert!(h.date_at_noon(f64::NAN, 0.0, 1.0).is_nan());
        assert!(h.date_parts(f64::NAN).year.is_nan());
        // Out of the representable range.
        assert!(h.date_set_day(t, 1e12).is_nan());
    }

    #[test]
    fn math_is_libm() {
        let h = PortableHost;
        assert_eq!(h.exp(1.0), libm::exp(1.0));
        assert_eq!(h.pow(2.0, 0.5), libm::pow(2.0, 0.5));
        assert_eq!(h.atan2(1.0, -1.0), libm::atan2(1.0, -1.0));
    }
}
