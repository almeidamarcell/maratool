// Runs one calculator engine in the page: keeps its virtual clock in step
// with real time, persists memory, and notifies subscribers when the display
// changes. The clock is driven by timers set for the engine's next due event
// (not by animation frames, which some environments never fire), and catches
// up on every key press so keys land at their real time.
import init, { Calculator } from './wasm/rpn_wasm';
import type { Model } from './keymap';

/** What the LCD shows, as the engine reports it. */
export interface DisplayState {
  /** The text on the display (points and commas belong to the character before them). */
  text: string;
  /** Lit segments per cell, bits a b c d e f g p t = 1 2 4 8 16 32 64 128 256. */
  cells: number[];
  /** Annunciator id (as in the layout files) to its text, empty when off. */
  annunciators: Record<string, string>;
  /** The overflow blink is on. */
  blink: boolean;
}

/** Stack, financial registers and modes, as the engine reports them. */
export interface PanelState {
  /** Real parts of the stack; null when not a finite number. */
  x: number | null;
  y: number | null;
  z: number | null;
  t: number | null;
  /** n, i, PV, PMT, FV (12C only). */
  financial: (number | null)[] | null;
  begin: boolean;
  /** Dates in D.MY order (12C); M.DY otherwise. */
  dayFirst: boolean;
  digits: number;
  notation: 'fix' | 'sci' | 'eng';
  /** Angle mode (15C only). */
  angle: 'deg' | 'rad' | 'grad' | null;
  user: boolean;
  complex: boolean;
  programMode: 'run' | 'program' | 'running' | 'step' | 'step-pending';
  /** The program line pointer. */
  line: number;
  /** A number is being typed into X. */
  entering: boolean;
}

/** Program memory as the editor lists it (line 0 is the top, no step). */
export interface ProgramView {
  opcodes: string[];
  /** `???` for a step that is not in the opcode table. */
  mnemonics: string[];
  ip: number;
  /** 15C: lines in use plus one; 12C: always 1. */
  size: number;
  /** 0 run, 1 program mode, 2 running, 3 running a step, 4 step pending. */
  mode: number;
}

/** The storable steps of a model. */
export interface OpcodeTable {
  /** [opcode, mnemonic] in listing order. */
  entries: [string, string][];
  /** [upper-case lookup key, opcode, mnemonic]. */
  byMnemonic: [string, string, string][];
  ramSize: number;
  opcodeSize: number;
  addrSize: number;
  instrTokens: number;
}

/** Registers and modes, unformatted, as the editor shows them. */
export interface RegisterView {
  x: number;
  y: number;
  z: number;
  w: number;
  lastX: number;
  memory: number[];
  /** 12C cash-flow counts (empty on the 15C). */
  nj: number[];
  /** 12C n, i, PV, PMT, FV (empty on the 15C). */
  fin: number[];
  index: number;
  flags: boolean[];
  /** B begin, D D.MY, C compound, A algebraic, r RAD, g GRAD. */
  ann: string;
}

/** A command from the editor window. */
export type EditorCommand =
  | { type: 'runstop' }
  | { type: 'sst' }
  | { type: 'poke'; addr: number; opcode: string }
  | { type: 'set_ip'; addr: number }
  | { type: 'ins'; addr: number }
  | { type: 'del'; addr: number };

export interface EngineState {
  display: DisplayState;
  panel: PanelState;
}

const STORAGE_KEY: Record<Model, string> = { '12c': 'hp12c', '15c': 'hp15c' };
const BUDGET = 1000;

// Site storage can be blocked (privacy settings) or full; the calculator
// then works without remembering its memory.
function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, text: string): boolean {
  try {
    window.localStorage.setItem(key, text);
    return true;
  } catch {
    return false;
  }
}

let wasmReady: Promise<unknown> | null = null;

export class Engine {
  readonly model: Model;
  private calc: Calculator;
  private listeners = new Set<(s: EngineState) => void>();
  private pumpListeners = new Set<() => void>();
  private table: OpcodeTable | null = null;
  private last = '';
  private timer = 0;
  private lastTime = 0;
  private virtualNow = 0;
  private stopped = false;
  state: EngineState;

