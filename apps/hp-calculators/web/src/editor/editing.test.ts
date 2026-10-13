import { describe, expect, test } from 'vitest';
import type { OpcodeTable, RegisterView } from '../engine';
import {
  STATUS_NAMES,
  blurPoke,
  controls,
  isOpcode,
  lineLabel,
  memoryRows,
  mnemonicOpcode,
  registerRows,
  scrollTarget,
  showsLine,
  tableIndex,
} from './editing';

const table12: OpcodeTable = {
  entries: [
    ['00', '0'],
    ['01', '1'],
    ['44.40.01', 'STO + 1'],
    ['43.33.07', 'GTO 07'],
  ],
  byMnemonic: [
    ['0', '00', '0'],
    ['1', '01', '1'],
    ['STO + 1', '44.40.01', 'STO + 1'],
    ['GTO 07', '43.33.07', 'GTO 07'],
  ],
  ramSize: 100,
  opcodeSize: 2,
  addrSize: 2,
  instrTokens: 3,
};
const table15: OpcodeTable = { ...table12, ramSize: 448, addrSize: 3, instrTokens: 4 };
const ix12 = tableIndex(table12);
const ix15 = tableIndex(table15);

describe('validation', () => {
  test('opcodes: exact table entries, trimmed; nothing inherited', () => {
    expect(isOpcode(ix12, '44.40.01')).toBe(true);
    expect(isOpcode(ix12, ' 01 ')).toBe(true);
    expect(isOpcode(ix12, '1')).toBe(false);
    expect(isOpcode(ix12, 'toString')).toBe(false);
    expect(isOpcode(ix12, 'constructor')).toBe(false);
    expect(isOpcode(ix12, '')).toBe(false);
  });

  test('mnemonics: any case, trimmed; inner spacing must match', () => {
    expect(mnemonicOpcode(ix12, 'sto + 1')).toBe('44.40.01');
    expect(mnemonicOpcode(ix12, '  Gto 07 ')).toBe('43.33.07');
    expect(mnemonicOpcode(ix12, 'STO  + 1')).toBeNull();
    expect(mnemonicOpcode(ix12, 'TOSTRING')).toBeNull();
    expect(mnemonicOpcode(ix12, '__proto__')).toBeNull();
  });
});

describe('invalid_entry_on_blur', () => {
  test('12C: a valid entry is stored; an invalid one stores the 0 step', () => {
    expect(blurPoke('12c', ix12, 'opcode', '44.40.01', 5, 1)).toBe('44.40.01');
    expect(blurPoke('12c', ix12, 'mnemonic', 'sto + 1', 5, 1)).toBe('44.40.01');
    expect(blurPoke('12c', ix12, 'opcode', '43.334.00', 5, 1)).toBe('00');
    expect(blurPoke('12c', ix12, 'mnemonic', 'nonsense', 5, 1)).toBe('00');
    expect(blurPoke('12c', ix12, 'opcode', '', 99, 1)).toBe('00');
    expect(blurPoke('12c', ix12, 'opcode', '01', 0, 1)).toBeNull();
  });

  test('15C: inside the program like the 12C; just past the end only a valid entry; beyond, nothing', () => {
    // size 4: lines 1-3 hold the program, line 4 appends.
    expect(blurPoke('15c', ix15, 'opcode', 'bad', 3, 4)).toBe('00');
    expect(blurPoke('15c', ix15, 'opcode', '01', 4, 4)).toBe('01');
    expect(blurPoke('15c', ix15, 'opcode', 'bad', 4, 4)).toBeNull();
    expect(blurPoke('15c', ix15, 'mnemonic', '', 4, 4)).toBeNull();
    expect(blurPoke('15c', ix15, 'opcode', '01', 5, 4)).toBeNull();
  });
});

