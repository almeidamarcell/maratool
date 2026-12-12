// Rules of the editor page: validating typed opcodes and mnemonics, what a
// cell stores when it loses focus, what is editable in each calculator mode,
// and the rows of the register and memory columns.
import type { OpcodeTable, RegisterView } from '../engine';
import type { Model } from '../keymap';

/** Lookups built once per opcode table (own entries only). */
export interface TableIndex {
  opcodes: Map<string, string>;
  /** Upper-case mnemonic -> opcode. */
  mnemonics: Map<string, string>;
}

export function tableIndex(table: OpcodeTable): TableIndex {
  return {
    opcodes: new Map(table.entries),
    mnemonics: new Map(table.byMnemonic.map(([key, opcode]) => [key, opcode])),
  };
}

export const isOpcode = (ix: TableIndex, text: string) => ix.opcodes.has(text.trim());

/** The opcode of a typed mnemonic (any case, trimmed), or null. */
export const mnemonicOpcode = (ix: TableIndex, text: string) => ix.mnemonics.get(text.trim().toUpperCase()) ?? null;

export type Column = 'opcode' | 'mnemonic';

/** The 0 step stored when an entry is not valid. */
const FILLER = '00';

/**
 * What to store when a cell loses focus with `text` typed in it, or null for
 * nothing. An invalid entry stores the 0 step, except on the 15C at or past
 * the end of the program, where only a valid entry appends a line.
 */
export function blurPoke(model: Model, ix: TableIndex, column: Column, text: string, addr: number, size: number): string | null {
  if (addr <= 0) return null;
  const growing = model === '15c';
  if (growing && addr > size) return null;
  const opcode = column === 'opcode' ? (isOpcode(ix, text) ? text.trim() : null) : mnemonicOpcode(ix, text);
  if (opcode !== null) return opcode;
  if (growing && addr >= size) return null;
  return FILLER;
}

export interface Controls {
  /** Cells, insert, delete and the line pointer. */
  edit: boolean;
  run: boolean;
  step: boolean;
}

/** What can be used in a calculator mode (and only while connected). */
export function controls(mode: number, connected: boolean): Controls {
  if (!connected) return { edit: false, run: false, step: false };
  return { edit: mode === 0, run: mode === 0 || mode === 2, step: mode === 0 };
}

export const STATUS_NAMES = ['INTERACTIVE', 'PROGRAMMING', 'RUNNING', 'STEPPING', 'STEPPING'];

export const lineLabel = (n: number) => String(n).padStart(2, '0');

/** Whether a line shows its step (15C lines past the program are blank). */
export const showsLine = (model: Model, addr: number, size: number) => model !== '15c' || addr < size;

/**
 * The scroll position that brings a row (`rowTop`, relative to the top of
 * the table) into the band between 15% and 80% of the view; null when it is
 * already inside.
 */
export function scrollTarget(rowTop: number, scrollTop: number, height: number): number | null {
  const low = height * 0.15;
  const high = height * 0.8;
  if (rowTop >= scrollTop && rowTop < scrollTop + high) return null;
  return rowTop > scrollTop ? rowTop - high : rowTop - low;
}

const num = (v: number | undefined) => (v === undefined ? '' : String(v));

/** Label and value rows of the register column. */
export function registerRows(model: Model, regs: RegisterView | null, program: { ip: number; mode: number } | null): [string, string][] {
  const rows: [string, string][] = [
    ['IP', program ? String(program.ip) : ''],
    ['Status', program ? (STATUS_NAMES[program.mode] ?? '') : ''],
    ['', ''],
    ['X', num(regs?.x)],
    ['Y', num(regs?.y)],
    ['Z', num(regs?.z)],
    ['W', num(regs?.w)],
    ['Last X', num(regs?.lastX)],
  ];
  if (model === '15c') {
    rows.push(['I', num(regs?.index)]);
    rows.push(['Flags', regs ? regs.flags.map((on, i) => (on ? String(i) : '')).join('') : '']);
  }
  rows.push(['Ann.', regs?.ann ?? '']);
  rows.push(['', '']);
  if (model === '12c') {
    for (const [i, name] of ['n', 'i', 'PV', 'PMT', 'FV'].entries()) rows.push([name, num(regs?.fin[i])]);
  }
  return rows;
}

const STAT_LABELS = ['Σn', 'Σx', 'Σx²', 'Σy', 'Σy²', 'Σxy'];
const STAT_OFFSET: Record<Model, number> = { '12c': 1, '15c': 2 };

export interface MemoryRow {
  label: string;
  index: string;
  value: string;
  /** 12C cash-flow count; null on the 15C. */
  nj: string | null;
}

export function memoryRows(model: Model, regs: RegisterView | null): MemoryRow[] {
  if (!regs) return [];
  const offset = STAT_OFFSET[model];
  return regs.memory.map((v, i) => ({
    label: STAT_LABELS[i - offset] ?? '',
    index: lineLabel(i),
    value: String(v),
    nj: model === '12c' ? num(regs.nj[i]) : null,
  }));
}
