//! The keyboard as data: prefix states, the commands keys run, and how a
//! key press is resolved against the pending prefix.
//!
//! Each model has a table mapping (prefix, key) to a [`Binding`] and a table
//! of prefix transitions (prefix, key) to the next [`Prefix`]. A key with no
//! binding under the pending prefix runs its unshifted command instead; on
//! the 15C an f-chained prefix (STO f, RCL f, STO+ f, ...) first tries the
//! key's f binding.

mod hp12c;
mod hp15c;

use super::Machine;
use super::hp15c::matrix::MatrixName;
use super::hp15c::trig::TrigFn;
use super::runs::RunEnd;
use super::status::Hold;
use crate::{AngleMode, KeyCode, Model, Notation, ProgramMode};

pub(crate) use hp15c::label_keys_adjust_prefix;

/// The four arithmetic operations of STO and RCL arithmetic.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Arith {
    Add,
    Sub,
    Mul,
    Div,
}

impl Arith {
    pub(crate) const ALL: [Arith; 4] = [Arith::Add, Arith::Sub, Arith::Mul, Arith::Div];

    /// The key of the operation: + 40, − 30, × 20, ÷ 10.
    pub(crate) fn key(self) -> KeyCode {
        match self {
            Arith::Add => 40,
            Arith::Sub => 30,
            Arith::Mul => 20,
            Arith::Div => 10,
        }
    }

    pub(crate) fn of_key(key: KeyCode) -> Option<Arith> {
        Arith::ALL.into_iter().find(|a| a.key() == key)
    }

    fn sign(self) -> &'static str {
        match self {
            Arith::Add => "+",
            Arith::Sub => "-",
            Arith::Mul => "×",
            Arith::Div => "÷",
        }
    }
}

/// What the keys pressed so far wait for. The variants after `Rcl` exist on
/// one model only (see the transition tables).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Prefix {
    None,
    F,
    G,
    Sto,
    Rcl,
    /// STO . and RCL .: registers .0 to .9.
    StoDot,
    RclDot,
    /// STO + − × ÷, then (15C) with . for registers .0 to .9, or with f for
    /// A to E, (i) and I.
    StoArith(Arith),
    StoArithDot(Arith),
    StoArithF(Arith),
    /// RCL + − × ÷ and their . and f forms (15C).
    RclArith(Arith),
    RclArithDot(Arith),
    RclArithF(Arith),
    /// STO g (15C: a matrix element by row and column).
    StoG,
    /// RCL g (12C: n/12, i×12, CFj, Nj; 15C: a matrix element by row and
    /// column).
    RclG,
    /// STO f and RCL f (15C).
    StoF,
    RclF,
    /// 15C program steps: STO and RCL keyed outside USER mode, whose A to E
    /// and (i) forms don't move the element pointers. Shown as STO and RCL.
    StoFixed,
    RclFixed,
    StoFixedF,
    RclFixedF,
    /// 12C GTO: the two digits of a line follow.
    GotoLine,
    /// Moves the line pointer to the line typed next: 12C GTO . nn in
    /// program mode, 15C GTO CHS nnn.
    MoveToLine,
    /// 15C GTO, GSB and LBL, and their . forms (labels .0 to .9).
    Goto,
    GotoDot,
    Gosub,
    GosubDot,
    Label,
    LabelDot,
    Solve,
    SolveDot,
    Integrate,
    IntegrateDot,
    Hyp,
    HypInverse,
    Fix,
    Sci,
    Eng,
    SetFlag,
    ClearFlag,
    TestFlag,
    /// f x⇄ (and x⇄ . for registers .0 to .9).
    Exchange,
    ExchangeDot,
    /// g TEST n.
    Test,
    Dim,
    RclDim,
    RclFDim,
    Matrix,
    StoMatrix,
    RclMatrix,
    StoFMatrix,
    RclFMatrix,
    Result,
    Isg,
    IsgDot,
    Dse,
    DseDot,
}

/// The keys of a prefix, as many as a prefix has.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct KeyPath {
    keys: [KeyCode; 3],
    len: usize,
}

impl KeyPath {
    fn of(keys: &[KeyCode]) -> Self {
        let mut path = KeyPath {
            keys: [0; 3],
            len: keys.len(),
        };
        path.keys[..keys.len()].copy_from_slice(keys);
        path
    }

