# hp-calculators-web

HP-12C (financial) and HP-15C (scientific) calculators for the web. The engine
is written in Rust and compiled to WebAssembly; the page is React + TypeScript.
See [docs/design.md](docs/design.md) for how it fits together, including what a
native app built on the engine must reproduce.

## Layout

| Path | What |
| --- | --- |
| `crates/rpn-core` | The engine: JavaScript-exact number primitives, host math/dates, virtual clock, calculator machine, memory files |
| `crates/rpn-wasm` | WebAssembly wrapper; forwards math and dates to the browser |
| `web/` | The page (Vite, React, TypeScript, Tailwind) |
| `layout/` | Calculator artwork as data (geometry, keys, labels, LCD, palette), shared by web and native |
| `tools/` | WebAssembly fixture replay and test-vector generators |
| `fixtures/` | Session scripts and fixtures, number and JSON test vectors |
| `docs/` | Design |

## Run the page

```bash
rustup target add wasm32-unknown-unknown   # once
brew install wasm-pack                     # once
cd web
npm install
npm run build:wasm
npm run dev          # http://localhost:5173/hp12c and /hp15c
```

## Test

```bash
cargo test --workspace                     # unit tests + native replay of all fixtures
cargo clippy --workspace --all-targets -- -D warnings

wasm-pack build crates/rpn-wasm --target nodejs --out-dir ../../tools/.wasm
TZ=UTC node tools/replay-wasm.mjs --strict # replay through WebAssembly with the runtime's own math
TZ=America/New_York node tools/replay-wasm.mjs --strict --tz-fixtures   # the sessions for that timezone
TZ=Pacific/Kiritimati node tools/replay-wasm.mjs --strict --tz-fixtures
(cd tools && node --test test/)

cd web && npm test && npm run build && npm run e2e
```

Each fixture carries the results of every math call it needs. Native replays
use that table, so they are exact anywhere. The WebAssembly replay checks
the table against the runtime's own `Math` (and the fixture's timezone
against `TZ`) and skips a fixture that doesn't match; `--strict` and CI treat
a skip as a failure. The tables come from macOS arm64 with Node 26, which is
what CI runs.

## Fixtures

A session is a script, `fixtures/sessions/<model>/<name>.keys`: `key <code>`,
`wait <ms>`, `pace <ms>` (a wait after every key), `save`, `load <file>` (from
`files/`) and `editor <command>`. Its fixture, `<name>.jsonl`, holds what a
user can observe after every command: display, annunciators, stack,
registers, program, modes and errors. The record format is described in
`crates/rpn-core/tests/common/mod.rs`.

To regenerate the number and JSON vectors:

```bash
node tools/gen-number-vectors.mjs
node tools/gen-json-vectors.mjs
```
