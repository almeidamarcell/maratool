//! Numbers as the 10-digit display shows them: results in FIX, SCI and
//! ENG, the number being keyed in, digit grouping and the decimal
//! separator.

use crate::Model;
use crate::Notation;
use crate::host::Host;
use crate::js::number::{js_max, js_min, parse_float, to_fixed};
use crate::machine::entry::{Entry, EntryPart};
use crate::machine::settings::{DisplaySettings, Separator};
use crate::machine::spec::{DISPLAY_DIGITS, DISPLAY_MAX, VALUE_MAX, VALUE_MIN};

/// Left-pads with zeros to `n` characters.
pub(crate) fn zeropad(s: &str, n: usize) -> String {
    let mut out = String::new();
    for _ in s.chars().count()..n {
        out.push('0');
    }
    out.push_str(s);
    out
}

/// Left-pads with spaces to `n` characters.
pub(crate) fn spacepad(s: &str, n: usize) -> String {
    let mut out = String::new();
    for _ in s.chars().count()..n {
        out.push(' ');
    }
    out.push_str(s);
    out
}

/// Applies the separator style to a number written with a point: swaps
/// point and comma when asked, appends the point when `force_point` and
/// there is none, and groups the integer digits by three (Indian style: by
/// three, then by two).
pub(crate) fn localize(s: &str, separator: Separator, force_point: bool) -> String {
    let mut chars: Vec<char> = s.chars().collect();
    let mut group: usize = 3;
    let mut point = chars.iter().position(|&c| c == '.');
    if point.is_none() && force_point {
        chars.push('.');
        point = Some(chars.len() - 1);
    }
    if let Some(p) = point
        && separator == Separator::Comma
    {
        chars[p] = ',';
    }
    let point = point.unwrap_or(chars.len());
    let mark = if separator == Separator::Comma {
        '.'
    } else {
        ','
    };
    let mut first = 0;
    while first < chars.len() && !chars[first].is_ascii_hexdigit() {
        first += 1;
    }
    let mut i = point as i64 - group as i64;
    while i > first as i64 {
        chars.insert(i as usize, mark);
        if separator == Separator::Indian {
            group = 2;
        }
        i -= group as i64;
    }
    chars.into_iter().collect()
}

/// How a result's magnitude falls outside the ordinary range.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Range {
    Normal,
    /// At or above the largest value: shown as 9.999999 99.
    Overflow,
    /// At or below minus the largest value.
    NegativeOverflow,
    /// Below the smallest value: shown as zero.
    Underflow,
}

