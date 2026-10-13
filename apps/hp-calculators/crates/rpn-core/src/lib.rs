//! HP-12C and HP-15C calculator engine.
//!
//! A [`Calculator`] takes key presses and virtual time, and reports what it
//! shows ([`display::Display`]), what the panels next to it show
//! ([`PanelState`]) and everything else a user can observe
//! ([`snapshot::Snapshot`]). The engine does no I/O and has no clock: math
//! and calendar operations come from a [`host::Host`], and the host moves
//! time forward with [`Calculator::advance`].

pub mod display;
pub mod host;
pub mod js;
pub mod sched;
pub mod snapshot;

mod machine;

/// The format id of the memory files this version writes and reads.
pub const MEMORY_FORMAT: &str = machine::MEMORY_FORMAT;

use display::Display;
use host::Host;
use sched::Pump;
use snapshot::Snapshot;

/// Which calculator.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Model {
    Hp12c,
    Hp15c,
}

/// A key: its row and column on the keyboard (36 is ENTER, row 3 column 6),
/// the digits 0 to 9 for the digit keys, and 98 for the backspace key the
/// 12C page adds.
pub type KeyCode = u8;

/// Why a memory file could not be loaded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LoadError {
    /// Not a JSON object.
    NotJson,
    /// JSON, but not a memory file in a format this version reads.
    WrongFormat,
    /// A memory file of another model ("12c" or "15c"; `found` is whatever
    /// the file names).
    WrongModel {
        expected: &'static str,
        found: String,
    },
}

/// The 15C's angle mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AngleMode {
    Degrees,
    Radians,
    Grads,
}

/// How results are shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Notation {
    Fix,
    Sci,
    Eng,
}

/// What program memory is doing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProgramMode {
    /// Run mode, nothing running.
    Run,
    /// Keying in a program.
    Program,
    /// A program is running.
    Running,
    /// A single step is running.
    Step,
    /// SST shows the step to run; the next key runs it.
    StepPending,
}

/// What the page shows next to the calculator: the stack, the 12C's
/// financial registers and the modes.
#[derive(Debug, Clone, PartialEq)]
pub struct PanelState {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub t: f64,
    /// n, i, PV, PMT, FV (12C only).
    pub financial: Option<[f64; 5]>,
    /// 12C: payments at the beginning of each period.
    pub begin: bool,
    /// 12C: dates are D.MMYYYY (otherwise M.DDYYYY).
    pub day_first: bool,
    /// Digits of FIX, SCI or ENG (10 after the 12C's f .).
    pub digits: u8,
    pub notation: Notation,
    /// The angle mode (15C only).
    pub angle: Option<AngleMode>,
    /// 15C USER mode.
    pub user: bool,
    /// 15C complex mode.
    pub complex: bool,
    pub program_mode: ProgramMode,
    /// The program line pointer.
    pub line: i32,
    /// A number is being keyed into X.
    pub entering: bool,
}

/// A command from the program editor window.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EditorCommand {
    /// R/S in run mode; stops a running program.
    RunStop,
    /// Runs the step at the line pointer.
    Step,
    /// Stores a step (written as in the step table, such as `"44.01"`) at a
    /// line.
    Store { line: i32, step: String },
    /// Moves the line pointer.
    SetLine(i32),
    /// Inserts a 0 step at a line.
    Insert(i32),
    /// Deletes the step at a line.
    Delete(i32),
}

/// Program memory as the editor lists it. Index 0 is the top of memory and
/// has no step.
#[derive(Debug, Clone, PartialEq)]
pub struct ProgramListing {
    /// Each line's step, written as two-digit key codes joined by dots.
    pub steps: Vec<String>,
    /// The mnemonic of each step (`???` for a step not in the table).
    pub mnemonics: Vec<String>,
    /// The line pointer.
    pub line: i32,
    /// Lines in use plus one (15C); 1 on the 12C, whose lines are fixed.
    pub len: i32,
    pub mode: ProgramMode,
}

