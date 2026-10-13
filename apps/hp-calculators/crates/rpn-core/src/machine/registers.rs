//! Storage register operations: STO and RCL, STO and RCL arithmetic, the
//! index register I and access through it ((i), which on the 15C may also
//! address a matrix element), and x⇄ with a register.

use super::Machine;
use super::hp15c::matrix::MatrixName;
use super::keys::Arith;
use super::numeric::{cancel_tiny, not_finite, saturate};
use super::spec::error;
use super::stack::{Cell, Slot};
use crate::Model;

/// Where STO and RCL arithmetic apply.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Target {
    Register(usize),
    /// The index register I itself.
    Index,
}

impl Machine {
    /// Zeroes the storage registers (and resets the 12C's flow counts to 1).
    pub(crate) fn clear_storage(&mut self) {
        for n in 0..self.spec.registers {
            self.regs.set(n, 0.0);
            self.fin.set_count(n, 1.0);
        }
    }

    pub(crate) fn store(&mut self, n: usize) {
        if !self.reject_matrix_in_x() {
            return;
        }
        self.regs.set(n, self.stack.x.re);
        self.show_result();
    }

    pub(crate) fn recall(&mut self, n: usize) {
        self.stack.lift_if_enabled();
        self.recall_to(n, Slot::X);
        self.show_result();
    }

    /// Copies a storage register into a stack register. The imaginary part
    /// is cleared, unless the last key was CLx or backspace.
    pub(crate) fn recall_to(&mut self, n: usize, slot: Slot) {
        let cell = self.regs.cell(n);
        let keep_imaginary = self.stack.keep_imaginary;
        let target = self.stack.get_mut(slot);
        target.re = cell.re;
        if !keep_imaginary {
            target.im = 0.0;
        }
        target.matrix = cell.matrix;
    }

    /// `a op b` on the real parts; + and − cancel tiny differences.
    fn arith_value(&self, a: Cell, b: Cell, op: Arith) -> f64 {
        let host = self.host.as_ref();
        match op {
            Arith::Add => cancel_tiny(host, a.re + b.re, a.re, b.re),
            Arith::Sub => cancel_tiny(host, a.re - b.re, a.re, b.re),
            Arith::Mul => cancel_tiny(host, a.re * b.re, 0.0, 0.0),
            Arith::Div => cancel_tiny(host, a.re / b.re, 0.0, 0.0),
        }
    }

    /// The new value of a register after STO + − × ÷ (`None` after an
    /// error).
    pub(crate) fn store_arith_value(&mut self, reg: Cell, op: Arith) -> Option<f64> {
        if !self.reject_matrix_in_x() {
            return None;
        }
        let r = self.arith_value(reg, self.stack.x, op);
        if op == Arith::Div && not_finite(r) {
            self.error(error::MATH);
            return None;
        }
        Some(saturate(r))
    }

    fn target_cell(&self, target: Target) -> Cell {
        match target {
            Target::Register(n) => self.regs.cell(n),
            Target::Index => Cell::real(self.regs.index.re),
        }
    }

    /// STO + − × ÷ into a register or I.
    pub(crate) fn store_arith(&mut self, target: Target, op: Arith) {
        let reg = self.target_cell(target);
        let Some(r) = self.store_arith_value(reg, op) else {
            return;
        };
        match target {
            Target::Register(n) => self.regs.set(n, r),
            Target::Index => self.regs.index.re = r,
        }
        self.show_result();
    }

    /// RCL + − × ÷: X op the register, without lifting the stack.
    pub(crate) fn recall_arith_value(&mut self, reg: Cell, op: Arith) {
        if !self.reject_matrix_in_x() {
            return;
        }
        let r = self.arith_value(self.stack.x, reg, op);
        if op == Arith::Div && not_finite(r) {
            self.error(error::MATH);
            return;
        }
        self.stack.x = Cell::real(saturate(r));
        self.show_result();
    }

    pub(crate) fn recall_arith(&mut self, target: Target, op: Arith) {
        let reg = self.target_cell(target);
        self.recall_arith_value(reg, op);
    }

    /// STO + − × ÷ (i).
    pub(crate) fn store_arith_indirect(&mut self, op: Arith) {
        if let Some(m) = self.matrix_in_index() {
            self.store_arith_element(op, m);
            return;
        }
        if let Some(n) = self.indexed_register() {
            self.store_arith(Target::Register(n), op);
        }
    }

