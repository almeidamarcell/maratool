import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare, compareListing, compareOpcodeTable, editorMessage, encode, fixtureDir, unreplayable } from '../replay-wasm.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, '..', 'replay-wasm.mjs');

test('fixtures come from fixtures/sessions, or per timezone with --tz-fixtures', () => {
  assert.ok(fixtureDir('12c', {}).endsWith(['fixtures', 'sessions', '12c'].join(sep)));
  assert.ok(
    fixtureDir('12c', { tzFixtures: true, tz: 'America/New_York' }).endsWith(
      ['fixtures', 'sessions-tz', 'America_New_York', '12c'].join(sep),
    ),
  );
  assert.throws(() => fixtureDir('12c', { tzFixtures: true, tz: '' }), /TZ/);
});

test('numbers JSON cannot carry are encoded as strings', () => {
  assert.deepEqual(encode([NaN, Infinity, -Infinity, -0, 0, 1.5]), ['NaN', 'Infinity', '-Infinity', '-0', 0, 1.5]);
  assert.equal(encode('text'), 'text');
  assert.equal(encode(null), null);
});

test('snapshots are compared in both directions', () => {
  assert.deepEqual(compare({ 'stack.x': -0, error: null }, { 'stack.x': '-0', error: null }), []);
  assert.match(compare({ 'stack.x': 1 }, { 'stack.x': 2 })[0], /stack\.x: expected 2, got 1/);
  assert.match(compare({ 'imag.x': 0 }, {})[0], /imag\.x: not expected/);
  assert.match(compare({}, { 'imag.x': 0 })[0], /imag\.x: missing/);
});

test('a fixture is replayed only with its own math and timezone', () => {
  const view = new DataView(new ArrayBuffer(8));
  const bits = (x) => {
    view.setFloat64(0, x);
    return view.getBigUint64(0).toString(16).padStart(16, '0');
  };
  const header = { timezone: 'UTC', math: { log: [[bits(2), bits(Math.log(2))]], pow: [[`${bits(2)},${bits(0.5)}`, bits(Math.SQRT2)]] } };
  assert.equal(unreplayable(header, 'UTC'), null);
  assert.match(unreplayable(header, 'Asia/Tokyo'), /TZ=UTC/);
  const off = { ...header, math: { log: [[bits(2), bits(0.6931471805599454)]] } };
  assert.match(unreplayable(off, 'UTC'), /Math\.log/);
});

const noWasm = !existsSync(join(here, '..', '.wasm', 'rpn_wasm.js')) && 'build tools/.wasm first';

test('dates_across_dst: New York fixtures replay with TZ=America/New_York', { skip: noWasm }, () => {
  const run = spawnSync(process.execPath, [script, '--strict', '--tz-fixtures', '12c'], {
    env: { ...process.env, TZ: 'America/New_York' },
    encoding: 'utf8',
  });
  assert.match(run.stdout, /12c\/dates\.jsonl: ok/);
  assert.match(run.stdout, /12c\/bonds\.jsonl: ok/);
  assert.equal(run.status, 0, run.stdout + run.stderr);
});

test('--tz-fixtures replays nothing in a timezone without fixtures', { skip: noWasm }, () => {
  const run = spawnSync(process.execPath, [script, '--strict', '--tz-fixtures', '12c'], {
    env: { ...process.env, TZ: 'Asia/Tokyo' },
    encoding: 'utf8',
  });
  assert.notEqual(run.status, 0);
});

test('UTC fixtures are skipped in another timezone, and that fails under --strict', { skip: noWasm }, () => {
  const run = spawnSync(process.execPath, [script, '--strict', '12c'], {
    env: { ...process.env, TZ: 'America/New_York' },
    encoding: 'utf8',
  });
  assert.match(run.stdout, /SKIPPED \(made for TZ=UTC/);
  assert.notEqual(run.status, 0);
});

test('editor commands become editor messages', () => {
  assert.deepEqual(editorMessage('editor runstop'), { type: 'runstop' });
  assert.deepEqual(editorMessage('editor poke 3 43.33.07'), { type: 'poke', addr: 3, opcode: '43.33.07' });
  assert.deepEqual(editorMessage('editor set_ip -1'), { type: 'set_ip', addr: -1 });
});

test('editor listings and tables are compared strictly', () => {
  assert.deepEqual(compareListing({ mnemonics: ['', 'GTO 00'] }, ['GTO 00']), []);
  assert.match(compareListing({ mnemonics: ['', '???'] }, ['GTO 00'])[0], /line 1/);
  const table = { ramSize: 100, opcodeSize: 2, addrSize: 2, instrTokens: 3, entries: [['01', '1'], ['02', '2']], byMnemonic: [['2', '02', '2'], ['1', '01', '1']] };
  const want = { ram_size: 100, opcode_size: 2, addr_size: 2, instr_tokens: 3, entries: [['01', '1'], ['02', '2']], by_mnemonic: [['1', '01', '1'], ['2', '02', '2']] };
  assert.deepEqual(compareOpcodeTable(table, want), []);
  assert.deepEqual(compareOpcodeTable({ ...table, entries: [['02', '2'], ['01', '1']] }, want), ['opcode table entries differ']);
});

test('editor sessions replay through WebAssembly', { skip: noWasm }, () => {
  const run = spawnSync(process.execPath, [script, '--strict'], { env: { ...process.env, TZ: 'UTC' }, encoding: 'utf8' });
  assert.match(run.stdout, /12c\/editor\.jsonl: ok/);
  assert.match(run.stdout, /15c\/editor\.jsonl: ok/);
});
