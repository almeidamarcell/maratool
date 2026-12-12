// Paper tape rules. The tape follows the engine's state: a line is added
// for a completed result (never while a number is typed or a program runs),
// a line equal to the last one is dropped, and only the newest lines stay.
import type { PanelState } from './engine';
import { formatValue } from './format';
import type { Model } from './keymap';

export const TAPE_LIMIT = 50;

const REGISTERS = ['n', 'i', 'PV', 'PMT', 'FV'];

export interface Tape {
  lines: string[];
  /** A stable id per line, so a renderer keeps existing rows untouched. */
  ids: number[];
  nextId: number;
  /** The formatted values the last lines were written from. */
  seen: { stack: string[]; regs: string[] };
}

/**
 * Before the first state. On the 12C the registers start as "0", so the
 * first state writes all five register lines; on the 15C X starts empty,
 * so the first state writes the X line.
 */
export function initialTape(model: Model): Tape {
  return model === '12c'
    ? { lines: [], ids: [], nextId: 0, seen: { stack: ['0.00', '0.00', '0.00', '0.00'], regs: ['0', '0', '0', '0', '0'] } }
    : { lines: [], ids: [], nextId: 0, seen: { stack: [''], regs: [] } };
}

const busy = (p: PanelState) =>
  p.entering || p.programMode === 'running' || p.programMode === 'step' || p.programMode === 'step-pending';

export function tapeStep(model: Model, tape: Tape, p: PanelState): Tape {
  if (busy(p)) return tape;
  const x = formatValue(p.x);
  const stack = model === '12c' ? [x, formatValue(p.y), formatValue(p.z), formatValue(p.t)] : [x];
  const regs = model === '12c' ? REGISTERS.map((_, i) => formatValue(p.financial?.[i] ?? 0)) : [];
  const added: string[] = [];
  if (stack.some((v, i) => v !== tape.seen.stack[i])) added.push(`X: ${x}`);
  regs.forEach((v, i) => {
    if (v !== tape.seen.regs[i]) added.push(`${REGISTERS[i]}: ${v}`);
  });
  if (!added.length) return tape;
  const lines = [...tape.lines];
  const ids = [...tape.ids];
  let nextId = tape.nextId;
  for (const line of added) {
    if (line === lines.at(-1)) continue;
    lines.push(line);
    ids.push(nextId++);
  }
  return { lines: lines.slice(-TAPE_LIMIT), ids: ids.slice(-TAPE_LIMIT), nextId, seen: { stack, regs } };
}

export function clearTape(tape: Tape): Tape {
  return { ...tape, lines: [], ids: [] };
}
