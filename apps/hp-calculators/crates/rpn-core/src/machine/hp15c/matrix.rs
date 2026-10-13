//! Matrices A to E on the 15C.
//!
//! Each matrix is a row-major list of numbers with its dimensions. A
//! register holds a matrix when it holds a descriptor: the numbers 20 to 24
//! (A to E) with the matrix mark set. Results of matrix arithmetic go to
//! the result matrix.
//!
//! The inverse and the determinant come from an LU decomposition with
//! partial pivoting, P·A = L·U (the pivot of each column is chosen on the
//! columns of A itself). The determinant is ±∏Lᵢᵢ·∏Uᵢᵢ; the inverse is
//! U⁻¹·L⁻¹·P, with the triangular inverses by substitution. Diagonal
//! entries that are nearly zero are lifted to a tiny positive value first,
//! so a singular matrix still inverts (to huge numbers) instead of failing.

use super::super::Machine;
pub(crate) use super::super::keys::Arith;
use super::super::spec::{ErrorCode, VALUE_MAX, VALUE_MIN, error};
use super::super::stack::{Cell, Slot};
use super::super::status::Hold;
use crate::js::number::{js_max, js_min, to_string};

/// Most elements of one matrix (and most rows or columns).
const MATRIX_MAX: f64 = 64.0;

/// One of the matrices A to E.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct MatrixName(usize);

impl MatrixName {
    pub(crate) const A: MatrixName = MatrixName(0);
    pub(crate) const ALL: [MatrixName; 5] = [
        MatrixName(0),
        MatrixName(1),
        MatrixName(2),
        MatrixName(3),
        MatrixName(4),
    ];

    /// The matrix a descriptor value names.
    pub(crate) fn from_descriptor(v: f64) -> Option<Self> {
        if (20.0..=24.0).contains(&v) && v.fract() == 0.0 {
            Some(MatrixName(v as usize - 20))
        } else {
            None
        }
    }

    pub(crate) fn from_letter(letter: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|m| m.letter().to_string() == letter)
    }

    /// The descriptor value: 20 for A to 24 for E.
    pub(crate) fn descriptor(self) -> f64 {
        20.0 + self.0 as f64
    }

    pub(crate) fn letter(self) -> char {
        ['A', 'B', 'C', 'D', 'E'][self.0]
    }

    pub(crate) fn index(self) -> usize {
        self.0
    }
}

/// The stored matrices: elements row by row, dimensions (rows, columns),
/// and the result matrix.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Matrices {
    pub(crate) values: [Vec<f64>; 5],
    pub(crate) dims: [[f64; 2]; 5],
    pub(crate) result: MatrixName,
}

impl Default for Matrices {
    fn default() -> Self {
        Matrices {
            values: Default::default(),
            dims: [[0.0, 0.0]; 5],
            result: MatrixName::A,
        }
    }
}

/// A matrix being computed with.
#[derive(Debug, Clone, PartialEq)]
struct Matrix {
    rows: usize,
    cols: usize,
    data: Vec<f64>,
}

/// Rows or columns from a stored dimension (a small whole number).
fn dim(v: f64) -> usize {
    if v.is_finite() && v > 0.0 {
        js_min(v.ceil(), MATRIX_MAX) as usize
    } else {
        0
    }
}

impl Matrix {
    fn zeros(rows: usize, cols: usize) -> Self {
        Matrix {
            rows,
            cols,
            data: vec![0.0; rows * cols],
        }
    }

    /// A 1×1 matrix.
    fn scalar(v: f64) -> Self {
        Matrix {
            rows: 1,
            cols: 1,
            data: vec![v],
        }
    }

    /// From stored elements; missing ones read as 0.
    fn from_stored(values: &[f64], dims: [f64; 2]) -> Self {
        let rows = dim(dims[0]);
        let cols = dim(dims[1]);
        let mut m = Matrix::zeros(rows, cols);
        for r in 0..rows {
            for c in 0..cols {
                m.data[r * cols + c] = values.get(r * cols + c).copied().unwrap_or(0.0);
            }
        }
        m
    }

    fn into_stored(self) -> (Vec<f64>, [f64; 2]) {
        let dims = [self.rows as f64, self.cols as f64];
        (self.data, dims)
    }

    fn get(&self, r: usize, c: usize) -> f64 {
        self.data.get(r * self.cols + c).copied().unwrap_or(0.0)
    }

    fn set(&mut self, r: usize, c: usize, v: f64) {
        if r < self.rows && c < self.cols {
            self.data[r * self.cols + c] = v;
        }
    }

    fn map(&self, f: impl Fn(f64) -> f64) -> Self {
        Matrix {
            rows: self.rows,
            cols: self.cols,
            data: self.data.iter().map(|v| f(*v)).collect(),
        }
    }

    fn is_square(&self) -> bool {
        self.rows == self.cols
    }

