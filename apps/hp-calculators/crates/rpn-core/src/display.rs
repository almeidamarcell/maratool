//! What the LCD shows, as data: the text, the lit segments of each cell,
//! the annunciators and the overflow blink. A host draws exactly this and
//! never formats numbers itself.

/// Cells of the LCD: a sign cell and ten digit cells.
pub const CELLS: usize = 11;

/// Segment bits of a cell. Seven segments a to g, the point p and the comma
/// tail t (the comma is p and t together).
pub mod segment {
    /// Top.
    pub const A: u16 = 1;
    /// Upper left.
    pub const B: u16 = 2;
    /// Upper right.
    pub const C: u16 = 4;
    /// Middle.
    pub const D: u16 = 8;
    /// Lower left.
    pub const E: u16 = 16;
    /// Lower right.
    pub const F: u16 = 32;
    /// Bottom.
    pub const G: u16 = 64;
    /// Point, after the digit.
    pub const P: u16 = 128;
    /// Comma tail, below the point.
    pub const T: u16 = 256;
}

/// The annunciators, small words above the digits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Annunciator {
    /// The pending prefix (`f`, `g`, `STO`, `GTO`, ...), or `PAUSE` and
    /// `Press` while the display is held.
    Prefix,
    /// `PRGM` in program mode, `RUN nn` while a program runs.
    Program,
    /// 12C: `BEGIN`.
    Begin,
    /// 12C: `D.MY`, and `C` for compound interest (separated by two
    /// no-break spaces).
    Date,
    /// 15C: `USER`.
    User,
    /// 15C: `RAD` or `GRD`.
    Angle,
    /// 15C: `C` in complex mode.
    Complex,
}

impl Annunciator {
    pub const ALL: [Annunciator; 7] = [
        Annunciator::Prefix,
        Annunciator::Program,
        Annunciator::Begin,
        Annunciator::Date,
        Annunciator::User,
        Annunciator::Angle,
        Annunciator::Complex,
    ];

    /// The id the layout files place the annunciator by.
    pub fn id(self) -> &'static str {
        match self {
            Annunciator::Prefix => "prefix",
            Annunciator::Program => "program",
            Annunciator::Begin => "begin",
            Annunciator::Date => "date",
            Annunciator::User => "user",
            Annunciator::Angle => "angle",
            Annunciator::Complex => "complex",
        }
    }
}

/// The text of every annunciator (empty when it is off). Annunciators a
/// model doesn't have are always empty.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Annunciators {
    pub prefix: String,
    pub program: String,
    pub begin: String,
    pub date: String,
    pub user: String,
    pub angle: String,
    pub complex: String,
}

impl Annunciators {
    pub fn get(&self, a: Annunciator) -> &str {
        match a {
            Annunciator::Prefix => &self.prefix,
            Annunciator::Program => &self.program,
            Annunciator::Begin => &self.begin,
            Annunciator::Date => &self.date,
            Annunciator::User => &self.user,
            Annunciator::Angle => &self.angle,
            Annunciator::Complex => &self.complex,
        }
    }

    pub(crate) fn get_mut(&mut self, a: Annunciator) -> &mut String {
        match a {
            Annunciator::Prefix => &mut self.prefix,
            Annunciator::Program => &mut self.program,
            Annunciator::Begin => &mut self.begin,
            Annunciator::Date => &mut self.date,
            Annunciator::User => &mut self.user,
            Annunciator::Angle => &mut self.angle,
            Annunciator::Complex => &mut self.complex,
        }
    }

    /// Every annunciator with its text, in [`Annunciator::ALL`] order.
    pub fn iter(&self) -> impl Iterator<Item = (Annunciator, &str)> {
        Annunciator::ALL.into_iter().map(|a| (a, self.get(a)))
    }
}

/// The LCD right now.
#[derive(Debug, Clone, PartialEq)]
pub struct Display {
    /// The text the display shows (` 1,234.50`, `ERROR 0`, `07-44.01`). A
    /// point or comma belongs to the character before it. The text stays
    /// put while the cells flicker or blink.
    pub text: String,
    /// The lit segments of each cell, left to right (see [`segment`]):
    /// blank during the 25 ms flicker after a result, alternately lit and
    /// blank during the overflow blink.
    pub cells: [u16; CELLS],
    pub annunciators: Annunciators,
    /// The overflow blink is on (15C).
    pub blinking: bool,
}
