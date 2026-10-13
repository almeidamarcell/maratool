// Replays every session fixture through the WebAssembly build, which uses
// this JavaScript runtime's own Math and Date. A fixture whose math table
// this runtime doesn't reproduce bit for bit, or that was made for another
// timezone, is skipped (a failure with --strict or in CI).
//
//   wasm-pack build crates/rpn-wasm --target nodejs --out-dir ../../tools/.wasm
//   TZ=UTC node tools/replay-wasm.mjs [--strict] [12c|15c]
//
// With --tz-fixtures it replays the sessions made for the timezone named by
// TZ instead (fixtures/sessions-tz/<Zone>/, '/' in the zone name as '_'):
//   TZ=America/New_York node tools/replay-wasm.mjs --strict --tz-fixtures
//
// The fixture format is described in crates/rpn-core/tests/common/mod.rs.
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const fixtures = join(here, '..', 'fixtures');

export function loadWasm() {
  return require(join(here, '.wasm', 'rpn_wasm.js'));
}

// Where a model's fixtures are: the default set, or the set for timezone `tz`.
export function fixtureDir(model, { tzFixtures = false, tz } = {}) {
  if (!tzFixtures) return join(fixtures, 'sessions', model);
  if (!tz) throw new Error('--tz-fixtures needs TZ set to the timezone of the fixtures');
  return join(fixtures, 'sessions-tz', tz.replaceAll('/', '_'), model);
}

// The fixture encoding of a value: numbers JSON can't carry become strings.
export function encode(v) {
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return 'NaN';
    if (v === Infinity) return 'Infinity';
    if (v === -Infinity) return '-Infinity';
    if (Object.is(v, -0)) return '-0';
    return v;
  }
  if (Array.isArray(v)) return v.map(encode);
  return v;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Differences between the engine's snapshot and the expected state.
export function compare(snapshot, want) {
  const diffs = [];
  for (const [k, v] of Object.entries(snapshot)) {
    const got = encode(v);
    if (!(k in want)) diffs.push(`${k}: not expected, got ${JSON.stringify(got)}`);
    else if (!same(got, want[k])) diffs.push(`${k}: expected ${JSON.stringify(want[k])}, got ${JSON.stringify(got)}`);
  }
  for (const k of Object.keys(want)) {
    if (!(k in snapshot)) diffs.push(`${k}: missing, expected ${JSON.stringify(want[k])}`);
  }
  return diffs;
}

const bitsView = new DataView(new ArrayBuffer(8));
const fromBits = (hex) => {
  bitsView.setBigUint64(0, BigInt('0x' + hex));
  return bitsView.getFloat64(0);
};
const toBits = (x) => {
  if (Number.isNaN(x)) return '7ff8000000000000';
  bitsView.setFloat64(0, x);
  return bitsView.getBigUint64(0).toString(16).padStart(16, '0');
};

// Why this runtime can't replay a fixture exactly, or null: the fixture's
// math results must come out bit for bit, and its timezone must be ours.
export function unreplayable(header, timezone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  if (header.timezone !== timezone) return `made for TZ=${header.timezone}, running in ${timezone}`;
  for (const [name, entries] of Object.entries(header.math ?? {})) {
    for (const [args, result] of entries) {
      const got = toBits(Math[name](...args.split(',').map(fromBits)));
      if (got !== result) return `Math.${name}(${args}) is ${got} here, ${result} in the fixture`;
    }
  }
  return null;
}

// An `editor ...` fixture command as the message the editor window sends.
export function editorMessage(text) {
  const [, type, a, opcode] = text.split(' ');
  const msg = { type };
  if (a !== undefined) msg.addr = Number(a);
  if (opcode !== undefined) msg.opcode = opcode;
  return msg;
}