    fn same_shape(&self, other: &Matrix) -> bool {
        self.rows == other.rows && self.cols == other.cols
    }

    fn plus_scalar(&self, s: f64) -> Self {
        self.map(|v| v + s)
    }

    fn times_scalar(&self, s: f64) -> Self {
        self.map(|v| v * s)
    }

    fn negated(&self) -> Self {
        self.map(|v| -v)
    }

    /// self · b, when the shapes fit.
    fn product(&self, b: &Matrix) -> Option<Self> {
        if self.cols != b.rows {
            return None;
        }
        let mut out = Matrix::zeros(self.rows, b.cols);
        for i in 0..self.rows {
            for j in 0..b.cols {
                let mut s = 0.0;
                for k in 0..self.cols {
                    s += self.get(i, k) * b.get(k, j);
                }
                out.set(i, j, s);
            }
        }
        Some(out)
    }

    fn transpose(&self) -> Self {
        let mut out = Matrix::zeros(self.cols, self.rows);
        for r in 0..self.cols {
            for c in 0..self.rows {
                out.set(r, c, self.get(c, r));
            }
        }
        out
    }

    fn identity(&self) -> Self {
        let mut out = Matrix::zeros(self.rows, self.cols);
        for i in 0..self.rows.min(self.cols) {
            out.set(i, i, 1.0);
        }
        out
    }

    fn swap_rows(&mut self, a: usize, b: usize) {
        let copy = self.clone();
        for c in 0..self.cols {
            self.set(a, c, copy.get(b, c));
            self.set(b, c, copy.get(a, c));
        }
    }

    /// The row permutation P (in each column the row with the largest
    /// magnitude first, judged on the columns of `self`) and the number of
    /// swaps.
    fn pivots(&self) -> (Matrix, u32) {
        let n = self.rows;
        let mut p = self.identity();
        let mut swaps = 0;
        for j in 0..n {
            let mut best = j;
            let mut max = 0.0;
            for i in j..n {
                let v = self.get(i, j).abs();
                if max < v {
                    max = v;
                    best = i;
                }
            }
            if j != best {
                swaps += 1;
                p.swap_rows(j, best);
            }
        }
        (p, swaps)
    }

    /// L, U, P and the number of swaps, with P·A = L·U (L has a unit
    /// diagonal). A multiplier that overflows becomes ±1/4.
    fn lu(&self) -> (Matrix, Matrix, Matrix, u32) {
        let n = self.rows;
        let mut l = self.identity();
        let mut u = self.identity();
        let (p, swaps) = self.pivots();
        let pa = p.product(self).unwrap_or_else(|| self.clone());
        for j in 0..n {
            for i in 0..=j {
                let mut s = 0.0;
                for k in 0..i {
                    s += u.get(k, j) * l.get(i, k);
                }
                u.set(i, j, pa.get(i, j) - s);
            }
            for i in (j + 1)..n {
                let mut s = 0.0;
                for k in 0..j {
                    s += u.get(k, j) * l.get(i, k);
                }
                let q = (pa.get(i, j) - s) / u.get(j, j);
                let mut v = q;
                if q.is_nan() || q.abs() > VALUE_MAX {
                    v = 0.25 * if q < 0.0 { -1.0 } else { 1.0 };
                }
                l.set(i, j, v);
            }
        }
        (l, u, p, swaps)
    }

    fn determinant(&self) -> Option<f64> {
        if !self.is_square() {
            return None;
        }
        if self.rows == 0 {
            return Some(0.0);
        }
        let (l, u, _, swaps) = self.lu();
        let diagonal = |m: &Matrix| (0..m.rows).fold(1.0, |acc, i| acc * m.get(i, i));
        let sign = if swaps % 2 == 0 { 1.0 } else { -1.0 };
        Some(sign * diagonal(&l) * diagonal(&u))
    }

    /// Lifts diagonal entries below 1e-12 of the mean diagonal magnitude
    /// (and at least the smallest value) to that bound.
    fn lift_small_diagonal(&mut self) {
        let mut t = 0.0;
        for i in 0..self.cols {
            t += self.get(i, i).abs();
        }
        t /= self.cols as f64;
        t *= 1e-12;
        if t < VALUE_MIN {
            t = VALUE_MIN;
        }
        for i in 0..self.cols {
            if self.get(i, i).abs() < t {
                self.set(i, i, t);
            }
        }
    }

    /// The inverse of an upper triangular matrix, by back substitution.
    fn inverse_upper(&self) -> Self {
        let mut m = self.clone();
        let n = m.rows;
        for i in 0..n {
            m.set(i, i, 1.0 / m.get(i, i));
        }
        for i in (0..n.saturating_sub(1)).rev() {
            for j in ((i + 1)..n).rev() {
                let mut s = 0.0;
                for k in (i + 1)..=j {
                    s += m.get(i, k) * m.get(k, j);
                }
                m.set(i, j, -m.get(i, i) * s);
            }
        }
        m
    }