    pub(crate) fn as_slice(&self) -> &[KeyCode] {
        &self.keys[..self.len]
    }

    /// The keys read as one decimal number, two digits per key (STO . is
    /// 4448), which is how the program display reads a step's prefix.
    fn number(&self) -> u64 {
        self.as_slice()
            .iter()
            .fold(0, |n, &k| n * 100 + u64::from(k))
    }
}

impl Prefix {
    /// Every prefix, for reading a stored step back.
    fn all() -> impl Iterator<Item = Prefix> {
        use Prefix::*;
        let fixed = [
            None,
            F,
            G,
            Sto,
            Rcl,
            StoDot,
            RclDot,
            StoG,
            RclG,
            StoF,
            RclF,
            StoFixed,
            RclFixed,
            StoFixedF,
            RclFixedF,
            GotoLine,
            MoveToLine,
            Goto,
            GotoDot,
            Gosub,
            GosubDot,
            Label,
            LabelDot,
            Solve,
            SolveDot,
            Integrate,
            IntegrateDot,
            Hyp,
            HypInverse,
            Fix,
            Sci,
            Eng,
            SetFlag,
            ClearFlag,
            TestFlag,
            Exchange,
            ExchangeDot,
            Test,
            Dim,
            RclDim,
            RclFDim,
            Matrix,
            StoMatrix,
            RclMatrix,
            StoFMatrix,
            RclFMatrix,
            Result,
            Isg,
            IsgDot,
            Dse,
            DseDot,
        ];
        let arith = Arith::ALL.into_iter().flat_map(|a| {
            [
                StoArith(a),
                StoArithDot(a),
                StoArithF(a),
                RclArith(a),
                RclArithDot(a),
                RclArithF(a),
            ]
        });
        fixed.into_iter().chain(arith)
    }

    /// The keys that set this prefix from none, in order.
    pub(crate) fn keys(self, model: Model) -> KeyPath {
        use Prefix::*;
        let (sto, rcl, f, g, dot) = (44, 45, 42, 43, 48);
        match self {
            None => KeyPath::of(&[]),
            F => KeyPath::of(&[f]),
            G => KeyPath::of(&[g]),
            Sto => KeyPath::of(&[sto]),
            Rcl => KeyPath::of(&[rcl]),
            StoDot => KeyPath::of(&[sto, dot]),
            RclDot => KeyPath::of(&[rcl, dot]),
            StoArith(a) => KeyPath::of(&[sto, a.key()]),
            StoArithDot(a) => KeyPath::of(&[sto, a.key(), dot]),
            StoArithF(a) => KeyPath::of(&[sto, a.key(), f]),
            RclArith(a) => KeyPath::of(&[rcl, a.key()]),
            RclArithDot(a) => KeyPath::of(&[rcl, a.key(), dot]),
            RclArithF(a) => KeyPath::of(&[rcl, a.key(), f]),
            StoG => KeyPath::of(&[sto, g]),
            RclG => KeyPath::of(&[rcl, g]),
            StoF => KeyPath::of(&[sto, f]),
            RclF => KeyPath::of(&[rcl, f]),
            StoFixed => KeyPath::of(&[hp15c::STO_FIXED_KEY]),
            RclFixed => KeyPath::of(&[hp15c::RCL_FIXED_KEY]),
            StoFixedF => KeyPath::of(&[hp15c::STO_FIXED_KEY, f]),
            RclFixedF => KeyPath::of(&[hp15c::RCL_FIXED_KEY, f]),
            GotoLine => KeyPath::of(&[g, 33]),
            MoveToLine => match model {
                Model::Hp12c => KeyPath::of(&[g, 33, dot]),
                Model::Hp15c => KeyPath::of(&[22, 16]),
            },
            Goto => KeyPath::of(&[22]),
            GotoDot => KeyPath::of(&[22, dot]),
            Gosub => KeyPath::of(&[32]),
            GosubDot => KeyPath::of(&[32, dot]),
            Label => KeyPath::of(&[f, 21]),
            LabelDot => KeyPath::of(&[f, 21, dot]),
            Solve => KeyPath::of(&[f, 10]),
            SolveDot => KeyPath::of(&[f, 10, dot]),
            Integrate => KeyPath::of(&[f, 20]),
            IntegrateDot => KeyPath::of(&[f, 20, dot]),
            Hyp => KeyPath::of(&[f, 22]),
            HypInverse => KeyPath::of(&[g, 22]),
            Fix => KeyPath::of(&[f, 7]),
            Sci => KeyPath::of(&[f, 8]),
            Eng => KeyPath::of(&[f, 9]),
            SetFlag => KeyPath::of(&[g, 4]),
            ClearFlag => KeyPath::of(&[g, 5]),
            TestFlag => KeyPath::of(&[g, 6]),
            Exchange => KeyPath::of(&[f, 4]),
            ExchangeDot => KeyPath::of(&[f, 4, dot]),
            Test => KeyPath::of(&[g, 30]),
            Dim => KeyPath::of(&[f, 23]),
            RclDim => KeyPath::of(&[rcl, 23]),
            RclFDim => KeyPath::of(&[rcl, f, 23]),
            Matrix => KeyPath::of(&[f, 16]),
            StoMatrix => KeyPath::of(&[sto, 16]),
            RclMatrix => KeyPath::of(&[rcl, 16]),
            StoFMatrix => KeyPath::of(&[sto, f, 16]),
            RclFMatrix => KeyPath::of(&[rcl, f, 16]),
            Result => KeyPath::of(&[f, 26]),
            Isg => KeyPath::of(&[f, 6]),
            IsgDot => KeyPath::of(&[f, 6, dot]),
            Dse => KeyPath::of(&[f, 5]),
            DseDot => KeyPath::of(&[f, 5, dot]),
        }
    }

