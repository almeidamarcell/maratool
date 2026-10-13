//! ∫: the integral, from Y to X, of the function in a labeled program, by
//! adaptive Simpson integration.
//!
//! The ends of the interval are never evaluated: the value at each end is
//! extrapolated linearly from two points just inside, f(a) ≈ 2f(a + δ) −
//! f(a + 2δ). Simpson's rule on [a, b] is (b − a)/6·(f(a) + 4f(m) + f(b));
//! an interval is split in halves until the two halves' sum agrees with
//! the whole to the number of digits the display shows (FIX, SCI and ENG
//! alike; a third of a digit less at each level), or 12 levels deep. Each
//! accepted pair adds the Richardson correction (S₂ − S)/15. The result
//! goes to X and the error estimate |S₂ − S|/15, summed, to Y.
//!
//! Like SOLVE, the integration is a state machine: the recursion is an
//! explicit stack of frames, and every function evaluation is a program
//! run whose continuation resumes the integration.

use super::super::keys::LabelNo;
use super::super::numeric::{eq10, not_finite, within};
use super::super::runs::{Continuation, RunEnd};
use super::super::spec::error;
use super::super::stack::Cell;
use super::super::{Event, Machine};
use crate::ProgramMode;
use crate::host::Host;
use crate::js::number::{js_max, js_min};

/// Levels of subdivision.
const MAX_DEPTH: f64 = 12.0;
/// Digits of tolerance given up at each level.
const DIGITS_PER_LEVEL: f64 = 0.34;
/// Where the ends are sampled, as a fraction of the finest step.
const END_OFFSET: f64 = 0.005;

/// What the integration wants next.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Step {
    /// The integral and its error estimate.
    Done(f64, f64),
    Evaluate(f64),
    Again,
}

/// Where a frame is in its work.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
enum FramePhase {
    /// Ask for the value at the middle of the left half.
    #[default]
    Start,
    /// Take it; ask for the middle of the right half.
    LeftMiddle,
    /// Take it; compare the halves with the whole.
    RightMiddle,
    /// The left half was split: now split the right half.
    SplitRight,
    /// Both halves are back: add them up.
    Collect,
}

/// One level of the recursion: an interval with its Simpson estimate.
#[derive(Debug, Clone, Default)]
struct Frame {
    a: f64,
    b: f64,
    /// Digits the halves must agree to.
    digits: f64,
    /// Simpson's estimate on [a, b].
    s: f64,
    fa: f64,
    fb: f64,
    /// The value at the middle.
    fc: f64,
    depth: f64,
    phase: FramePhase,
    /// 0 for the left half of the caller, 1 for the right half.
    side: usize,
    c: f64,
    h: f64,
    /// The middles of the halves, and the values there.
    d: f64,
    e: f64,
    fd: f64,
    fe: f64,
    s_left: f64,
    s_right: f64,
    halves_result: [f64; 2],
    halves_error: [f64; 2],
}

impl Frame {
    #[allow(clippy::too_many_arguments)]
    fn new(
        a: f64,
        b: f64,
        digits: f64,
        s: f64,
        fa: f64,
        fb: f64,
        fc: f64,
        depth: f64,
        side: usize,
    ) -> Self {
        Frame {
            a,
            b,
            digits,
            s,
            fa,
            fb,
            fc,
            depth,
            side,
            ..Frame::default()
        }
    }
}

/// Where the integration is before the recursion starts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Sampling {
    Start,
    NearA,
    FurtherFromA,
    NearB,
    FurtherFromB,
    Middle,
    Recursion,
}

/// The state of one ∫.
#[derive(Debug, Clone)]
pub(crate) struct Integration {
    a: f64,
    b: f64,
    digits: f64,
    a1: f64,
    a2: f64,
    b1: f64,
    b2: f64,
    sampling: Sampling,
    fa1: f64,
    fa2: f64,
    fa: f64,
    fb1: f64,
    fb: f64,
    /// The recursion; the last frame is the current one.
    frames: Vec<Frame>,
    /// Set once the deepest level was reached.
    pub(crate) reached_depth: bool,
    pub(crate) label: f64,
    pub(crate) result: f64,
    pub(crate) error_estimate: f64,
}

/// Equal to about `digits` significant digits (at most 10), within
/// `factor` units of the digit after the last. Values at zero are moved
/// away from it first.
fn equal_to_digits(host: &dyn Host, a: f64, b: f64, digits: f64, factor: f64) -> bool {
    if not_finite(a) || not_finite(b) {
        return false;
    }
    let factor = if factor == 0.0 || factor.is_nan() {
        5.0
    } else {
        factor
    };
    let digits = js_min(digits, 10.0);
    let (mut a, mut b) = (a, b);
    // A few steps at most for finite values.
    for _ in 0..4 {
        if a != 0.0 && b != 0.0 {
            break;
        }
        a += 1.0;
        b += 1.0;
    }
    let lb = host.log(b.abs()) / host.log(10.0);
    let la = host.log(a.abs()) / host.log(10.0);
    let mut magnitude = js_max(la, lb);
    magnitude = magnitude.floor() + 1.0;
    if magnitude == 0.0 || magnitude.is_nan() {
        magnitude = 0.0;
    }
    let tolerance = factor * host.pow(10.0, magnitude - digits - 1.0);
    within(a, b, tolerance)
}

