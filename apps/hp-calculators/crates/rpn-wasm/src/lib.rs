//! WebAssembly bindings. Math and calendar operations are forwarded to the
//! JavaScript host, so results match the browser the page runs in.

use rpn_core::display::Display;
use rpn_core::host::{DateParts, Host};
use rpn_core::sched::Pump;
use rpn_core::{
    AngleMode, Calculator as Core, EditorCommand, LoadError, Model, Notation, PanelState,
    ProgramMode,
};
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(inline_js = "
export function date_at_noon(y, m, d) { return new Date(y, m, d, 12, 0, 0).getTime(); }
export function date_parts(t) {
  const d = new Date(t);
  return new Float64Array([d.getFullYear(), d.getMonth(), d.getDate(), d.getDay()]);
}
export function date_set_day(t, day) { const d = new Date(t); d.setDate(day); return d.getTime(); }
")]
extern "C" {
    fn date_at_noon(year: f64, month0: f64, day: f64) -> f64;
    fn date_parts(t: f64) -> Vec<f64>;
    fn date_set_day(t: f64, day: f64) -> f64;
}

struct JsHost;

impl Host for JsHost {
    fn log(&self, x: f64) -> f64 {
        js_sys::Math::log(x)
    }
    fn exp(&self, x: f64) -> f64 {
        js_sys::Math::exp(x)
    }
    fn pow(&self, x: f64, y: f64) -> f64 {
        js_sys::Math::pow(x, y)
    }
    fn sin(&self, x: f64) -> f64 {
        js_sys::Math::sin(x)
    }
    fn cos(&self, x: f64) -> f64 {
        js_sys::Math::cos(x)
    }
    fn atan2(&self, y: f64, x: f64) -> f64 {
        js_sys::Math::atan2(y, x)
    }
    fn asin(&self, x: f64) -> f64 {
        js_sys::Math::asin(x)
    }
    fn acos(&self, x: f64) -> f64 {
        js_sys::Math::acos(x)
    }
    fn atan(&self, x: f64) -> f64 {
        js_sys::Math::atan(x)
    }
    fn date_at_noon(&self, year: f64, month0: f64, day: f64) -> f64 {
        date_at_noon(year, month0, day)
    }
    fn date_parts(&self, t: f64) -> DateParts {
        let p = date_parts(t);
        let at = |i: usize| p.get(i).copied().unwrap_or(f64::NAN);
        DateParts {
            year: at(0),
            month0: at(1),
            day: at(2),
            weekday: at(3),
        }
    }
    fn date_set_day(&self, t: f64, day: f64) -> f64 {
        date_set_day(t, day)
    }
}

#[derive(Serialize)]
struct PumpJs {
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    at: Option<f64>,
}

/// The display: `{text, cells, annunciators: {id: text}, blink}`.
#[derive(Serialize)]
struct DisplayJs {
    text: String,
    cells: [u16; 11],
    annunciators: std::collections::BTreeMap<&'static str, String>,
    blink: bool,
}

impl From<Display> for DisplayJs {
    fn from(d: Display) -> Self {
        Self {
            annunciators: d
                .annunciators
                .iter()
                .map(|(a, text)| (a.id(), text.to_string()))
                .collect(),
            text: d.text,
            cells: d.cells,
            blink: d.blinking,
        }
    }
}

/// Panel state for the page (numbers that aren't finite become null).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PanelJs {
    x: f64,
    y: f64,
    z: f64,
    t: f64,
    financial: Option<[f64; 5]>,
    begin: bool,
    day_first: bool,
    digits: u8,
    notation: &'static str,
    angle: Option<&'static str>,
    user: bool,
    complex: bool,
    program_mode: &'static str,
    line: i32,
    entering: bool,
}

