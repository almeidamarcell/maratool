//! The HP-15C keyboard: what each key does under each prefix, which keys
//! extend a prefix, and how USER mode and program mode change the prefix
//! of the A to E keys.
//!
//! A to E (keys 11 to 15) are labels 20 to 24 after GTO, GSB, LBL, SOLVE
//! and ∫, and name matrices A to E after the matrix prefixes.

use super::Command::*;
use super::{Arith, Binding, Command, INDEX_LABEL, Prefix, StepStyle};
use crate::machine::Machine;
use crate::machine::hp15c::matrix::MatrixName;
use crate::machine::hp15c::trig::TrigFn;
use crate::{AngleMode, KeyCode, Notation, ProgramMode};

/// Keys no keyboard has, standing in a stored step for STO and RCL keyed
/// outside USER mode.
pub(super) const STO_FIXED_KEY: KeyCode = 54;
pub(super) const RCL_FIXED_KEY: KeyCode = 55;

const fn on(command: Command) -> Option<Binding> {
    Some(Binding::of(command))
}

const fn styled(command: Command, style: StepStyle) -> Option<Binding> {
    Some(Binding::of(command).styled(style))
}

const fn keyboard_only(command: Command) -> Option<Binding> {
    Some(Binding::of(command).keyboard_only())
}

/// A command that really belongs to `prefix` (the f before the key was
/// redundant).
const fn under(command: Command, prefix: Prefix) -> Option<Binding> {
    Some(Binding::of(command).under(prefix))
}

/// The f-chained prefixes after which the A to E keys mean GSB.
pub(super) fn is_f_chained(prefix: Prefix) -> bool {
    matches!(prefix, Prefix::StoF | Prefix::RclF | Prefix::StoArithF(_))
}

/// STO and RCL arithmetic on A to E, (i) and I; the f forms belong to the
/// plain arithmetic prefix.
fn arith(
    prefix: Prefix,
    sto: impl Fn(Arith) -> Command,
    rcl: impl Fn(Arith) -> Command,
    style: StepStyle,
) -> Option<Binding> {
    match prefix {
        Prefix::StoArith(a) => styled(sto(a), style),
        Prefix::RclArith(a) => styled(rcl(a), style),
        Prefix::StoArithF(a) => Some(Binding::of(sto(a)).under(Prefix::StoArith(a)).styled(style)),
        Prefix::RclArithF(a) => Some(Binding::of(rcl(a)).under(Prefix::RclArith(a)).styled(style)),
        _ => None,
    }
}

/// The A to E keys under prefixes that take a label or a matrix.
fn label_key(key: KeyCode, prefix: Prefix) -> Option<Binding> {
    use Prefix as P;
    use StepStyle::{Letter, LetterUser};
    let label = key + 9;
    let m = MatrixName::ALL[usize::from(key - 11)];
    match prefix {
        P::Gosub => styled(Gosub(label), Letter),
        P::Label => styled(Label(label), Letter),
        P::Goto => styled(Goto(label), Letter),
        P::Solve => styled(Solve(label), Letter),
        P::Integrate => styled(Integrate(label), Letter),
        P::Sto => styled(StoreElement(m, true), LetterUser),
        P::StoFixed => styled(StoreElement(m, false), LetterUser),
        P::StoG => styled(StoreElementAt(m), Letter),
        P::Rcl => styled(RecallElement(m, true), LetterUser),
        P::RclFixed => styled(RecallElement(m, false), LetterUser),
        P::RclG => styled(RecallElementAt(m), Letter),
        P::Dim => styled(Dimension(m), Letter),
        P::RclDim => styled(RecallDimension(m), Letter),
        P::RclFDim => Some(
            Binding::of(RecallDimension(m))
                .under(P::RclDim)
                .styled(Letter),
        ),
        P::StoMatrix => styled(StoreMatrix(m), Letter),
        P::StoFMatrix => Some(
            Binding::of(StoreMatrix(m))
                .under(P::StoMatrix)
                .styled(Letter),
        ),
        P::RclMatrix => styled(RecallMatrix(m), Letter),
        P::RclFMatrix => Some(
            Binding::of(RecallMatrix(m))
                .under(P::RclMatrix)
                .styled(Letter),
        ),
        P::Result => on(SetResult(m)),
        P::Exchange => on(ExchangeElement(m)),
        P::Isg => styled(IsgElement(m), Letter),
        P::Dse => styled(DseElement(m), Letter),
        _ => arith(
            prefix,
            |a| StoreArithElement(m, a),
            |a| RecallArithElement(m, a),
            Letter,
        ),
    }
}

