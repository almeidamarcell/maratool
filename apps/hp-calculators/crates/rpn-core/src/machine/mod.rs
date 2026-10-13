//! The calculator machine, shared by both models. Where the models differ
//! the code checks `self.model` or reads `self.spec`; each model's keyboard
//! is a table in `keys`, and the model-only operations live in `hp12c` and
//! `hp15c`.
//!
//! The machine owns its state in parts: the stack, the registers, the
//! number being keyed in, the display settings and modes, program memory
//! and the state of a run, the pending prefix, the keyboard gate and the
//! LCD. Time is virtual: every delayed action is an [`Event`] in a timer
//! queue.

mod arithmetic;
mod commands;
mod conditions;
mod display;
mod entry;
mod gate;
mod hp12c;
mod hp15c;
mod keys;
mod memory_file;
mod numeric;
mod observe;
mod program;
mod registers;
mod runs;
mod settings;
mod spec;
mod stack;
mod stats;
mod status;

use crate::host::Host;
use crate::sched::{Pump, TimerId, TimerQueue};
use crate::{KeyCode, LoadError, Model, ProgramMode};
use display::Lcd;
use entry::Entry;
use gate::KeyGate;
use hp15c::integrate::Integration;
use hp15c::matrix::Matrices;
use hp15c::solve::RootSearch;
use keys::{FinReg, Prefix};
use program::ProgramMemory;
use runs::{Continuation, RunEnd};
use settings::{DisplaySettings, Modes};
use spec::Spec;
use stack::{Financial, Registers, Stack};
use status::Hold;

/// Delayed actions.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Event {
    /// The 25 ms result flicker ends.
    FlickerEnd,
    /// The overflow blink toggles (repeating).
    BlinkToggle,
    /// The key that waited while the keyboard was locked.
    WaitingKey(KeyCode),
    /// A hold ended; a running program waiting for it goes on.
    HoldEnded {
        resume_program: bool,
    },
    PauseEnd,
    /// The next program step is due.
    ProgramStep,
    /// The "running" pause ended: solve a financial register.
    SolveFinancial(FinReg),
    /// The "running" pause ended: solve IRR (from the guess in X).
    SolveIrr(bool),
    /// 15C: the next step of SOLVE or ∫.
    RootStep(RunEnd),
    IntegralStep(RunEnd),
    /// 15C: a program run started by SOLVE or ∫ ended.
    Continue(Continuation, RunEnd),
    /// 15C: the imaginary part shown in a running program goes away.
    ImaginaryShown,
    /// The program editor's single step runs (unless a key got there
    /// first).
    EditorStep,
}

/// What the keys pressed so far are waiting for.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Pending {
    pub(crate) prefix: Prefix,
    /// Digits of a line number typed after GTO.
    pub(crate) line_digits: String,
    /// 12C: the next financial key solves for its register instead of
    /// storing X.
    pub(crate) solve_armed: bool,
}

/// What program execution is doing.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct RunState {
    pub(crate) mode: ProgramMode,
    /// The pending program step.
    pub(crate) step_timer: Option<TimerId>,
    /// The next step waits for a hold of the display to end.
    pub(crate) waiting_for_hold: bool,
    /// What happens when the runs started by SOLVE and ∫ end, newest last.
    pub(crate) continuations: Vec<Continuation>,
    /// Nesting of SOLVE and ∫ runs; above 0 steps run without delay.
    pub(crate) fast_depth: u32,
}

pub(crate) struct Machine {
    model: Model,
    spec: &'static Spec,
    host: Box<dyn Host>,
    timers: TimerQueue<Event>,
    /// Off while the machine is built: display updates then skip holds and
    /// never flicker.
    ready: bool,
    lcd: Lcd,
    gate: KeyGate,
    pending: Pending,
    stack: Stack,
    entry: Entry,
    regs: Registers,
    fin: Financial,
    matrices: Matrices,
    format: DisplaySettings,
    modes: Modes,
    hold: Hold,
    program: ProgramMemory,
    run: RunState,
    solver: Option<RootSearch>,
    integrator: Option<Integration>,
    random_seed: f64,
}