    /// The inverse of a lower triangular matrix, by forward substitution.
    fn inverse_lower(&self) -> Self {
        let mut m = self.clone();
        let n = m.rows;
        for i in 0..n {
            m.set(i, i, 1.0 / m.get(i, i));
        }
        for i in 1..n {
            for j in 0..i {
                let mut s = 0.0;
                for k in j..i {
                    s += m.get(i, k) * m.get(k, j);
                }
                m.set(i, j, -m.get(i, i) * s);
            }
        }
        m
    }

    fn inverse(&self) -> Result<Self, ErrorCode> {
        if !self.is_square() {
            return Err(error::MATRIX_ARGUMENT);
        }
        if self.rows == 1 && self.get(0, 0).abs() < VALUE_MIN {
            return Err(error::MATH);
        }
        let (mut l, mut u, p, _) = self.lu();
        l.lift_small_diagonal();
        u.lift_small_diagonal();
        let l_inverse = l.inverse_lower();
        let u_inverse = u.inverse_upper();
        let r = u_inverse.product(&l_inverse).and_then(|m| m.product(&p));
        r.ok_or(error::MATRIX_ARGUMENT)
    }

    /// The largest sum of magnitudes along a row.
    fn row_norm(&self) -> f64 {
        let mut norm = 0.0;
        for r in 0..self.rows {
            let mut s = 0.0;
            for c in 0..self.cols {
                s += self.get(r, c).abs();
            }
            norm = js_max(norm, s);
        }
        norm
    }

    /// √(sum of the squares of the elements).
    fn frobenius_norm(&self) -> f64 {
        let mut s = 0.0;
        for r in 0..self.rows {
            for c in 0..self.cols {
                s += self.get(r, c) * self.get(r, c);
            }
        }
        s.sqrt()
    }

    /// Complex form to partitioned form: the real and imaginary columns,
    /// side by side, become the top and bottom halves.
    fn complex_to_partitioned(&self) -> Option<Self> {
        if !self.cols.is_multiple_of(2) {
            return None;
        }
        let mut out = Matrix::zeros(self.rows * 2, self.cols / 2);
        for r in 0..self.rows {
            for c in 0..self.cols {
                let row = r + if c % 2 != 0 { self.rows } else { 0 };
                out.set(row, c / 2, self.get(r, c));
            }
        }
        Some(out)
    }

    /// Partitioned form back to complex form.
    fn partitioned_to_complex(&self) -> Option<Self> {
        if !self.rows.is_multiple_of(2) {
            return None;
        }
        let half = self.rows / 2;
        let mut out = Matrix::zeros(half, self.cols * 2);
        for r in 0..self.rows {
            for c in 0..self.cols {
                let row = r % half.max(1);
                let col = 2 * c + usize::from(r > row);
                out.set(row, col, self.get(r, c));
            }
        }
        Some(out)
    }

    /// Block form [[X, −Y], [Y, X]] to partitioned form [X; Y]: the left
    /// half.
    fn block_to_partitioned(&self) -> Option<Self> {
        if !self.cols.is_multiple_of(2) {
            return None;
        }
        let mut out = Matrix::zeros(self.rows, self.cols / 2);
        for r in 0..self.rows {
            for c in 0..self.cols / 2 {
                out.set(r, c, self.get(r, c));
            }
        }
        Some(out)
    }

    /// Partitioned form [X; Y] to block form [[X, −Y], [Y, X]].
    fn partitioned_to_block(&self) -> Option<Self> {
        if !self.rows.is_multiple_of(2) {
            return None;
        }
        let half = self.rows / 2;
        let mut out = Matrix::zeros(self.rows, self.cols * 2);
        for r in 0..self.rows {
            for c in 0..self.cols * 2 {
                let v = if c < self.cols {
                    self.get(r, c)
                } else if r < half {
                    -self.get(r + half, c - self.cols)
                } else {
                    self.get(r - half, c - self.cols)
                };
                out.set(r, c, v);
            }
        }
        Some(out)
    }
}

/// An operand of matrix arithmetic.
#[derive(Debug, Clone)]
enum Operand {
    Scalar(f64),
    Matrix(Matrix),
}

fn sum(a: &Operand, b: &Operand) -> Option<Matrix> {
    match (a, b) {
        (Operand::Scalar(s), Operand::Matrix(m)) => Some(m.plus_scalar(*s)),
        (Operand::Matrix(m), Operand::Scalar(s)) => Some(m.plus_scalar(*s)),
        (Operand::Matrix(a), Operand::Matrix(b)) => {
            if !a.same_shape(b) {
                return None;
            }
            let mut out = a.clone();
            for (o, v) in out.data.iter_mut().zip(&b.data) {
                *o += *v;
            }
            Some(out)
        }
        (Operand::Scalar(_), Operand::Scalar(_)) => None,
    }
}

