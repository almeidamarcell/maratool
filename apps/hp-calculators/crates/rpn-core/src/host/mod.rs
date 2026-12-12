//! What the engine needs from its environment: transcendental math and
//! three local-time calendar operations. Everything else (arithmetic,
//! square roots, rounding, number formatting) is computed by the engine
//! itself, the same way everywhere.
//!
//! The web build forwards these to the browser's `Math` and `Date`, so its
//! results follow the browser. A native app implements [`Host`] with its
//! platform's math library and calendar; [`PortableHost`] is a pure-Rust
//! implementation for builds without one.

mod portable;

pub use portable::PortableHost;

/// The calendar fields of a local time, as numbers (all NaN for an invalid
/// time).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DateParts {
    /// The full year (2024).
    pub year: f64,
    /// The month, 0 for January to 11 for December.
    pub month0: f64,
    /// The day of the month, 1 to 31.
    pub day: f64,
    /// The day of the week, 0 for Sunday to 6 for Saturday.
    pub weekday: f64,
}

/// Math and calendar operations, implemented by the platform.
///
/// The math functions take and return IEEE-754 doubles and handle NaN,
/// infinities and out-of-domain arguments like ECMAScript's `Math` (for
/// example `log(-1)` is NaN, `log(0)` is −∞, `pow(1, NaN)` is NaN). Platforms
/// may differ in the last bit; results that use these functions then differ
/// in their last bits too.
///
/// Times are milliseconds since 1970-01-01 00:00 UTC, as `f64`; NaN is an
/// invalid time. The calendar works in the user's local time zone, on the
/// proleptic Gregorian calendar, for years 1 to 9999 at least.
pub trait Host {
    /// Natural logarithm.
    fn log(&self, x: f64) -> f64;
    /// eˣ.
    fn exp(&self, x: f64) -> f64;
    /// xʸ.
    fn pow(&self, x: f64, y: f64) -> f64;
    /// Sine of an angle in radians.
    fn sin(&self, x: f64) -> f64;
    /// Cosine of an angle in radians.
    fn cos(&self, x: f64) -> f64;
    /// The angle of the point (x, y), in radians from −π to π.
    fn atan2(&self, y: f64, x: f64) -> f64;
    /// Arcsine, in radians.
    fn asin(&self, x: f64) -> f64;
    /// Arccosine, in radians.
    fn acos(&self, x: f64) -> f64;
    /// Arctangent, in radians.
    fn atan(&self, x: f64) -> f64;
    /// The time of noon, local time, on a day: `year` (0 to 99 mean 1900
    /// to 1999), `month0` (0 to 11; others roll into the next or previous
    /// years) and `day` (days past the month's end roll into the next
    /// months). NaN when an argument is NaN or the date is out of range.
    /// Like ECMAScript `new Date(year, month0, day, 12).getTime()`.
    fn date_at_noon(&self, year: f64, month0: f64, day: f64) -> f64;
    /// The local calendar fields of a time.
    fn date_parts(&self, t: f64) -> DateParts;
    /// The time `t` with its local day of the month set to `day` (a day
    /// out of the month's range moves into the neighboring months; the
    /// time of day stays). Like ECMAScript `new Date(t).setDate(day)`.
    fn date_set_day(&self, t: f64, day: f64) -> f64;
}