  private constructor(model: Model, calc: Calculator) {
    this.model = model;
    this.calc = calc;
    this.state = { display: calc.display() as DisplayState, panel: calc.panel() as PanelState };
  }

  static async create(model: Model): Promise<Engine> {
    wasmReady ??= init();
    await wasmReady;
    const engine = new Engine(model, new Calculator(model));
    engine.restore();
    engine.start();
    return engine;
  }

  subscribe(fn: (s: EngineState) => void): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  press(code: number): void {
    this.catchUp();
    this.calc.press(code);
    this.pump(0);
  }

  /**
   * Called after every step of the engine's clock (keys, timers, edits),
   * whether or not the display changed; for observers of the whole machine.
   */
  onPump(fn: () => void): () => void {
    this.pumpListeners.add(fn);
    return () => this.pumpListeners.delete(fn);
  }

  /** Runs a program editor command; false when the calculator refused it. */
  editor(cmd: EditorCommand): boolean {
    this.catchUp();
    const ok = this.calc.editor(cmd);
    this.pump(0);
    return ok;
  }

  programView(): ProgramView {
    return this.calc.programListing() as ProgramView;
  }

  registerView(): RegisterView {
    return this.calc.registerView() as RegisterView;
  }

  opcodeTable(): OpcodeTable {
    this.table ??= this.calc.stepTable() as OpcodeTable;
    return this.table;
  }

  /** The memory file text. */
  saveMemory(): string {
    return this.calc.saveMemory();
  }

  /**
   * Loads a memory file and redraws; throws with a readable message (and
   * leaves the calculator unchanged) when the file can't be loaded.
   */
  loadMemory(text: string): { saved: boolean } {
    this.catchUp();
    this.calc.loadMemory(text);
    this.calc.redraw();
    this.pump(0);
    return { saved: this.save() };
  }

  /** Keeps memory in the browser; false when the browser refuses. */
  save(): boolean {
    const text = this.calc.saveMemory();
    return text ? writeStored(STORAGE_KEY[this.model], text) : true;
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.save();
    window.removeEventListener('pagehide', this.onHide);
    document.removeEventListener('visibilitychange', this.onVisibility);
  }

  private restore(): void {
    const saved = readStored(STORAGE_KEY[this.model]);
    if (!saved) return;
    try {
      this.calc.loadMemory(saved);
      this.calc.redraw();
      this.pump(0);
    } catch {
      // A corrupt or foreign entry is ignored; the calculator starts cleared.
    }
  }

  private onHide = () => this.save();
  private onVisibility = () => {
    if (document.visibilityState === 'hidden') this.save();
  };

  private start(): void {
    window.addEventListener('pagehide', this.onHide);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.lastTime = performance.now();
    this.pump(0);
  }

  /** Advances virtual time to match the real time elapsed since last time. */
  private catchUp(): void {
    const now = performance.now();
    const elapsed = Math.max(0, now - this.lastTime);
    this.lastTime = now;
    this.pump(elapsed);
  }

  /** Runs due events, redraws, and sets a timer for the next due event. */
  private pump(ms: number): void {
    const result = this.calc.advance(ms, BUDGET) as { kind: string; at?: number };
    this.virtualNow += ms;
    this.refresh();
    for (const fn of this.pumpListeners) fn();
    clearTimeout(this.timer);
    if (this.stopped) return;
    if (result.kind === 'yielded') this.timer = window.setTimeout(() => this.catchUp(), 0);
    else if (result.kind === 'next' && result.at !== undefined) {
      this.timer = window.setTimeout(() => this.catchUp(), Math.max(0, result.at - this.virtualNow));
    }
  }

  private refresh(): void {
    const state: EngineState = { display: this.calc.display() as DisplayState, panel: this.calc.panel() as PanelState };
    const key = JSON.stringify(state);
    if (key === this.last) return;
    this.last = key;
    this.state = state;
    for (const fn of this.listeners) fn(state);
  }
}