fn difference(a: &Operand, b: &Operand) -> Option<Matrix> {
    match (a, b) {
        (Operand::Scalar(s), Operand::Matrix(m)) => Some(m.negated().plus_scalar(*s)),
        (Operand::Matrix(m), Operand::Scalar(s)) => Some(m.plus_scalar(-*s)),
        (Operand::Matrix(a), Operand::Matrix(b)) => {
            if !a.same_shape(b) {
                return None;
            }
            let mut out = a.clone();
            for (o, v) in out.data.iter_mut().zip(&b.data) {
                *o -= *v;
            }
            Some(out)
        }
        (Operand::Scalar(_), Operand::Scalar(_)) => None,
    }
}

fn product(a: &Operand, b: &Operand) -> Option<Matrix> {
    match (a, b) {
        (Operand::Scalar(s), Operand::Matrix(m)) => Some(m.times_scalar(*s)),
        (Operand::Matrix(m), Operand::Scalar(s)) => Some(m.times_scalar(*s)),
        (Operand::Matrix(a), Operand::Matrix(b)) => a.product(b),
        (Operand::Scalar(_), Operand::Scalar(_)) => None,
    }
}

/// Y / X: X⁻¹·Y for matrices, element by element for a scalar.
fn quotient(y: &Operand, x: &Operand) -> Result<Matrix, ErrorCode> {
    match (y, x) {
        (Operand::Scalar(s), Operand::Matrix(m)) => Ok(m.inverse()?.times_scalar(*s)),
        (Operand::Matrix(m), Operand::Scalar(s)) => {
            if *s == 0.0 {
                return Err(error::MATH);
            }
            Ok(m.times_scalar(1.0 / *s))
        }
        (Operand::Matrix(y), Operand::Matrix(x)) => {
            let inverse = x.inverse()?;
            inverse.product(y).ok_or(error::MATRIX_ARGUMENT)
        }
        (Operand::Scalar(_), Operand::Scalar(_)) => Err(error::MATRIX_ARGUMENT),
    }
}

/// The display of a descriptor or an element position: " A 2, 3".
fn position_text(m: MatrixName, rows: f64, cols: f64) -> String {
    format!(" {} {}, {}", m.letter(), to_string(rows), to_string(cols))
}

/// A register holding the descriptor of `m`.
fn descriptor(m: MatrixName) -> Cell {
    Cell {
        re: m.descriptor(),
        im: 0.0,
        matrix: true,
    }
}

impl Machine {
    pub(crate) fn matrix_size(&self, m: MatrixName) -> [f64; 2] {
        self.matrices.dims[m.index()]
    }

    fn store_matrix_data(&mut self, m: MatrixName, data: Vec<f64>, dims: [f64; 2]) {
        self.matrices.values[m.index()] = data;
        self.matrices.dims[m.index()] = dims;
    }

    fn matrix(&self, m: MatrixName) -> Matrix {
        Matrix::from_stored(&self.matrices.values[m.index()], self.matrix_size(m))
    }

    fn element(&self, m: MatrixName, index: usize) -> f64 {
        self.matrices.values[m.index()]
            .get(index)
            .copied()
            .unwrap_or(0.0)
    }

    /// Writes an element. A matrix only lacks the element when a memory
    /// file gave it fewer elements than its dimensions; it then grows (up
    /// to the largest possible matrix).
    fn set_element(&mut self, m: MatrixName, index: usize, v: f64) {
        let values = &mut self.matrices.values[m.index()];
        if index >= values.len() {
            if index >= (MATRIX_MAX * MATRIX_MAX) as usize {
                return;
            }
            values.resize(index + 1, 0.0);
        }
        values[index] = v;
    }

    /// The element index of (row, col) in `m`; Error 11 when outside.
    fn element_index(&mut self, row: f64, col: f64, m: MatrixName) -> Option<usize> {
        let [rows, cols] = self.matrix_size(m);
        let (r, c) = (row.floor(), col.floor());
        if !(r >= 1.0 && r <= rows && c >= 1.0 && c <= cols) {
            self.error(error::MATRIX_ARGUMENT);
            return None;
        }
        let i = (r - 1.0) * cols + (c - 1.0);
        Some(if i.is_finite() && i >= 0.0 {
            i as usize
        } else {
            0
        })
    }

    /// The row and column pointers R0 and R1.
    fn element_pointers(&self) -> (f64, f64) {
        (self.regs.get(0), self.regs.get(1))
    }

    fn element_pointers_whole(&self) -> (f64, f64) {
        let (r, c) = self.element_pointers();
        (self.floor10(r), self.floor10(c))
    }

