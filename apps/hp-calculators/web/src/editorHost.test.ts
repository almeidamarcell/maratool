import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { EditorCommand, ProgramView, RegisterView } from './engine';
import { EditorHost, InstanceId, type Channel, type EditorEngine } from './editorHost';
import { EDITOR_IDLE_MS } from './editor/channel';

/** In-memory BroadcastChannel: delivers to every other channel of the same name. */
function bus() {
  const open = new Map<string, Set<Channel>>();
  const factory = (name: string): Channel => {
    const ch: Channel = {
      onmessage: null,
      postMessage(data) {
        for (const other of open.get(name) ?? []) {
          if (other !== ch) queueMicrotask(() => other.onmessage?.({ data: structuredClone(data) } as MessageEvent));
        }
      },
      close() {
        open.get(name)?.delete(ch);
      },
    };
    if (!open.has(name)) open.set(name, new Set());
    open.get(name)!.add(ch);
    return ch;
  };
  return { factory, open };
}

function fakeEngine() {
  const view: ProgramView = { opcodes: ['', '43.33.00', '43.33.00'], mnemonics: ['', 'GTO 00', 'GTO 00'], ip: 0, size: 1, mode: 0 };
  const regs: RegisterView = { x: 0, y: 0, z: 0, w: 0, lastX: 0, memory: [0], nj: [1], fin: [0, 0, 0, 0, 0], index: 0, flags: [false, false], ann: '' };
  const pumps = new Set<() => void>();
  const commands: EditorCommand[] = [];
  const engine: EditorEngine = {
    model: '12c',
    editor(cmd) {
      commands.push(cmd);
      if (cmd.type === 'poke') {
        view.opcodes[cmd.addr] = cmd.opcode;
        view.mnemonics[cmd.addr] = 'X';
      }
      return true;
    },
    programView: () => structuredClone(view),
    registerView: () => structuredClone(regs),
    opcodeTable: () => ({ entries: [], byMnemonic: [], ramSize: 3, opcodeSize: 2, addrSize: 2, instrTokens: 3 }),
    onPump(fn) {
      pumps.add(fn);
      return () => pumps.delete(fn);
    },
  };
  return { engine, view, regs, commands, pump: () => pumps.forEach((f) => f()) };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

describe('EditorHost', () => {
  let now = 0;
  beforeEach(() => {
    now = 1000;
  });

  function setup(id = 'aaaaaa') {
    const b = bus();
    const e = fakeEngine();
    const host = new EditorHost(e.engine, id, b.factory, () => now);
    host.start();
    const editor = b.factory(`hpcalc-editor-12c-${id}`);
    const got: { type: string; data?: unknown }[] = [];
    editor.onmessage = (ev) => got.push(ev.data);
    return { b, e, host, editor, got };
  }

  test('ping gets pong; refresh gets the whole listing with the table, and the registers', async () => {
    const { editor, got } = setup();
    editor.postMessage({ type: 'ping' });
    editor.postMessage({ type: 'refresh' });
    await tick();
    expect(got.map((m) => m.type)).toEqual(['pong', 'program', 'state']);
    const patch = got[1].data as { table: unknown; ram: object; ip: number };
    expect(patch.table).toBeTruthy();
    expect(Object.keys(patch.ram)).toEqual(['1', '2']);
  });

  test('commands run on the engine and only the changes come back', async () => {
    const { editor, got, e } = setup();
    editor.postMessage({ type: 'refresh' });
    await tick();
    got.length = 0;
    editor.postMessage({ type: 'poke', addr: 2, opcode: '01' });
    await tick();
    expect(e.commands).toEqual([{ type: 'poke', addr: 2, opcode: '01' }]);
    expect(got).toEqual([{ type: 'program', data: { ram: { 2: ['01', 'X'] } } }]);
  });

  test('malformed messages are ignored', async () => {
    const { editor, got, e } = setup();
    editor.postMessage({ type: 'poke', addr: '2', opcode: '01' });
    editor.postMessage('refresh');
    await tick();
    expect(e.commands).toEqual([]);
    expect(got).toEqual([]);
  });

  test('changes are pushed while an editor is around, and not after it went quiet', async () => {
    const { editor, got, e } = setup();
    e.pump();
    await tick();
    expect(got).toEqual([]); // nobody asked yet
    editor.postMessage({ type: 'refresh' });
    await tick();
    got.length = 0;
    e.regs.x = 5;
    e.pump();
    e.pump();
    await tick();
    expect(got).toEqual([{ type: 'state', data: expect.objectContaining({ x: 5 }) }]);
    got.length = 0;
    now += EDITOR_IDLE_MS + 1;
    e.regs.x = 6;
    e.pump();
    await tick();
    expect(got).toEqual([]);
  });

  test('stop says bye', async () => {
    const { host, got } = setup();
    host.stop();
    await tick();
    expect(got).toEqual([{ type: 'bye' }]);
  });

  test('tabs_are_isolated: another instance id is another channel', async () => {
    const b = bus();
    const one = fakeEngine();
    const two = fakeEngine();
    new EditorHost(one.engine, 'aaaaaa', b.factory, () => now).start();
    new EditorHost(two.engine, 'bbbbbb', b.factory, () => now).start();
    b.factory('hpcalc-editor-12c-bbbbbb').postMessage({ type: 'ins', addr: 1 });
    await tick();
    expect(one.commands).toEqual([]);
    expect(two.commands).toEqual([{ type: 'ins', addr: 1 }]);
  });
});

describe('InstanceId', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  test('kept for the tab; a duplicated tab with the same id takes a new one', async () => {
    const b = bus();
    const first = new InstanceId(b.factory);
    first.start();
    await tick();
    const id = first.id;
    // A reload of the same tab (the first instance gone) keeps the id.
    first.stop();
    const reloaded = new InstanceId(b.factory);
    reloaded.start();
    await tick();
    expect(reloaded.id).toBe(id);
    // A duplicate (same session storage, first still alive) changes.
    const changed = vi.fn();
    const duplicate = new InstanceId(b.factory);
    duplicate.onChange(changed);
    duplicate.start();
    await tick();
    expect(duplicate.id).not.toBe(id);
    expect(changed).toHaveBeenCalledWith(duplicate.id);
    expect(reloaded.id).toBe(id);
  });
});
