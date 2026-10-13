//! SOLVE: a root of the function in a labeled program, from the two
//! guesses in Y and X.
//!
//! The search is a state machine. Each call to `iterate` hands it the
//! value the function returned for the point it asked for, and gets back
//! what to do next: evaluate the function at a point, call again on the
//! next timer tick, or stop (a root, or none).
//!
//! Until the root is bracketed (two points with values of opposite signs)
//! the search makes new guesses: the midpoint when the last two values are
//! equal (a flat region), a parabola through the last three points after
//! a secant step that didn't get closer, and otherwise a secant step aimed
//! a little past the root, at most 100 times the last step. Once the root
//! is bracketed it continues with Brent's method (inverse quadratic and
//! secant steps, falling back to bisection).
//!
//! The function runs as a program; when it returns, its continuation
//! resumes the search.

use super::super::keys::LabelNo;
use super::super::numeric::{eq10, eq10_near_zero, nan_to_zero, not_finite};
use super::super::runs::{Continuation, RunEnd};
use super::super::spec::{VALUE_MAX, VALUE_MIN, error};
use super::super::stack::Cell;
use super::super::{Event, Machine};
use crate::ProgramMode;
use crate::host::Host;
use crate::js::number::{js_max, js_min};

/// Rounds of guessing before giving up.
const GUESSING_ROUNDS: u32 = 200;
/// Flat regions tolerated before giving up.
const FLATS: u32 = 5;
/// Brent iterations before giving up.
const BRENT_ITERATIONS: u32 = 65;
/// Brent's relative tolerance.
const BRENT_TOLERANCE: f64 = 1e-11;

/// What the search wants next.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Step {
    /// The root is found.
    Root,
    /// Evaluate the function here.
    Evaluate(f64),
    /// Call again on the next tick.
    Again,
    /// No root (Error 8).
    NoRoot,
}

/// Which method made the last guess.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Method {
    None,
    Secant,
    Parabola,
}

/// Brent's method on a bracketed root: b is the best point, a the point
/// before, c the point bracketing the root with b; d is the last step and
/// e the one before.
#[derive(Debug, Clone)]
struct Brent {
    a: f64,
    b: f64,
    c: f64,
    fa: f64,
    fb: f64,
    fc: f64,
    e: f64,
    d: f64,
    iterations: u32,
}

enum BrentStep {
    Root(f64),
    Next(f64),
    Exhausted,
}

impl Brent {
    /// `None` unless `fa` and `fb` have opposite signs (or one is zero).
    fn new(a: f64, b: f64, fa: f64, fb: f64) -> Option<Self> {
        if fa * fb > 0.0 {
            return None;
        }
        let e = b - a;
        Some(Brent {
            a,
            b,
            c: a,
            fa,
            fb,
            fc: fa,
            e,
            d: e,
            iterations: 0,
        })
    }