    /// Shows a descriptor or an element position until the next key (not
    /// while a program runs).
    fn show_position_until_key(&mut self, m: MatrixName, row: f64, col: f64) {
        self.stack.lift_enabled = true;
        self.stack.keep_imaginary = false;
        self.end_entry();
        if !self.run.mode.is_active() {
            self.show_position(m, row, col);
            self.hold(Hold::UntilKey);
        }
    }

    fn show_position(&mut self, m: MatrixName, rows: f64, cols: f64) {
        self.show_result_text(position_text(m, rows, cols));
    }

    /// The pointers move to the next element in row order; past the last
    /// one back to (1, 1), skipping a program line when running.
    fn next_element(&mut self, m: MatrixName) {
        let [rows, cols] = self.matrix_size(m);
        let (mut r, mut c) = self.element_pointers_whole();
        c += 1.0;
        if c > cols {
            c = 1.0;
            r += 1.0;
        }
        if r > rows {
            r = 1.0;
            if self.run.mode.is_active() {
                self.move_line(1);
            }
        }
        self.regs.set(0, r);
        self.regs.set(1, c);
    }

    /// STO A: X into the element at (R0, R1). `advance`: the form that then
    /// moves the pointers on.
    pub(crate) fn store_element(&mut self, m: MatrixName, advance: bool) {
        let (row, col) = self.element_pointers();
        let Some(i) = self.element_index(row, col, m) else {
            return;
        };
        let x = self.stack.x.re;
        self.set_element(m, i, x);
        self.show_position_until_key(m, row, col);
        if advance {
            self.next_element(m);
        }
    }

    /// RCL A: the element at (R0, R1).
    pub(crate) fn recall_element(&mut self, m: MatrixName, advance: bool) {
        let (row, col) = self.element_pointers();
        let Some(i) = self.element_index(row, col, m) else {
            return;
        };
        self.stack.lift_if_enabled();
        let v = self.element(m, i);
        self.stack.x = Cell::real(v);
        self.show_position_until_key(m, row, col);
        if advance {
            self.next_element(m);
        }
    }

    /// The forms keyed in USER mode advance from the keyboard in USER mode
    /// and always in a running program.
    pub(crate) fn user_advances(&self) -> bool {
        self.modes.user || self.run.mode.is_active()
    }

    /// STO g A: Z into the element at (Y, X).
    pub(crate) fn store_element_at(&mut self, m: MatrixName) {
        let row = self.stack.y.re;
        let col = self.stack.x.re;
        let Some(i) = self.element_index(row, col, m) else {
            return;
        };
        self.stack.lower();
        self.stack.lower();
        let x = self.stack.x.re;
        self.set_element(m, i, x);
        self.show_position_until_key(m, row, col);
    }

    /// RCL g A: the element at (Y, X).
    pub(crate) fn recall_element_at(&mut self, m: MatrixName) {
        let row = self.stack.y.re;
        let col = self.stack.x.re;
        let Some(i) = self.element_index(row, col, m) else {
            return;
        };
        self.stack.lower();
        let v = self.element(m, i);
        self.stack.x = Cell::real(v);
        self.show_position_until_key(m, row, col);
    }

    /// The matrix whose descriptor I holds; Error 11 otherwise.
    fn matrix_in_index_or_error(&mut self) -> Option<MatrixName> {
        let m = self.matrix_in_index();
        if m.is_none() {
            self.error(error::MATRIX_ARGUMENT);
        }
        m
    }

    pub(crate) fn store_element_at_indirect(&mut self) {
        if let Some(m) = self.matrix_in_index_or_error() {
            self.store_element_at(m);
        }
    }

    pub(crate) fn recall_element_at_indirect(&mut self) {
        if let Some(m) = self.matrix_in_index_or_error() {
            self.recall_element_at(m);
        }
    }

    /// x⇄ A: swaps X with the element at (R0, R1).
    pub(crate) fn exchange_element(&mut self, m: MatrixName) {
        let (row, col) = self.element_pointers_whole();
        let Some(i) = self.element_index(row, col, m) else {
            return;
        };
        let old = self.element(m, i);
        let x = self.stack.x.re;
        self.set_element(m, i, x);
        self.stack.x = Cell::real(old);
        self.show_position_until_key(m, row, col);
    }

    /// ISG A and DSE A on the element at (R0, R1).
    pub(crate) fn count_element(&mut self, m: MatrixName, increment: bool) {
        let (row, col) = self.element_pointers_whole();
        let Some(i) = self.element_index(row, col, m) else {
            return;
        };
        let v = self.element(m, i);
        let v = if increment {
            self.isg_value(v)
        } else {
            self.dse_value(v)
        };
        self.set_element(m, i, v);
    }

    /// STO + − × ÷ A on the element at (R0, R1).
    pub(crate) fn store_arith_element(&mut self, op: Arith, m: MatrixName) {
        let (row, col) = self.element_pointers_whole();
        let Some(i) = self.element_index(row, col, m) else {
            return;
        };
        let reg = Cell::real(self.element(m, i));
        let Some(r) = self.store_arith_value(reg, op) else {
            return;
        };
        self.set_element(m, i, r);
        self.show_position_until_key(m, row, col);
    }