impl Machine {
    /// Powers on: clears memory, shows X and opens the keyboard (the first
    /// result flicker still runs).
    pub(crate) fn new(model: Model, host: Box<dyn Host>) -> Self {
        let spec = spec::spec(model);
        let mut machine = Machine {
            model,
            spec,
            host,
            timers: TimerQueue::new(),
            ready: false,
            lcd: Lcd::new(),
            gate: KeyGate::default(),
            pending: Pending {
                prefix: Prefix::None,
                line_digits: String::new(),
                solve_armed: false,
            },
            stack: Stack::default(),
            entry: Entry::default(),
            regs: Registers {
                flags: vec![false; spec.flags],
                ..Registers::default()
            },
            fin: Financial::default(),
            matrices: Matrices::default(),
            format: DisplaySettings::default(),
            modes: Modes::default(),
            hold: Hold::None,
            program: ProgramMemory::new(),
            run: RunState {
                mode: ProgramMode::Run,
                step_timer: None,
                waiting_for_hold: false,
                continuations: Vec::new(),
                fast_depth: 0,
            },
            solver: None,
            integrator: None,
            random_seed: 0.0,
        };
        // The display starts blank, before the machine exists.
        machine.set_content(display::Content::text(""), false);
        machine.ready = true;
        machine.clear_program_memory();
        machine.clear_registers();
        machine.stack.clear();
        machine.show_flags();
        machine.redraw_all();
        machine.unlock_keys();
        machine
    }

    pub(crate) fn model(&self) -> Model {
        self.model
    }

    pub(crate) fn program_mode(&self) -> ProgramMode {
        self.run.mode
    }

    pub(crate) fn line(&self) -> i32 {
        self.program.line
    }

    /// Runs every event due within the next `ms`, each at its own due time,
    /// then lands on the end of the interval (also when the budget runs out).
    pub(crate) fn advance(&mut self, ms: f64, budget: u32) -> Pump {
        let target = if ms > 0.0 {
            self.timers.now() + ms
        } else {
            self.timers.now()
        };
        for _ in 0..budget {
            match self.timers.pop_due_by(target) {
                Some((_, event)) => self.fire(event),
                None => {
                    self.timers.set_now(target);
                    return self.pump_state();
                }
            }
        }
        self.timers.set_now(target);
        match self.timers.next_due() {
            Some(due) if due <= self.timers.now() => Pump::Yielded,
            _ => self.pump_state(),
        }
    }

    fn pump_state(&self) -> Pump {
        match self.timers.next_due() {
            Some(due) => Pump::NextAt(due),
            None => Pump::Idle,
        }
    }

    fn fire(&mut self, event: Event) {
        match event {
            Event::FlickerEnd => self.flicker_end(),
            Event::BlinkToggle => self.blink_toggle(),
            Event::WaitingKey(key) => self.take_key(key),
            Event::HoldEnded { resume_program } => {
                if resume_program {
                    self.schedule_step();
                }
            }
            Event::PauseEnd => self.pause_end(),
            Event::ProgramStep => self.step_due(),
            Event::SolveFinancial(k) => self.solve_financial(k),
            Event::SolveIrr(from_guess) => self.solve_irr(from_guess),
            Event::RootStep(end) => self.solve_step(end),
            Event::IntegralStep(end) => self.integrate_step(end),
            Event::Continue(c, end) => self.continue_with(c, end),
            Event::ImaginaryShown => self.imaginary_shown(),
            Event::EditorStep => self.editor_step_finish(),
        }
    }

    pub(crate) fn after(&mut self, ms: f64, event: Event) -> TimerId {
        self.timers.schedule(ms, event)
    }

    /// Runs `event` on a later timer tick, never within the current one.
    pub(crate) fn next_tick(&mut self, event: Event) -> TimerId {
        self.after(0.0, event)
    }

    pub(crate) fn every(&mut self, ms: f64, event: Event) -> TimerId {
        self.timers.schedule_every(ms, event)
    }

    pub(crate) fn save_memory(&self) -> String {
        memory_file::save(self)
    }

    pub(crate) fn load_memory(&mut self, text: &str) -> Result<(), LoadError> {
        memory_file::load(self, text)
    }

    /// Redraws the display and annunciators (after loading memory).
    pub(crate) fn redraw(&mut self) {
        self.redraw_all();
    }
}

pub(crate) use memory_file::FORMAT as MEMORY_FORMAT;
pub(crate) use program::editor::tables as editor_tables;
