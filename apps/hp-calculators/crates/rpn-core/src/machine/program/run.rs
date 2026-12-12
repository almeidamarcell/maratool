//! Running programs: one step per timer event (none between steps in fast
//! mode and inside SOLVE and ∫), the run and single-step keys, labels,
//! jumps and subroutines. A hold of the display (PSE, an error, a value
//! shown until a key) holds the next step until it ends.

use super::super::display::zeropad;
use super::super::keys::{INDEX_LABEL, LabelNo, Prefix};
use super::super::runs::RunEnd;
use super::super::spec::error;
use super::super::status::Hold;
use super::super::{Event, Machine};
use super::{Step, token_key};
use crate::js::number::{parse_int10, to_fixed};
use crate::{KeyCode, Model, ProgramMode};

/// Subroutines the 15C nests at most.
const RETURNS_MAX: usize = 8;

/// What a step does when a program runs it.
#[derive(Debug, Clone, PartialEq)]
enum Instruction {
    /// 15C: the empty step (or no step at all): the program ends.
    End,
    RunStop,
    /// 12C GTO nn (NaN when the line isn't a number).
    GotoLine(f64),
    /// 15C GTO and GSB a label: 0 to 9, .0 to .9 as 10 to 19, A to E as
    /// 20 to 24, I as 25; other numbers only come from memory files.
    Goto(f64),
    Gosub(f64),
    Return,
    /// Anything else: its keys are pressed in turn.
    Keys(Vec<f64>),
}

/// A label key of a stored step as a label number: the 15C stores A to E as
/// the key codes 11 to 15.
fn label_of_key(key: f64) -> f64 {
    if (11.0..=15.0).contains(&key) {
        key - 11.0 + 20.0
    } else {
        key
    }
}

impl Instruction {
    fn decode(model: Model, step: &Step) -> Instruction {
        let empty = step == &Step::Keys(vec![50]) || step == &Step::Text(String::new());
        if model == Model::Hp15c && empty {
            return Instruction::End;
        }
        let tokens = step.tokens();
        let at = |i: usize| tokens.get(i).copied().unwrap_or(f64::NAN);
        let is = |keys: &[KeyCode], len: usize| {
            tokens.len() == len && keys.iter().zip(&tokens).all(|(k, t)| f64::from(*k) == *t)
        };
        let path = |p: Prefix| p.keys(model);
        match model {
            Model::Hp12c => {
                if is(&[31], 1) {
                    return Instruction::RunStop;
                }
                if is(path(Prefix::GotoLine).as_slice(), 3) {
                    return Instruction::GotoLine(at(2));
                }
            }
            Model::Hp15c => {
                if is(path(Prefix::Goto).as_slice(), 2) {
                    return Instruction::Goto(label_of_key(at(1)));
                }
                if is(&[31], 1) {
                    return Instruction::RunStop;
                }
                if is(path(Prefix::Gosub).as_slice(), 2) {
                    return Instruction::Gosub(label_of_key(at(1)));
                }
                if is(path(Prefix::GotoDot).as_slice(), 3) {
                    return Instruction::Goto(at(2) + 10.0);
                }
                if is(path(Prefix::GosubDot).as_slice(), 3) {
                    return Instruction::Gosub(at(2) + 10.0);
                }
                if is(&[43, 32], 2) {
                    return Instruction::Return;
                }
            }
        }
        Instruction::Keys(tokens)
    }
}

impl Machine {
    /// P/R from run mode.
    pub(crate) fn enter_program_mode(&mut self) {
        if self.run.mode == ProgramMode::Run {
            self.run.mode = ProgramMode::Program;
            self.show_program_status();
            self.show_current_step();
        }
    }

    /// R/S from the keyboard: runs the program from the current line.
    pub(crate) fn run_stop(&mut self) {
        if self.run.mode == ProgramMode::Run {
            self.show_x();
            self.start_running();
        }
        self.clear_prefix(true);
    }

    /// Runs from the current line (from line 1, with no returns pending,
    /// at the top).
    pub(crate) fn start_running(&mut self) {
        self.run.mode = ProgramMode::Running;
        if self.program.line <= 0 {
            self.program.returns.clear();
            self.program.line = 1;
        }
        self.show_program_status();
        self.refresh_lcd();
        self.schedule_step();
    }

    /// SST in run mode: shows the step; the next key runs it.
    pub(crate) fn step_forward(&mut self) {
        if self.run.mode == ProgramMode::Run {
            if self.program.line <= 0 {
                self.program.line = 1;
            }
            self.run.mode = ProgramMode::StepPending;
            self.show_current_step();
        }
        self.clear_prefix(true);
    }