    /// RCL + − × ÷ A with the element at (R0, R1).
    pub(crate) fn recall_arith_element(&mut self, op: Arith, m: MatrixName) {
        let (row, col) = self.element_pointers_whole();
        let Some(i) = self.element_index(row, col, m) else {
            return;
        };
        let reg = Cell::real(self.element(m, i));
        self.recall_arith_value(reg, op);
        self.show_position_until_key(m, row, col);
    }

    /// DIM: Y rows by X columns; new elements are 0, extra ones dropped.
    pub(crate) fn dimension(&mut self, m: MatrixName) {
        let rows = self.floor10(self.stack.y.re);
        let cols = self.floor10(self.stack.x.re);
        let valid = rows == rows.floor()
            && cols == cols.floor()
            && (1.0..=MATRIX_MAX).contains(&rows)
            && (1.0..=MATRIX_MAX).contains(&cols)
            && rows * cols <= MATRIX_MAX;
        if !valid {
            self.error(error::DIMENSIONS);
            return;
        }
        self.matrices.dims[m.index()] = [rows, cols];
        let n = (rows * cols) as usize;
        self.matrices.values[m.index()].resize(n, 0.0);
        self.show_result();
    }

    pub(crate) fn dimension_indirect(&mut self) {
        if let Some(m) = self.matrix_in_index_or_error() {
            self.dimension(m);
        }
    }

    /// RCL DIM: rows in Y, columns in X.
    pub(crate) fn recall_dimension(&mut self, m: MatrixName) {
        self.stack.lift_if_enabled();
        self.stack.lift();
        let [rows, cols] = self.matrix_size(m);
        self.stack.y = Cell::real(rows);
        self.stack.x = Cell::real(cols);
        self.show_result();
    }

    pub(crate) fn recall_dimension_indirect(&mut self) {
        if let Some(m) = self.matrix_in_index_or_error() {
            self.recall_dimension(m);
        }
    }

    /// STO MATRIX: copies the matrix in X, or fills every element with X.
    pub(crate) fn store_matrix(&mut self, m: MatrixName) {
        let (data, dims) = match self.matrix_in(Slot::X) {
            Some(source) => (
                self.matrices.values[source.index()].clone(),
                self.matrix_size(source),
            ),
            None => {
                let dims = self.matrix_size(m);
                let n = dims[0] * dims[1];
                let n = if n.is_finite() && n > 0.0 {
                    js_min(n.ceil(), MATRIX_MAX * MATRIX_MAX) as usize
                } else {
                    0
                };
                (vec![self.stack.x.re; n], dims)
            }
        };
        self.store_matrix_data(m, data, dims);
        self.show_result();
    }

    /// RCL MATRIX: the descriptor.
    pub(crate) fn recall_matrix(&mut self, m: MatrixName) {
        self.stack.lift_if_enabled();
        self.stack.x = descriptor(m);
        self.show_result();
    }

    /// RESULT: chooses the result matrix.
    pub(crate) fn set_result(&mut self, m: MatrixName) {
        self.matrices.result = m;
        let [rows, cols] = self.matrix_size(m);
        self.show_position_until_key(m, rows, cols);
    }

    /// STO RESULT: the matrix in X becomes the result matrix.
    pub(crate) fn store_result(&mut self) {
        let Some(m) = self.matrix_in(Slot::X) else {
            self.error(error::MATRIX_ARGUMENT);
            return;
        };
        self.matrices.result = m;
        self.show_result();
    }

    pub(crate) fn recall_result(&mut self) {
        self.stack.lift_if_enabled();
        self.stack.x = descriptor(self.matrices.result);
        self.show_result();
    }

    /// MATRIX 0 to 9: 0 clears every matrix to 0×0, 1 sets R0 and R1 to 1,
    /// 2 and 3 convert between partitioned and block form, 4 transposes,
    /// 5 is Yᵀ·X and 6 RESULT − Y·X into the result matrix, 7 the row norm,
    /// 8 the Frobenius norm and 9 the determinant.
    pub(crate) fn matrix_function(&mut self, n: u8) {
        match n {
            0 => {
                for m in MatrixName::ALL {
                    self.store_matrix_data(m, Vec::new(), [0.0, 0.0]);
                }
                self.show_result();
            }
            1 => {
                self.regs.set(0, 1.0);
                self.regs.set(1, 1.0);
                self.show_result();
            }
            2 => self.transform_matrix(Matrix::partitioned_to_block),
            3 => self.transform_matrix(Matrix::block_to_partitioned),
            4 => self.transform_matrix(|m| Some(m.transpose())),
            5 | 6 => self.matrix_product(n == 6),
            7 | 8 => {
                // A number in X counts as a 1×1 matrix, and a program skips
                // the next line.
                let m = match self.matrix_in(Slot::X) {
                    Some(mx) => self.matrix(mx),
                    None => {
                        self.move_line(1);
                        Matrix::scalar(self.stack.x.re)
                    }
                };
                let norm = if n == 7 {
                    m.row_norm()
                } else {
                    m.frobenius_norm()
                };
                self.stack.save_last_x();
                self.stack.x = Cell::real(norm);
                self.show_result();
            }
            _ => self.matrix_determinant(),
        }
    }

