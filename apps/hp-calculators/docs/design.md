# HP-12C and HP-15C for the web: design

Two RPN calculators, the HP-12C (financial) and the HP-15C (scientific), as a
web app. The calculation engine is Rust compiled to WebAssembly; the page is
React and TypeScript. The engine has no dependency on the browser, so native
apps (iOS, Android, Mac) can reuse it.

## Layout

```
Cargo.toml          workspace
crates/rpn-core/    the engine: pure Rust, no I/O, no clock, no browser
crates/rpn-wasm/    wasm-bindgen wrapper
web/                Vite + React + TypeScript + Tailwind
layout/             calculator artwork as data, shared by web and native
tools/              WebAssembly fixture replay, test-vector generators
fixtures/           session fixtures and number/JSON vectors
```

## Engine (`rpn-core`)

### Public API

```
rpn_core
├── Calculator      press, advance, display, panel, snapshot,
│                   save_memory, load_memory, redraw, program_mode, line,
│                   editor, program_listing, register_view, step_table, step_of
├── display         Display, Annunciators, Annunciator, segment bits, CELLS
├── host            Host (the platform trait), DateParts, PortableHost
├── snapshot        Snapshot, Value (everything observable, by name)
├── sched           Pump (what `advance` reports), the timer queue
├── js              number formatting/parsing and JSON exactly as ECMAScript
└── types           Model, KeyCode, PanelState, ProgramMode, Notation,
                    AngleMode, EditorCommand, ProgramListing, StepTable,
                    RegisterView, LoadError, MEMORY_FORMAT
```

`Calculator::new(model, Box<dyn Host>)` powers on a calculator with cleared
memory. Everything else goes through its methods; nothing inside is shared.

#### Host

Every transcendental function and every calendar operation goes through
the `Host` trait, so results can follow the platform:

| method | meaning |
| --- | --- |
| `log`, `exp`, `pow`, `sin`, `cos`, `atan2`, `asin`, `acos`, `atan` | IEEE-754 doubles, ECMAScript `Math` semantics for NaN, infinities and domain errors (`pow(1, NaN)` is NaN) |
| `date_at_noon(year, month0, day) -> f64` | local noon of a day, ms since the epoch; years 0–99 mean 1900–1999, months and days roll over; NaN when invalid |
| `date_parts(t) -> DateParts` | local year, month (0–11), day (1–31), weekday (0 = Sunday); all NaN for NaN |
| `date_set_day(t, day) -> f64` | `t` with its local day of the month set to `day` (rolling into the neighboring months), time of day kept |

Calling `f64::sin` and the like inside `rpn-core` is a clippy error
(`clippy.toml`).

- `rpn-wasm` supplies `JsHost`, which calls the browser's `Math` and `Date`.
  Results then follow the browser, and day counts the user's time zone.
- `PortableHost` is a pure-Rust host for native builds: `libm` for math and
  proleptic-Gregorian civil-day arithmetic in UTC. Its last bits may differ
  from a browser's in rare cases. A native app normally implements `Host`
  with the platform's math library and its local-time calendar.

The `js` primitives are pure Rust everywhere, because ECMAScript specifies
them fully. They are checked against the vectors in `fixtures/number/`.

#### Display

`display()` returns a `Display`:

- `text`: what the LCD shows (` 1,234.50`, `ERROR 0`, `07-44.01`, `running`);
  a point or comma belongs to the character before it.
- `cells: [u16; 11]`: the lit segments of each cell, left to right. Bits
  a=1 (top), b=2 (upper left), c=4 (upper right), d=8 (middle), e=16 (lower
  left), f=32 (lower right), g=64 (bottom), p=128 (point), t=256 (comma
  tail). The cells are blank during the 25 ms flicker after a result and
  alternate between lit and blank every 250 ms during the overflow blink;
  a host draws exactly the cells and never formats numbers itself.