/// The digit keys under prefixes that take a digit.
fn digit_key(d: u8, prefix: Prefix) -> Option<Binding> {
    use Prefix as P;
    use StepStyle::DotDigit;
    match prefix {
        P::StoArith(a) => on(StoreArith(d, a)),
        P::StoArithDot(a) => styled(StoreArith(d + 10, a), DotDigit),
        P::RclArith(a) => on(RecallArith(d, a)),
        P::RclArithDot(a) => styled(RecallArith(d + 10, a), DotDigit),
        P::Fix => on(Display(Notation::Fix, d)),
        P::Sci => on(Display(Notation::Sci, d)),
        P::Eng => on(Display(Notation::Eng, d)),
        P::Rcl => on(Recall(d)),
        P::RclDot => on(Recall(d + 10)),
        P::Sto => on(Store(d)),
        P::StoDot => on(Store(d + 10)),
        P::MoveToLine => Some(Binding::of(LineDigit(d)).keeping_prefix().keyboard_only()),
        P::Goto => on(Goto(d)),
        P::Gosub => on(Gosub(d)),
        P::Solve => on(Solve(d)),
        P::Integrate => on(Integrate(d)),
        P::Label => on(Label(d)),
        P::GotoDot => styled(Goto(d + 10), DotDigit),
        P::GosubDot => styled(Gosub(d + 10), DotDigit),
        P::LabelDot => styled(Label(d + 10), DotDigit),
        P::SolveDot => styled(Solve(d + 10), DotDigit),
        P::IntegrateDot => styled(Integrate(d + 10), DotDigit),
        P::SetFlag => on(SetFlag(d)),
        P::ClearFlag => on(ClearFlag(d)),
        P::TestFlag => on(TestFlag(d)),
        P::Test => on(Test(d)),
        P::Exchange => on(Exchange(d)),
        P::ExchangeDot => styled(Exchange(d + 10), DotDigit),
        P::Matrix => on(MatrixFunction(d)),
        P::Isg => on(Isg(d)),
        P::Dse => on(Dse(d)),
        P::IsgDot => styled(Isg(d + 10), DotDigit),
        P::DseDot => styled(Dse(d + 10), DotDigit),
        P::None => on(Digit(d)),
        _ => None,
    }
}

