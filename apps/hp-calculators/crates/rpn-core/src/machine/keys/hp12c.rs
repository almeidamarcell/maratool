//! The HP-12C keyboard: what each key does under each prefix, and which
//! keys extend a prefix.

use super::Command::*;
use super::{Arith, Binding, Command, Prefix};
use crate::{KeyCode, Notation};

const fn on(command: Command) -> Option<Binding> {
    Some(Binding::of(command))
}

/// Commands that leave the next financial key solving.
const fn solving(command: Command) -> Option<Binding> {
    Some(Binding::of(command).keeping_solve())
}

const fn keyboard_only(command: Command) -> Option<Binding> {
    Some(Binding::of(command).keyboard_only())
}

pub(super) fn binding(prefix: Prefix, key: KeyCode) -> Option<Binding> {
    use Prefix as P;
    match (key, prefix) {
        // n i PV PMT FV
        (11, P::F) => on(Amortize),
        (12, P::F) => on(SimpleInterest),
        (13, P::F) => on(Npv),
        (14, P::F) => on(Round),
        (15, P::F) => on(Irr(false)),
        (11, P::G) => solving(TimesTwelve),
        (12, P::G) => solving(DivideTwelve),
        (13, P::G) => on(CashFlowZero),
        (14, P::G) => on(CashFlow),
        (15, P::G) => on(CashFlowCount),
        (11..=15, P::Rcl) => on(RecallFinancial(usize::from(key - 11), false)),
        (11 | 12, P::RclG) => on(RecallFinancial(usize::from(key - 11), true)),
        (14, P::RclG) => on(RecallCashFlow),
        (15, P::RclG) => on(RecallCashFlowCount),
        (11..=15, P::Sto) => solving(StoreFinancial(usize::from(key - 11))),
        (11..=15, P::None) => solving(Financial(usize::from(key - 11))),
        (16, P::G) => on(DateAdd),
        (16, P::None) => on(ChangeSign),
        // Digits
        (0..=9, P::F) => on(Display(Notation::Fix, key)),
        (0..=9, P::Rcl) => on(Recall(key)),
        (0..=9, P::RclDot) => on(Recall(key + 10)),
        (0..=9, P::Sto) => on(Store(key)),
        (0..=9, P::StoDot) => on(Store(key + 10)),
        (0..=9, P::StoArith(op)) => on(StoreArith(key, op)),
        (0..=9, P::GotoLine) => Some(Binding::of(LineDigit(key)).keeping_prefix().keyboard_only()),
        (7, P::G) => solving(SetBegin(true)),
        (8, P::G) => solving(SetBegin(false)),
        (9, P::G) => keyboard_only(MemoryInfo),
        (4, P::G) => on(SetDayFirst(true)),
        (5, P::G) => on(SetDayFirst(false)),
        (0, P::G) => on(Mean),
        (1, P::G) => on(Estimate(true)),
        (2, P::G) => on(Estimate(false)),
        (3, P::G) => on(Factorial),
        (6, P::G) => on(WeightedMean),
        (0..=9, P::None) => on(Digit(key)),
        (10, P::None) => on(Divide),
        // Second row
        (21, P::F) => on(BondPrice),
        (21, P::G) => on(SquareRoot),
        (21, P::None) => on(Power),
        (22, P::F) => on(BondYield),
        (22, P::G) => on(Exp),
        (22, P::None) => on(Reciprocal),
        (23, P::F) => on(DepreciationStraightLine),
        (23, P::G) => on(Ln),
        (23, P::None) => on(PercentOfTotal),
        (24, P::F) => on(DepreciationSumOfDigits),
        (24, P::G) => on(FractionalPart),
        (24, P::None) => on(PercentChange),
        (25, P::F) => on(DepreciationDecliningBalance),
        (25, P::G) => on(IntegerPart),
        (25, P::None) => on(Percent),
        (26, P::G) => on(DaysBetween),
        (26, P::Sto) => on(ToggleCompound),
        (26, P::None) => on(Exponent),
        (20, P::None) => on(Multiply),
        // Third row
        (31, P::G) => on(Pause),
        (31, P::F) => keyboard_only(ProgramMode),
        (31, P::None) => on(RunStop),
        (31, P::RclG) => on(Irr(true)),
        (32, P::F) => on(ClearStatistics),
        (32, P::G) => keyboard_only(StepBack),
        (32, P::None) => keyboard_only(StepForward),
        (33, P::F) => keyboard_only(ClearProgram),
        (33, P::None) => on(RollDown),
        (34, P::F) => on(ClearFinancial),
        (34, P::G) => on(TestXLeY),
        (34, P::None) => on(SwapXY),
        (35, P::F) => keyboard_only(ClearRegisters),
        (35, P::G) => on(TestXEqZero),
        (35, P::None) => on(ClearX),
        (36, P::F) => keyboard_only(ShowMantissa),
        (36, P::G) => on(LastX),
        (36, P::None) => on(Enter),
        (30, P::None) => on(Subtract),
        (30, P::G) => keyboard_only(Backspace),
        // Bottom row
        (41, P::None) => keyboard_only(NextSeparator),
        (41, P::Rcl) => keyboard_only(RecallServiceCode),
        (41, P::RclG) => keyboard_only(Nop),
        (41, P::Sto) => keyboard_only(RecallTestValue),
        (48, P::F) => on(DisplayScientific),
        (48, P::G) => on(StdDev),
        (48, P::GotoLine) => keyboard_only(ClearLineDigits),
        (48, P::None) => on(Point),
        (49, P::G) => on(SigmaMinus),
        (49, P::None) => on(SigmaPlus),
        (40, P::None) => on(Add),
        (40, P::RclG) => keyboard_only(ToggleFeedback),
        // The backspace key the page adds.
        (98, P::None) => keyboard_only(Backspace),
        _ => None,
    }
}

pub(super) fn transition(prefix: Prefix, key: KeyCode) -> Option<Prefix> {
    use Prefix as P;
    match (key, prefix) {
        (10 | 20 | 30 | 40, P::Sto) => Arith::of_key(key).map(P::StoArith),
        (33, P::G) => Some(P::GotoLine),
        (42, P::None) => Some(P::F),
        (43, P::None) => Some(P::G),
        (43, P::Rcl) => Some(P::RclG),
        (44, P::None) => Some(P::Sto),
        (45, P::None) => Some(P::Rcl),
        (48, P::Sto) => Some(P::StoDot),
        (48, P::Rcl) => Some(P::RclDot),
        _ => None,
    }
}
