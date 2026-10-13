// Opcode hints and keypad hover hints of the program editor.
import { describe, expect, test } from 'vitest';
import type { OpcodeTable } from '../engine';
import { filterHints, flowKeys, hoverLines, keyAt } from './hints';

const table: OpcodeTable = {
  entries: [
    ['01', '1'],
    ['20', '×'],
    ['36', 'ENTER'],
    ['42.20', 'f ×'],
    ['43.20', 'g ×'],
    ['43.33.05', 'GTO 05'],
    ['43.33.20', 'GTO 20'],
    ['44.20', 'STO ×'],
  ],
  byMnemonic: [
    ['1', '01', '1'],
    ['×', '20', '×'],
    ['ENTER', '36', 'ENTER'],
    ['F ×', '42.20', 'f ×'],
    ['G ×', '43.20', 'g ×'],
    ['GTO 05', '43.33.05', 'GTO 05'],
    ['GTO 20', '43.33.20', 'GTO 20'],
    ['STO ×', '44.20', 'STO ×'],
  ],
  ramSize: 100,
  opcodeSize: 2,
  addrSize: 2,
  instrTokens: 3,
};

describe('filterHints', () => {
  test('opcodes starting with the typed text, sorted, as [opcode, mnemonic]', () => {
    expect(filterHints(table, 'opcode', '4')).toEqual([
      ['42.20', 'f ×'],
      ['43.20', 'g ×'],
      ['43.33.05', 'GTO 05'],
      ['43.33.20', 'GTO 20'],
      ['44.20', 'STO ×'],
    ]);
    expect(filterHints(table, 'opcode', '43.3')).toEqual([
      ['43.33.05', 'GTO 05'],
      ['43.33.20', 'GTO 20'],
    ]);
  });

  test('mnemonics match in any case, as [mnemonic, opcode]', () => {
    expect(filterHints(table, 'mnemonic', 'gto')).toEqual([
      ['GTO 05', '43.33.05'],
      ['GTO 20', '43.33.20'],
    ]);
    expect(filterHints(table, 'mnemonic', 'en')).toEqual([['ENTER', '36']]);
  });

  test('an empty prefix lists everything; no match lists nothing', () => {
    expect(filterHints(table, 'opcode', '')).toHaveLength(table.entries.length);
    expect(filterHints(table, 'mnemonic', 'zz')).toEqual([]);
  });
});

describe('keyAt: the key under a point of the keypad (fractions of its size)', () => {
  const at = (col: number, row: number) => keyAt((col + 0.5) / 10, (row + 0.5) / 4);
  test('function keys by row and column', () => {
    expect(at(0, 0)).toBe('11');
    expect(at(5, 1)).toBe('26');
    expect(at(9, 0)).toBe('10');
    expect(at(9, 3)).toBe('40');
  });
  test('digit keys', () => {
    expect(at(6, 0)).toBe('07');
    expect(at(8, 0)).toBe('09');
    expect(at(6, 1)).toBe('04');
    expect(at(8, 2)).toBe('03');
    expect(at(6, 3)).toBe('00');
    expect(at(7, 3)).toBe('48');
  });
  test('both halves of ENTER, and ON has no hint', () => {
    expect(at(5, 2)).toBe('36');
    expect(at(5, 3)).toBe('36');
    expect(at(0, 3)).toBeNull();
  });
});

describe('hoverLines', () => {
  test('the key, its own opcode, the flow form, and every prefixed form', () => {
    const flows = flowKeys(table);
    expect(hoverLines(table, flows, '20', '12c')).toEqual([
      ['20', '×'],
      ['42.20', 'f ×'],
      ['43.20', 'g ×'],
      ['44.20', 'STO ×'],
    ]);
    expect(hoverLines(table, flows, '33', '12c')).toEqual([['43.33.nn', 'GTO nn']]);
    expect(hoverLines(table, flows, '15', '15c')).toEqual([]);
  });
  test('the 15C writes flow forms with a label placeholder', () => {
    const t15: OpcodeTable = {
      ...table,
      entries: [['22.11', 'GTO A'], ['22.01', 'GTO 1'], ['32.11', 'GSB A'], ['42.21.11', 'LBL A']],
    };
    const flows = flowKeys(t15);
    expect(hoverLines(t15, flows, '22', '15c')).toEqual([['22.b', 'GTO b']]);
    expect(hoverLines(t15, flows, '21', '15c')).toEqual([['42.21.b', 'LBL b']]);
  });
});