pub(super) fn binding(prefix: Prefix, key: KeyCode) -> Option<Binding> {
    use Prefix as P;
    use StepStyle::{Letter, LetterUser};
    use TrigFn::{Cos, Sin, Tan};
    match (key, prefix) {
        // Top row: A to E, then CHS
        (11, P::G) => on(Square),
        (11, P::None) => on(SquareRoot),
        (12, P::G) => on(Ln),
        (12, P::None) => on(Exp),
        (13, P::G) => on(Log10),
        (13, P::None) => on(TenToX),
        (14, P::G) => on(Percent),
        (14, P::None) => on(Power),
        (15, P::G) => on(PercentChange),
        (15, P::None) => on(Reciprocal),
        (11..=15, _) => label_key(key, prefix),
        (16, P::G) => on(Abs),
        (16, P::None) => on(ChangeSign),
        // Digits
        (7, P::G) => on(SetAngle(AngleMode::Degrees)),
        (8, P::G) => on(SetAngle(AngleMode::Radians)),
        (9, P::G) => on(SetAngle(AngleMode::Grads)),
        (0, P::F) => on(Factorial),
        (0, P::G) => on(Mean),
        (1, P::G) => on(ToPolar),
        (1, P::F) => on(ToRectangular),
        (2, P::F) => on(ToHms),
        (2, P::G) => on(ToHours),
        (3, P::F) => on(ToRadians),
        (3, P::G) => on(ToDegrees),
        (0..=9, _) => digit_key(key, prefix),
        (10, P::None) => on(Divide),
        (10, P::G) => on(TestXLeY),
        // Second row
        (21, P::None) => keyboard_only(StepForward),
        (21, P::G) => keyboard_only(StepBack),
        (23, P::G) => on(ArcTrig(Sin)),
        (23, P::None) => on(Trig(Sin)),
        (23, P::Hyp) => on(Hyperbolic(Sin)),
        (23, P::HypInverse) => on(ArcHyperbolic(Sin)),
        (24, P::F) => on(ShowImaginary),
        (24, P::Rcl) => styled(RecallIndirect(true), LetterUser),
        (24, P::RclF) => under(RecallIndirect(true), P::Rcl),
        (24, P::RclFixed) => styled(RecallIndirect(false), LetterUser),
        (24, P::RclFixedF) => under(RecallIndirect(false), P::RclFixed),
        (24, P::Sto) => styled(StoreIndirect(true), LetterUser),
        (24, P::StoF) => under(StoreIndirect(true), P::Sto),
        (24, P::StoFixed) => styled(StoreIndirect(false), LetterUser),
        (24, P::StoFixedF) => under(StoreIndirect(false), P::StoFixed),
        (24, P::G) => on(ArcTrig(Cos)),
        (24, P::None) => on(Trig(Cos)),
        (24, P::Hyp) => on(Hyperbolic(Cos)),
        (24, P::HypInverse) => on(ArcHyperbolic(Cos)),
        (24, P::Exchange) => on(ExchangeIndirect),
        (24, P::StoG) => on(StoreElementAtIndirect),
        (24, P::RclG) => on(RecallElementAtIndirect),
        (24, P::Isg) => on(IsgIndirect),
        (24, P::Dse) => on(DseIndirect),
        (24, _) => arith(prefix, StoreArithIndirect, RecallArithIndirect, Letter),
        (25, P::F) => on(MakeComplex),
        (25, P::Rcl) => on(RecallIndex),
        (25, P::RclF) => under(RecallIndex, P::Rcl),
        (25, P::Sto) => on(StoreIndex),
        (25, P::StoF) => under(StoreIndex, P::Sto),
        (25, P::G) => on(ArcTrig(Tan)),
        (25, P::None) => on(Trig(Tan)),
        (25, P::Hyp) => on(Hyperbolic(Tan)),
        (25, P::HypInverse) => on(ArcHyperbolic(Tan)),
        (25, P::Goto) => on(Goto(INDEX_LABEL)),
        (25, P::Gosub) => on(Gosub(INDEX_LABEL)),
        (25, P::Exchange) => on(ExchangeIndex),
        (25, P::Fix) => on(DisplayIndexed(Notation::Fix)),
        (25, P::Sci) => on(DisplayIndexed(Notation::Sci)),
        (25, P::Eng) => on(DisplayIndexed(Notation::Eng)),
        (25, P::ClearFlag) => on(ClearFlagIndexed),
        (25, P::SetFlag) => on(SetFlagIndexed),
        (25, P::TestFlag) => on(TestFlagIndexed),
        (25, P::RclDim) => on(RecallDimensionIndirect),
        (25, P::RclFDim) => under(RecallDimensionIndirect, P::RclDim),
        (25, P::Dim) => on(DimensionIndirect),
        (25, P::Isg) => on(IsgIndex),
        (25, P::Dse) => on(DseIndex),
        (25, _) => arith(prefix, StoreArithIndex, RecallArithIndex, StepStyle::Codes),
        (26, P::G) => on(Pi),
        (26, P::Sto) => on(StoreResult),
        (26, P::StoF) => under(StoreResult, P::Sto),
        (26, P::Rcl) => on(RecallResult),
        (26, P::RclF) => under(RecallResult, P::Rcl),
        (26, P::None) => on(Exponent),
        (20, P::G) => on(TestXEqZero),
        (20, P::None) => on(Multiply),
        // Third row
        (31, P::F) => on(Pause),
        (31, P::G) => keyboard_only(ProgramMode),
        (31, P::None) => on(RunStop),
        (32, P::F) => on(ClearStatistics),
        (32, P::G) => on(Return),
        (33, P::F) => keyboard_only(ClearProgram),
        (33, P::G) => on(RollUp),
        (33, P::None) => on(RollDown),
        (34, P::F) => on(ClearRegisters),
        (34, P::G) => on(Round),
        (34, P::None) => on(SwapXY),
        (35, P::F) => keyboard_only(ShowMantissa),
        (35, P::G) => on(ClearX),
        (35, P::None) => keyboard_only(Backspace),
        (36, P::Sto) => on(StoreRandom),
        (36, P::StoF) => under(StoreRandom, P::Sto),
        (36, P::Rcl) => on(RecallRandom),
        (36, P::RclF) => under(RecallRandom, P::Rcl),
        (36, P::F) => on(Random),
        (36, P::G) => on(LastX),
        (36, P::None) => on(Enter),
        (30, P::None) => on(Subtract),
        (30, P::F) => on(SwapReIm),
        // Bottom row
        (41, P::None) => keyboard_only(NextSeparator),
        (41, P::Rcl) => keyboard_only(RecallServiceCode),
        (41, P::Sto) => keyboard_only(RecallTestValue),
        (41, P::RclG) => keyboard_only(KeyboardCheck),
        (44, P::F) => on(FractionalPart),
        (44, P::G) => on(IntegerPart),
        (45, P::G) => keyboard_only(MemoryInfo),
        (45, P::F) => keyboard_only(ToggleUser),
        (48, P::G) => on(StdDev),
        (48, P::F) => on(Estimate(false)),
        (48, P::None) => on(Point),
        (49, P::Rcl) => on(RecallSums),
        (49, P::F) => on(LinearRegression),
        (49, P::G) => on(SigmaMinus),
        (49, P::Sto) => under(SigmaPlus, P::None),
        (49, P::None) => on(SigmaPlus),
        (40, P::None) => on(Add),
        (40, P::F) => on(Permutations),
        (40, P::G) => on(Combinations),
        (40, P::RclG) => keyboard_only(ToggleFeedback),
        // The step that fills empty program memory.
        (50, P::None) => on(Nop),
        _ => None,
    }
}

