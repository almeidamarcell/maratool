//! JavaScript number conversions, reproduced exactly.
//!
//! The engine formats and parses numbers the way ECMAScript does, which is
//! not how Rust's `format!` and `str::parse` behave in corner cases (tie
//! rounding, exponent thresholds, prefix parsing). Everything here is
//! deterministic and platform-independent.

use num_bigint::BigUint;
use num_traits::{One, Zero};

/// `Number.prototype.toFixed(digits)`.
///
/// Picks the integer `n` for which `n / 10^digits - x` is closest to zero,
/// using the exact binary value of `x`; on a tie the larger `n` wins.
pub fn to_fixed(x: f64, digits: u32) -> String {
    debug_assert!(digits <= 100);
    if x.is_nan() {
        return "NaN".to_string();
    }
    let (sign, x) = if x < 0.0 { ("-", -x) } else { ("", x) };
    if x >= 1e21 {
        return format!("{sign}{}", to_string(x));
    }

    let n = scaled_round_half_up(x, digits);
    let mut m = if n.is_zero() {
        "0".to_string()
    } else {
        n.to_str_radix(10)
    };
    if digits > 0 {
        let f = digits as usize;
        if m.len() <= f {
            m = format!("{}{}", "0".repeat(f + 1 - m.len()), m);
        }
        let k = m.len();
        m = format!("{}.{}", &m[..k - f], &m[k - f..]);
    }
    format!("{sign}{m}")
}

/// `round_half_up(x * 10^digits)` computed exactly for finite `x >= 0`.
fn scaled_round_half_up(x: f64, digits: u32) -> BigUint {
    let (mantissa, exponent) = decompose(x);
    let scaled = BigUint::from(mantissa) * BigUint::from(10u32).pow(digits);
    if exponent >= 0 {
        return scaled << (exponent as u64);
    }
    let shift = (-exponent) as u64;
    let quotient = &scaled >> shift;
    let remainder = &scaled - (&quotient << shift);
    let half = BigUint::one() << (shift - 1);
    if remainder >= half {
        quotient + 1u32
    } else {
        quotient
    }
}

/// Splits a finite, non-negative double into `mantissa * 2^exponent`.
fn decompose(x: f64) -> (u64, i32) {
    let bits = x.to_bits();
    let biased = ((bits >> 52) & 0x7ff) as i32;
    let fraction = bits & ((1u64 << 52) - 1);
    if biased == 0 {
        (fraction, -1074)
    } else {
        (fraction | (1u64 << 52), biased - 1075)
    }
}

/// `Number.prototype.toString()` / `String(x)`: shortest round-trip digits,
/// exponent form only outside `1e-7 <= |x| < 1e21`.
pub fn to_string(x: f64) -> String {
    ryu_js::Buffer::new().format(x).to_string()
}

/// `Number.prototype.toString(16)` for integer values (the only radix and
/// value kind the calculator needs).
pub fn to_string_radix16(x: f64) -> String {
    debug_assert!(x.fract() == 0.0 && x.abs() < 9.007_199_254_740_992e15);
    let v = x as i64;
    if v < 0 {
        format!("-{:x}", -v)
    } else {
        format!("{v:x}")
    }
}

/// `Math.round(x)`: nearest integer, ties toward +∞, keeps -0 for
/// `-0.5 <= x < 0`.
pub fn math_round(x: f64) -> f64 {
    if !x.is_finite() || x.fract() == 0.0 {
        return x;
    }
    if (-0.5..0.0).contains(&x) {
        return -0.0;
    }
    let floor = x.floor();
    if x - floor >= 0.5 { floor + 1.0 } else { floor }
}

/// `Math.max(a, b)`: NaN if either is NaN, and `+0` beats `-0`.
pub fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == 0.0 && b == 0.0 {
        if a.is_sign_negative() && b.is_sign_negative() {
            -0.0
        } else {
            0.0
        }
    } else if a > b {
        a
    } else {
        b
    }
}

