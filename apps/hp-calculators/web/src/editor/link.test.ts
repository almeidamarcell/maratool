import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Channel } from './channel';
import { LOST_MS, PING_MS } from './channel';
import { EditorLink } from './link';

/** A channel pair: what the editor posts lands in `sent`; `deliver` answers. */
function fakeChannel() {
  const sent: { type: string }[] = [];
  const ch: Channel = { onmessage: null, postMessage: (d) => void sent.push(d as { type: string }), close() {} };
  return { factory: () => ch, sent, deliver: (data: unknown) => ch.onmessage?.({ data } as MessageEvent) };
}

const table = { entries: [['01', '1']], byMnemonic: [['1', '01', '1']], ramSize: 3, opcodeSize: 2, addrSize: 2, instrTokens: 3 };

describe('EditorLink', () => {
  let now = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    now = 0;
  });
  afterEach(() => vi.useRealTimers());

  function setup() {
    const f = fakeChannel();
    const link = new EditorLink('12c', 'aaaaaa', f.factory, () => now);
    link.start();
    return { ...f, link };
  }

  const advance = (ms: number) => {
    now += ms;
    vi.advanceTimersByTime(ms);
  };

  test('asks for everything on start, then pings', () => {
    const { sent } = setup();
    expect(sent).toEqual([{ type: 'refresh' }]);
    advance(PING_MS);
    expect(sent.at(-1)).toEqual({ type: 'ping' });
  });

  test('builds the listing and registers from the calculator', () => {
    const { link, deliver } = setup();
    deliver({ type: 'program', data: { table, ram: { 1: ['01', '1'], 2: ['01', '1'] }, ip: 1, size: 1, mode: 0 } });
    deliver({ type: 'state', data: { x: 3 } });
    expect(link.state.connection).toBe('connected');
    expect(link.state.program?.lines[2]).toEqual(['01', '1']);
    expect(link.state.registers?.x).toBe(3);
  });

  test('connection_loss: no answer for a while, or a bye, is a lost connection; an answer recovers it with a refresh', () => {
    const { link, deliver, sent } = setup();
    deliver({ type: 'pong' });
    expect(link.state.connection).toBe('connected');
    advance(LOST_MS + PING_MS);
    expect(link.state.connection).toBe('lost');
    sent.length = 0;
    deliver({ type: 'pong' });
    expect(link.state.connection).toBe('connected');
    expect(sent).toEqual([{ type: 'refresh' }]);
    deliver({ type: 'bye' });
    expect(link.state.connection).toBe('lost');
  });

  test('commands are only sent while connected', () => {
    const { link, deliver, sent } = setup();
    link.send({ type: 'sst' });
    expect(sent).toEqual([{ type: 'refresh' }]);
    deliver({ type: 'pong' });
    link.send({ type: 'sst' });
    expect(sent.at(-1)).toEqual({ type: 'sst' });
  });

  test('a patch before any table is held back; malformed messages are ignored', () => {
    const { link, deliver } = setup();
    deliver({ type: 'program', data: { ip: 4 } });
    expect(link.state.program).toBeNull();
    deliver({ type: 'program', data: 'nonsense' });
    deliver(null);
    expect(link.state.program).toBeNull();
  });
});