pub(super) fn transition(prefix: Prefix, key: KeyCode) -> Option<Prefix> {
    use Prefix as P;
    match (key, prefix) {
        (42, P::StoArith(a)) => Some(P::StoArithF(a)),
        (42, P::RclArith(a)) => Some(P::RclArithF(a)),
        (48, P::StoArith(a)) => Some(P::StoArithDot(a)),
        (48, P::RclArith(a)) => Some(P::RclArithDot(a)),
        (16, P::Goto) => Some(P::MoveToLine),
        (16, P::F) => Some(P::Matrix),
        (16, P::StoF) => Some(P::StoFMatrix),
        (16, P::RclF) => Some(P::RclFMatrix),
        (16, P::Sto) => Some(P::StoMatrix),
        (16, P::Rcl) => Some(P::RclMatrix),
        (7, P::F) => Some(P::Fix),
        (8, P::F) => Some(P::Sci),
        (9, P::F) => Some(P::Eng),
        (10 | 20 | 30 | 40, P::Sto) => Arith::of_key(key).map(P::StoArith),
        (10 | 20 | 30 | 40, P::Rcl) => Arith::of_key(key).map(P::RclArith),
        (10, P::F) => Some(P::Solve),
        (20, P::F) => Some(P::Integrate),
        (30, P::G) => Some(P::Test),
        (21, P::F) => Some(P::Label),
        (22, P::None) => Some(P::Goto),
        (22, P::F) => Some(P::Hyp),
        (22, P::G) => Some(P::HypInverse),
        (23, P::F) => Some(P::Dim),
        (23, P::Rcl) => Some(P::RclDim),
        (23, P::RclF) => Some(P::RclFDim),
        (26, P::F) => Some(P::Result),
        (4, P::F) => Some(P::Exchange),
        (4, P::G) => Some(P::SetFlag),
        (5, P::G) => Some(P::ClearFlag),
        (5, P::F) => Some(P::Dse),
        (6, P::G) => Some(P::TestFlag),
        (6, P::F) => Some(P::Isg),
        (32, P::None) => Some(P::Gosub),
        (42, P::Sto) => Some(P::StoF),
        (42, P::Rcl) => Some(P::RclF),
        (42, P::StoFixed) => Some(P::StoFixedF),
        (42, P::RclFixed) => Some(P::RclFixedF),
        (42, P::None) => Some(P::F),
        (43, P::None) => Some(P::G),
        (43, P::Sto) => Some(P::StoG),
        (43, P::Rcl) => Some(P::RclG),
        (44, P::None) => Some(P::Sto),
        (STO_FIXED_KEY, P::None) => Some(P::StoFixed),
        (45, P::None) => Some(P::Rcl),
        (RCL_FIXED_KEY, P::None) => Some(P::RclFixed),
        (48, P::Sto) => Some(P::StoDot),
        (48, P::Rcl) => Some(P::RclDot),
        (48, P::Label) => Some(P::LabelDot),
        (48, P::Goto) => Some(P::GotoDot),
        (48, P::Gosub) => Some(P::GosubDot),
        (48, P::Solve) => Some(P::SolveDot),
        (48, P::Integrate) => Some(P::IntegrateDot),
        (48, P::Exchange) => Some(P::ExchangeDot),
        (48, P::Isg) => Some(P::IsgDot),
        (48, P::Dse) => Some(P::DseDot),
        _ => None,
    }
}