/// The display text of a result. FIX falls back to SCI (12C: shows more
/// decimals) for numbers it can't show; values beyond the largest value
/// show as 9.999999 99, values below the smallest as zero.
///
/// The mantissa is rounded with a nudge of 1e-12 (relative above 10) so
/// that values a hair below a rounding boundary round up the way the
/// calculator shows them.
pub(crate) fn format_result(
    model: Model,
    host: &dyn Host,
    value: f64,
    settings: &DisplaySettings,
) -> String {
    let separator = settings.separator;
    let mut x = value;
    let mut ax = x.abs();
    let mut fix_digits = f64::from(settings.digits);
    let mut mantissa_digits = f64::from(settings.digits);
    let mut notation = settings.notation;
    let mut range = Range::Normal;
    let mut exp: f64;
    let mut nudge = 1e-12;
    if x >= VALUE_MAX {
        range = Range::Overflow;
        exp = 99.0;
        x = VALUE_MAX;
        ax = x.abs();
    } else if x <= -VALUE_MAX {
        range = Range::NegativeOverflow;
        exp = 99.0;
        x = -VALUE_MAX;
        ax = x.abs();
    } else if ax >= VALUE_MIN {
        exp = host.log(ax) / host.log(10.0);
        exp = (exp + 1e-11).floor();
    } else {
        range = Range::Underflow;
        exp = -100.0;
        x = 0.0;
        ax = 0.0;
    }

    if notation == Notation::Fix {
        if model == Model::Hp12c {
            mantissa_digits = 6.0;
        }
        if ax > DISPLAY_MAX || (ax != 0.0 && exp < -9.0) {
            notation = Notation::Sci;
        } else if ax != 0.0 && fix_digits < -exp {
            match model {
                Model::Hp15c => notation = Notation::Sci,
                Model::Hp12c => fix_digits = -exp,
            }
        }
    }
    mantissa_digits = js_min(mantissa_digits, 6.0);
    let mut mantissa = if range != Range::Underflow {
        x / host.pow(10.0, exp)
    } else {
        0.0
    };
    let mantissa_sign = if mantissa >= 0.0 { 1.0 } else { -1.0 };
    mantissa = parse_float(&to_fixed(
        mantissa.abs() + if mantissa != 0.0 { nudge } else { 0.0 },
        digits(mantissa_digits),
    ));
    if notation != Notation::Fix && mantissa >= 10.0 {
        mantissa /= 10.0;
        exp += 1.0;
    }
    mantissa *= mantissa_sign;
    if notation == Notation::Eng && range == Range::Normal {
        let e3 = 3.0 * (exp / 3.0).floor();
        while exp > e3 {
            mantissa *= 10.0;
            exp -= 1.0;
            if mantissa_digits > 0.0 {
                mantissa_digits -= 1.0;
            }
        }
    }

    if notation != Notation::Fix {
        if range == Range::Overflow {
            return localize(" 9.999999 99", separator, true);
        }
        if range == Range::NegativeOverflow {
            return localize("-9.999999 99", separator, true);
        }
        let nudged = mantissa
            + if mantissa > 0.0 {
                nudge
            } else if mantissa < 0.0 {
                -nudge
            } else {
                0.0
            };
        let mut s = localize(&to_fixed(nudged, digits(mantissa_digits)), separator, true);
        if mantissa >= 0.0 {
            s.insert(0, ' ');
        }
        // Sign, mantissa digits and point, padded to where the exponent
        // starts.
        let width = DISPLAY_DIGITS - 3 + 1 + 1;
        let mut s: String = s.chars().take(width).collect();
        while s.chars().count() < width {
            s.push(' ');
        }
        if mantissa == 0.0 {
            exp = 0.0;
        }
        if exp < 0.0 {
            s.push('-');
            s.push_str(&zeropad(&to_fixed(-exp, 0), 2));
        } else {
            s.push(' ');
            s.push_str(&zeropad(&to_fixed(exp, 0), 2));
        }
        return s;
    }

    if ax >= 10.0 {
        nudge *= ax;
    }
    let mut d = js_max(0.0, fix_digits);
    let sign = if x < 0.0 { "-" } else { " " };
    x = ax;
    let shown = x + if x != 0.0 { nudge } else { 0.0 };
    // Drop decimals that don't fit the ten digits.
    let len = to_fixed(shown, digits(d)).chars().count() as f64 - if d > 0.0 { 1.0 } else { 0.0 };
    if len > DISPLAY_DIGITS as f64 {
        d -= len - DISPLAY_DIGITS as f64;
        d = js_max(0.0, d);
    }
    let text = format!("{sign}{}", to_fixed(shown, digits(d)));
    localize(&text, separator, true)
}

/// A digit count for `toFixed`, from a value that is always a small
/// non-negative integer here.
fn digits(d: f64) -> u32 {
    if d.is_nan() || d <= 0.0 {
        0
    } else if d >= 100.0 {
        100
    } else {
        d as u32
    }
}

/// [`format_result`] for any stored value: NaN and -0 show as 0, values
/// beyond the display range are brought into it.
pub(crate) fn format_result_safe(
    model: Model,
    host: &dyn Host,
    v: f64,
    settings: &DisplaySettings,
) -> String {
    let mut v = if v == 0.0 || v.is_nan() { 0.0 } else { v };
    if v > VALUE_MAX {
        v = VALUE_MAX;
    } else if v < -VALUE_MAX {
        v = -VALUE_MAX;
    } else if v.abs() < VALUE_MIN {
        v = 0.0;
    }
    format_result(model, host, v, settings)
}