impl From<PanelState> for PanelJs {
    fn from(p: PanelState) -> Self {
        Self {
            x: p.x,
            y: p.y,
            z: p.z,
            t: p.t,
            financial: p.financial,
            begin: p.begin,
            day_first: p.day_first,
            digits: p.digits,
            notation: match p.notation {
                Notation::Fix => "fix",
                Notation::Sci => "sci",
                Notation::Eng => "eng",
            },
            angle: p.angle.map(|t| match t {
                AngleMode::Degrees => "deg",
                AngleMode::Radians => "rad",
                AngleMode::Grads => "grad",
            }),
            user: p.user,
            complex: p.complex,
            program_mode: match p.program_mode {
                ProgramMode::Run => "run",
                ProgramMode::Program => "program",
                ProgramMode::Running => "running",
                ProgramMode::Step => "step",
                ProgramMode::StepPending => "step-pending",
            },
            line: p.line,
            entering: p.entering,
        }
    }
}

/// A program editor message: `{type, addr?, opcode?}` with `type` one of
/// runstop, sst, poke (store `opcode` at line `addr`), set_ip, ins, del.
#[derive(Deserialize)]
struct EditorJs {
    #[serde(rename = "type")]
    kind: String,
    addr: Option<f64>,
    opcode: Option<String>,
}

impl EditorJs {
    /// The engine command, or None when the message is malformed.
    fn command(self) -> Option<EditorCommand> {
        let line = || {
            self.addr
                .filter(|a| a.fract() == 0.0 && a.abs() <= 1e9)
                .map(|a| a as i32)
        };
        Some(match self.kind.as_str() {
            "runstop" => EditorCommand::RunStop,
            "sst" => EditorCommand::Step,
            "poke" => EditorCommand::Store {
                line: line()?,
                step: self.opcode.clone()?,
            },
            "set_ip" => EditorCommand::SetLine(line()?),
            "ins" => EditorCommand::Insert(line()?),
            "del" => EditorCommand::Delete(line()?),
            _ => return None,
        })
    }
}