    /// Takes the value at the last point and proposes the next one.
    fn iterate(&mut self, host: &dyn Host, f_new: f64) -> BrentStep {
        if self.iterations > 0 {
            self.fb = f_new;
            // Keep the root between b and c.
            if self.fb * self.fc > 0.0 {
                self.c = self.a;
                self.fc = self.fa;
                self.e = self.b - self.a;
                self.d = self.e;
            }
        }
        // b is the point with the smaller value.
        if self.fc.abs() < self.fb.abs() {
            self.a = self.b;
            self.fa = self.fb;
            self.b = self.c;
            self.fb = self.fc;
            self.c = self.a;
            self.fc = self.fa;
        }
        let tolerance = 2.0 * BRENT_TOLERANCE * self.b.abs() + 0.0;
        let half = 0.5 * (self.c - self.b);
        if eq10(host, 0.5 + self.fb, 0.5) {
            return BrentStep::Root(self.b);
        }
        self.iterations += 1;
        if self.iterations > BRENT_ITERATIONS {
            return BrentStep::Exhausted;
        }
        if self.e.abs() < tolerance || self.fa.abs() <= self.fb.abs() {
            // Bisect.
            self.e = half;
            self.d = half;
        } else {
            // Secant (two points) or inverse quadratic (three) step p/q.
            let s = self.fb / self.fa;
            let mut p;
            let mut q;
            if self.a == self.c {
                p = 2.0 * half * s;
                q = 1.0 - s;
            } else {
                q = self.fa / self.fc;
                let r = self.fb / self.fc;
                p = s * (2.0 * half * q * (q - r) - (self.b - self.a) * (r - 1.0));
                q = (q - 1.0) * (r - 1.0) * (s - 1.0);
            }
            if p > 0.0 {
                q = -q;
            } else {
                p = -p;
            }
            // Take it only when it stays well inside the bracket and
            // shrinks faster than bisection would.
            if 2.0 * p < 3.0 * half * q - (tolerance * q).abs() && p < (0.5 * self.e * q).abs() {
                self.e = self.d;
                self.d = p / q;
            } else {
                self.e = half;
                self.d = half;
            }
        }
        self.a = self.b;
        self.fa = self.fb;
        self.b += if self.d.abs() > tolerance {
            self.d
        } else if half > 0.0 {
            tolerance
        } else {
            -tolerance
        };
        BrentStep::Next(self.b)
    }
}

/// Where the search is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Phase {
    /// Points without a value yet get evaluated first.
    Next,
    /// The value of the point asked for comes in.
    Evaluated,
    /// Every point has its value: guess or bracket.
    Search,
}

/// The state of one SOLVE.
#[derive(Debug, Clone)]
pub(crate) struct RootSearch {
    /// Points tried, newest first, and the function values found for them
    /// (also newest first; `values[i]` belongs to `points[i]` once both
    /// are known).
    points: Vec<f64>,
    values: Vec<f64>,
    parabola_off: bool,
    parabolas: u32,
    boost: f64,
    flats: u32,
    last_method: Method,
    rounds: u32,
    phase: Phase,
    brent: Option<Brent>,
    /// The program label of the function.
    pub(crate) label: f64,
}

impl RootSearch {
    /// Starts from the guesses in Y and X; the Y guess is tried first. Two
    /// guesses that are equal become x and 1.1x (or 1 at zero).
    pub(crate) fn new(host: &dyn Host, y: f64, x: f64, label: f64) -> Self {
        let mut points = vec![x, y];
        if eq10_near_zero(host, points[0], points[1]) {
            points[1] = if eq10(host, points[0], 0.0) {
                1.0
            } else {
                points[0] * 1.1
            };
        }
        RootSearch {
            points,
            values: Vec::new(),
            parabola_off: false,
            parabolas: 0,
            boost: 1.0,
            flats: 0,
            last_method: Method::None,
            rounds: 0,
            phase: Phase::Next,
            brent: None,
            label,
        }
    }

    fn point(&self, i: usize) -> f64 {
        self.points.get(i).copied().unwrap_or(f64::NAN)
    }

    fn value(&self, i: usize) -> f64 {
        self.values.get(i).copied().unwrap_or(f64::NAN)
    }

    /// The best point.
    pub(crate) fn best(&self) -> f64 {
        self.point(0)
    }

    /// The point before it.
    pub(crate) fn previous(&self) -> f64 {
        self.point(1)
    }

    /// The function value at the best point.
    pub(crate) fn best_value(&self) -> f64 {
        self.values.first().map_or(0.0, |v| nan_to_zero(*v))
    }

    /// Takes the function value for the point asked for last.
    pub(crate) fn iterate(&mut self, host: &dyn Host, fx: f64) -> Step {
        let fx = if fx.abs() <= VALUE_MIN { 0.0 } else { fx };
        match self.phase {
            Phase::Next => {
                let missing = self.points.len().saturating_sub(self.values.len());
                if missing > 0 {
                    self.phase = Phase::Evaluated;
                    return Step::Evaluate(self.point(missing - 1));
                }
                self.phase = Phase::Search;
                Step::Again
            }
            Phase::Evaluated => {
                self.values.insert(0, fx);
                self.phase = Phase::Next;
                Step::Again
            }
            Phase::Search => self.search(host),
        }
    }

