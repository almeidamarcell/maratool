//! HP-15C only: sines and cosines, complex numbers, matrices, SOLVE and ∫,
//! number functions and register access through the index register.

pub(crate) mod complex;
pub(crate) mod integrate;
pub(crate) mod matrix;
mod numbers;
pub(crate) mod solve;
pub(crate) mod trig;

#[cfg(test)]
mod tests {
    use crate::host::PortableHost;
    use crate::{Calculator, Model};

    fn calc15() -> Calculator {
        let mut c = Calculator::new(Model::Hp15c, Box::new(PortableHost));
        c.advance(100.0, 10_000);
        c
    }

    fn keys(c: &mut Calculator, keys: &[u8]) {
        for &k in keys {
            c.press(k);
            c.advance(0.0, 10_000);
            c.advance(50.0, 10_000);
        }
    }

    fn shown(c: &Calculator) -> String {
        c.display().text
    }

    #[test]
    fn typing_past_ten_digits_is_ignored() {
        let mut c = calc15();
        keys(&mut c, &[1, 48, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2, 3, 4]);
        assert_eq!(shown(&c), " 1.234567890");
    }

    #[test]
    fn division_by_zero_shows_error_and_the_next_key_only_clears_it() {
        let mut c = calc15();
        keys(&mut c, &[2, 36, 0, 10]);
        assert_eq!(shown(&c), "ERROR 0");
        keys(&mut c, &[5]);
        assert_eq!(shown(&c), " 0.00");
        keys(&mut c, &[5]);
        assert_eq!(shown(&c), " 5");
    }

    #[test]
    fn a_key_pressed_during_the_flicker_is_buffered_and_the_last_wins() {
        let mut c = calc15();
        keys(&mut c, &[2, 36, 3]);
        c.press(40);
        c.advance(0.0, 10_000);
        assert!(!c.machine.gate.open);
        c.press(4);
        c.press(5);
        assert_eq!(c.machine.gate.waiting, Some(5));
        c.advance(30.0, 10_000);
        assert_eq!(shown(&c), " 5");
        assert_eq!(c.snapshot().num("stack.y"), Some(5.0));
    }

    #[test]
    fn overflowing_product_is_stored_but_shown_clamped_and_blinks() {
        let mut c = calc15();
        keys(&mut c, &[1, 26, 9, 9, 36, 1, 0, 20]);
        assert_eq!(c.snapshot().num("stack.x"), Some(1e100));
        assert_eq!(shown(&c), " 9.999999 99");
        assert!(c.display().blinking);
        // The display goes dark and lit again every 250 ms.
        let lit = c.display().cells;
        let mut seen = Vec::new();
        for _ in 0..4 {
            c.advance(250.0, 10_000);
            seen.push(c.display().cells == lit);
        }
        assert_eq!(seen, [false, true, false, true]);
    }
}
