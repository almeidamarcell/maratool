// One calculator per page: the engine plus everything the panels show,
// as an external store React components subscribe to.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Engine, type DisplayState, type EngineState, type PanelState } from './engine';
import type { Model } from './keymap';
import { browserShareHost, loadMemoryFile, saveMemory, shareMemory, type Message } from './memory';
import { clearTape, initialTape, tapeStep, type Tape } from './tape';
import { WINDOW_FEATURES, editorUrl, windowName } from './editor/channel';
import { EditorHost, InstanceId, editorAvailable } from './editorHost';

/** A short message for the user (copied, loaded, or what went wrong). */
export interface Notice {
  id: number;
  text: string;
  tone: 'info' | 'error';
}

export interface StoreState {
  engine: Engine | null;
  display: DisplayState | null;
  panel: PanelState | null;
  tape: string[];
  /** Stable ids of the tape lines (see Tape.ids). */
  tapeIds: number[];
  notice: Notice | null;
}

const NOTICE_MS = 4000;

export class CalculatorStore {
  readonly model: Model;
  private state: StoreState = { engine: null, display: null, panel: null, tape: [], tapeIds: [], notice: null };
  private tape: Tape;
  private noticeTimer = 0;
  private noticeId = 0;
  private listeners = new Set<() => void>();
  private generation = 0;
  private unsubscribe = () => {};
  private instance: InstanceId | null = null;
  private host: EditorHost | null = null;
  private stopInstance = () => {};

  constructor(model: Model) {
    this.model = model;
    this.tape = initialTape(model);
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getState = (): StoreState => this.state;

  /** Creates the engine (restoring saved memory) and follows its state. */
  start(): void {
    const generation = ++this.generation;
    if (editorAvailable()) {
      this.instance = new InstanceId();
      this.instance.start();
    }
    void Engine.create(this.model).then((engine) => {
      if (generation !== this.generation) return engine.stop();
      this.unsubscribe = engine.subscribe((s) => this.onEngine(engine, s));
      this.startHost(engine);
    });
  }

  /** Serves the program editor window on this tab's channel. */
  private startHost(engine: Engine): void {
    const instance = this.instance;
    if (!instance) return;
    const serve = (id: string) => {
      this.host?.stop();
      this.host = new EditorHost(engine, id);
      this.host.start();
    };
    serve(instance.id);
    const offChange = instance.onChange(serve);
    const onHide = () => this.host?.bye();
    window.addEventListener('pagehide', onHide);
    this.stopInstance = () => {
      offChange();
      window.removeEventListener('pagehide', onHide);
    };
  }

  /** Whether this browser can run the program editor window. */
  get editorAvailable(): boolean {
    return editorAvailable();
  }

  /** Opens (or brings back) this tab's program editor window. */
  openEditor(): void {
    if (!this.instance) return;
    const { id } = this.instance;
    window.open(editorUrl(this.model, id), windowName(this.model, id), WINDOW_FEATURES);
  }

  /** Saves memory and stops the engine. */
  stop(): void {
    this.generation++;
    this.unsubscribe();
    this.unsubscribe = () => {};
    this.stopInstance();
    this.stopInstance = () => {};
    this.host?.stop();
    this.host = null;
    this.instance?.stop();
    this.instance = null;
    this.state.engine?.stop();
    this.set({ engine: null });
  }

  press(code: number): void {
    this.state.engine?.press(code);
  }

  clearTape(): void {
    this.tape = clearTape(this.tape);
    this.set({ tape: this.tape.lines, tapeIds: this.tape.ids });
  }

  /** Copies the tape to the clipboard and says how it went. */
  async copyTape(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.state.tape.join('\n'));
      this.notify('History copied to clipboard');
    } catch {
      this.notify('Could not copy to the clipboard. Your browser blocked it.', 'error');
    }
  }

  async shareMemory(): Promise<void> {
    const engine = this.ready();
    if (engine) this.show(await shareMemory(this.model, engine.saveMemory(), browserShareHost()));
  }

  saveMemory(): void {
    const engine = this.ready();
    if (engine) this.show(saveMemory(this.model, engine.saveMemory()));
  }

  async loadMemory(file: File): Promise<void> {
    const engine = this.ready();
    if (engine) this.show(await loadMemoryFile(file, (text) => engine.loadMemory(text)));
  }

  private ready(): Engine | null {
    if (!this.state.engine) this.notify('Calculator core not initialized.', 'error');
    return this.state.engine;
  }

  private show(message: Message | null): void {
    if (message) this.notify(message.text, message.tone);
  }

  notify(text: string, tone: Notice['tone'] = 'info'): void {
    window.clearTimeout(this.noticeTimer);
    this.set({ notice: { id: ++this.noticeId, text, tone } });
    this.noticeTimer = window.setTimeout(() => this.set({ notice: null }), NOTICE_MS);
  }

  dismissNotice(): void {
    window.clearTimeout(this.noticeTimer);
    this.set({ notice: null });
  }

  protected onEngine(engine: Engine, s: EngineState): void {
    this.tape = tapeStep(this.model, this.tape, s.panel);
    this.set({ engine, display: s.display, panel: s.panel, tape: this.tape.lines, tapeIds: this.tape.ids });
  }

  protected set(patch: Partial<StoreState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }
}

/** The page's calculator store, started on mount and stopped on unmount. */
export function useCalculator(model: Model): [CalculatorStore, StoreState] {
  const [store] = useState(() => new CalculatorStore(model));
  useEffect(() => {
    store.start();
    return () => store.stop();
  }, [store]);
  return [store, useSyncExternalStore(store.subscribe, store.getState)];
}