/// `Math.min(a, b)`: NaN if either is NaN, and `-0` beats `+0`.
pub fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == 0.0 && b == 0.0 {
        if a.is_sign_negative() || b.is_sign_negative() {
            -0.0
        } else {
            0.0
        }
    } else if a < b {
        a
    } else {
        b
    }
}

/// `parseFloat(s)`.
pub fn parse_float(s: &str) -> f64 {
    let s = trim_js_whitespace(s);
    let (negative, rest) = split_sign(s);
    let value = if rest.starts_with("Infinity") {
        f64::INFINITY
    } else {
        match decimal_prefix(rest) {
            Some(literal) => literal.parse::<f64>().unwrap_or(f64::NAN),
            None => return f64::NAN,
        }
    };
    if negative { -value } else { value }
}

/// `parseInt(s, 10)`.
pub fn parse_int10(s: &str) -> f64 {
    let s = trim_js_whitespace(s);
    let (negative, rest) = split_sign(s);
    let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
    if digits == 0 {
        return f64::NAN;
    }
    let value = rest[..digits].parse::<f64>().unwrap_or(f64::NAN);
    if negative { -value } else { value }
}

/// Returns the longest prefix of `s` that is a JS StrUnsignedDecimalLiteral
/// (without `Infinity`), normalized so Rust's parser accepts it.
fn decimal_prefix(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut i = 0;
    let int_digits = count_digits(&b[i..]);
    i += int_digits;
    let mut frac_digits = 0;
    if i < b.len() && b[i] == b'.' {
        frac_digits = count_digits(&b[i + 1..]);
        if int_digits > 0 || frac_digits > 0 {
            i += 1 + frac_digits;
        }
    }
    if int_digits == 0 && frac_digits == 0 {
        return None;
    }
    let mantissa_end = i;
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        let exp_digits = count_digits(&b[j..]);
        if exp_digits > 0 {
            i = j + exp_digits;
        }
    }
    let mantissa = &s[..mantissa_end];
    let mantissa = mantissa.strip_suffix('.').unwrap_or(mantissa);
    let mantissa = if mantissa.starts_with('.') {
        format!("0{mantissa}")
    } else {
        mantissa.to_string()
    };
    Some(format!("{mantissa}{}", &s[mantissa_end..i]))
}

fn count_digits(b: &[u8]) -> usize {
    b.iter().take_while(|c| c.is_ascii_digit()).count()
}

fn split_sign(s: &str) -> (bool, &str) {
    match s.as_bytes().first() {
        Some(b'-') => (true, &s[1..]),
        Some(b'+') => (false, &s[1..]),
        _ => (false, s),
    }
}

/// `String.prototype.trim()`.
pub fn trim_js(s: &str) -> &str {
    s.trim_matches(is_js_whitespace)
}

fn trim_js_whitespace(s: &str) -> &str {
    s.trim_start_matches(is_js_whitespace)
}