impl Integration {
    pub(crate) fn new(host: &dyn Host, a: f64, b: f64, digits: f64, label: f64) -> Self {
        let finest = (b - a) / host.pow(2.0, MAX_DEPTH);
        let d1 = 1.0 * END_OFFSET * finest;
        let d2 = 2.0 * END_OFFSET * finest;
        Integration {
            a,
            b,
            digits,
            a1: a + d1,
            a2: a + d2,
            b1: b - d1,
            b2: b - d2,
            sampling: Sampling::Start,
            fa1: 0.0,
            fa2: 0.0,
            fa: 0.0,
            fb1: 0.0,
            fb: 0.0,
            frames: Vec::new(),
            reached_depth: false,
            label,
            result: 0.0,
            error_estimate: 0.0,
        }
    }

    /// Takes the function value for the point asked for last.
    pub(crate) fn iterate(&mut self, host: &dyn Host, r: f64) -> Step {
        if self.frames.is_empty() {
            return self.sample(host, r);
        }
        let Some(frame) = self.frames.last_mut() else {
            return Step::Again;
        };
        match frame.phase {
            FramePhase::Start => {
                frame.phase = FramePhase::LeftMiddle;
                frame.c = (frame.a + frame.b) / 2.0;
                frame.h = frame.b - frame.a;
                frame.d = (frame.a + frame.c) / 2.0;
                frame.e = (frame.c + frame.b) / 2.0;
                Step::Evaluate(frame.d)
            }
            FramePhase::LeftMiddle => {
                frame.phase = FramePhase::RightMiddle;
                frame.fd = r;
                Step::Evaluate(frame.e)
            }
            FramePhase::RightMiddle => {
                frame.phase = FramePhase::SplitRight;
                frame.fe = r;
                frame.s_left = (frame.h / 12.0) * (frame.fa + 4.0 * frame.fd + frame.fc);
                frame.s_right = (frame.h / 12.0) * (frame.fc + 4.0 * frame.fe + frame.fb);
                let s2 = frame.s_left + frame.s_right;
                let (depth, s, digits) = (frame.depth, frame.s, frame.digits);
                if depth <= 0.0 && !self.reached_depth {
                    self.reached_depth = true;
                }
                if depth <= 0.0
                    || equal_to_digits(host, s2, s, js_max(1.0, digits + 1.0), 15.0 * 0.9)
                {
                    let result = s2 + (s2 - s) / 15.0;
                    let error = (s2 - s).abs() / 15.0;
                    return self.finish(result, error);
                }
                let Some(frame) = self.frames.last_mut() else {
                    return Step::Again;
                };
                frame.halves_result = [0.0, 0.0];
                frame.halves_error = [0.0, 0.0];
                let left = Frame::new(
                    frame.a,
                    frame.c,
                    frame.digits - DIGITS_PER_LEVEL,
                    frame.s_left,
                    frame.fa,
                    frame.fc,
                    frame.fd,
                    frame.depth - 1.0,
                    0,
                );
                self.frames.push(left);
                Step::Again
            }
            FramePhase::SplitRight => {
                frame.phase = FramePhase::Collect;
                let right = Frame::new(
                    frame.c,
                    frame.b,
                    frame.digits - DIGITS_PER_LEVEL,
                    frame.s_right,
                    frame.fc,
                    frame.fb,
                    frame.fe,
                    frame.depth - 1.0,
                    1,
                );
                self.frames.push(right);
                Step::Again
            }
            FramePhase::Collect => {
                let result = frame.halves_result[0] + frame.halves_result[1];
                let error = frame.halves_error[0] + frame.halves_error[1];
                self.finish(result, error)
            }
        }
    }

    /// The current frame is done: hand its result to the frame that split
    /// it, or finish.
    fn finish(&mut self, result: f64, error: f64) -> Step {
        if self.frames.len() < 2 {
            return Step::Done(result, error);
        }
        let Some(frame) = self.frames.pop() else {
            return Step::Again;
        };
        if let Some(parent) = self.frames.last_mut() {
            parent.halves_result[frame.side] = result;
            parent.halves_error[frame.side] = error;
        }
        Step::Again
    }