    /// RCL + − × ÷ (i).
    pub(crate) fn recall_arith_indirect(&mut self, op: Arith) {
        if let Some(m) = self.matrix_in_index() {
            self.recall_arith_element(op, m);
            return;
        }
        if let Some(n) = self.indexed_register() {
            self.recall_arith(Target::Register(n), op);
        }
    }

    /// STO + − × ÷ I and RCL + − × ÷ I (Error 1 when I holds a descriptor).
    pub(crate) fn arith_with_index(&mut self, op: Arith, store: bool) {
        if self.matrix_in_index().is_some() {
            self.error(error::MATRIX_OPERATION);
            return;
        }
        if store {
            self.store_arith(Target::Index, op);
        } else {
            self.recall_arith(Target::Index, op);
        }
    }

    /// STO (i): the register, or matrix element, I addresses. `advance`:
    /// the form that moves to the next element.
    pub(crate) fn store_indirect(&mut self, advance: bool) {
        if let Some(m) = self.matrix_in_index() {
            self.store_element(m, advance);
            return;
        }
        let Some(n) = self.indexed_register() else {
            return;
        };
        self.regs.set(n, self.stack.x.re);
        self.show_result();
    }

    /// RCL (i).
    pub(crate) fn recall_indirect(&mut self, advance: bool) {
        if let Some(m) = self.matrix_in_index() {
            self.recall_element(m, advance);
            return;
        }
        let Some(n) = self.indexed_register() else {
            return;
        };
        self.stack.lift_if_enabled();
        self.recall_to(n, Slot::X);
        self.show_result();
    }

    /// Swaps X's real part with a register (X takes the register's matrix
    /// mark, which is always clear).
    fn swap_with_register(&mut self, n: usize) {
        let reg = self.regs.cell(n);
        self.regs.set(n, self.stack.x.re);
        self.stack.x.re = reg.re;
        self.stack.x.matrix = reg.matrix;
    }

    /// f x⇄ n.
    pub(crate) fn exchange(&mut self, n: usize) {
        self.swap_with_register(n);
        self.show_result();
    }

    /// f x⇄ (i).
    pub(crate) fn exchange_indirect(&mut self) {
        if let Some(m) = self.matrix_in_index() {
            self.exchange_element(m);
            return;
        }
        let Some(n) = self.indexed_register() else {
            return;
        };
        self.swap_with_register(n);
        self.show_result();
    }

    /// f x⇄ I.
    pub(crate) fn exchange_index(&mut self) {
        let x = self.stack.x;
        let index = self.regs.index;
        self.stack.x = Cell {
            re: index.re,
            im: 0.0,
            matrix: index.matrix,
        };
        self.regs.index = Cell {
            re: x.re,
            im: 0.0,
            matrix: x.matrix,
        };
        self.show_result();
    }

    /// STO I.
    pub(crate) fn store_index(&mut self) {
        let x = self.stack.x;
        self.regs.index = Cell {
            re: x.re,
            im: 0.0,
            matrix: x.matrix,
        };
        self.show_result();
    }

    /// RCL I.
    pub(crate) fn recall_index(&mut self) {
        self.stack.lift_if_enabled();
        let index = self.regs.index;
        self.stack.x = Cell {
            re: index.re,
            im: 0.0,
            matrix: index.matrix,
        };
        self.show_result();
    }

    /// The register I addresses, or Error 3 when there is none. (I loses a
    /// matrix mark here.)
    pub(crate) fn indexed_register(&mut self) -> Option<usize> {
        self.regs.index.matrix = false;
        let n = self.floor10(self.regs.index.re.abs());
        if n >= self.spec.registers as f64 || n.is_nan() {
            self.error(error::INDEX_RANGE);
            return None;
        }
        Some(if n > 0.0 { n as usize } else { 0 })
    }

    /// The matrix whose descriptor a stack register holds (15C).
    pub(crate) fn matrix_in(&self, slot: Slot) -> Option<MatrixName> {
        descriptor_of(self.model, self.stack.get(slot))
    }

    /// The matrix whose descriptor I holds (15C).
    pub(crate) fn matrix_in_index(&self) -> Option<MatrixName> {
        descriptor_of(self.model, self.regs.index)
    }
}

/// The matrix whose descriptor a register holds.
pub(crate) fn descriptor_of(model: Model, cell: Cell) -> Option<MatrixName> {
    if model != Model::Hp15c || !cell.matrix {
        return None;
    }
    MatrixName::from_descriptor(cell.re)
}
