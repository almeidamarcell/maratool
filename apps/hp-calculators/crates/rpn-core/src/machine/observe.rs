//! What can be observed of the machine: the display, the panel state and
//! the full snapshot.

use super::Machine;
use super::hp15c::matrix::MatrixName;
use super::settings::Separator;
use super::stack::Slot;
use super::status::Hold;
use crate::display::{Annunciator, Display};
use crate::snapshot::{Snapshot, Value as SnapValue};
use crate::{AngleMode, Model, Notation, PanelState, ProgramMode};

impl Machine {
    pub(crate) fn display(&self) -> Display {
        Display {
            text: self.lcd.peek_text(self.model, self.host.as_ref()),
            cells: self.lcd.cells(),
            annunciators: self.lcd.annunciators().clone(),
            blinking: self.lcd.blinking(),
        }
    }

    /// Everything a user can observe, under the names in [`Snapshot`].
    pub(crate) fn snapshot(&self) -> Snapshot {
        use SnapValue::{Bool, List, Null, Num, Text};
        let hp15c = self.model == Model::Hp15c;
        let mut s = Snapshot::default();
        let display = self.display();
        // No-break spaces read as spaces.
        let ann = |a: Annunciator| Text(display.annunciators.get(a).replace('\u{a0}', " "));
        s.push("display.text", Text(display.text.clone()));
        s.push(
            "display.segments",
            List(display.cells.iter().map(|&b| Num(f64::from(b))).collect()),
        );
        s.push("display.blink", Bool(display.blinking));
        s.push("ann.prefix", ann(Annunciator::Prefix));
        s.push("ann.prgm", ann(Annunciator::Program));
        if hp15c {
            s.push("ann.user", ann(Annunciator::User));
            s.push("ann.angle", ann(Annunciator::Angle));
            s.push("ann.complex", ann(Annunciator::Complex));
        } else {
            s.push("ann.begin", ann(Annunciator::Begin));
            s.push("ann.date", ann(Annunciator::Date));
        }
        s.push(
            "error",
            match self.hold {
                Hold::Error(code) => Num(f64::from(code)),
                _ => Null,
            },
        );

        // A register holds a number, or (15C) a matrix descriptor.
        let held = |r: f64, matrix: bool| match MatrixName::from_descriptor(r) {
            Some(m) if hp15c && matrix => Text(format!("matrix {}", m.letter())),
            _ => Num(r),
        };
        const STACK: [(Slot, &str, &str); 5] = [
            (Slot::X, "stack.x", "imag.x"),
            (Slot::Y, "stack.y", "imag.y"),
            (Slot::Z, "stack.z", "imag.z"),
            (Slot::T, "stack.t", "imag.t"),
            (Slot::LastX, "stack.lastx", "imag.lastx"),
        ];
        for (slot, name, _) in STACK {
            let c = self.stack.get(slot);
            s.push(name, held(c.re, c.matrix));
        }
        if self.complex_mode() {
            for (slot, _, name) in STACK {
                s.push(name, Num(self.stack.get(slot).im));
            }
        }
        s.push(
            "regs",
            List(
                (0..self.regs.values.len())
                    .map(|n| {
                        let c = self.regs.cell(n);
                        held(c.re, c.matrix)
                    })
                    .collect(),
            ),
        );
        if hp15c {
            s.push("reg_i", held(self.regs.index.re, self.regs.index.matrix));
        } else {
            let fin = |i: usize| Num(self.fin.get(i));
            s.push("fin.n", fin(0));
            s.push("fin.i", fin(1));
            s.push("fin.pv", fin(2));
            s.push("fin.pmt", fin(3));
            s.push("fin.fv", fin(4));
            s.push("fin.nj", SnapValue::nums(&self.fin.counts));
        }
        s.push(
            "program",
            List(
                self.used_steps()
                    .iter()
                    .map(|step| Text(step.text()))
                    .collect(),
            ),
        );
        s.push("program.line", Num(f64::from(self.program.line)));

        s.push(
            "mode.program",
            Text(
                match self.run.mode {
                    ProgramMode::Run => "run",
                    ProgramMode::Program => "program",
                    ProgramMode::Running => "running",
                    ProgramMode::Step => "step",
                    ProgramMode::StepPending => "step-pending",
                }
                .into(),
            ),
        );
        s.push(
            "mode.notation",
            Text(
                match self.format.notation {
                    Notation::Fix => "fix",
                    Notation::Sci => "sci",
                    Notation::Eng => "eng",
                }
                .into(),
            ),
        );
        s.push("mode.digits", Num(f64::from(self.format.digits)));
        s.push(
            "mode.separator",
            Text(
                match self.format.separator {
                    Separator::Point => "point",
                    Separator::Comma => "comma",
                    Separator::Indian => "indian",
                }
                .into(),
            ),
        );
        s.push("mode.fast", Bool(self.modes.fast));
        if hp15c {
            s.push(
                "mode.angle",
                Text(
                    match self.modes.angle {
                        AngleMode::Degrees => "deg",
                        AngleMode::Radians => "rad",
                        AngleMode::Grads => "grad",
                    }
                    .into(),
                ),
            );
            s.push("mode.user", Bool(self.modes.user));
            s.push("mode.complex", Bool(self.complex_mode()));
            s.push(
                "flags",
                List(self.regs.flags.iter().map(|&f| Bool(f)).collect()),
            );
            s.push("random_seed", Num(self.random_seed));
            const MATRICES: [(&str, &str); 5] = [
                ("matrix.A.dims", "matrix.A.values"),
                ("matrix.B.dims", "matrix.B.values"),
                ("matrix.C.dims", "matrix.C.values"),
                ("matrix.D.dims", "matrix.D.values"),
                ("matrix.E.dims", "matrix.E.values"),
            ];
            for (i, (dims, values)) in MATRICES.into_iter().enumerate() {
                s.push(dims, SnapValue::nums(&self.matrices.dims[i]));
                s.push(values, SnapValue::nums(&self.matrices.values[i]));
            }
            s.push(
                "matrix.result",
                Text(self.matrices.result.letter().to_string()),
            );
        } else {
            s.push("mode.begin", Bool(self.modes.begin));
            s.push("mode.dmy", Bool(self.modes.day_first));
            s.push("mode.compound", Bool(self.modes.compound));
        }
        s
    }

    pub(crate) fn panel(&self) -> PanelState {
        let hp15c = self.model == Model::Hp15c;
        let fin = |i: usize| self.fin.tvm.get(i).copied().unwrap_or(0.0);
        PanelState {
            x: self.stack.x.re,
            y: self.stack.y.re,
            z: self.stack.z.re,
            t: self.stack.t.re,
            financial: (!hp15c).then(|| std::array::from_fn(fin)),
            begin: self.modes.begin,
            day_first: self.modes.day_first,
            digits: self.format.digits,
            notation: self.format.notation,
            angle: hp15c.then_some(self.modes.angle),
            user: self.modes.user,
            complex: self.complex_mode(),
            program_mode: self.run.mode,
            line: self.program.line,
            entering: self.entry.part.is_some(),
        }
    }
}