    /// Samples near both ends and at the middle, then starts the recursion.
    fn sample(&mut self, host: &dyn Host, r: f64) -> Step {
        match self.sampling {
            Sampling::Start => {
                if eq10(host, self.a, self.b) {
                    return Step::Done(0.0, 0.0);
                }
                self.sampling = Sampling::NearA;
                Step::Evaluate(self.a1)
            }
            Sampling::NearA => {
                self.sampling = Sampling::FurtherFromA;
                self.fa1 = r;
                Step::Evaluate(self.a2)
            }
            Sampling::FurtherFromA => {
                self.sampling = Sampling::NearB;
                self.fa2 = r;
                self.fa = self.fa1 - (self.fa2 - self.fa1);
                Step::Evaluate(self.b1)
            }
            Sampling::NearB => {
                self.sampling = Sampling::FurtherFromB;
                self.fb1 = r;
                Step::Evaluate(self.b2)
            }
            Sampling::FurtherFromB => {
                self.sampling = Sampling::Middle;
                let fb2 = r;
                self.fb = self.fb1 + (self.fb1 - fb2);
                Step::Evaluate((self.a + self.b) / 2.0)
            }
            Sampling::Middle | Sampling::Recursion => {
                self.sampling = Sampling::Recursion;
                let fc = r;
                let h = self.b - self.a;
                let s = (h / 6.0) * (self.fa + 4.0 * fc + self.fb);
                self.frames.push(Frame::new(
                    self.a,
                    self.b,
                    self.digits + 1.0,
                    s,
                    self.fa,
                    self.fb,
                    fc,
                    MAX_DEPTH,
                    0,
                ));
                Step::Again
            }
        }
    }
}

impl Machine {
    /// ∫ label: from Y to X.
    pub(crate) fn integrate(&mut self, label: LabelNo) {
        if !self.no_matrix_in(true) {
            return;
        }
        if self.integrator.is_some() {
            self.error(error::NESTED);
            return;
        }
        self.remember_caller();
        if self.run.mode.is_active() {
            self.run.mode = ProgramMode::Run;
            self.program.line = self.program.line.saturating_sub(1);
        }
        let a = self.stack.y.re;
        let b = self.stack.x.re;
        let digits = f64::from(self.format.digits);
        self.begin_fast();
        self.integrator = Some(Integration::new(
            self.host.as_ref(),
            a,
            b,
            digits,
            f64::from(label),
        ));
        self.next_tick(Event::IntegralStep(RunEnd::Normal));
    }

    /// One step of the integration, after the function's run ended as
    /// `end`.
    pub(crate) fn integrate_step(&mut self, end: RunEnd) {
        if end.stopped_early() {
            self.finish_integral(end);
            return;
        }
        let fx = self.stack.x.re;
        let Some(integration) = self.integrator.as_mut() else {
            return;
        };
        let step = integration.iterate(self.host.as_ref(), fx);
        let label = integration.label;
        match step {
            Step::Done(result, error) => {
                integration.result = result;
                integration.error_estimate = error;
                self.finish_integral(RunEnd::Normal);
            }
            Step::Evaluate(t) => {
                let point = Cell::real(t);
                (self.stack.x, self.stack.y, self.stack.z, self.stack.t) =
                    (point, point, point, point);
                if !self.gosub_label(label) {
                    self.finish_integral(RunEnd::Failed);
                    return;
                }
                self.push_continuation(Continuation::Integrate);
            }
            Step::Again => {
                self.next_tick(Event::IntegralStep(RunEnd::Normal));
            }
        }
    }

    /// Ends ∫: the integral in X, the error estimate in Y (both 0 when the
    /// run was interrupted or failed).
    fn finish_integral(&mut self, end: RunEnd) {
        self.end_fast();
        let Some(integration) = self.integrator.take() else {
            return;
        };
        self.stack.x = Cell::real(integration.result);
        self.stack.y = Cell::real(integration.error_estimate);
        self.pop_continuation(end);
        if !self.nonzero_error_shown() {
            self.show_result();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::PortableHost;

    /// Integrates `f` over [0, 1] with `digits` digits; returns the result,
    /// the number of evaluations and whether the deepest level was reached.
    fn run(f: impl Fn(f64) -> f64, digits: f64) -> (f64, u32, bool) {
        let host = PortableHost;
        let mut it = Integration::new(&host, 0.0, 1.0, digits, 0.0);
        let mut fx = 0.0;
        let mut evaluations = 0;
        for _ in 0..100_000 {
            match it.iterate(&host, fx) {
                Step::Done(r, _) => return (r, evaluations, it.reached_depth),
                Step::Evaluate(t) => {
                    fx = f(t);
                    evaluations += 1;
                }
                Step::Again => {}
            }
        }
        panic!("no result");
    }

    // Evaluation counts and depth flags for these functions and settings.
    #[test]
    fn subdivision_follows_the_display_digits() {
        let (r, n, deep) = run(f64::sqrt, 2.0);
        assert_eq!((n, deep), (23, false));
        assert!((r - 0.6665300817786668).abs() < 1e-12);
        let (r, n, deep) = run(f64::sqrt, 4.0);
        assert_eq!((n, deep), (67, true));
        assert!((r - 0.6666666109277095).abs() < 1e-12);
        let (_, n, deep) = run(f64::sqrt, 9.0);
        assert_eq!((n, deep), (487, true));
        let step = |x: f64| if x >= 0.5 { 1.0 } else { 0.0 };
        assert_eq!(run(step, 2.0).1, 47);
        assert_eq!(run(step, 9.0).1, 55);
    }

    #[test]
    fn equal_limits_need_no_evaluation() {
        let host = PortableHost;
        let mut it = Integration::new(&host, 1.0, 1.0, 4.0, 0.0);
        assert_eq!(it.iterate(&host, 0.0), Step::Done(0.0, 0.0));
    }
}