describe('read_only_by_mode', () => {
  test('run mode edits; program mode nothing; running only stops; stepping nothing; no link nothing', () => {
    expect(controls(0, true)).toEqual({ edit: true, run: true, step: true });
    expect(controls(1, true)).toEqual({ edit: false, run: false, step: false });
    expect(controls(2, true)).toEqual({ edit: false, run: true, step: false });
    expect(controls(3, true)).toEqual({ edit: false, run: false, step: false });
    expect(controls(4, true)).toEqual({ edit: false, run: false, step: false });
    expect(controls(0, false)).toEqual({ edit: false, run: false, step: false });
  });

  test('status names', () => {
    expect(STATUS_NAMES).toEqual(['INTERACTIVE', 'PROGRAMMING', 'RUNNING', 'STEPPING', 'STEPPING']);
  });
});

describe('listing', () => {
  test('line labels are at least two digits', () => {
    expect(lineLabel(0)).toBe('00');
    expect(lineLabel(7)).toBe('07');
    expect(lineLabel(123)).toBe('123');
  });

  test('15C lines from the program end on are blank; every 12C line shows', () => {
    expect(showsLine('15c', 3, 4)).toBe(true);
    expect(showsLine('15c', 4, 4)).toBe(false);
    expect(showsLine('12c', 99, 1)).toBe(true);
  });

  test('scrolling keeps the pointer between 15% and 80% of the view', () => {
    // row at 500, view 0..400 high: scroll so the row sits at 80%.
    expect(scrollTarget(500, 0, 400)).toBe(500 - 320);
    // row above the view: it sits at 15%.
    expect(scrollTarget(100, 300, 400)).toBe(100 - 60);
    // already visible: no change.
    expect(scrollTarget(200, 100, 400)).toBeNull();
  });
});

describe('registers', () => {
  const regs: RegisterView = {
    x: 32,
    y: 0.1,
    z: -0,
    w: 1e21,
    lastX: 2,
    memory: [0, 1.5],
    nj: [1, 1],
    fin: [0, 0, 0, 0, 0],
    index: 7,
    flags: [false, true, false, true],
    ann: 'BD',
  };

  test('12C: stack, modes and financial registers, values as plain numbers', () => {
    const rows = registerRows('12c', regs, { ip: 3, mode: 0 });
    expect(rows.map((r) => r[0])).toEqual(['IP', 'Status', '', 'X', 'Y', 'Z', 'W', 'Last X', 'Ann.', '', 'n', 'i', 'PV', 'PMT', 'FV']);
    expect(rows.map((r) => r[1])).toEqual(['3', 'INTERACTIVE', '', '32', '0.1', '0', '1e+21', '2', 'BD', '', '0', '0', '0', '0', '0']);
  });

  test('15C: I and the set flags instead of the financial registers', () => {
    const rows = registerRows('15c', regs, { ip: 0, mode: 2 });
    expect(rows.map((r) => r[0])).toEqual(['IP', 'Status', '', 'X', 'Y', 'Z', 'W', 'Last X', 'I', 'Flags', 'Ann.', '']);
    expect(rows[1][1]).toBe('RUNNING');
    expect(rows[8][1]).toBe('7');
    expect(rows[9][1]).toBe('13');
  });

  test('nothing known yet: blank values', () => {
    expect(registerRows('12c', null, null)[3]).toEqual(['X', '']);
  });

  test('memory: statistics labels from register 1 (12C) or 2 (15C); Nj on the 12C', () => {
    const m12 = memoryRows('12c', { ...regs, memory: new Array(20).fill(0), nj: new Array(20).fill(1) });
    expect(m12).toHaveLength(20);
    expect(m12[0]).toEqual({ label: '', index: '00', value: '0', nj: '1' });
    expect(m12.slice(1, 7).map((r) => r.label)).toEqual(['Σn', 'Σx', 'Σx²', 'Σy', 'Σy²', 'Σxy']);
    expect(m12[7].label).toBe('');
    const m15 = memoryRows('15c', { ...regs, memory: new Array(66).fill(0), nj: [] });
    expect(m15).toHaveLength(66);
    expect(m15[1].label).toBe('');
    expect(m15[2].label).toBe('Σn');
    expect(m15[65]).toEqual({ label: '', index: '65', value: '0', nj: null });
  });
});
