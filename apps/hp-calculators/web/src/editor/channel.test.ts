import { describe, expect, test } from 'vitest';
import type { OpcodeTable, ProgramView, RegisterView } from '../engine';
import {
  LOST_MS,
  applyProgram,
  channelName,
  connectionState,
  diffProgram,
  editorUrl,
  idFromSearch,
  isInstanceId,
  newInstanceId,
  parseToCalc,
  parseToEditor,
  sameRegisters,
  windowName,
} from './channel';

const view = (over: Partial<ProgramView> = {}): ProgramView => ({
  opcodes: ['', '01', '40', '43.33.00'],
  mnemonics: ['', '1', '+', 'GTO 00'],
  ip: 0,
  size: 1,
  mode: 0,
  ...over,
});

const table: OpcodeTable = {
  entries: [['01', '1']],
  byMnemonic: [['1', '01', '1']],
  ramSize: 4,
  opcodeSize: 2,
  addrSize: 2,
  instrTokens: 3,
};

describe('names', () => {
  test('channel and window names carry the model and the instance id', () => {
    expect(channelName('12c', 'abc123')).toBe('hpcalc-editor-12c-abc123');
    expect(windowName('15c', 'abc123')).toBe('hpcalc-editor-15c-abc123');
    expect(editorUrl('15c', 'abc123')).toBe(`${import.meta.env.BASE_URL}editor/15c/?id=abc123`);
  });

  test('instance ids are random, url-safe and checked', () => {
    const a = newInstanceId();
    const b = newInstanceId();
    expect(a).not.toBe(b);
    expect(isInstanceId(a)).toBe(true);
    expect(isInstanceId('')).toBe(false);
    expect(isInstanceId('a b')).toBe(false);
    expect(isInstanceId('x'.repeat(65))).toBe(false);
    expect(idFromSearch('?id=abc123')).toBe('abc123');
    expect(idFromSearch('?id=%3Cscript%3E')).toBeNull();
    expect(idFromSearch('')).toBeNull();
  });
});

describe('program patches', () => {
  test('the first patch is everything, with the opcode table', () => {
    const p = diffProgram(null, view(), table)!;
    expect(p.table).toBe(table);
    expect(p.ram).toEqual({ 1: ['01', '1'], 2: ['40', '+'], 3: ['43.33.00', 'GTO 00'] });
    expect([p.ip, p.size, p.mode]).toEqual([0, 1, 0]);
  });

  test('later patches carry only what changed', () => {
    expect(diffProgram(view(), view(), table)).toBeNull();
    const next = view({ ip: 2, opcodes: ['', '01', '20', '43.33.00'], mnemonics: ['', '1', 'x', 'GTO 00'] });
    expect(diffProgram(view(), next, table)).toEqual({ ram: { 2: ['20', 'x'] }, ip: 2 });
    expect(diffProgram(view(), view({ mode: 2 }), table)).toEqual({ mode: 2 });
  });

  test('applying patches rebuilds the listing', () => {
    let prog = applyProgram(null, diffProgram(null, view(), table)!);
    expect(prog.lines).toEqual([
      ['', ''],
      ['01', '1'],
      ['40', '+'],
      ['43.33.00', 'GTO 00'],
    ]);
    expect(prog.table).toBe(table);
    prog = applyProgram(prog, { ram: { 2: ['20', 'x'] }, ip: 2 });
    expect(prog.lines[2]).toEqual(['20', 'x']);
    expect(prog.ip).toBe(2);
    // Lines past the table's size and malformed entries are ignored.
    prog = applyProgram(prog, { ram: { 9: ['01', '1'] } });
    expect(prog.lines).toHaveLength(4);
  });

  test('a patch without the table on a fresh editor waits for a refresh', () => {
    expect(applyProgram(null, { ip: 3 }).table).toBeNull();
  });
});

describe('registers', () => {
  const regs: RegisterView = { x: 1, y: 0, z: 0, w: 0, lastX: 0, memory: [0], nj: [], fin: [], index: 0, flags: [false], ann: '' };
  test('compared by value, NaN equal to NaN', () => {
    expect(sameRegisters(regs, { ...regs, memory: [0] })).toBe(true);
    expect(sameRegisters(regs, { ...regs, x: 2 })).toBe(false);
    expect(sameRegisters({ ...regs, x: Number.NaN }, { ...regs, x: Number.NaN })).toBe(true);
    expect(sameRegisters(null, regs)).toBe(false);
  });
});

describe('message parsing', () => {
  test('to the calculator: known commands with valid fields only', () => {
    expect(parseToCalc({ type: 'refresh' })).toEqual({ type: 'refresh' });
    expect(parseToCalc({ type: 'ping' })).toEqual({ type: 'ping' });
    expect(parseToCalc({ type: 'runstop' })).toEqual({ type: 'runstop' });
    expect(parseToCalc({ type: 'sst', extra: 1 })).toEqual({ type: 'sst' });
    expect(parseToCalc({ type: 'poke', addr: 3, opcode: '01' })).toEqual({ type: 'poke', addr: 3, opcode: '01' });
    expect(parseToCalc({ type: 'set_ip', addr: 0 })).toEqual({ type: 'set_ip', addr: 0 });
    expect(parseToCalc({ type: 'ins', addr: 5 })).toEqual({ type: 'ins', addr: 5 });
    expect(parseToCalc({ type: 'del', addr: 5 })).toEqual({ type: 'del', addr: 5 });
    for (const bad of [null, 'ping', 3, {}, { type: 'poke', addr: 3 }, { type: 'poke', addr: '3', opcode: '01' }, { type: 'del', addr: 1.5 }, { type: 'del', addr: Infinity }, { type: 'eval' }, { type: 'poke', addr: 1, opcode: 'x'.repeat(100) }]) {
      expect(parseToCalc(bad)).toBeNull();
    }
  });

  test('to the editor', () => {
    expect(parseToEditor({ type: 'pong' })).toEqual({ type: 'pong' });
    expect(parseToEditor({ type: 'bye' })).toEqual({ type: 'bye' });
    expect(parseToEditor({ type: 'program', data: { ip: 1 } })).toEqual({ type: 'program', data: { ip: 1 } });
    expect(parseToEditor({ type: 'state', data: { x: 1 } })).toEqual({ type: 'state', data: { x: 1 } });
    for (const bad of [null, { type: 'program' }, { type: 'state', data: 3 }, { type: 'refresh' }]) {
      expect(parseToEditor(bad)).toBeNull();
    }
  });
});

describe('connection', () => {
  test('connecting until the first answer, then connected until answers stop', () => {
    expect(connectionState(null, 0, 1000)).toBe('connecting');
    expect(connectionState(null, 0, LOST_MS + 1)).toBe('lost');
    expect(connectionState(5000, 0, 5000 + LOST_MS - 1)).toBe('connected');
    expect(connectionState(5000, 0, 5000 + LOST_MS + 1)).toBe('lost');
  });
});