    /// The key after SST: the step runs.
    pub(crate) fn run_pending_step(&mut self) {
        self.run.mode = ProgramMode::Step;
        if self.program.line <= 0 {
            self.program.line = 1;
        }
        self.show_program_status();
        self.show_prefix();
        self.schedule_step();
    }

    /// BST in run mode: shows the previous step until the next key.
    pub(crate) fn step_back(&mut self) {
        if self.program.line > 0 {
            self.program.line -= 1;
        }
        self.clear_prefix(true);
        self.show_current_step();
        self.hold(Hold::UntilKey);
    }

    /// A digit of GTO nn (12C) or GTO CHS nnn (15C) from the keyboard: moves
    /// the line pointer once all digits are in.
    pub(crate) fn line_digit(&mut self, digit: u8) {
        if digit > 9 {
            self.error(error::BAD_ARGUMENT);
            return;
        }
        self.pending.line_digits.push_str(&digit.to_string());
        if self.pending.line_digits.len() >= self.spec.line_digits {
            let n = parse_int10(&self.pending.line_digits);
            self.pending.line_digits.clear();
            self.clear_prefix(false);
            if n > f64::from(self.last_line()) {
                self.error(error::LINE);
                return;
            }
            self.program.line = n as i32;
        }
    }

    /// RTN from the keyboard: back to the top.
    pub(crate) fn return_to_top(&mut self) {
        self.program.line = 0;
    }

    /// GTO label from the keyboard.
    pub(crate) fn goto_key(&mut self, label: LabelNo) {
        if !self.goto(f64::from(label)) {
            self.error(error::LINE);
        }
    }

    /// GSB label from the keyboard.
    pub(crate) fn gosub_key(&mut self, label: LabelNo) {
        self.gosub_label(f64::from(label));
    }

    /// Runs the subroutine at a label with no returns pending (also how
    /// SOLVE and ∫ call their function); false (Error 4) when there is no
    /// such label.
    pub(crate) fn gosub_label(&mut self, label: f64) -> bool {
        let target = self.target_of(label);
        if target == 0 {
            self.error(error::LINE);
            return false;
        }
        self.program.returns.clear();
        self.program.line = target;
        self.show_x();
        self.start_running();
        true
    }

    /// The line of label `n` (0 to 9, .0 to .9 as 10 to 19, A to E as 20 to
    /// 24), searching forward from the line after the current one and
    /// wrapping around; 0 when there is none.
    fn find_label(&self, n: f64) -> i32 {
        let (prefix, key) = if (10.0..=19.0).contains(&n) {
            (Prefix::LabelDot, n - 10.0)
        } else if (20.0..=24.0).contains(&n) {
            (Prefix::Label, n - 20.0 + 11.0)
        } else {
            (Prefix::Label, n)
        };
        // The LBL step written out (a label number no key makes, from a
        // stored step, only matches a step written the same way).
        let mut text = String::new();
        for k in prefix.keys(self.model).as_slice() {
            text.push_str(&zeropad(&to_fixed(f64::from(*k), 0), 2));
            text.push('.');
        }
        text.push_str(&zeropad(&to_fixed(key, 0), 2));
        let wanted = Step::parse(&text);
        let last = self.last_line();
        let found = |i: &i32| self.program.get(*i) == Some(&wanted);
        ((self.program.line + 1)..=last)
            .find(found)
            .or_else(|| (1..=self.program.line).find(found))
            .unwrap_or(0)
    }

    /// The line a jump or call goes to: a label's line, or with I (label
    /// 25) the label in I, or for I below 0 the line |I|; 0 when there is
    /// none.
    fn target_of(&self, label: f64) -> i32 {
        if label != f64::from(INDEX_LABEL) {
            return self.find_label(label);
        }
        let index = self.regs.index.re;
        if index >= 0.0 {
            let n = self.floor10(index);
            if n >= 25.0 {
                return 0;
            }
            return self.find_label(n);
        }
        let n = self.floor10(index.abs());
        if n > f64::from(self.last_line()) {
            return 0;
        }
        n as i32
    }

    /// Moves to a label (or a line through I); false when there is none.
    fn goto(&mut self, label: f64) -> bool {
        let line = self.target_of(label);
        if line == 0 {
            return false;
        }
        self.program.line = line;
        self.show_x();
        true
    }

    fn step_delay(&self) -> f64 {
        if self.modes.fast || self.run.fast_depth > 0 {
            return 0.0;
        }
        self.spec.step_ms
    }

    /// Schedules the next step, or waits for the hold of the display to
    /// end.
    pub(crate) fn schedule_step(&mut self) {
        if let Some(id) = self.run.step_timer.take() {
            self.timers.cancel(id);
        }
        if self.run.mode.is_active() {
            self.show_program_status();
            if self.hold != Hold::None {
                self.run.waiting_for_hold = true;
                return;
            }
            self.run.waiting_for_hold = false;
            let delay = self.step_delay();
            self.run.step_timer = Some(self.after(delay, Event::ProgramStep));
        }
    }