- `annunciators`: the text of `prefix` (`f`, `g`, `STO`, `GTO★`, ...; `PAUSE`
  and `Press` while the display is held), `program` (`PRGM`, `RUN nn`),
  `begin`, `date` (`D.MY`, and `C` after two no-break spaces), `user`,
  `angle` (`RAD`, `GRD`) and `complex` (`C`). Empty when off; the ones a
  model lacks are always empty. `Annunciator::id()` gives the id the layout
  files place them by.
- `blinking`: the overflow blink is on.

#### Panel state

`panel()` returns a `PanelState`: `x`, `y`, `z`, `t`, `financial` (n, i, PV,
PMT, FV on the 12C, `None` on the 15C), `begin`, `day_first`, `digits`,
`notation`, `angle` (15C), `user`, `complex`, `program_mode`, `line` and
`entering` (a number is being keyed in).

#### Virtual time

The engine has no clock. Delayed actions (the 25 ms result flicker, the
250 ms overflow blink, the 1.2 s PSE, the 200 ms "running" of financial
solves, one program step per 100 ms on the 12C and 80 ms on the 15C, and
zero-delay continuations) are events in a timer queue:

- `press(key)` handles a key at the current virtual time;
- `advance(ms, budget)` runs every event due within `ms`, each at its own
  due time, and reports `Idle`, `NextAt(t)` or `Yielded` (the budget ran
  out with events still due).

