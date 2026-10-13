// The calculator side of the program editor: answers the editor window's
// messages on this tab's channel, runs its commands, and sends the listing
// and registers whenever they change.
import {
  EDITOR_IDLE_MS,
  browserChannel,
  channelName,
  diffProgram,
  isInstanceId,
  newInstanceId,
  parseToCalc,
  sameRegisters,
  type Channel,
  type ChannelFactory,
  type ToEditor,
} from './editor/channel';

export { editorAvailable, type Channel } from './editor/channel';
import type { EditorCommand, OpcodeTable, ProgramView, RegisterView } from './engine';
import type { Model } from './keymap';

/** What the host needs from the engine. */
export interface EditorEngine {
  readonly model: Model;
  editor(cmd: EditorCommand): boolean;
  programView(): ProgramView;
  registerView(): RegisterView;
  opcodeTable(): OpcodeTable;
  onPump(fn: () => void): () => void;
}


export class EditorHost {
  private channel: Channel | null = null;
  private program: ProgramView | null = null;
  private registers: RegisterView | null = null;
  private lastHeard = -Infinity;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe = () => {};
  private readonly engine: EditorEngine;
  readonly id: string;
  private readonly open: ChannelFactory;
  private readonly now: () => number;

  constructor(engine: EditorEngine, id: string, open: ChannelFactory = browserChannel, now: () => number = () => performance.now()) {
    this.engine = engine;
    this.id = id;
    this.open = open;
    this.now = now;
  }

  start(): void {
    this.channel = this.open(channelName(this.engine.model, this.id));
    this.channel.onmessage = (ev) => this.receive(ev.data);
    this.unsubscribe = this.engine.onPump(() => this.changed());
  }

  /** Tells the editor the calculator is going away (the page may come back). */
  bye(): void {
    this.send({ type: 'bye' });
  }

  /** Says bye and stops listening. */
  stop(): void {
    this.unsubscribe();
    if (this.flushTimer !== null) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.bye();
    this.channel?.close();
    this.channel = null;
  }

  private send(msg: ToEditor): void {
    this.channel?.postMessage(msg);
  }

  private receive(data: unknown): void {
    const msg = parseToCalc(data);
    if (!msg) return;
    this.lastHeard = this.now();
    switch (msg.type) {
      case 'ping':
        this.send({ type: 'pong' });
        return;
      case 'refresh':
        this.program = null;
        this.registers = null;
        this.flush();
        return;
      default:
        this.engine.editor(msg);
        this.flush();
    }
  }

  private editorAround(): boolean {
    return this.now() - this.lastHeard <= EDITOR_IDLE_MS;
  }

  /** The machine moved: send what changed, once per macrotask. */
  private changed(): void {
    if (!this.channel || this.flushTimer !== null || !this.editorAround()) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flush();
    }, 0);
  }

  /** Sends the listing and registers where they differ from what was sent. */
  flush(): void {
    if (!this.channel) return;
    const view = this.engine.programView();
    const patch = diffProgram(this.program, view, this.engine.opcodeTable());
    this.program = view;
    if (patch) this.send({ type: 'program', data: patch });
    const regs = this.engine.registerView();
    if (!sameRegisters(this.registers, regs)) this.send({ type: 'state', data: regs });
    this.registers = regs;
  }
}

// ---- this tab's instance id ---------------------------------------------

const ID_KEY = 'hpcalc-editor-instance';

function readId(): string | null {
  try {
    const id = sessionStorage.getItem(ID_KEY);
    return isInstanceId(id) ? id : null;
  } catch {
    return null;
  }
}

function writeId(id: string): void {
  try {
    sessionStorage.setItem(ID_KEY, id);
  } catch {
    // Without session storage a reload simply gets a new id.
  }
}

/**
 * This tab's instance id: kept across reloads (so an open editor reconnects)
 * but never shared with another tab. A duplicated tab inherits the session
 * storage, so a tab claims its id on start-up; when another live tab already
 * holds it, the newcomer takes a fresh one.
 */
export class InstanceId {
  id: string;
  private claim: Channel | null = null;
  private readonly nonce = newInstanceId();
  private listeners = new Set<(id: string) => void>();
  private readonly open: ChannelFactory;

  constructor(open: ChannelFactory = browserChannel) {
    this.open = open;
    this.id = readId() ?? newInstanceId();
    writeId(this.id);
  }

  start(): void {
    this.listen();
  }

  stop(): void {
    this.claim?.close();
    this.claim = null;
  }

  onChange(fn: (id: string) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private listen(): void {
    this.claim?.close();
    const channel = this.open(`hpcalc-instance-${this.id}`);
    this.claim = channel;
    channel.onmessage = (ev) => {
      const msg = ev.data as { type?: unknown; nonce?: unknown } | null;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'claim' && msg.nonce !== this.nonce) channel.postMessage({ type: 'taken', nonce: msg.nonce });
      else if (msg.type === 'taken' && msg.nonce === this.nonce) this.renew();
    };
    channel.postMessage({ type: 'claim', nonce: this.nonce });
  }

  private renew(): void {
    this.id = newInstanceId();
    writeId(this.id);
    this.listen();
    for (const fn of this.listeners) fn(this.id);
  }
}