/// The number being keyed in, as the display shows it: the digits typed,
/// grouped, and the exponent in the last two cells. The 12C shows a point
/// after the integer digits.
pub(crate) fn format_entry(
    model: Model,
    host: &dyn Host,
    e: &Entry,
    settings: &DisplaySettings,
) -> String {
    if e.integer.is_empty() {
        return format_result(model, host, 0.0, settings);
    }
    let separator = settings.separator;
    let sign = if e.negative { "-" } else { " " };
    match e.part {
        Some(EntryPart::Integer) => {
            let mut s = format!("{sign}{}", e.integer);
            if model == Model::Hp12c {
                s.push('.');
            }
            localize(&s, separator, false)
        }
        Some(EntryPart::Fraction) => localize(
            &format!("{sign}{}.{}", e.integer, e.fraction),
            separator,
            true,
        ),
        Some(EntryPart::Exponent) => {
            // The mantissa keeps at most seven digits next to the exponent.
            let keep = 7 - e.integer.chars().count() as i64;
            let shown: String = e.fraction.chars().take(keep.max(0) as usize).collect();
            let mut s = localize(&format!("{sign}{}.{shown}", e.integer), separator, true);
            let pad = 7 - shown.chars().count() as i64 - e.integer.chars().count() as i64;
            for _ in 0..pad.max(0) {
                s.push(' ');
            }
            s.push(if e.exponent_negative { '-' } else { ' ' });
            s.push_str(&zeropad(&to_fixed(e.exponent_value(), 0), 2));
            s
        }
        None => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::PortableHost;

    fn settings(notation: Notation, digits: u8) -> DisplaySettings {
        DisplaySettings {
            notation,
            digits,
            separator: Separator::Point,
        }
    }

    fn fr(model: Model, v: f64, digits: u8, notation: Notation) -> String {
        format_result(model, &PortableHost, v, &settings(notation, digits))
    }

    #[test]
    fn grouping_and_separators() {
        assert_eq!(
            localize(" 1234567.89", Separator::Point, true),
            " 1,234,567.89"
        );
        assert_eq!(
            localize(" 1234567.89", Separator::Comma, true),
            " 1.234.567,89"
        );
        assert_eq!(
            localize(" 123456789.5", Separator::Indian, true),
            " 12,34,56,789.5"
        );
        assert_eq!(localize("-12", Separator::Point, true), "-12.");
    }

    #[test]
    fn fix_and_sci_on_both_models() {
        assert_eq!(fr(Model::Hp12c, 0.0, 2, Notation::Fix), " 0.00");
        assert_eq!(
            fr(Model::Hp12c, 1234567890.0, 2, Notation::Fix),
            " 1,234,567,890."
        );
        assert_eq!(fr(Model::Hp12c, 1e100, 2, Notation::Fix), " 9.999999 99");
        assert_eq!(fr(Model::Hp15c, 123456.0, 0, Notation::Eng), " 100.     03");
        assert_eq!(fr(Model::Hp15c, 123.456, 2, Notation::Sci), " 1.23     02");
    }

    #[test]
    fn numbers_being_keyed_in() {
        let s = settings(Notation::Fix, 2);
        let e = Entry {
            part: Some(EntryPart::Exponent),
            negative: false,
            integer: "123".into(),
            fraction: "45".into(),
            exponent: [0, 5],
            exponent_negative: false,
        };
        assert_eq!(
            format_entry(Model::Hp12c, &PortableHost, &e, &s),
            " 123.45   05"
        );
        let int = Entry {
            part: Some(EntryPart::Integer),
            fraction: String::new(),
            ..e
        };
        assert_eq!(format_entry(Model::Hp12c, &PortableHost, &int, &s), " 123.");
        assert_eq!(format_entry(Model::Hp15c, &PortableHost, &int, &s), " 123");
    }
}