fn is_js_whitespace(c: char) -> bool {
    matches!(
        c,
        '\u{9}'..='\u{d}'
            | ' '
            | '\u{a0}'
            | '\u{1680}'
            | '\u{2000}'..='\u{200a}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{202f}'
            | '\u{205f}'
            | '\u{3000}'
            | '\u{feff}'
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};

    fn vectors(name: &str) -> Vec<String> {
        let path = format!(
            "{}/../../fixtures/number/{name}.txt.gz",
            env!("CARGO_MANIFEST_DIR")
        );
        let file = std::fs::File::open(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
        BufReader::new(flate2::read::GzDecoder::new(file))
            .lines()
            .map(Result::unwrap)
            .collect()
    }

    fn hex(s: &str) -> f64 {
        f64::from_bits(u64::from_str_radix(s, 16).unwrap())
    }

    fn json_str(s: &str) -> String {
        // Vector strings only contain printable ASCII; strip the quotes and
        // undo the escapes JSON.stringify can produce for them.
        let inner = &s[1..s.len() - 1];
        inner.replace("\\\"", "\"").replace("\\\\", "\\")
    }

    fn same(a: f64, b: f64) -> bool {
        a.to_bits() == b.to_bits() || (a.is_nan() && b.is_nan())
    }

    #[test]
    fn to_fixed_matches_js() {
        let mut failures = Vec::new();
        for line in vectors("to_fixed") {
            let mut p = line.splitn(3, ' ');
            let (x, d, want) = (
                hex(p.next().unwrap()),
                p.next().unwrap(),
                json_str(p.next().unwrap()),
            );
            let got = to_fixed(x, d.parse().unwrap());
            if got != want {
                failures.push(format!("{x:e}.toFixed({d}) = {want}, got {got}"));
            }
        }
        assert!(
            failures.is_empty(),
            "{} failures, first: {:?}",
            failures.len(),
            &failures[..failures.len().min(5)]
        );
    }

    #[test]
    fn to_string_matches_js() {
        let mut failures = Vec::new();
        for line in vectors("to_string") {
            let (x, want) = line.split_once(' ').unwrap();
            let (x, want) = (hex(x), json_str(want));
            let got = to_string(x);
            if got != want {
                failures.push(format!("String({x:e}) = {want}, got {got}"));
            }
        }
        assert!(
            failures.is_empty(),
            "{} failures, first: {:?}",
            failures.len(),
            &failures[..failures.len().min(5)]
        );
    }

    #[test]
    fn math_round_matches_js() {
        for line in vectors("math_round") {
            let (x, want) = line.split_once(' ').unwrap();
            let (x, want) = (hex(x), hex(want));
            assert!(
                same(math_round(x), want),
                "Math.round({x:e}) = {want:e}, got {:e}",
                math_round(x)
            );
        }
    }

    #[test]
    fn parse_matches_js() {
        for line in vectors("parse") {
            let (s, rest) = line[1..].split_once("\" ").unwrap();
            let s = json_str(&format!("\"{s}\""));
            let (pf, pi) = rest.split_once(' ').unwrap();
            assert!(
                same(parse_float(&s), hex(pf)),
                "parseFloat({s:?}) = {:e}, got {:e}",
                hex(pf),
                parse_float(&s)
            );
            assert!(
                same(parse_int10(&s), hex(pi)),
                "parseInt({s:?}) = {:e}, got {:e}",
                hex(pi),
                parse_int10(&s)
            );
        }
    }

    #[test]
    fn to_string_radix16_matches_js() {
        for line in vectors("to_string_radix16") {
            let (n, want) = line.split_once(' ').unwrap();
            assert_eq!(to_string_radix16(n.parse().unwrap()), json_str(want));
        }
    }

    #[test]
    fn known_ties() {
        assert_eq!(to_fixed(2.5, 0), "3");
        assert_eq!(to_fixed(0.125, 2), "0.13");
        assert_eq!(to_fixed(-2.5, 0), "-3");
        assert_eq!(to_fixed(-0.0001, 2), "-0.00");
        assert_eq!(to_fixed(-0.0, 2), "0.00");
        assert_eq!(math_round(-2.5), -2.0);
        assert_eq!(math_round(0.49999999999999994), 0.0);
    }
}

#[cfg(test)]
mod max_min_tests {
    use super::*;

    #[test]
    fn js_max_min() {
        assert!(js_max(f64::NAN, 1.0).is_nan());
        assert!(js_min(1.0, f64::NAN).is_nan());
        assert_eq!(js_max(-0.0, 0.0).to_bits(), 0.0f64.to_bits());
        assert_eq!(js_max(0.0, -0.0).to_bits(), 0.0f64.to_bits());
        assert_eq!(js_min(-0.0, 0.0).to_bits(), (-0.0f64).to_bits());
        assert_eq!(js_min(0.0, -0.0).to_bits(), (-0.0f64).to_bits());
        assert_eq!(js_max(2.0, 3.0), 3.0);
        assert_eq!(js_min(2.0, 3.0), 2.0);
    }
}
