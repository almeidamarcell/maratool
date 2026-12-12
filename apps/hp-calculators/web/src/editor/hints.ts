// Hints of the program editor: opcodes and mnemonics matching what is being
// typed, and what each key of the keypad stores in a program.
import type { OpcodeTable } from '../engine';
import { COLS, ROWS, codeAt } from '../keyNames';
import type { Model } from '../keymap';
import type { Column } from './editing';

const ON = 41;

/** Rows matching `prefix`, sorted: [opcode, mnemonic] or [mnemonic, opcode]. */
export function filterHints(table: OpcodeTable, column: Column, prefix: string): [string, string][] {
  const p = prefix.toUpperCase();
  if (column === 'opcode') {
    return table.entries
      .filter(([opcode]) => opcode.toUpperCase().startsWith(p))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([opcode, mnemonic]) => [opcode, mnemonic]);
  }
  return table.byMnemonic
    .filter(([key]) => key.startsWith(p))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, opcode, mnemonic]) => [mnemonic, opcode]);
}

/**
 * The key code (two digits) under a point of the keypad, given as fractions
 * of its width and height; null where no key applies (outside, or ON).
 */
export function keyAt(fx: number, fy: number): string | null {
  const row = Math.floor(ROWS * fy);
  const col = Math.floor(COLS * fx);
  if (row < 0 || row >= ROWS || col < 0 || col >= COLS) return null;
  const code = codeAt(row, col);
  if (code === ON) return null;
  return String(code).padStart(2, '0');
}

const FLOW_MNEMONICS = ['GTO .', 'GTO', 'GSB .', 'GSB', 'LBL .', 'LBL'];

export interface FlowKeys {
  /** Opcodes that jump or label (shown once per key, not one by one). */
  opcodes: Set<string>;
  /** Key -> [opcode prefix, mnemonic word]. */
  keys: Map<string, [string, string]>;
}

/** Groups the flow opcodes (GTO, GSB, LBL forms) by the key that starts them. */
export function flowKeys(table: OpcodeTable): FlowKeys {
  const opcodes = new Set<string>();
  const keys = new Map<string, [string, string]>();
  for (const [opcode, mnemonic] of table.entries) {
    const word = FLOW_MNEMONICS.find((m) => mnemonic.startsWith(`${m} `));
    if (!word) continue;
    opcodes.add(opcode);
    const prefix = opcode.slice(0, opcode.lastIndexOf('.'));
    const key = prefix.slice(prefix.lastIndexOf('.') + 1);
    keys.set(key, [prefix, word]);
  }
  return { opcodes, keys };
}

/** What the hover panel lists for a key: [opcode, mnemonic] rows. */
export function hoverLines(table: OpcodeTable, flows: FlowKeys, key: string, model: Model): [string, string][] {
  const lines: [string, string][] = [];
  const own = table.entries.find(([opcode]) => opcode === key);
  if (own) lines.push([own[0], own[1]]);
  const flow = flows.keys.get(key);
  if (flow) {
    // The 12C addresses lines by number, the 15C by label.
    const placeholder = model === '15c' ? 'b' : 'n'.repeat(table.addrSize);
    lines.push([`${flow[0]}.${placeholder}`, `${flow[1]} ${placeholder}`]);
  }
  for (const [opcode, mnemonic] of table.entries) {
    if (!flows.opcodes.has(opcode) && opcode.endsWith(`.${key}`)) lines.push([opcode, mnemonic]);
  }
  return lines;
}