    /// MATRIX 2, 3, 4 on the matrix in X, in place.
    fn transform_matrix(&mut self, f: impl Fn(&Matrix) -> Option<Matrix>) {
        let Some(mx) = self.matrix_in(Slot::X) else {
            self.error(error::MATRIX_ARGUMENT);
            return;
        };
        let Some(out) = f(&self.matrix(mx)) else {
            self.error(error::MATRIX_ARGUMENT);
            return;
        };
        let (data, dims) = out.into_stored();
        self.store_matrix_data(mx, data, dims);
        self.show_result();
    }

    /// MATRIX 5 (Yᵀ·X) and 6 (RESULT − Y·X) into the result matrix, which
    /// must be neither operand.
    fn matrix_product(&mut self, residual: bool) {
        let Some(mx) = self.matrix_in(Slot::X) else {
            self.error(error::MATRIX_ARGUMENT);
            return;
        };
        let Some(my) = self.matrix_in(Slot::Y) else {
            self.error(error::MATRIX_ARGUMENT);
            return;
        };
        if mx == self.matrices.result || my == self.matrices.result {
            self.error(error::MATRIX_ARGUMENT);
            return;
        }
        let x = self.matrix(mx);
        let y = self.matrix(my);
        let out = if residual {
            let r = self.matrix(self.matrices.result);
            y.product(&x)
                .and_then(|yx| difference(&Operand::Matrix(r), &Operand::Matrix(yx)))
        } else {
            y.transpose().product(&x)
        };
        let Some(out) = out else {
            self.error(error::MATRIX_ARGUMENT);
            return;
        };
        self.put_result(out, true);
    }

    /// MATRIX 9: the determinant in X; the result matrix gets a copy of X's
    /// matrix.
    fn matrix_determinant(&mut self) {
        let Some(mx) = self.matrix_in(Slot::X) else {
            self.error(error::MATRIX_ARGUMENT);
            return;
        };
        let Some(det) = self.matrix(mx).determinant() else {
            self.error(error::MATRIX_ARGUMENT);
            return;
        };
        self.stack.save_last_x();
        self.stack.x = Cell::real(det);
        let data = self.matrices.values[mx.index()].clone();
        let dims = self.matrix_size(mx);
        self.store_matrix_data(self.matrices.result, data, dims);
        self.show_result();
    }

    /// Stores a result in the result matrix and puts its descriptor in X
    /// (`drop`: a two-operand operation, which drops the stack).
    fn put_result(&mut self, out: Matrix, drop: bool) {
        let (data, dims) = out.into_stored();
        self.store_matrix_data(self.matrices.result, data, dims);
        self.stack.save_last_x();
        if drop {
            self.stack.lower();
        }
        self.stack.x = descriptor(self.matrices.result);
        self.show_result();
    }

    fn operand(&self, slot: Slot) -> Operand {
        match self.matrix_in(slot) {
            Some(m) => Operand::Matrix(self.matrix(m)),
            None => Operand::Scalar(self.stack.get(slot).re),
        }
    }

    pub(crate) fn matrix_add(&mut self) {
        let x = self.operand(Slot::X);
        let y = self.operand(Slot::Y);
        match sum(&y, &x) {
            Some(out) => self.put_result(out, true),
            None => self.error(error::MATRIX_ARGUMENT),
        }
    }

    pub(crate) fn matrix_subtract(&mut self) {
        let x = self.operand(Slot::X);
        let y = self.operand(Slot::Y);
        match difference(&y, &x) {
            Some(out) => self.put_result(out, true),
            None => self.error(error::MATRIX_ARGUMENT),
        }
    }

    /// Y·X; the result matrix can't be a matrix operand.
    pub(crate) fn matrix_multiply(&mut self) {
        let mx = self.matrix_in(Slot::X);
        if mx.is_some() && mx == Some(self.matrices.result) {
            self.error(error::MATRIX_ARGUMENT);
            return;
        }
        let x = self.operand(Slot::X);
        let my = self.matrix_in(Slot::Y);
        if my.is_some() && my == Some(self.matrices.result) {
            self.error(error::MATRIX_ARGUMENT);
            return;
        }
        let y = self.operand(Slot::Y);
        match product(&y, &x) {
            Some(out) => self.put_result(out, true),
            None => self.error(error::MATRIX_ARGUMENT),
        }
    }