    /// The prefix whose keys, read as one number two digits per key, make
    /// `number`.
    pub(crate) fn with_number(model: Model, number: u64) -> Option<Prefix> {
        Prefix::all().find(|p| p.keys(model).number() == number)
    }

    /// The prefix annunciator text. A ★ marks the . forms.
    pub(crate) fn label(self) -> String {
        use Prefix::*;
        let text = match self {
            None => "",
            F => "f",
            G => "g",
            Sto | StoFixed | StoFixedF => "STO",
            Rcl | RclFixed | RclFixedF => "RCL",
            StoDot => "STO★",
            RclDot => "RCL★",
            // The f forms of RCL arithmetic read like their STO twins.
            StoArith(a) => return format!("STO{}", a.sign()),
            StoArithDot(a) => return format!("STO{}★", a.sign()),
            StoArithF(a) | RclArithF(a) => return format!("STO{} f", a.sign()),
            RclArith(a) => return format!("RCL{}", a.sign()),
            RclArithDot(a) => return format!("RCL{}★", a.sign()),
            StoG => "STO g",
            RclG => "RCL g",
            StoF => "STO f",
            RclF => "RCL f",
            GotoLine | Goto => "GTO",
            MoveToLine | GotoDot => "GTO★",
            Gosub => "GSB",
            GosubDot => "GSB★",
            Label => "LBL",
            LabelDot => "LBL★",
            Solve => "SOLV",
            SolveDot => "SOLV★",
            Integrate => "INTG",
            IntegrateDot => "INTG★",
            Hyp => "HYP",
            HypInverse => "HYP-1",
            Fix => "FIX",
            Sci => "SCI",
            Eng => "ENG",
            SetFlag => "SF",
            ClearFlag => "CF",
            TestFlag => "F?",
            Exchange => "X⇄",
            ExchangeDot => "X⇄★",
            Test => "TEST",
            Dim => "DIM",
            RclDim | RclFDim => "RCL D",
            Matrix => "M",
            StoMatrix | StoFMatrix => "STO M",
            RclMatrix | RclFMatrix => "RCL M",
            Result => "Res",
            Isg => "ISG",
            IsgDot => "ISG★",
            Dse => "DSE",
            DseDot => "DSE★",
        };
        text.to_string()
    }

    /// The prefixes a line-number entry starts with (the digits typed so
    /// far are dropped when one is set).
    pub(crate) fn takes_line_digits(self) -> bool {
        matches!(self, Prefix::GotoLine | Prefix::Goto | Prefix::MoveToLine)
    }
}

