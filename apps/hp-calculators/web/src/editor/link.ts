// The editor window's end of the channel: asks for everything on start,
// keeps the listing and registers up to date, pings the calculator and says
// when the connection is lost (and recovers when it answers again).
import type { EditorCommand, RegisterView } from '../engine';
import type { Model } from '../keymap';
import { LOST_MS, type Channel, type ChannelFactory, PING_MS, applyProgram, channelName, connectionState, parseToEditor, type Connection, type EditorProgram, type ToCalc } from './channel';

export interface LinkState {
  connection: Connection;
  program: EditorProgram | null;
  registers: RegisterView | null;
}

export class EditorLink {
  state: LinkState = { connection: 'connecting', program: null, registers: null };
  private channel: Channel | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastAnswer: number | null = null;
  private since = 0;
  private listeners = new Set<(s: LinkState) => void>();
  readonly model: Model;
  readonly id: string;
  private readonly open: ChannelFactory;
  private readonly now: () => number;

  constructor(model: Model, id: string, open: ChannelFactory, now: () => number = () => performance.now()) {
    this.model = model;
    this.id = id;
    this.open = open;
    this.now = now;
  }

  start(): void {
    this.channel = this.open(channelName(this.model, this.id));
    this.channel.onmessage = (ev) => this.receive(ev.data);
    this.since = this.now();
    this.post({ type: 'refresh' });
    this.timer = setInterval(() => this.tick(), PING_MS);
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.channel?.close();
    this.channel = null;
  }

  subscribe(fn: (s: LinkState) => void): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  /** Sends a command; nothing happens while the calculator isn't there. */
  send(cmd: EditorCommand): void {
    if (this.state.connection === 'connected') this.post(cmd);
  }

  private post(msg: ToCalc): void {
    this.channel?.postMessage(msg);
  }

  private set(patch: Partial<LinkState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn(this.state);
  }

  /** Pings, and re-evaluates the connection. */
  tick(): void {
    this.post({ type: 'ping' });
    this.update();
  }

  private update(): void {
    const connection = connectionState(this.lastAnswer, this.since, this.now());
    if (connection !== this.state.connection) this.set({ connection });
  }

  private receive(data: unknown): void {
    const msg = parseToEditor(data);
    if (!msg) return;
    if (msg.type === 'bye') {
      this.lastAnswer = null;
      this.since = this.now() - LOST_MS - 1;
      this.update();
      return;
    }
    const wasConnected = this.state.connection === 'connected';
    this.lastAnswer = this.now();
    this.update();
    // Back after a loss (the calculator tab reloaded): ask for everything.
    if (!wasConnected && msg.type === 'pong') this.post({ type: 'refresh' });
    if (msg.type === 'program') {
      const program = applyProgram(this.state.program, msg.data);
      // A patch before the first full listing can't be placed; wait for it.
      this.set({ program: program.table ? program : null });
    } else if (msg.type === 'state') this.set({ registers: msg.data });
  }
}