    /// Y/X; the result matrix can be X only when Y is a number.
    pub(crate) fn matrix_divide(&mut self) {
        let mx = self.matrix_in(Slot::X);
        let my = self.matrix_in(Slot::Y);
        if mx.is_some() && mx == Some(self.matrices.result) && my.is_some() {
            self.error(error::MATRIX_ARGUMENT);
            return;
        }
        let x = self.operand(Slot::X);
        let y = self.operand(Slot::Y);
        match quotient(&y, &x) {
            Ok(out) => self.put_result(out, true),
            Err(code) => self.error(code),
        }
    }

    /// CHS on a matrix: negates it in place.
    pub(crate) fn negate_matrix(&mut self, m: MatrixName) {
        let (data, dims) = self.matrix(m).negated().into_stored();
        self.store_matrix_data(m, data, dims);
        self.show_result();
    }

    /// 1/x on a matrix: the inverse, into the result matrix.
    pub(crate) fn invert_matrix(&mut self, m: MatrixName) {
        match self.matrix(m).inverse() {
            Ok(out) => self.put_result(out, false),
            Err(code) => self.error(code),
        }
    }

    /// Py,x and Cy,x on a matrix: complex form to partitioned form (`true`)
    /// and back, in place.
    pub(crate) fn convert_complex_matrix(&mut self, m: MatrixName, to_partitioned: bool) {
        let matrix = self.matrix(m);
        let out = if to_partitioned {
            matrix.complex_to_partitioned()
        } else {
            matrix.partitioned_to_complex()
        };
        let Some(out) = out else {
            self.error(error::MATRIX_ARGUMENT);
            return;
        };
        let (data, dims) = out.into_stored();
        self.store_matrix_data(m, data, dims);
        self.show_result();
    }

    /// The display of X when it holds a descriptor: the matrix and its
    /// dimensions.
    pub(crate) fn show_descriptor(&mut self, m: MatrixName) {
        let [rows, cols] = self.matrix_size(m);
        self.show_position(m, rows, cols);
    }

    /// Error 1 unless X (and, with `with_y`, Y) holds a number.
    pub(crate) fn no_matrix_in(&mut self, with_y: bool) -> bool {
        if self.matrix_in(Slot::X).is_some() || (with_y && self.matrix_in(Slot::Y).is_some()) {
            self.error(error::MATRIX_OPERATION);
            return false;
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use crate::host::PortableHost;
    use crate::{Calculator, Model};

    /// Key sequences that touch every matrix operation (and A–E elements).
    const SEQUENCES: &[&[u8]] = &[
        &[45, 11],
        &[44, 11],
        &[42, 4, 11],
        &[42, 6, 11],
        &[42, 5, 11],
        &[44, 40, 11],
        &[45, 10, 11],
        &[44, 43, 11],
        &[45, 43, 11],
        &[45, 24],
        &[44, 24],
        &[42, 4, 24],
        &[45, 16, 11],
        &[15],
        &[16],
        &[42, 40],
        &[43, 40],
        &[45, 16, 12, 40],
        &[45, 16, 12, 30],
        &[45, 16, 12, 20],
        &[45, 16, 12, 10],
        &[42, 16, 2],
        &[42, 16, 3],
        &[42, 16, 4],
        &[42, 16, 5],
        &[42, 16, 6],
        &[42, 16, 7],
        &[42, 16, 8],
        &[42, 16, 9],
        &[44, 16, 13],
        &[42, 26, 14],
        &[45, 23, 11],
    ];

    #[test]
    fn crafted_matrix_files_never_crash() {
        for dims in ["1e300", "-3", "2.5", "64", "0", "1e21"] {
            for pointer in ["1e300", "2", "-1", "3.7"] {
                let text = format!(
                    r#"{{"format": "{format}", "model": "15c",
                       "stack": {{"x": "matrix A", "y": "matrix B"}}, "index": "matrix A",
                       "result_matrix": "C", "registers": [{pointer}, {pointer}],
                       "matrices": {{
                         "A": {{"rows": {dims}, "cols": {dims}, "values": [1, 2, 3]}},
                         "B": {{"rows": {dims}, "cols": 2, "values": [4]}},
                         "C": {{"rows": 2, "cols": {dims}}}}}}}"#,
                    format = crate::MEMORY_FORMAT
                );
                let mut c = Calculator::new(Model::Hp15c, Box::new(PortableHost));
                c.advance(100.0, 1000);
                c.load_memory(&text).unwrap();
                c.redraw();
                for seq in SEQUENCES {
                    for &k in *seq {
                        c.press(k);
                        c.advance(60.0, 1000);
                    }
                    c.press(35);
                    c.advance(60.0, 1000);
                    for (i, m) in c.machine.matrices.values.iter().enumerate() {
                        assert!(m.len() <= 4096, "matrix {i} has {} elements", m.len());
                    }
                }
            }
        }
    }
}
