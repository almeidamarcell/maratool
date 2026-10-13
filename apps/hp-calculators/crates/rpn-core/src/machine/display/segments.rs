//! Text to LCD cells: which segments each character lights (see
//! `crate::display::segment` for the bits).

pub(crate) use crate::display::CELLS;
use crate::display::segment::{A, B, C, D, E, F, G, P, T};

/// The segments of one character; characters the LCD can't draw are
/// blank.
fn glyph(c: char) -> u16 {
    match c {
        '0' => A | B | C | E | F | G,
        '1' => C | F,
        '2' => A | C | D | E | G,
        '3' => A | C | D | F | G,
        '4' => B | C | D | F,
        '5' => A | B | D | F | G,
        '6' => A | B | D | E | F | G,
        '7' => A | C | F,
        '8' => A | B | C | D | E | F | G,
        '9' | 'g' => A | B | C | D | F | G,
        '.' | ':' => P,
        ',' => P | T,
        'r' => A | B,
        'U' => B | C | E | F | G,
        'u' => B | C | D,
        'n' => B | C | A,
        'i' => B,
        '-' => D,
        'A' | 'a' => A | B | C | D | E | F,
        'B' | 'b' => B | D | E | F | G,
        'c' | 'C' => D | E | G,
        'd' | 'D' => C | D | E | F | G,
        'E' | 'e' => A | B | D | E | G,
        'F' | 'f' => A | B | D | E,
        'H' => B | C | D | E | F,
        'h' => B | D | E | F,
        'o' | 'O' => D | E | F | G,
        'R' => D | E,
        'P' => A | B | C | D | E,
        _ => 0,
    }
}

/// Lays text out on the cells, one character per cell from the left. A
/// point or comma joins the cell before it; text past the last cell is cut.
pub(crate) fn cells(text: &str) -> [u16; CELLS] {
    let mut bits = [0u16; CELLS + 1];
    let mut cell: i64 = -1;
    for ch in text.chars() {
        if cell >= CELLS as i64 {
            break;
        }
        cell += 1;
        let mut merge = false;
        if (ch == '.' || ch == ',') && cell > 0 {
            cell -= 1;
            merge = true;
        }
        let idx = cell as usize;
        bits[idx] = glyph(ch) | if merge { bits[idx] } else { 0 };
    }
    let mut out = [0u16; CELLS];
    let used = (cell + 1).clamp(0, CELLS as i64) as usize;
    out[..used].copy_from_slice(&bits[..used]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn points_join_the_previous_cell() {
        let s = cells(" 1.");
        assert_eq!(s[0], 0);
        assert_eq!(s[1], C | F | P);
        assert_eq!(s[2], 0);
        let e = cells("ERROR 0");
        assert_eq!(e[0], glyph('E'));
        assert_eq!(e[6], glyph('0'));
    }

    #[test]
    fn a_twelfth_point_still_merges_into_the_last_cell() {
        let s = cells(" 1234567890.");
        assert_eq!(s[10], glyph('0') | P);
    }
}