// Differences between the engine's opcode table and a header's `opcode_table`.
export function compareOpcodeTable(table, want) {
  const diffs = [];
  const check = (what, got, w) => {
    if (!same(got, w)) diffs.push(`opcode table ${what} differ`);
  };
  check('ram_size', table.ramSize, want.ram_size);
  check('opcode_size', table.opcodeSize, want.opcode_size);
  check('addr_size', table.addrSize, want.addr_size);
  check('instr_tokens', table.instrTokens, want.instr_tokens);
  check('entries', table.entries, want.entries);
  // The mnemonic map is a lookup table: its order carries no meaning.
  const sorted = (a) => [...a].map((e) => JSON.stringify(e)).sort();
  check('by_mnemonic', sorted(table.byMnemonic), sorted(want.by_mnemonic));
  return diffs;
}

// Differences between the engine's program listing and a record's `listing`.
export function compareListing(view, want) {
  const got = view.mnemonics.slice(1);
  if (same(got, want)) return [];
  const i = got.findIndex((m, j) => m !== want[j]);
  return [`listing line ${i + 1}: expected ${JSON.stringify(want[i])}, got ${JSON.stringify(got[i])}`];
}

export async function replayFile(wasm, model, path) {
  const [header, ...records] = (await readFile(path, 'utf8')).trim().split('\n').map(JSON.parse);
  const calc = new wasm.Calculator(model);
  calc.advance(header.settle_ms, 10000);
  if (header.opcode_table) {
    const diffs = compareOpcodeTable(calc.stepTable(), header.opcode_table);
    if (diffs.length) return `header: ${diffs.join(', ')}`;
  }
  const want = {};
  const files = join(fixtures, 'sessions', model, 'files');
  for (const [i, r] of records.entries()) {
    const [op, arg] = r.cmd.split(' ');
    let memory;
    if (op === 'key') calc.press(Number(arg));
    else if (op === 'wait') calc.advance(Number(arg), 10000);
    else if (op === 'save') memory = calc.saveMemory();
    else if (op === 'load') {
      try { calc.loadMemory(await readFile(join(files, arg), 'utf8')); } catch { /* reported by the page */ }
    } else if (op === 'editor') calc.editor(editorMessage(r.cmd));
    else return `command #${i} \`${r.cmd}\`: unknown command`;
    calc.advance(0, 10000);
    Object.assign(want, r.set);
    for (const k of r.unset ?? []) delete want[k];
    const diffs = compare(calc.snapshot(), want);
    if (r.listing) diffs.push(...compareListing(calc.programListing(), r.listing));
    if (memory !== undefined && memory !== r.memory) {
      const w = r.memory.split('\n');
      const got = memory.split('\n');
      const line = w.findIndex((l, j) => l !== got[j]);
      diffs.push(`memory differs at line ${line + 1}: expected ${JSON.stringify(w[line])}, got ${JSON.stringify(got[line])}`);
    }
    if (diffs.length) return `command #${i} \`${r.cmd}\`:\n  ${diffs.join('\n  ')}`;
  }
  return null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const wasm = loadWasm();
  const positional = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const models = positional.length ? positional : ['12c', '15c'];
  const tzFixtures = process.argv.includes('--tz-fixtures');
  let failed = 0;
  let skipped = 0;
  let replayed = 0;
  for (const model of models) {
    const dir = fixtureDir(model, { tzFixtures, tz: process.env.TZ });
    if (!existsSync(dir)) {
      console.log(`${model}: no fixtures in ${dir}`);
      continue;
    }
    for (const f of (await readdir(dir)).filter((n) => n.endsWith('.jsonl')).sort()) {
      const path = join(dir, f);
      const header = JSON.parse((await readFile(path, 'utf8')).split('\n', 1)[0]);
      const why = unreplayable(header);
      if (why) {
        skipped++;
        console.log(`${model}/${f}: SKIPPED (${why})`);
        continue;
      }
      const problem = await replayFile(wasm, model, path);
      replayed++;
      if (problem) failed++;
      console.log(`${model}/${f}: ${problem ? 'FAIL ' + problem : 'ok'}`);
    }
  }
  if (skipped) console.log(`${skipped} fixture file(s) skipped: math or timezone differs`);
  // In CI a skip means the fixture was not checked at all: a failure.
  const strict = Boolean(process.env.CI) || process.argv.includes('--strict');
  if (replayed === 0) console.log('no fixture was replayed');
  process.exit(failed || replayed === 0 || (strict && skipped) ? 1 : 0);
}