/// How the 15C shows a stored step in program mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) enum StepStyle {
    /// The key codes as stored.
    #[default]
    Codes,
    /// The . form of a label or register: the point and digit show as `o`
    /// and the digit (LBL .5 is `42.21.o5`).
    DotDigit,
    /// A label key A to E shows as the letter.
    Letter,
    /// Like `Letter`, and STO/RCL show whether they were keyed in USER mode
    /// (`44u`) or not (`44`).
    LetterUser,
}

/// A label number: 0 to 9, .0 to .9 as 10 to 19, A to E as 20 to 24, and
/// [`INDEX_LABEL`] for the label (or line) held in the index register.
pub(crate) type LabelNo = u8;

/// The label number of the I key after GTO and GSB.
pub(crate) const INDEX_LABEL: LabelNo = 25;

/// The financial registers of the 12C, in key order.
pub(crate) type FinReg = usize;

/// What a key does once its prefix is complete.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Command {
    Nop,
    // Number entry.
    Digit(u8),
    Point,
    Exponent,
    ChangeSign,
    Backspace,
    // Stack.
    Enter,
    ClearX,
    RollDown,
    RollUp,
    SwapXY,
    LastX,
    // Arithmetic and functions of X.
    Add,
    Subtract,
    Multiply,
    Divide,
    Reciprocal,
    SquareRoot,
    Square,
    Power,
    Exp,
    Ln,
    Log10,
    TenToX,
    Percent,
    PercentChange,
    PercentOfTotal,
    Abs,
    Factorial,
    FractionalPart,
    IntegerPart,
    Round,
    // Display.
    /// FIX, SCI or ENG with this many digits.
    Display(Notation, u8),
    /// 12C f .: scientific notation with all digits.
    DisplayScientific,
    /// FIX, SCI or ENG with the digit count in I.
    DisplayIndexed(Notation),
    /// ON: the next decimal separator style.
    NextSeparator,
    /// Shows all ten digits of X's mantissa until the next key.
    ShowMantissa,
    MemoryInfo,
    // Registers.
    Store(u8),
    Recall(u8),
    StoreArith(u8, Arith),
    RecallArith(u8, Arith),
    StoreIndex,
    RecallIndex,
    ClearRegisters,
    ClearFinancial,
    /// RCL ON: the value the self test reports.
    RecallServiceCode,
    /// STO ON: a value the keyboard test leaves.
    RecallTestValue,
    // Modes.
    SetBegin(bool),
    /// D.MY (true) or M.DY date order.
    SetDayFirst(bool),
    ToggleCompound,
    SetAngle(AngleMode),
    ToggleUser,
    ToggleFeedback,
    /// RCL g ON on the 15C: a keyboard check with nothing to show.
    KeyboardCheck,
    // Programs.
    RunStop,
    /// P/R from run mode.
    ProgramMode,
    StepForward,
    StepBack,
    Return,
    Pause,
    /// CLEAR PRGM outside program mode.
    ClearProgram,
    Goto(LabelNo),
    Gosub(LabelNo),
    Label(LabelNo),
    /// A digit of the line after GTO (12C) or GTO CHS (15C).
    LineDigit(u8),
    /// 12C GTO . outside program mode: drops the digits typed.
    ClearLineDigits,
    // Conditions and loops.
    TestXLeY,
    TestXEqZero,
    /// 15C TEST n.
    Test(u8),
    SetFlag(u8),
    ClearFlag(u8),
    TestFlag(u8),
    SetFlagIndexed,
    ClearFlagIndexed,
    TestFlagIndexed,
    Isg(u8),
    Dse(u8),
    IsgIndex,
    DseIndex,
    IsgIndirect,
    DseIndirect,
    // 12C finance.
    /// n, i, PV, PMT, FV: store X, or solve right after another financial
    /// key.
    Financial(FinReg),
    StoreFinancial(FinReg),
    /// RCL n, i, PV, PMT, FV; `per_year`: RCL g n (n/12) and RCL g i (i×12).
    RecallFinancial(FinReg, bool),
    TimesTwelve,
    DivideTwelve,
    Amortize,
    SimpleInterest,
    CashFlowZero,
    CashFlow,
    CashFlowCount,
    RecallCashFlow,
    RecallCashFlowCount,
    Npv,
    /// IRR; `true` starts from the guess in X (RCL g R/S).
    Irr(bool),
    BondPrice,
    BondYield,
    DepreciationStraightLine,
    DepreciationSumOfDigits,
    DepreciationDecliningBalance,
    DateAdd,
    DaysBetween,
    // Statistics.
    SigmaPlus,
    SigmaMinus,
    ClearStatistics,
    Mean,
    StdDev,
    WeightedMean,
    /// x̂,r (true) or ŷ,r.
    Estimate(bool),
    RecallSums,
    LinearRegression,
    // 15C functions.
    Trig(TrigFn),
    ArcTrig(TrigFn),
    Hyperbolic(TrigFn),
    ArcHyperbolic(TrigFn),
    ToPolar,
    ToRectangular,
    ToHms,
    ToHours,
    ToRadians,
    ToDegrees,
    Pi,
    Permutations,
    Combinations,
    Random,
    StoreRandom,
    RecallRandom,
    // 15C complex numbers.
    /// f I: X becomes the imaginary part of Y.
    MakeComplex,
    SwapReIm,
    ShowImaginary,
    // 15C SOLVE and ∫.
    Solve(LabelNo),
    Integrate(LabelNo),
    // 15C registers through I.
    Exchange(u8),
    ExchangeIndirect,
    ExchangeIndex,
    /// STO (i) / RCL (i); `true` for the form that advances the element
    /// pointers (keyed in USER mode).
    StoreIndirect(bool),
    RecallIndirect(bool),
    StoreArithIndirect(Arith),
    RecallArithIndirect(Arith),
    StoreArithIndex(Arith),
    RecallArithIndex(Arith),
    // 15C matrices.
    /// STO A to E: X into the element at (R0, R1); `true` for the form
    /// that then moves the pointers on (keyed in USER mode).
    StoreElement(MatrixName, bool),
    RecallElement(MatrixName, bool),
    /// STO g / RCL g A to E: the element at (Y, X).
    StoreElementAt(MatrixName),
    RecallElementAt(MatrixName),
    StoreElementAtIndirect,
    RecallElementAtIndirect,
    ExchangeElement(MatrixName),
    IsgElement(MatrixName),
    DseElement(MatrixName),
    StoreArithElement(MatrixName, Arith),
    RecallArithElement(MatrixName, Arith),
    Dimension(MatrixName),
    DimensionIndirect,
    RecallDimension(MatrixName),
    RecallDimensionIndirect,
    MatrixFunction(u8),
    StoreMatrix(MatrixName),
    RecallMatrix(MatrixName),
    SetResult(MatrixName),
    StoreResult,
    RecallResult,
}

