//! Conditional steps: x tests, flags and the ISG/DSE loop counters. A
//! false condition skips the next program line (it moves the line pointer,
//! also when used from the keyboard).

use super::Machine;
use super::numeric::{le10, lt10, round_to, sign_of};
use super::spec::error;
use super::stack::Cell;
use crate::js::number::js_max;

/// How two values are compared, at ten significant digits.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Cmp {
    Eq,
    Le,
    Lt,
}

/// What X is compared with.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Against {
    Zero,
    Y,
}

/// A loop counter `±nnnnn.xxxyy`: the count n, the limit xxx and the step
/// yy (0 counts as 1).
struct Counter {
    count: f64,
    limit: f64,
    step: f64,
}

impl Counter {
    fn value(&self) -> f64 {
        let s = sign_of(self.count);
        s * (self.count.abs() + self.limit / 1000.0 + self.step / 100000.0)
    }
}

impl Machine {
    /// Compares X with zero or Y. Equality also compares the imaginary
    /// parts in complex mode.
    fn compare(&self, cmp: Cmp, against: Against) -> bool {
        let x = self.stack.x;
        let other = match against {
            Against::Y => self.stack.y,
            Against::Zero => Cell::default(),
        };
        match cmp {
            Cmp::Eq => {
                let mut r = self.eq10(x.re, other.re);
                if self.complex_mode() {
                    r = r && self.eq10(x.im, other.im);
                }
                r
            }
            Cmp::Le => le10(self.host.as_ref(), x.re, other.re),
            Cmp::Lt => lt10(self.host.as_ref(), x.re, other.re),
        }
    }

    /// Runs the next line only when `cond` holds.
    fn branch(&mut self, cond: bool) {
        self.show_result();
        self.move_line(if cond { 0 } else { 1 });
    }

    pub(crate) fn test_x_le_y(&mut self) {
        let c = self.compare(Cmp::Le, Against::Y);
        self.branch(c);
    }

    pub(crate) fn test_x_eq_zero(&mut self) {
        let c = self.compare(Cmp::Eq, Against::Zero);
        self.branch(c);
    }

    /// TEST n: 0 x≠0, 1 x>0, 2 x<0, 3 x≥0, 4 x≤0, 5 x=y, 6 x≠y, 7 x>y,
    /// 8 x<y, 9 x≥y.
    pub(crate) fn test(&mut self, n: u8) {
        use Against::{Y, Zero};
        let c = match n {
            0 => !self.compare(Cmp::Eq, Zero),
            1 => !self.compare(Cmp::Le, Zero),
            2 => self.compare(Cmp::Lt, Zero),
            3 => !self.compare(Cmp::Lt, Zero),
            4 => self.compare(Cmp::Le, Zero),
            5 => self.compare(Cmp::Eq, Y),
            6 => !self.compare(Cmp::Eq, Y),
            7 => !self.compare(Cmp::Le, Y),
            8 => self.compare(Cmp::Lt, Y),
            9 => !self.compare(Cmp::Lt, Y),
            _ => return,
        };
        self.branch(c);
    }

    // ---- flags -------------------------------------------------------------

    fn flag_number(&mut self, n: f64) -> Option<usize> {
        if n >= self.spec.flags as f64 || n.is_nan() {
            self.error(error::FLAG);
            return None;
        }
        // Negative flag numbers can't be formed from the keyboard or I.
        Some(if n > 0.0 { n as usize } else { 0 })
    }

    pub(crate) fn set_flag(&mut self, n: f64) {
        if let Some(n) = self.flag_number(n) {
            self.raise_flag(n);
            self.show_result();
        }
    }

    pub(crate) fn clear_flag(&mut self, n: f64) {
        if let Some(n) = self.flag_number(n) {
            self.lower_flag(n);
            self.show_result();
        }
    }

    pub(crate) fn test_flag(&mut self, n: f64) {
        if let Some(n) = self.flag_number(n) {
            let set = self.regs.flag(n);
            self.move_line(if set { 0 } else { 1 });
        }
    }

    fn flag_in_index(&self) -> f64 {
        self.floor10(self.regs.index.re.abs())
    }

    pub(crate) fn set_flag_indexed(&mut self) {
        let n = self.flag_in_index();
        self.set_flag(n);
    }

    pub(crate) fn clear_flag_indexed(&mut self) {
        let n = self.flag_in_index();
        self.clear_flag(n);
    }

    pub(crate) fn test_flag_indexed(&mut self) {
        let n = self.flag_in_index();
        self.test_flag(n);
    }

    // ---- ISG / DSE ---------------------------------------------------------

    fn counter(&self, v: f64) -> Counter {
        let s = sign_of(v);
        let mut a = round_to(self.host.as_ref(), v.abs(), 5.0);
        let count = a.floor() * s;
        a -= s * count;
        a *= 1000.0;
        let limit = (a + 0.001).floor();
        a = js_max(0.0, a - limit);
        a *= 100.0;
        let step = (a + 0.1).floor();
        Counter { count, limit, step }
    }

    /// ISG on a counter value: skips the next line once the count passes
    /// the limit. Returns the new value.
    pub(crate) fn isg_value(&mut self, v: f64) -> f64 {
        let mut c = self.counter(v);
        c.count += if c.step == 0.0 { 1.0 } else { c.step };
        self.move_line(if c.count > c.limit { 1 } else { 0 });
        c.value()
    }

    /// DSE on a counter value: skips the next line once the count reaches
    /// the limit.
    pub(crate) fn dse_value(&mut self, v: f64) -> f64 {
        let mut c = self.counter(v);
        c.count -= if c.step == 0.0 { 1.0 } else { c.step };
        self.move_line(if c.count <= c.limit { 1 } else { 0 });
        c.value()
    }

    pub(crate) fn isg(&mut self, reg: usize) {
        let v = self.regs.get(reg);
        let r = self.isg_value(v);
        self.regs.set(reg, r);
    }

    pub(crate) fn dse(&mut self, reg: usize) {
        let v = self.regs.get(reg);
        let r = self.dse_value(v);
        self.regs.set(reg, r);
    }

    /// ISG I.
    pub(crate) fn isg_index(&mut self) {
        if self.matrix_in_index().is_some() {
            self.error(error::MATRIX_OPERATION);
            return;
        }
        self.regs.index = Cell::real(self.isg_value(self.regs.index.re));
    }

    /// DSE I.
    pub(crate) fn dse_index(&mut self) {
        if self.matrix_in_index().is_some() {
            self.error(error::MATRIX_OPERATION);
            return;
        }
        self.regs.index = Cell::real(self.dse_value(self.regs.index.re));
    }

    /// ISG (i). With a descriptor in I it counts the matrix element at
    /// (R0, R1).
    pub(crate) fn isg_indirect(&mut self) {
        if let Some(m) = self.matrix_in_index() {
            self.count_element(m, true);
            return;
        }
        if let Some(n) = self.indexed_register() {
            self.isg(n);
        }
    }

    pub(crate) fn dse_indirect(&mut self) {
        if let Some(m) = self.matrix_in_index() {
            self.count_element(m, false);
            return;
        }
        if let Some(n) = self.indexed_register() {
            self.dse(n);
        }
    }
}