Events run in due-time order, ties in scheduling order; an event scheduled
with delay 0 runs in a later step, never re-entrantly. The budget keeps a
fast program loop from starving input: the host presses keys between pumps.
While the keyboard is locked (during the flicker, a pause, or a financial
solve's "running") one key waits, the last one wins, and it runs when the
keyboard opens.

### Inside the engine

```
machine/
├── mod.rs          Machine: the owned parts, power-on, events and advance
├── spec.rs         Spec per model (registers, flags, lines, timings, ...),
│                   limits, error numbers
├── keys/           Prefix, Command, Binding; the 12C and 15C key tables;
│                   resolving a key against the pending prefix
├── commands.rs     Command → the operation that carries it out
├── gate.rs         KeyGate: the keyboard lock and the waiting key
├── stack.rs        Cell, Stack (with stack lift), Registers, Financial
├── entry.rs        Entry: the number being keyed in
├── settings.rs     DisplaySettings (notation, digits, separator), Modes
├── status.rs       Hold (error, pause, until-key, busy), showing results,
│                   the prefix and the annunciators
├── display/        Lcd and Content; number formatting; text → cells
├── arithmetic.rs   stack operations, arithmetic, functions of X, mode keys
├── registers.rs    STO/RCL, STO/RCL arithmetic, I and (i), x⇄
├── conditions.rs   tests, flags, ISG/DSE
├── stats.rs        two-variable statistics
├── program/        ProgramMemory, Step, keying in program mode, running
│                   (Instruction), the editor and its mnemonic tables
├── runs.rs         continuations of the runs SOLVE and ∫ start
├── memory_file.rs  saving and loading memory files
├── observe.rs      Display, PanelState and Snapshot from the parts
├── numeric.rs      saturation, ten-digit comparisons, rounding
├── hp12c/          TVM, cash flows, bonds, depreciation, dates
└── hp15c/          trig, complex, numbers, matrices, SOLVE, ∫
```

One `Machine` serves both models. It owns its state as parts: `Stack`
(cells with real and imaginary parts and a matrix mark, plus stack lift),
`Registers` (storage, the index register I, flags), `Financial` (12C),
`Matrices` (15C), `Entry`, `DisplaySettings`, `Modes`, `Hold`,
`ProgramMemory`, `RunState`, `Pending` (the prefix, line digits, an armed
financial solve), `KeyGate` and `Lcd`. Where the models differ the code
checks `self.model` or reads `self.spec`.

All arithmetic is IEEE-754 `f64` with no hidden decimal rounding: only the
display rounds, plus the explicit RND, INT/FRAC, AMORT and ISG/DSE paths.
Operation order and association are fixed (degrees to radians is
`(v*π)/180`, grads use `v*(π/200)`, log10 is `ln(x)/ln(10)`), so results are
reproducible to the last bit.

#### Keys

A key press goes through the `KeyGate`, then:

1. Keys that end something come first: a key while SST waits runs the step,
   a key during a hold (error, `Press`) only releases it, and a key while a
   program runs stops it.
2. On the 15C, the A–E keys change the pending prefix first: in USER mode
   they mean GSB (and their primary function after f), after an f-chained
   prefix (STO f, RCL f, STO± f) they mean GSB, and in program mode STO and
   RCL before A–E or (i) become the forms that don't advance the matrix
   pointers.
3. In program mode the key stores a step (below); otherwise it runs.

Each model's keyboard is two declarative tables: `binding(prefix, key) ->
Binding` and `transition(prefix, key) -> Prefix`. `Prefix` is an enum of
everything keys can be waiting for (`F`, `G`, `Sto`, `StoArith(op)`,
`StoDot`, `GotoLine`, `Label`, `Solve`, `Fix`, `Exchange`, `Matrix`, ...).
A `Binding` is a typed `Command` with its properties: whether it can be
keyed into a program, whether it keeps the prefix (the digits of GTO nn),
whether it keeps a financial solve armed (12C), whether the key really
belongs to another prefix (the f of `STO f (i)` is redundant: the step is
`STO (i)`), and how the 15C shows it in program mode.

A key that extends the prefix sets the next prefix. Otherwise the key's
binding under the prefix runs; a key with no binding falls back to its f
binding after an f-chained prefix (15C), then to its unshifted binding,
clearing the prefix.

#### Programs

A program step is the sequence of keys that keys it in: the pending
prefix's keys, then the final key (`Step::Keys`). It is shown and saved as
two-digit key codes joined by dots: `44.48.03` is STO . 3, `43.33.07` the
12C's GTO 07. A memory file line that isn't written that way is kept as
`Step::Text`. The 12C has 99 fixed lines; the 15C grows its program up to
448 lines and inserts steps.

Running a step decodes it into an `Instruction`: the steps a program
carries out itself (the 15C's empty step ends the program, R/S, GTO, GSB,
RTN), or keys, which are pressed in turn through the same key tables.
Execution is one step per timer event in five modes (run, program,
running, single step, waiting for the key that runs a single step). A hold
of the display holds the next step until it ends. The 15C keeps up to eight
subroutine returns (Error 5 past that). The 15C shows steps abbreviated: a
. label as `o` and the digit, A–E as letters, and `u` on STO/RCL keyed in
USER mode.

The program editor commands (run/stop, step, store a step at a line,
insert, delete, set the line) and the step tables with mnemonics serve the
editor window.

#### Solvers

SOLVE and ∫ (15C) run as explicit state machines instead of loops, because
the function they evaluate is a user program that runs on timer events.
SOLVE starts from two guesses, looks for a sign change with secant and
parabola steps, then brackets the root with Brent's method; Error 8 means
no root. ∫ is adaptive Simpson integration to the displayed precision, 12
levels deep at most, with the error estimate in Y. Either can call the
other, but not itself (Error 7), and both run their function's steps
without delay. The 12C's TVM and IRR solves start after a 200 ms "running"
pause; a key pressed during the pause runs after it.

#### Errors

Calculator errors are calculator states (`ERROR 0` and up), never panics.
Input-derived data is never unwrapped, and loading a memory file returns a
typed error.

#### Observable snapshot

`snapshot()` lists everything a user can observe, by name: `display.text`,
`display.segments`, `display.blink`, the annunciators (`ann.prefix`,
`ann.prgm`, and per model `ann.begin` `ann.date` or `ann.user` `ann.angle`
`ann.complex`), `error`, `stack.x` .. `stack.t` and `stack.lastx`, `regs`,
`program` and `program.line`, the modes (`mode.program`, `mode.notation`,
`mode.digits`, `mode.separator`, `mode.fast`, and per model `mode.begin`
`mode.dmy` `mode.compound` or `mode.angle` `mode.user` `mode.complex`), the
12C financial registers (`fin.n` .. `fin.fv`, `fin.nj`), and the 15C
imaginary stack (`imag.*`, in complex mode only), `reg_i`, `flags`,
`random_seed` and matrices (`matrix.A.dims`, `matrix.A.values`, ...,
`matrix.result`). A register holding a matrix descriptor reads
`"matrix A"`. Tests compare this snapshot; it is also how a host can inspect
the machine.

#### Memory files

Memory is saved as pretty-printed JSON in our own versioned format:

```json
{
  "format": "hp-calculators/1",
  "model": "12c",
  "stack": { "x": 7, "y": 42, "z": 0, "t": 0, "lastx": 0 },
  "settings": { "notation": "fix", "digits": 2, "separator": "point",
                "begin": false, "dmy": false, "compound": false,
                "fast": false, "feedback": true },
  "registers": [0, ...],
  "financial": { "n": 0, "i": 0, "pv": 0, "pmt": 0, "fv": 0 },
  "cash_flow_counts": [1, ...],
  "program": ["43.33.00", ...]
}
```

The 15C writes `imaginary`, `flags`, `index`, `random_seed`, `matrices`
(`{"A": {"rows", "cols", "values"}, ...}`) and `result_matrix` instead of
the financial sections, and lists only the program lines in use. Loading
rejects anything that isn't a JSON object (`NotJson`), another format
(`WrongFormat`) and the other model (`WrongModel`), leaving the calculator
unchanged. Otherwise each known field is applied when it has the right type
and range; anything else keeps the current value, numbers that aren't
finite load as 0, and the program replaces program memory. Loading doesn't
redraw; the host calls `redraw()`.

## WebAssembly wrapper (`rpn-wasm`)

`wasm-bindgen` exposes `Calculator` (`press`, `advance`, `display`, `panel`,
`snapshot`, `saveMemory`, `loadMemory`, `redraw`, `editor`,
`programListing`, `registerView`, `stepTable`). Values cross as plain JS
objects through `serde-wasm-bindgen`: the display as `{text, cells,
annunciators: {id: text}, blink}`, the panel with camelCase names. The
editor window's objects keep that window's own names (`opcodes`, `ip`,
`size`). Built with `wasm-pack`, release profile `opt-level = "s"` with LTO.

## Web app (`web/`)

- Vite, React 19, TypeScript, Tailwind. Pages `/hp12c` and `/hp15c`; `/`
  redirects to `/hp12c`. One engine per page, held in an external store the
  panels subscribe to.
- The engine's clock follows real time: the page sets a timer for the
  engine's next due event and catches up on every key press.
- The calculator draws the faceplate from `layout/` at a 600×375 logical
  size with one scale factor, and the LCD cells and annunciators from
  `display()`.
- Panels: mode pills, the stack panel (with the financial registers on the
  12C), the paper tape, Share/Save/Load memory, and a keyboard shortcuts
  map.
- Memory persists in `localStorage` (`hp12c`, `hp15c`), saved on `pagehide`
  and when the page is hidden. Save downloads `hp12c-memory.txt`; Share
  uses the Web Share API and falls back to the clipboard; Load reads a
  `.txt` file.
- The program editor is a popup page per model talking to its calculator tab
  over a `BroadcastChannel` named with the tab's instance id, so two tabs
  never hear each other. It lists the program with mnemonics, shows the
  registers, and runs, steps, edits, inserts and deletes lines, with step
  and keypad hints.
- No third-party scripts: no analytics, ads or external fonts.

## What a native app must reproduce

The engine gives the display, the panel state and memory files. The rules
below live in the page (`web/src`) and the layout files; a native app
implements them the same way.

### Driving the engine

- Create one `Calculator` per model with a `Host`. Load the saved memory
  file if there is one, then call `redraw()`.
- On a key: advance by the real time elapsed since the last call, `press`
  the key, then `advance(0, budget)`.
- After every `advance` (budget 1000 events): on `NextAt(t)` schedule the
  next `advance` for when virtual time reaches `t`; on `Yielded` schedule it
  right away (on the next turn of the run loop); on `Idle` wait for a key.
  Each `advance` passes the real time elapsed since the previous one, also
  after the app comes back from the background.
- Redraw from `display()` and `panel()` after every `advance` (skipping it
  when neither changed).
- Save the memory file (`save_memory()`) when the app goes to the
  background or closes.

### Drawing

Draw the faceplate from `layout/<model>.json` as `layout/README.md`
describes, scaled uniformly to the screen width. Draw the 11 LCD cells from
`display().cells` with the layout's segment polygons (bit `i` lights
`lcd.segments.order[i]`), and each annunciator's text at its layout
position (`layout.annunciators[].id` is `Annunciator::id()`). The text of
`display().text` is for accessibility (the LCD's spoken label). A pressed
key shows pressed for 350 ms.

### Hit testing

Faceplate coordinates are layout units: the faceplate is 600 × 375, and the
keys sit on `keyboard.grid` (both models: x 32.571, y 113.87, cells 53.524 ×
59.932, 4 rows × 10 columns). For a touch at (x, y) relative to the
faceplate's top-left corner, with the faceplate drawn `w` wide:

1. `s = w / 600`; `lx = x / s − grid.x`; `ly = y / s − grid.y`.
2. Outside `0 ≤ lx < 10 · cellWidth`, `0 ≤ ly < 4 · cellHeight` there is no
   key.
3. `col = ⌊lx / cellWidth⌋`, `row = ⌊ly / cellHeight⌋`.
4. The key is the layout key with `col` equal and `row ≤ row' < row +
   rowSpan` (ENTER, code 36, spans rows 2 and 3 of column 5); press its
   `code`.

The keys' `hit` rectangles tile the grid and place one accessible button per
key. Key codes are row and column (11 is n on the 12C, √x on the 15C;
column 10 is 0, so the last column is 10, 20, 30, 40), with the digit keys
as 0–9.

### Computer keyboard

Only while the calculator has focus, and never with Command, Control or Alt
held. The model's own table comes first, then the shared one:

| keys | key code | both models |
| --- | --- | --- |
| `0`–`9` | 0–9 | digits |
| `.` `,` | 48 | point |
| `+` `=` | 40 | + |
| `-` | 30 | − |
| `*` `x` `X` | 20 | × |
| `/` `:` | 10 | ÷ |
| Enter, Space | 36 | ENTER |
| `f` `F` | 42 | f |
| `g` `G` | 43 | g |
| `s` `S` | 44 | STO |
| `r` `R` | 45 | RCL |
| `o` `O` | 41 | ON |
| `w` `W` | 49 | Σ+ |
| `y` `Y` | 34 | x⇄y |
| `h` `H` | 16 | CHS |
| `[` | 31 | R/S |

| keys | 12C | keys | 15C |
| --- | --- | --- | --- |
| `n` `N` | 11 n | `a`–`e`, `A`–`E` | 11–15 A–E |
| `i` `I` | 12 i | `t` `T` | 22 GTO |
| `p` `P` | 13 PV | `u` `U` | 32 GSB |
| `m` `M` | 14 PMT | `i` `I` | 23 SIN |
| `v` `V` | 15 FV | `j` `J` | 24 COS |
| `!` | 21 yˣ | `k` `K` | 25 TAN |
| `\` | 22 1/x | `!` | 14 yˣ |
| `#` | 23 %T | `\` | 15 1/x |
| `$` | 24 Δ% | `p` `P` | 26 EEX |
| `%` | 25 % | `n` `N` `(` | 33 R↓ |
| `e` `E` | 26 EEX | `]` | 21 SST |
| `d` `D` `(` | 33 R↓ | Backspace, `z` `Z` | 35 ← |
| `c` `C` | 35 CLx | | |
| `]` | 32 SST | | |
| Backspace, `z` `Z` | 98 (backspace) | | |

When a key button itself has focus, the arrow keys move focus between keys
(Home and End to the row's ends), and Enter or Space presses that key. The
shortcuts map lists, per key, the keys above (letters once, in capitals).

### Panel values

The stack panel shows T, Z, Y, X (X highlighted) and, on the 12C, n, i, PV,
PMT, FV, from `panel()`. Every value is formatted on its own, independent of
the calculator's display mode: en-US grouping (`1,234.5`), at least 2 and at
most 9 decimals, the exact binary value rounded half away from zero; a
value that isn't a finite number reads `0.00`; negative zero reads
`-0.00`.

The mode pills show, on the 12C, BEGIN/END (lit with `begin`), D.MY/M.DY
(lit with `day_first`) and `DP:` with `digits`; on the 15C, DEG/RAD/GRAD
(always lit), PRGM/RUN (lit in program mode) and Complex (lit with
`complex`).

### Paper tape

The tape follows the panel state, after every change:

1. While a number is being keyed in or a program runs (`entering`, or
   `program_mode` running, step or step pending) nothing happens.
2. Otherwise the panel values are formatted as above: the stack (X, Y, Z, T
   on the 12C; X alone on the 15C) and, on the 12C, the five financial
   registers. If the stack differs from the last one seen, the line
   `X: <x>` is added; each financial register that differs adds
   `<n|i|PV|PMT|FV>: <value>`.
3. A line equal to the line before it is not added. When anything changed,
   the values become the last seen. Only the newest 50 lines are kept.
4. At the start the 12C has seen a stack of `0.00` and registers of `0`
   (so the first state writes the five register lines), the 15C an empty X
   (so the first state writes the X line).
5. CLR empties the tape but keeps the values seen; COPY copies the lines
   joined by newlines. The tape scrolls to the newest line unless the user
   scrolled up; scrolling back to the bottom follows again.

## Testing

1. **Number and JSON vectors** (`fixtures/number/`), generated by
   `tools/gen-number-vectors.mjs` and `tools/gen-json-vectors.mjs` from the
   JavaScript runtime, check the `js` primitives in `cargo test`.
2. **Session fixtures** (`fixtures/sessions/<model>/<name>.jsonl`) come from
   session scripts (`<name>.keys`, with memory files in `files/`): key
   presses, waits, save and load, and editor commands. A fixture records the
   observable snapshot after every command (the first record lists every
   value, later records what changed), the memory file text after `save`,
   and the program listing after editor commands. The header carries a
   table of every host math result the session needs, so native replays
   (`cargo test`) are exact on any platform; a math call missing from the
   table, or a table entry never used, fails the test. A test also checks
   that every fixture runs exactly the commands of its script. Sessions
   cover every key and shifted function per model, TVM, cash flows, bonds,
   depreciation, dates, statistics, programs, trig in three angle modes,
   complex numbers, matrices, SOLVE and ∫ in success and failure cases,
   malformed programs in memory files, and timing (flicker, buffered keys,
   overflow blink).
3. **Time zones**: `fixtures/sessions-tz/<Zone>/` hold the date and bond
   sessions for America/New_York and Pacific/Kiritimati (UTC+14, where
   local noon falls on another UTC day).
4. **WebAssembly replay** (`tools/replay-wasm.mjs`) runs every fixture
   through the WebAssembly build with the runtime's own `Math` and `Date`.
   It first checks the fixture's math table against the runtime and the
   fixture's time zone against `TZ`, and skips the fixture when either
   differs; in CI a skip is a failure. CI runs it on macOS arm64 in UTC and
   in both fixture time zones.
5. **Rust unit tests** per module, plus focused tests of solver errors, keys
   pressed while a solver runs, matrices and complex branch cuts;
   `cargo clippy -D warnings` (native and `wasm32`) and `cargo fmt`.
6. **Web**: Vitest for hit testing, keyboard maps, the tape, formatting,
   memory files and the editor; Playwright end to end on desktop and phone
   viewports for key flows, persistence, memory files, layout, the tape and
   the program editor.