/// A command bound to a key under a prefix, with how it behaves.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Binding {
    pub(crate) command: Command,
    /// Can be keyed into a program.
    pub(crate) programmable: bool,
    /// The prefix stays after the command (it collects more keys).
    pub(crate) keeps_prefix: bool,
    /// 12C: the next financial key still solves.
    pub(crate) keeps_solve_armed: bool,
    /// The key belongs to this prefix instead: the f of an f-chained prefix
    /// was redundant.
    pub(crate) under: Option<Prefix>,
    pub(crate) style: StepStyle,
}

impl Binding {
    pub(crate) const fn of(command: Command) -> Self {
        Binding {
            command,
            programmable: true,
            keeps_prefix: false,
            keeps_solve_armed: false,
            under: None,
            style: StepStyle::Codes,
        }
    }

    pub(crate) const fn keyboard_only(mut self) -> Self {
        self.programmable = false;
        self
    }

    pub(crate) const fn keeping_prefix(mut self) -> Self {
        self.keeps_prefix = true;
        self
    }

    pub(crate) const fn keeping_solve(mut self) -> Self {
        self.keeps_solve_armed = true;
        self
    }

    pub(crate) const fn under(mut self, prefix: Prefix) -> Self {
        self.under = Some(prefix);
        self
    }

    pub(crate) const fn styled(mut self, style: StepStyle) -> Self {
        self.style = style;
        self
    }
}

/// The binding of `key` under exactly `prefix`.
pub(crate) fn binding(model: Model, prefix: Prefix, key: KeyCode) -> Option<Binding> {
    match model {
        Model::Hp12c => hp12c::binding(prefix, key),
        Model::Hp15c => hp15c::binding(prefix, key),
    }
}

