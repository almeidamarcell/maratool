// The program editor window: the program listing, the controls and
// registers, and the memory registers, kept in step with the calculator tab
// that opened it.
import { useEffect, useMemo, useState } from 'react';
import type { Model } from '../keymap';
import { controls as controlsFor, tableIndex } from './editing';
import { HintTable, KeypadHints } from './HintPanels';
import { Memory } from './Memory';
import { MODEL_TITLE } from './model';
import { ProgramTable, type Focused } from './ProgramTable';
import { Registers } from './Registers';
import { useLink } from './useLink';

export const HELP_URL = `${import.meta.env.BASE_URL}editor-help/`;

export function EditorApp({ model, id }: { model: Model; id: string | null }) {
  const [link, state] = useLink(model, id);
  const [showHints, setShowHints] = useState(true);
  const [focused, setFocused] = useState<Focused | null>(null);
  const [picked, setPicked] = useState<(Focused & { n: number }) | null>(null);
  useEffect(() => {
    document.title = `${MODEL_TITLE[model]} Program Editor`;
  }, [model]);
  const table = state.program?.table ?? null;
  const index = useMemo(() => (table ? tableIndex(table) : null), [table]);

  if (!id) {
    return <p className="editor-orphan">Open the program editor from the calculator page, with its Program editor button.</p>;
  }
  const controls = controlsFor(state.program?.mode ?? 0, state.connection === 'connected' && state.program !== null);
  const hinting = showHints && focused !== null && controls.edit && table !== null;
  const pick = (opcode: string, mnemonic: string) => {
    if (!focused) return;
    link?.send({ type: 'poke', addr: focused.addr, opcode });
    const text = focused.column === 'opcode' ? opcode : mnemonic;
    setPicked({ ...focused, text, n: (picked?.n ?? 0) + 1 });
    setFocused({ ...focused, text });
  };
  return (
    <>
      <div className="editormain">
        <div className="editorprogram" id="editorprogram">
          <ProgramTable
            model={model}
            program={state.program}
            index={index}
            editable={controls.edit}
            onPoke={(addr, opcode) => link?.send({ type: 'poke', addr, opcode })}
            onSetIp={(addr) => link?.send({ type: 'set_ip', addr })}
            onInsert={(addr) => link?.send({ type: 'ins', addr })}
            onDelete={(addr) => link?.send({ type: 'del', addr })}
            onFocusChange={setFocused}
            picked={picked}
          />
        </div>
        <div className="dbgregs">
          <Registers
            model={model}
            program={state.program}
            registers={state.registers}
            controls={controls}
            showHints={showHints}
            hidden={hinting}
            onRun={() => link?.send({ type: 'runstop' })}
            onStep={() => link?.send({ type: 'sst' })}
            onHelp={() => window.open(HELP_URL, 'hpcalc-editor-help')}
            onShowHints={setShowHints}
          />
          {hinting && table && focused && <HintTable table={table} focused={focused} onPick={pick} />}
        </div>
        <div className="dbgmem">
          <Memory model={model} registers={state.registers} hidden={hinting} />
          {hinting && table && <KeypadHints model={model} table={table} />}
        </div>
      </div>
      <LinkStatus connection={state.connection} />
    </>
  );
}

function LinkStatus({ connection }: { connection: string }) {
  if (connection === 'connected') return null;
  return (
    <div role="status" className={`link-status ${connection}`} data-connection={connection}>
      {connection === 'connecting'
        ? 'Connecting to the calculator…'
        : "Lost the connection to the calculator. If you reload its tab, or restore it after closing it, this window reconnects; otherwise open a new editor with the calculator's Program editor button."}
    </div>
  );
}
