//! Program runs started by SOLVE and ∫ (15C), and how each one ends.
//!
//! SOLVE and ∫ evaluate their function by running it as a program. Before
//! each run they push a continuation; when the run ends, the newest
//! continuation is called on the next timer tick with how the run ended.

use super::{Event, Machine};
use crate::{Model, ProgramMode};

/// How a program run ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RunEnd {
    /// It ran to its end (or the end is not known yet).
    Normal,
    /// A key stopped it.
    Interrupted,
    /// An error stopped it.
    Failed,
}

impl RunEnd {
    pub(crate) fn stopped_early(self) -> bool {
        matches!(self, RunEnd::Interrupted | RunEnd::Failed)
    }
}

/// What to do when a program run ends.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Continuation {
    /// Nothing.
    Nothing,
    /// Resume the program that called SOLVE or ∫ after the line it was on.
    Resume(i32),
    /// The function SOLVE evaluates returned.
    Solve,
    /// The function ∫ evaluates returned.
    Integrate,
}

impl Machine {
    pub(crate) fn push_continuation(&mut self, c: Continuation) {
        self.run.continuations.push(c);
    }

    /// Calls the newest continuation with `end`, on the next timer tick.
    pub(crate) fn pop_continuation(&mut self, end: RunEnd) {
        if let Some(c) = self.run.continuations.pop() {
            self.next_tick(Event::Continue(c, end));
        }
    }

    /// Before SOLVE or ∫ starts: when a program is running, remember where
    /// to resume it. (A resume sits on top of a `Nothing`, which the resume
    /// takes off when it runs.)
    pub(crate) fn remember_caller(&mut self) {
        let mut c = Continuation::Nothing;
        if self.run.mode.is_active() {
            self.push_continuation(Continuation::Nothing);
            c = Continuation::Resume(self.program.line);
        }
        self.push_continuation(c);
    }

    pub(crate) fn continue_with(&mut self, c: Continuation, end: RunEnd) {
        match c {
            Continuation::Nothing => {}
            Continuation::Resume(line) => self.resume_caller(end, line),
            Continuation::Solve => self.solve_step(end),
            Continuation::Integrate => self.integrate_step(end),
        }
    }

    /// Resumes the calling program, or passes a stop on to the next
    /// continuation.
    fn resume_caller(&mut self, end: RunEnd, line: i32) {
        self.pop_continuation(RunEnd::Normal);
        if end.stopped_early() {
            self.pop_continuation(end);
            return;
        }
        self.program.line = line.saturating_add(1);
        self.start_running();
    }

    /// A program run ended (15C): the newest continuation learns how.
    pub(crate) fn run_ended(&mut self, end: RunEnd) {
        if self.model == Model::Hp15c {
            self.pop_continuation(end);
        }
    }

    /// SOLVE and ∫ run their function's steps without delay.
    pub(crate) fn begin_fast(&mut self) {
        self.run.fast_depth = self.run.fast_depth.saturating_add(1);
    }

    pub(crate) fn end_fast(&mut self) {
        self.run.fast_depth = self.run.fast_depth.saturating_sub(1);
    }

    /// A program run is underway or SOLVE/∫ waits for one.
    pub(crate) fn program_busy(&self) -> bool {
        self.run.mode == ProgramMode::Running || !self.run.continuations.is_empty()
    }
}
