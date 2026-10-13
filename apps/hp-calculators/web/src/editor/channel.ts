// The program editor window and its calculator tab talk over one
// BroadcastChannel whose name carries the calculator tab's instance id, so
// two calculator tabs (and their editors) never hear each other.
//
// Editor -> calculator: refresh (send everything), ping, and the commands
// runstop, sst, poke, set_ip, ins, del. Calculator -> editor: pong, bye (the
// tab is going away), state (registers) and program (a patch of the listing).
import type { EditorCommand, OpcodeTable, ProgramView, RegisterView } from '../engine';
import type { Model } from '../keymap';

/** How often the editor asks whether the calculator is still there. */
export const PING_MS = 1000;
/** Without an answer for this long, the editor says the connection is lost. */
export const LOST_MS = 3500;
/** The calculator stops sending to an editor it hasn't heard from for this long. */
export const EDITOR_IDLE_MS = 30000;

export const WINDOW_FEATURES = 'width=960,height=720';

export const channelName = (model: Model, id: string) => `hpcalc-editor-${model}-${id}`;
export const windowName = (model: Model, id: string) => `hpcalc-editor-${model}-${id}`;
export const editorUrl = (model: Model, id: string) => `${import.meta.env.BASE_URL}editor/${model}/?id=${encodeURIComponent(id)}`;

const ID = /^[a-z0-9]{6,64}$/;

export function newInstanceId(): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('');
}

export const isInstanceId = (s: unknown): s is string => typeof s === 'string' && ID.test(s);

/** The instance id in an editor URL's query, if it is a valid one. */
export function idFromSearch(search: string): string | null {
  const id = new URLSearchParams(search).get('id');
  return isInstanceId(id) ? id : null;
}

/** The part of BroadcastChannel the host and the editor use. */
export interface Channel {
  postMessage(data: unknown): void;
  onmessage: ((ev: MessageEvent) => void) | null;
  close(): void;
}

export type ChannelFactory = (name: string) => Channel;

export const browserChannel: ChannelFactory = (name) => new BroadcastChannel(name);

export const editorAvailable = () => typeof BroadcastChannel !== 'undefined';

// ---- program listing patches ------------------------------------------

/** A change to the listing: lines as [opcode, mnemonic]. */
export interface ProgramPatch {
  table?: OpcodeTable;
  ram?: Record<number, [string, string]>;
  ip?: number;
  size?: number;
  mode?: number;
}

/** The editor's copy of the listing. */
export interface EditorProgram {
  table: OpcodeTable | null;
  lines: [string, string][];
  ip: number;
  size: number;
  mode: number;
}

/** What changed from `prev` (null: everything, with the table); null if nothing. */
export function diffProgram(prev: ProgramView | null, next: ProgramView, table: OpcodeTable): ProgramPatch | null {
  const patch: ProgramPatch = {};
  const ram: Record<number, [string, string]> = {};
  let lines = 0;
  for (let i = 1; i < next.opcodes.length; i++) {
    if (!prev || prev.opcodes[i] !== next.opcodes[i] || prev.mnemonics[i] !== next.mnemonics[i]) {
      ram[i] = [next.opcodes[i], next.mnemonics[i]];
      lines++;
    }
  }
  if (!prev) patch.table = table;
  if (lines) patch.ram = ram;
  if (!prev || prev.ip !== next.ip) patch.ip = next.ip;
  if (!prev || prev.size !== next.size) patch.size = next.size;
  if (!prev || prev.mode !== next.mode) patch.mode = next.mode;
  return Object.keys(patch).length ? patch : null;
}

const isLine = (v: unknown): v is [string, string] =>
  Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'string';

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** Applies a patch (from an untrusted message) to the editor's listing. */
export function applyProgram(prev: EditorProgram | null, patch: ProgramPatch): EditorProgram {
  const table = patch.table ?? prev?.table ?? null;
  const size = table?.ramSize ?? 0;
  const lines =
    prev && prev.lines.length === size ? prev.lines.slice() : Array.from({ length: size }, (): [string, string] => ['', '']);
  for (const [k, v] of Object.entries(patch.ram ?? {})) {
    const i = Number(k);
    if (isInt(i) && i > 0 && i < size && isLine(v)) lines[i] = [v[0], v[1]];
  }
  return {
    table,
    lines,
    ip: isInt(patch.ip) ? patch.ip : (prev?.ip ?? 0),
    size: isInt(patch.size) ? patch.size : (prev?.size ?? 1),
    mode: isInt(patch.mode) ? patch.mode : (prev?.mode ?? 0),
  };
}

/** Register views compared by value (NaN equals NaN). */
export function sameRegisters(a: RegisterView | null, b: RegisterView): boolean {
  if (!a) return false;
  const same = (x: unknown, y: unknown): boolean => {
    if (typeof x === 'number' && typeof y === 'number') return Object.is(x, y) || x === y;
    if (Array.isArray(x) && Array.isArray(y)) return x.length === y.length && x.every((v, i) => same(v, y[i]));
    return x === y;
  };
  return (Object.keys(b) as (keyof RegisterView)[]).every((k) => same(a[k], b[k]));
}

// ---- messages ------------------------------------------------------------

export type ToCalc = { type: 'refresh' } | { type: 'ping' } | EditorCommand;

export type ToEditor =
  | { type: 'pong' }
  | { type: 'bye' }
  | { type: 'state'; data: RegisterView }
  | { type: 'program'; data: ProgramPatch };

const MAX_OPCODE = 32;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A message for the calculator, checked field by field; null if malformed. */
export function parseToCalc(data: unknown): ToCalc | null {
  if (!isObject(data)) return null;
  const { type, addr, opcode } = data;
  switch (type) {
    case 'refresh':
    case 'ping':
    case 'runstop':
    case 'sst':
      return { type };
    case 'poke':
      return isInt(addr) && typeof opcode === 'string' && opcode.length <= MAX_OPCODE ? { type, addr, opcode } : null;
    case 'set_ip':
    case 'ins':
    case 'del':
      return isInt(addr) ? { type, addr } : null;
    default:
      return null;
  }
}

/** A message for the editor; null if malformed (contents are checked as applied). */
export function parseToEditor(data: unknown): ToEditor | null {
  if (!isObject(data)) return null;
  const { type, data: payload } = data;
  if (type === 'pong' || type === 'bye') return { type };
  if ((type === 'program' || type === 'state') && isObject(payload)) {
    return type === 'program' ? { type, data: payload as ProgramPatch } : { type, data: payload as unknown as RegisterView };
  }
  return null;
}

// ---- connection --------------------------------------------------------

export type Connection = 'connecting' | 'connected' | 'lost';

/**
 * The editor's view of the link: `lastAnswer` is when the calculator last
 * spoke (null: never), `since` when the editor started waiting.
 */
export function connectionState(lastAnswer: number | null, since: number, now: number): Connection {
  if (lastAnswer === null) return now - since > LOST_MS ? 'lost' : 'connecting';
  return now - lastAnswer > LOST_MS ? 'lost' : 'connected';
}