    pub(crate) fn step_due(&mut self) {
        self.run.step_timer = None;
        self.execute_step();
    }

    /// Runs the step at the line pointer.
    fn execute_step(&mut self) {
        if !self.run.mode.is_active() {
            return;
        }
        if self.program.line > self.last_line() {
            self.return_from_subroutine();
            if self.program.line <= 0 {
                self.program.returns.clear();
                self.stop(RunEnd::Normal);
                return;
            }
        }
        if self.program.line <= 0 {
            self.program.line = 1;
            self.show_program_status();
        }
        let Some(step) = self.program.get(self.program.line).cloned() else {
            return;
        };
        match Instruction::decode(self.model, &step) {
            Instruction::End => {
                self.program.line = 0;
                self.stop(RunEnd::Normal);
                return;
            }
            Instruction::Keys(tokens) => {
                for t in tokens {
                    match token_key(t) {
                        Some(key) => self.run_key(key),
                        None => self.clear_prefix(true),
                    }
                }
                if !matches!(self.hold, Hold::Error(_)) {
                    self.program.line += 1;
                }
            }
            Instruction::GotoLine(target) => {
                // A target that is not a number lands just past the end,
                // where the next step stops the program; huge targets are
                // bounded so the line arithmetic can't overflow.
                self.program.line = if target.is_nan() {
                    self.spec.lines as i32
                } else {
                    target.clamp(-1e9, 1e9) as i32
                };
                self.clear_prefix(true);
                self.show_x();
            }
            Instruction::Goto(label) => {
                self.clear_prefix(true);
                if !self.goto(label) {
                    self.error(error::LINE);
                    self.stop(RunEnd::Failed);
                }
            }
            Instruction::Gosub(label) => self.call_subroutine(label),
            Instruction::Return => {
                self.return_from_subroutine();
                self.show_x();
            }
            Instruction::RunStop => {
                self.program.line += 1;
                self.stop(RunEnd::Normal);
                self.clear_prefix(true);
            }
        }
        if self.program.line <= 0 {
            self.stop(RunEnd::Normal);
        } else if self.run.mode == ProgramMode::Step {
            self.run.mode = ProgramMode::Run;
            self.show_program_status();
        } else if self.run.mode == ProgramMode::Running {
            self.schedule_step();
        }
    }

    /// GSB in a program: remembers the next line (Error 5 past eight
    /// levels) and jumps.
    fn call_subroutine(&mut self, label: f64) {
        if self.program.returns.len() >= RETURNS_MAX {
            self.error(error::RETURNS_FULL);
            self.stop(RunEnd::Failed);
            return;
        }
        let target = self.target_of(label);
        if target == 0 {
            self.error(error::LINE);
            self.stop(RunEnd::Failed);
            return;
        }
        self.program.returns.push(self.program.line + 1);
        self.program.line = target;
        self.show_x();
    }

    /// Returns from a subroutine; with none pending the line pointer goes
    /// to 0 (which stops a running program).
    fn return_from_subroutine(&mut self) {
        let Some(mut line) = self.program.returns.pop() else {
            self.program.line = 0;
            return;
        };
        if line > self.last_line() {
            line = 0;
        }
        self.program.line = line;
    }

    /// Stops the program.
    pub(crate) fn stop(&mut self, end: RunEnd) {
        self.run.mode = ProgramMode::Run;
        if self.program.line > self.last_line() {
            self.program.line = 0;
        }
        self.show_program_status();
        if !matches!(self.hold, Hold::Error(_)) {
            self.show_result();
        }
        self.run_ended(end);
    }
}
#[cfg(test)]
mod tests {
    use crate::host::PortableHost;
    use crate::sched::Pump;
    use crate::snapshot::Value;
    use crate::{Calculator, Model, ProgramMode};

    fn calc(model: Model) -> Calculator {
        let mut c = Calculator::new(model, Box::new(PortableHost));
        c.advance(100.0, 10_000);
        c
    }

    /// Presses keys 50 ms apart.
    fn keys(c: &mut Calculator, keys: &[u8]) {
        for &k in keys {
            c.press(k);
            c.advance(0.0, 10_000);
            c.advance(50.0, 10_000);
        }
    }

    fn field(c: &Calculator, name: &str) -> Value {
        c.snapshot().get(name).cloned().unwrap_or(Value::Null)
    }

    fn num(c: &Calculator, name: &str) -> f64 {
        match field(c, name) {
            Value::Num(v) => v,
            other => panic!("{name} is {other:?}"),
        }
    }

