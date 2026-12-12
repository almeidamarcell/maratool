//! The stack, the storage registers with the index register and flags, and
//! the 12C's financial registers.

/// What a register holds: a real part, an imaginary part (15C complex
/// mode), and whether the real part is a matrix descriptor (15C).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub(crate) struct Cell {
    pub(crate) re: f64,
    pub(crate) im: f64,
    pub(crate) matrix: bool,
}

impl Cell {
    pub(crate) fn real(re: f64) -> Self {
        Cell {
            re,
            im: 0.0,
            matrix: false,
        }
    }
}

/// A stack register.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Slot {
    X,
    Y,
    Z,
    T,
    LastX,
}

impl Slot {
    pub(crate) const ALL: [Slot; 5] = [Slot::X, Slot::Y, Slot::Z, Slot::T, Slot::LastX];
}

/// X, Y, Z, T and LAST X, with the state of stack lift.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Stack {
    pub(crate) x: Cell,
    pub(crate) y: Cell,
    pub(crate) z: Cell,
    pub(crate) t: Cell,
    pub(crate) last_x: Cell,
    /// The next number keyed in or recalled lifts the stack. ENTER, CLx and
    /// Σ+ turn this off, so the next number replaces X.
    pub(crate) lift_enabled: bool,
    /// The next number keyed in or recalled keeps X's imaginary part (right
    /// after CLx or backspace).
    pub(crate) keep_imaginary: bool,
}

impl Default for Stack {
    fn default() -> Self {
        Stack {
            x: Cell::default(),
            y: Cell::default(),
            z: Cell::default(),
            t: Cell::default(),
            last_x: Cell::default(),
            lift_enabled: true,
            keep_imaginary: false,
        }
    }
}

impl Stack {
    pub(crate) fn get(&self, slot: Slot) -> Cell {
        match slot {
            Slot::X => self.x,
            Slot::Y => self.y,
            Slot::Z => self.z,
            Slot::T => self.t,
            Slot::LastX => self.last_x,
        }
    }

    pub(crate) fn get_mut(&mut self, slot: Slot) -> &mut Cell {
        match slot {
            Slot::X => &mut self.x,
            Slot::Y => &mut self.y,
            Slot::Z => &mut self.z,
            Slot::T => &mut self.t,
            Slot::LastX => &mut self.last_x,
        }
    }

    /// Lifts the stack (Z to T, Y to Z, X to Y; X stays) and turns stack
    /// lift off, so the next number replaces X.
    pub(crate) fn lift(&mut self) {
        self.t = self.z;
        self.z = self.y;
        self.y = self.x;
        self.lift_enabled = false;
    }

    /// Lifts the stack if stack lift is on.
    pub(crate) fn lift_if_enabled(&mut self) {
        if self.lift_enabled {
            self.lift();
        }
    }

    /// Drops the stack: Y to X, Z to Y, T to Z (T keeps its value).
    pub(crate) fn lower(&mut self) {
        self.x = self.y;
        self.y = self.z;
        self.z = self.t;
    }

    pub(crate) fn save_last_x(&mut self) {
        self.last_x = self.x;
    }

    /// Zeroes X, Y, Z, T and LAST X.
    pub(crate) fn clear(&mut self) {
        for slot in Slot::ALL {
            *self.get_mut(slot) = Cell::default();
        }
    }
}

/// Storage registers, the index register and the flags.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Registers {
    /// Storage registers by number (.0 to .9 are 10 to 19). Statistics and
    /// the 12C's cash flows live in them too.
    pub(crate) values: Vec<f64>,
    /// Per storage register: it holds a matrix descriptor (15C).
    pub(crate) matrix: Vec<bool>,
    /// The 15C index register I.
    pub(crate) index: Cell,
    pub(crate) flags: Vec<bool>,
}

impl Registers {
    /// A storage register (NaN past the last one).
    pub(crate) fn cell(&self, n: usize) -> Cell {
        Cell {
            re: self.values.get(n).copied().unwrap_or(f64::NAN),
            im: 0.0,
            matrix: self.matrix.get(n).copied().unwrap_or(false),
        }
    }

    pub(crate) fn get(&self, n: usize) -> f64 {
        self.values.get(n).copied().unwrap_or(f64::NAN)
    }

    /// Stores a number (never a descriptor), growing the registers when
    /// `n` is past the last one.
    pub(crate) fn set(&mut self, n: usize, v: f64) {
        set_at(&mut self.values, n, v, f64::NAN);
        set_at(&mut self.matrix, n, false, false);
    }

    pub(crate) fn flag(&self, n: usize) -> bool {
        self.flags.get(n).copied().unwrap_or(false)
    }

    pub(crate) fn set_flag(&mut self, n: usize, on: bool) {
        set_at(&mut self.flags, n, on, false);
    }
}

/// The 12C's financial registers n, i, PV, PMT, FV and the cash flow
/// counts Nj.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Financial {
    pub(crate) tvm: Vec<f64>,
    pub(crate) counts: Vec<f64>,
}

impl Financial {
    pub(crate) fn get(&self, k: usize) -> f64 {
        self.tvm.get(k).copied().unwrap_or(f64::NAN)
    }

    pub(crate) fn set(&mut self, k: usize, v: f64) {
        set_at(&mut self.tvm, k, v, f64::NAN);
    }

    pub(crate) fn set_count(&mut self, n: usize, v: f64) {
        set_at(&mut self.counts, n, v, f64::NAN);
    }
}

/// Stores into a register array, growing it with `fill` when `n` is past
/// the end.
pub(crate) fn set_at<T: Copy>(v: &mut Vec<T>, n: usize, x: T, fill: T) {
    if n >= v.len() {
        v.resize(n + 1, fill);
    }
    v[n] = x;
}