/// The prefix `key` sets when `prefix` is pending.
pub(crate) fn transition(model: Model, prefix: Prefix, key: KeyCode) -> Option<Prefix> {
    match model {
        Model::Hp12c => hp12c::transition(prefix, key),
        Model::Hp15c => hp15c::transition(prefix, key),
    }
}

/// How a key is looked up.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Lookup {
    /// Under the pending prefix only (the 12C also tries the unshifted
    /// key), changing nothing but a redundant f.
    Probe,
    /// To run it: falls back to the f or unshifted binding, clearing the
    /// prefix it leaves.
    Run,
    /// Like `Run`, for keying into a program: keyboard-only commands don't
    /// count.
    Record,
}

/// Taps on the display, which keys don't produce: accepted and ignored.
const DISPLAY_TAPS: [KeyCode; 2] = [200, 201];

impl Machine {
    /// The binding of `key` under the pending prefix, as `how` asks.
    pub(crate) fn lookup(&mut self, key: KeyCode, how: Lookup) -> Option<Binding> {
        let found = match self.model {
            Model::Hp12c => {
                let found = binding(self.model, self.pending.prefix, key);
                if found.is_some() {
                    found
                } else {
                    let plain = binding(self.model, Prefix::None, key);
                    if plain.is_some() && how != Lookup::Probe {
                        self.clear_prefix(true);
                    }
                    plain
                }
            }
            Model::Hp15c => {
                let mut found = binding(self.model, self.pending.prefix, key);
                if let Some(prefix) = found.and_then(|b| b.under) {
                    self.set_prefix(prefix);
                    found = binding(self.model, prefix, key);
                }
                if found.is_none() {
                    if how == Lookup::Probe {
                        return None;
                    }
                    if hp15c::is_f_chained(self.pending.prefix) {
                        found = binding(self.model, Prefix::F, key);
                        if found.is_some() {
                            self.set_prefix(Prefix::F);
                        }
                    }
                }
                if found.is_none() {
                    found = binding(self.model, Prefix::None, key);
                    if found.is_some() {
                        self.clear_prefix(true);
                    }
                }
                found
            }
        };
        if how == Lookup::Record && found.is_some_and(|b| !b.programmable) {
            return None;
        }
        found
    }

    /// Applies `key` as a prefix key; true when it was one. A key with a
    /// binding under the pending prefix only extends the prefix when the
    /// table says so; otherwise a prefix key starts a new prefix.
    pub(crate) fn prefix_key(&mut self, key: KeyCode) -> bool {
        let bound = self.lookup(key, Lookup::Probe);
        if let Some(next) = transition(self.model, self.pending.prefix, key) {
            self.set_prefix(next);
            return true;
        }
        if bound.is_none()
            && let Some(next) = transition(self.model, Prefix::None, key)
        {
            self.set_prefix(next);
            return true;
        }
        false
    }

    /// Runs a key as a prefix or a command: keys from the keyboard in run
    /// mode, and the keys of a program step.
    pub(crate) fn run_key(&mut self, key: KeyCode) {
        if self.prefix_key(key) {
            return;
        }
        let binding = self
            .lookup(key, Lookup::Run)
            .unwrap_or(Binding::of(Command::Nop));
        self.run_command(binding.command);
        if !binding.keeps_prefix {
            self.clear_prefix(!binding.keeps_solve_armed);
        }
    }

    /// A key that got through the keyboard gate.
    pub(crate) fn key_pressed(&mut self, key: KeyCode) {
        if self.key_interrupts(key) {
            return;
        }
        if self.model == Model::Hp15c {
            label_keys_adjust_prefix(self, key);
        }
        if self.run.mode == ProgramMode::Program {
            self.key_in_program_mode(key);
            return;
        }
        self.run_key(key);
    }

    /// Keys taken before any command: display taps, the key that runs a
    /// pending single step, the key that ends an error or a held display,
    /// and the key that stops a running program.
    fn key_interrupts(&mut self, key: KeyCode) -> bool {
        if DISPLAY_TAPS.contains(&key) {
            return true;
        }
        if self.run.mode == ProgramMode::StepPending {
            self.run_pending_step();
            return true;
        }
        if self.hold != Hold::None {
            self.release_hold();
            return true;
        }
        if self.run.mode.is_active() {
            self.stop(RunEnd::Interrupted);
            return true;
        }
        false
    }
}