    fn mode(c: &Calculator) -> &'static str {
        match c.program_mode() {
            ProgramMode::Run => "run",
            ProgramMode::Running => "running",
            _ => "other",
        }
    }

    fn shown(c: &Calculator) -> String {
        c.display().text
    }

    /// 12C program `1 + GTO 01`, back in run mode at line 00.
    fn counting_loop_12c(c: &mut Calculator) {
        keys(c, &[42, 31, 1, 40, 43, 33, 0, 1, 42, 31]);
    }

    #[test]
    fn key_stops_running_program() {
        let mut c = calc(Model::Hp12c);
        counting_loop_12c(&mut c);
        keys(&mut c, &[31]);
        for _ in 0..10 {
            c.advance(50.0, 10_000);
        }
        assert_eq!(mode(&c), "running");
        let x = num(&c, "stack.x");
        let ip = num(&c, "program.line");
        c.press(5);
        c.advance(0.0, 10_000);
        assert_eq!(mode(&c), "run");
        assert_eq!(num(&c, "program.line"), ip, "stops at the current step");
        c.advance(2_000.0, 10_000);
        assert_eq!(mode(&c), "run", "stays stopped");
        assert_eq!(num(&c, "stack.x"), x, "the key is swallowed");
        assert!(!c.panel().entering);
        assert_eq!(c.display().annunciators.program, "");
    }

    #[test]
    fn fast_loop_is_interruptible() {
        let mut c = calc(Model::Hp12c);
        keys(&mut c, &[2, 5, 6, 2, 0, 9, 1, 8, 7, 36]);
        assert_eq!(field(&c, "mode.fast"), Value::Bool(true));
        // 1 ENTER + GTO 01, forever.
        keys(&mut c, &[42, 31, 1, 36, 40, 43, 33, 0, 1, 42, 31]);
        c.press(31);
        assert_eq!(c.advance(10_000.0, 1000), Pump::Yielded);
        assert_eq!(mode(&c), "running");
        assert_eq!(
            c.display().cells,
            crate::machine::display::segments::cells("running")
        );
        c.press(31);
        let pump = c.advance(0.0, 1000);
        assert_ne!(pump, Pump::Yielded, "one pump after R/S the loop is gone");
        assert_eq!(mode(&c), "run");
        assert!(matches!(c.advance(1_000.0, 1000), Pump::Idle));
    }

    #[test]
    fn program_memory_full_12c() {
        let mut c = calc(Model::Hp12c);
        // GTO . 97, then steps 98 and 99.
        keys(&mut c, &[42, 31, 43, 33, 48, 9, 7, 5, 6]);
        assert_eq!(shown(&c), "99-06");
        let ram = field(&c, "program");
        keys(&mut c, &[7]);
        assert_eq!(shown(&c), "ERROR 4");
        assert_eq!(field(&c, "program"), ram, "nothing is overwritten");
        assert_eq!(num(&c, "program.line"), 0.0);
        keys(&mut c, &[8]);
        assert_eq!(shown(&c), "00-", "the next key only clears the error");
        assert_eq!(field(&c, "program"), ram);
    }

    #[test]
    fn program_memory_full_15c() {
        let mut c = calc(Model::Hp15c);
        keys(&mut c, &[43, 31]);
        for _ in 0..447 {
            keys(&mut c, &[1]);
        }
        assert_eq!(c.machine.program.len, 448);
        assert_eq!(shown(&c), "447-01");
        let ram = field(&c, "program");
        keys(&mut c, &[2]);
        assert_eq!(shown(&c), "ERROR 4");
        assert_eq!(field(&c, "program"), ram, "nothing is inserted");
        assert_eq!(c.machine.program.len, 448);
        // Inserting in the middle is refused too.
        keys(&mut c, &[1, 22, 16, 0, 0, 5, 3]);
        assert_eq!(shown(&c), "ERROR 4");
        assert_eq!(field(&c, "program"), ram);
    }

    #[test]
    fn subroutine_depth_limit() {
        let mut c = calc(Model::Hp15c);
        // LBL 2, 1, +, GSB 2: recursion without end.
        keys(&mut c, &[43, 31, 42, 21, 2, 1, 40, 32, 2, 43, 31]);
        keys(&mut c, &[32, 2]);
        for _ in 0..100 {
            c.advance(80.0, 10_000);
        }
        assert_eq!(shown(&c), "ERROR 5");
        assert_eq!(mode(&c), "run");
        assert_eq!(
            c.machine.program.returns,
            vec![5; 8],
            "eight returns, all to line 5"
        );
        assert_eq!(num(&c, "stack.x"), 9.0, "the ninth call fails");
        assert_eq!(num(&c, "program.line"), 4.0, "stopped at the failing GSB");
    }
}