    fn search(&mut self, host: &dyn Host) -> Step {
        if self.values.len() == 2 && self.value(0).abs() > self.value(1).abs() {
            self.points.swap(0, 1);
            self.values.swap(0, 1);
        }
        self.phase = Phase::Next;
        if self.brent.is_none() {
            self.brent = Brent::new(self.point(0), self.point(1), self.value(0), self.value(1));
            if self.brent.is_none() {
                let Some(g) = self.guess() else {
                    return Step::NoRoot;
                };
                self.points.insert(0, g);
                return Step::Again;
            }
        }
        let f0 = self.value(0);
        let Some(brent) = self.brent.as_mut() else {
            return Step::NoRoot;
        };
        match brent.iterate(host, f0) {
            BrentStep::Root(root) => {
                if self.point(1) == root {
                    self.points.swap(0, 1);
                }
                Step::Root
            }
            BrentStep::Next(b) => {
                self.points.insert(0, b);
                Step::Again
            }
            BrentStep::Exhausted => Step::NoRoot,
        }
    }

    /// A new point while the root isn't bracketed, or `None` (no root).
    fn guess(&mut self) -> Option<f64> {
        self.rounds += 1;
        if self.rounds > GUESSING_ROUNDS {
            return None;
        }
        match self.flat_step() {
            Proposal::Point(g) => return Some(g),
            Proposal::NotApplicable => {}
            Proposal::Failed => return None,
        }
        let closer = self.value(0).abs() < self.value(1).abs();
        if !closer && self.last_method == Method::Secant && !self.parabola_off {
            match self.parabola_step() {
                Proposal::Point(g) => {
                    self.last_method = Method::Parabola;
                    self.parabolas += 1;
                    return Some(g);
                }
                Proposal::NotApplicable => {}
                Proposal::Failed => self.parabola_off = true,
            }
        }
        match self.secant_step() {
            Proposal::Point(g) => {
                self.last_method = Method::Secant;
                Some(g)
            }
            _ => None,
        }
    }

    /// Equal values at the last two points: try the midpoint.
    fn flat_step(&mut self) -> Proposal {
        if self.value(1) != self.value(0) {
            return Proposal::NotApplicable;
        }
        self.flats += 1;
        if self.flats > FLATS {
            return Proposal::Failed;
        }
        Proposal::Point((self.point(1) + self.point(0)) / 2.0)
    }

    /// The parabola through the last three points, f(x) = a·h² + b·h + f0
    /// around the newest point. Its discriminant is used without its square
    /// root; the step goes to the middle of the two "roots" so found, or
    /// past them when the newest point lies between them.
    fn parabola_step(&self) -> Proposal {
        let (x0, x1, x2) = (self.point(0), self.point(1), self.point(2));
        let (f0, f1, f2) = (self.value(0), self.value(1), self.value(2));
        let h1 = x1 - x0;
        let h2 = x0 - x2;
        let q = h2 / h1;
        let a = (q * f1 - f0 * (1.0 + q) + f2) / (q * h1 * h1 * (1.0 + q));
        let b = (f1 - f0 - a * h1 * h1) / h1;
        if a.abs() < 0.01 && f0.abs() < f1.abs() {
            return Proposal::NotApplicable;
        }
        let mut d = b * b - 4.0 * a * f0;
        if d < 0.0 {
            d = 0.0;
        }
        let r1 = x0 - (b + d) / (2.0 * a);
        let r2 = x0 - (b - d) / (2.0 * a);
        let mut mid = (r1 + r2) / 2.0;
        let lo = js_min(r1, r2);
        let hi = js_max(r1, r2);
        if self.point(0) >= lo && self.point(0) <= hi {
            let side = if self.point(0) > mid { 1.0 } else { -1.0 };
            mid += side * (hi - lo);
        }
        if !(-VALUE_MAX..=VALUE_MAX).contains(&mid) || not_finite(mid) {
            return Proposal::Failed;
        }
        Proposal::Point(mid)
    }