// The editor window's messages keep their own names: a step is an
// "opcode", the line pointer "ip", the program length "size".

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgramListingJs {
    opcodes: Vec<String>,
    mnemonics: Vec<String>,
    ip: i32,
    size: i32,
    mode: i32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StepTableJs<'a> {
    entries: &'a [(String, String)],
    by_mnemonic: &'a [(String, String, String)],
    ram_size: usize,
    opcode_size: usize,
    addr_size: usize,
    instr_tokens: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RegisterViewJs {
    x: f64,
    y: f64,
    z: f64,
    w: f64,
    last_x: f64,
    memory: Vec<f64>,
    nj: Vec<f64>,
    fin: Vec<f64>,
    index: f64,
    flags: Vec<bool>,
    ann: String,
}

fn to_js<T: Serialize>(value: &T) -> JsValue {
    value
        .serialize(&serde_wasm_bindgen::Serializer::json_compatible())
        .unwrap_or(JsValue::NULL)
}

/// A calculator for the browser.
#[wasm_bindgen]
pub struct Calculator {
    core: Core,
}

#[wasm_bindgen]
impl Calculator {
    /// `model` is "12c" or "15c".
    #[wasm_bindgen(constructor)]
    pub fn new(model: &str) -> Result<Calculator, JsError> {
        let model = match model {
            "12c" => Model::Hp12c,
            "15c" => Model::Hp15c,
            other => return Err(JsError::new(&format!("unknown model {other}"))),
        };
        Ok(Self {
            core: Core::new(model, Box::new(JsHost)),
        })
    }

    pub fn press(&mut self, key: u8) {
        self.core.press(key);
    }

    /// Advances virtual time; returns `{kind: "idle" | "next" | "yielded", at?}`.
    pub fn advance(&mut self, ms: f64, budget: u32) -> JsValue {
        let pump = match self.core.advance(ms, budget) {
            Pump::Idle => PumpJs {
                kind: "idle",
                at: None,
            },
            Pump::NextAt(t) => PumpJs {
                kind: "next",
                at: Some(t),
            },
            Pump::Yielded => PumpJs {
                kind: "yielded",
                at: None,
            },
        };
        to_js(&pump)
    }

    pub fn display(&self) -> JsValue {
        to_js(&DisplayJs::from(self.core.display()))
    }

    /// Stack, financial registers and modes for the page's panels.
    pub fn panel(&self) -> JsValue {
        to_js(&PanelJs::from(self.core.panel()))
    }

    /// Everything a user can observe, as `{name: value}` (see
    /// `rpn_core::snapshot::Snapshot`); the fixture replays compare it.
    pub fn snapshot(&self) -> JsValue {
        to_js(&self.core.snapshot())
    }

    #[wasm_bindgen(js_name = saveMemory)]
    pub fn save_memory(&self) -> String {
        self.core.save_memory()
    }

    /// Redraws the display (call after `loadMemory`).
    pub fn redraw(&mut self) {
        self.core.redraw();
    }

    /// Runs a program editor message (`{type, addr?, opcode?}`); false when
    /// the calculator refused it or the message is malformed.
    pub fn editor(&mut self, message: JsValue) -> bool {
        serde_wasm_bindgen::from_value::<EditorJs>(message)
            .ok()
            .and_then(EditorJs::command)
            .is_some_and(|cmd| self.core.editor(&cmd))
    }

    /// Program memory with mnemonics: `{opcodes, mnemonics, ip, size, mode}`
    /// (mode 0 run, 1 program, 2 running, 3 a single step running, 4 a
    /// single step waiting for its key).
    #[wasm_bindgen(js_name = programListing)]
    pub fn program_listing(&self) -> JsValue {
        let v = self.core.program_listing();
        to_js(&ProgramListingJs {
            opcodes: v.steps,
            mnemonics: v.mnemonics,
            ip: v.line,
            size: v.len,
            mode: match v.mode {
                ProgramMode::Run => 0,
                ProgramMode::Program => 1,
                ProgramMode::Running => 2,
                ProgramMode::Step => 3,
                ProgramMode::StepPending => 4,
            },
        })
    }

    /// Registers and modes for the editor: `{x, y, z, w, lastX, memory, nj,
    /// fin, index, flags, ann}` (nj and fin empty on the 15C).
    #[wasm_bindgen(js_name = registerView)]
    pub fn register_view(&self) -> JsValue {
        let r = self.core.register_view();
        to_js(&RegisterViewJs {
            x: r.x,
            y: r.y,
            z: r.z,
            w: r.t,
            last_x: r.last_x,
            memory: r.storage,
            nj: r.flow_counts,
            fin: r.financial,
            index: r.index,
            flags: r.flags,
            ann: r.modes,
        })
    }

    /// The storable steps: `{entries: [opcode, mnemonic][], byMnemonic:
    /// [key, opcode, mnemonic][], ramSize, opcodeSize, addrSize, instrTokens}`.
    #[wasm_bindgen(js_name = stepTable)]
    pub fn step_table(&self) -> JsValue {
        let t = self.core.step_table();
        to_js(&StepTableJs {
            entries: &t.entries,
            by_mnemonic: &t.by_mnemonic,
            ram_size: t.lines,
            opcode_size: t.key_digits,
            addr_size: t.line_digits,
            instr_tokens: t.max_keys,
        })
    }

    #[wasm_bindgen(js_name = loadMemory)]
    pub fn load_memory(&mut self, text: &str) -> Result<(), JsError> {
        self.core.load_memory(text).map_err(|e| {
            JsError::new(&match e {
                LoadError::NotJson => "This file is not a calculator memory file.".to_string(),
                LoadError::WrongFormat => "This memory file format is not supported.".to_string(),
                LoadError::WrongModel { expected, found } => {
                    let name = |m: &str| match m {
                        "12c" => Some("HP-12C"),
                        "15c" => Some("HP-15C"),
                        _ => None,
                    };
                    match (name(&found), name(expected)) {
                        (Some(found), Some(expected)) => {
                            format!("This memory file is for the {found}, not the {expected}.")
                        }
                        _ => "This memory file is for another calculator.".to_string(),
                    }
                }
            })
        })
    }
}
