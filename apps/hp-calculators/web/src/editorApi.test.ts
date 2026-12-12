// The engine's program editor API as JavaScript sees it.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { initSync, Calculator } from './wasm/rpn_wasm';
import type { OpcodeTable, ProgramView, RegisterView } from './engine';

beforeAll(() => {
  initSync({ module: readFileSync(new URL('./wasm/rpn_wasm_bg.wasm', import.meta.url)) });
});

function calc(model: '12c' | '15c'): Calculator {
  const c = new Calculator(model);
  c.advance(100, 1000);
  return c;
}

describe('programView', () => {
  test('12C: 100 lines, line 0 empty, cleared lines are GTO 00', () => {
    const v = calc('12c').programListing() as ProgramView;
    expect(Object.keys(v).sort()).toEqual(['ip', 'mnemonics', 'mode', 'opcodes', 'size']);
    expect(v.opcodes).toHaveLength(100);
    expect(v.mnemonics).toHaveLength(100);
    expect([v.opcodes[0], v.mnemonics[0]]).toEqual(['', '']);
    expect([v.opcodes[1], v.mnemonics[1]]).toEqual(['43.33.00', 'GTO 00']);
    expect([v.ip, v.size, v.mode]).toEqual([0, 1, 0]);
  });

  test('15C: 448 lines; an empty program has size 1', () => {
    const v = calc('15c').programListing() as ProgramView;
    expect(v.opcodes).toHaveLength(448);
    expect([v.opcodes[1], v.mnemonics[1]]).toEqual(['50', 'NOP']);
    expect(v.size).toBe(1);
  });
});

describe('editor', () => {
  test('messages in the editor protocol shape', () => {
    const c = calc('15c');
    expect(c.editor({ type: 'poke', addr: 1, opcode: '42.21.11' })).toBe(true);
    expect(c.editor({ type: 'poke', addr: 2, opcode: '20' })).toBe(true);
    expect(c.editor({ type: 'ins', addr: 2 })).toBe(true);
    const v = c.programListing() as ProgramView;
    expect(v.mnemonics.slice(1, 4)).toEqual(['LBL a', '0', 'x']);
    expect(v.size).toBe(4);
    expect(c.editor({ type: 'set_ip', addr: 3 })).toBe(true);
    expect((c.programListing() as ProgramView).ip).toBe(3);
    expect(c.editor({ type: 'del', addr: 2 })).toBe(true);
    expect(c.editor({ type: 'sst' })).toBe(true);
    expect(c.editor({ type: 'runstop' })).toBe(true);
  });

  test('refusals and malformed messages return false and never throw', () => {
    const c = calc('12c');
    expect(c.editor({ type: 'poke', addr: 1, opcode: 'toString' })).toBe(false);
    expect(c.editor({ type: 'poke', addr: 0, opcode: '01' })).toBe(false);
    expect(c.editor({ type: 'poke', addr: 1.5, opcode: '01' })).toBe(false);
    expect(c.editor({ type: 'poke', addr: 1 })).toBe(false);
    expect(c.editor({ type: 'del' })).toBe(false);
    expect(c.editor({ type: 'jump', addr: 1 })).toBe(false);
    expect(c.editor({ type: 'set_ip', addr: Number.NaN })).toBe(false);
    expect(c.editor({ type: 'set_ip', addr: 1e300 })).toBe(false);
    expect(c.editor(null)).toBe(false);
    expect(c.editor('runstop')).toBe(false);
    expect(c.editor({})).toBe(false);
    expect((c.programListing() as ProgramView).opcodes[1]).toBe('43.33.00');
  });
});

describe('opcodeTable', () => {
  test('12C: entries in listing order, mnemonic keys upper case', () => {
    const t = calc('12c').stepTable() as OpcodeTable;
    expect(Object.keys(t).sort()).toEqual(['addrSize', 'byMnemonic', 'entries', 'instrTokens', 'opcodeSize', 'ramSize']);
    expect([t.ramSize, t.opcodeSize, t.addrSize, t.instrTokens]).toEqual([100, 2, 2, 3]);
    expect(t.entries).toHaveLength(279);
    expect(t.entries[0]).toEqual(['10', '/']);
    expect(t.entries.at(-1)).toEqual(['43.33.99', 'GTO 99']);
    expect(t.byMnemonic).toContainEqual(['X,R', '43.01', 'x,r']);
  });

  test('15C sizes', () => {
    const t = calc('15c').stepTable() as OpcodeTable;
    expect([t.ramSize, t.opcodeSize, t.addrSize, t.instrTokens]).toEqual([448, 2, 3, 4]);
    expect(t.entries).toHaveLength(711);
    expect(t.byMnemonic).toContainEqual(['LBL A', '42.21.11', 'LBL a']);
  });
});

describe('registerView', () => {
  test('12C: stack, 20 registers with Nj, financial registers, mode letters', () => {
    const c = calc('12c');
    for (const k of [3, 36, 4, 43, 7, 43, 4]) {
      c.press(k);
      c.advance(50, 1000);
    }
    const r = c.registerView() as RegisterView;
    expect(Object.keys(r).sort()).toEqual(['ann', 'fin', 'flags', 'index', 'lastX', 'memory', 'nj', 'w', 'x', 'y', 'z']);
    expect([r.x, r.y, r.z, r.w]).toEqual([4, 3, 0, 0]);
    expect(r.memory).toHaveLength(20);
    expect(r.nj).toEqual(new Array(20).fill(1));
    expect(r.fin).toEqual([0, 0, 0, 0, 0]);
    expect(r.flags).toHaveLength(2);
    expect(r.ann).toBe('BD');
  });

  test('15C: 66 registers, I, ten flags, angle letter; no Nj or financial registers', () => {
    const c = calc('15c');
    for (const k of [43, 8, 43, 4, 3]) {
      c.press(k);
      c.advance(50, 1000);
    }
    const r = c.registerView() as RegisterView;
    expect(r.memory).toHaveLength(66);
    expect(r.nj).toEqual([]);
    expect(r.fin).toEqual([]);
    expect(r.flags).toEqual([false, false, false, true, false, false, false, false, false, false]);
    expect(r.ann).toBe('r');
    expect(r.index).toBe(0);
  });
});