    /// The secant through the last two points, aimed at −f0/1.6 to land a
    /// little past the root, and at most 100 times the last step away.
    fn secant_step(&mut self) -> Proposal {
        let (g0, g1, f0, f1) = (self.point(0), self.point(1), self.value(0), self.value(1));
        let slope = (f1 - f0) / (g1 - g0);
        let intercept = f0 - slope * g0;
        let target = -f0 / 1.6;
        let mut x = (target - intercept) / slope;
        x = self.boosted(x);
        let dx = x - g0;
        let span = (g1 - g0).abs();
        if dx.abs() > 100.0 * span {
            x = if dx > 0.0 {
                g0 + 100.0 * span
            } else {
                g0 - 100.0 * span
            };
        }
        if !(-VALUE_MAX..=VALUE_MAX).contains(&x) || not_finite(x) {
            return Proposal::Failed;
        }
        Proposal::Point(x)
    }

    /// After many guesses on one side of zero, the steps grow by 1/8 each
    /// time.
    fn boosted(&mut self, x: f64) -> f64 {
        if self.points.len() <= 10 {
            return x;
        }
        let mut same_side = true;
        let mut i = 0;
        while i < 7 && same_side {
            same_side = same_side && self.point(i) * self.point(i + 1) > 0.0;
            i += 1;
        }
        if same_side {
            self.boost *= 1.125;
        }
        x + (self.boost - 1.0) * (self.point(0) - self.point(1))
    }
}

/// What a guessing method proposes.
enum Proposal {
    Point(f64),
    NotApplicable,
    Failed,
}

impl Machine {
    /// SOLVE label: guesses in Y and X.
    pub(crate) fn solve(&mut self, label: LabelNo) {
        if !self.no_matrix_in(true) {
            return;
        }
        if self.solver.is_some() {
            self.error(error::NESTED);
            return;
        }
        self.remember_caller();
        if self.run.mode.is_active() {
            self.run.mode = ProgramMode::Run;
            self.program.line = self.program.line.saturating_sub(1);
        }
        let y = self.stack.y.re;
        let x = self.stack.x.re;
        self.begin_fast();
        self.solver = Some(RootSearch::new(self.host.as_ref(), y, x, f64::from(label)));
        self.stack.y = Cell::real(x);
        self.stack.z = Cell::real(x);
        self.stack.t = Cell::real(x);
        self.next_tick(Event::RootStep(RunEnd::Normal));
    }

    /// One step of the search, after the function's run ended as `end`.
    pub(crate) fn solve_step(&mut self, end: RunEnd) {
        if end.stopped_early() {
            self.finish_solve(end);
            return;
        }
        let fx = self.stack.x.re;
        let Some(search) = self.solver.as_mut() else {
            return;
        };
        let step = search.iterate(self.host.as_ref(), fx);
        let label = search.label;
        match step {
            Step::Root => self.finish_solve(RunEnd::Normal),
            Step::Evaluate(t) => {
                let point = Cell::real(t);
                (self.stack.x, self.stack.y, self.stack.z, self.stack.t) =
                    (point, point, point, point);
                if !self.gosub_label(label) {
                    self.finish_solve(RunEnd::Failed);
                    return;
                }
                self.push_continuation(Continuation::Solve);
            }
            Step::Again => {
                self.next_tick(Event::RootStep(RunEnd::Normal));
            }
            Step::NoRoot => {
                self.error(error::NO_ROOT);
                self.finish_solve(RunEnd::Failed);
            }
        }
    }

    /// Ends SOLVE: X the best estimate, Y the one before, Z the function
    /// value there.
    fn finish_solve(&mut self, end: RunEnd) {
        self.end_fast();
        let Some(search) = self.solver.take() else {
            return;
        };
        self.stack.z = Cell::real(search.best_value());
        self.stack.y = Cell::real(search.previous());
        self.stack.x = Cell::real(search.best());
        self.pop_continuation(end);
        if !self.nonzero_error_shown() {
            self.show_result();
        }
    }
}