/// The steps a program can hold, for the editor's checks and hints.
#[derive(Debug, Clone, PartialEq)]
pub struct StepTable {
    /// Step and mnemonic, in listing order.
    pub entries: Vec<(String, String)>,
    /// Lookup key (upper case), step and mnemonic, in listing order.
    pub by_mnemonic: Vec<(String, String, String)>,
    /// Program memory lines, line 0 included.
    pub lines: usize,
    /// Digits of one key code in a step.
    pub key_digits: usize,
    /// Digits of a line number.
    pub line_digits: usize,
    /// Most key codes in one step.
    pub max_keys: usize,
}

/// Registers and modes as the editor shows them, unformatted.
#[derive(Debug, Clone, PartialEq)]
pub struct RegisterView {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub t: f64,
    pub last_x: f64,
    /// Storage registers.
    pub storage: Vec<f64>,
    /// 12C cash flow counts Nj (empty on the 15C).
    pub flow_counts: Vec<f64>,
    /// 12C n, i, PV, PMT, FV (empty on the 15C).
    pub financial: Vec<f64>,
    /// The index register I.
    pub index: f64,
    pub flags: Vec<bool>,
    /// Mode letters: B begin, D D.MY, C compound, r RAD, g GRAD.
    pub modes: String,
}

/// A running calculator.
pub struct Calculator {
    machine: machine::Machine,
}

impl Calculator {
    /// Powers on a calculator with cleared memory.
    pub fn new(model: Model, host: Box<dyn Host>) -> Self {
        Self {
            machine: machine::Machine::new(model, host),
        }
    }

    pub fn model(&self) -> Model {
        self.machine.model()
    }

    /// Presses a key at the current virtual time.
    pub fn press(&mut self, key: KeyCode) {
        self.machine.press(key);
    }

    /// Advances virtual time by `ms`, running at most `budget` due events.
    pub fn advance(&mut self, ms: f64, budget: u32) -> Pump {
        self.machine.advance(ms, budget)
    }

    /// What the LCD shows right now.
    pub fn display(&self) -> Display {
        self.machine.display()
    }

    /// Stack, financial registers and modes for the panels.
    pub fn panel(&self) -> PanelState {
        self.machine.panel()
    }

    /// Everything a user can observe, for tests and debugging.
    pub fn snapshot(&self) -> Snapshot {
        self.machine.snapshot()
    }

    /// The memory as a memory file (see [`MEMORY_FORMAT`]).
    pub fn save_memory(&self) -> String {
        self.machine.save_memory()
    }

    /// Loads a memory file. On error the calculator is unchanged. The
    /// display is not redrawn; call [`Calculator::redraw`] afterwards.
    pub fn load_memory(&mut self, text: &str) -> Result<(), LoadError> {
        self.machine.load_memory(text)
    }

    /// Redraws the display and annunciators from the current state.
    pub fn redraw(&mut self) {
        self.machine.redraw();
    }

    /// What program memory is doing.
    pub fn program_mode(&self) -> ProgramMode {
        self.machine.program_mode()
    }

    /// The program line pointer.
    pub fn line(&self) -> i32 {
        self.machine.line()
    }

    /// Runs a program editor command; false when it was refused (edits need
    /// run mode with nothing running, and a line inside the program).
    pub fn editor(&mut self, cmd: &EditorCommand) -> bool {
        self.machine.editor(cmd)
    }

    /// Program memory with mnemonics, the line pointer, length and mode.
    pub fn program_listing(&self) -> ProgramListing {
        self.machine.program_listing()
    }

    /// Registers and modes for the editor.
    pub fn register_view(&self) -> RegisterView {
        self.machine.register_view()
    }

    /// The model's storable steps and their mnemonics.
    pub fn step_table(&self) -> &'static StepTable {
        &machine::editor_tables(self.model()).table
    }

    /// The step of a mnemonic (any case, extra spaces ignored).
    pub fn step_of(&self, mnemonic: &str) -> Option<&'static str> {
        machine::editor_tables(self.model()).step_of(mnemonic)
    }
}