/// Before a key from the keyboard is looked up: the A to E keys run their
/// label (GSB) in USER mode and after an f-chained prefix, and their
/// primary function after f in USER mode. In program mode, outside USER
/// mode, STO and RCL before A to E or (i) become the forms that don't move
/// the element pointers. These changes don't redraw the prefix annunciator;
/// the next prefix change does.
pub(crate) fn label_keys_adjust_prefix(m: &mut Machine, key: KeyCode) {
    let bound = m.lookup(key, super::Lookup::Probe);
    let programming = m.run.mode == ProgramMode::Program;
    let user = m.modes.user;
    let f_like = m.pending.prefix == Prefix::F || is_f_chained(m.pending.prefix);
    let fixed_form = |p: Prefix| match p {
        Prefix::Sto => Prefix::StoFixed,
        Prefix::Rcl => Prefix::RclFixed,
        other => other,
    };
    if (11..=15).contains(&key) {
        if user {
            if f_like {
                m.pending.prefix = Prefix::None;
            } else if m.pending.prefix == Prefix::None || bound.is_none() {
                m.pending.prefix = Prefix::Gosub;
            }
        } else if f_like {
            m.pending.prefix = Prefix::Gosub;
        } else if programming {
            m.pending.prefix = fixed_form(m.pending.prefix);
        }
    } else if key == 24 && programming && !user {
        m.pending.prefix = fixed_form(m.pending.prefix);
    }
}
