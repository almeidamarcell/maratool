import { useState } from 'react';
import { Calculator } from './Calculator';
import type { Model } from './keymap';
import { MemoryButtons } from './MemoryButtons';
import { ModePills } from './ModePills';
import { NoticeBar } from './NoticeBar';
import { PaperTape } from './PaperTape';
import { ShortcutsMap } from './ShortcutsMap';
import { StackPanel } from './StackPanel';
import { useCalculator } from './store';

function MenuIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}

export function CalculatorPage({ model }: { model: Model }) {
  const [store, state] = useCalculator(model);
  const [showPanels, setShowPanels] = useState(false);

  const calculator = (
    <Calculator model={model} display={state.display} ready={!!state.engine} onPress={(code) => store.press(code)} />
  );
  const pills = <ModePills model={model} panel={state.panel} />;
  const stack = (
    <div data-testid="stack-panel" className="contents">
      <StackPanel model={model} panel={state.panel} />
    </div>
  );

  const tape = <PaperTape lines={state.tape} ids={state.tapeIds} onCopy={() => void store.copyTape()} onClear={() => store.clearTape()} />;
  const buttons = (
    <MemoryButtons
      model={model}
      onShare={() => void store.shareMemory()}
      onSave={() => store.saveMemory()}
      onLoad={(file) => void store.loadMemory(file)}
      onEditor={store.editorAvailable ? () => store.openEditor() : undefined}
    />
  );
  const notices = <NoticeBar notice={state.notice} onDismiss={() => store.dismissNotice()} />;

  if (model === '12c') {
    const panels = showPanels ? 'block' : 'hidden';
    return (
      <main className="px-1 sm:px-0">
        <h1 className="sr-only">HP 12C Financial Calculator</h1>
        <div className="block overflow-hidden text-mt-text">
          <div className="mx-auto w-full sm:px-2 pt-1 pb-4">
            {pills}
            <div className="mx-auto grid w-full max-w-[600px] grid-cols-1 md:grid-cols-2 items-start gap-4">
              <div id="stack-panels" className={`${panels} md:block w-full order-2`}>
                {stack}
              </div>
              <div className="order-1 md:col-span-2 flex w-full flex-col items-center gap-4">
                {calculator}
                <button
                  type="button"
                  aria-expanded={showPanels}
                  aria-controls="stack-panels tape-panels"
                  onClick={() => setShowPanels(!showPanels)}
                  className="md:hidden px-4 py-2 border border-mt-border bg-white hover:bg-mt-hover rounded-full text-sm font-medium text-mt-text2 hover:text-mt-text transition-colors flex items-center gap-2"
                >
                  <MenuIcon />
                  {showPanels ? 'Hide workstation panels' : 'Show workstation panels'}
                </button>
              </div>
              <div id="tape-panels" className={`${panels} md:block w-full order-3`}>
                {tape}
              </div>
            </div>
            {buttons}
            <ShortcutsMap model={model} />
          </div>
        </div>
        {notices}
      </main>
    );
  }
  return (
    <main className="flex flex-col items-center px-1 pt-1 pb-4 text-mt-text">
      <div className="text-center mb-4 sm:mb-6">
        <h1 className="sr-only">HP 15C Scientific Calculator</h1>
        <p className="sr-only">Advanced Scientific Functions - Matrix Operations - Complex Numbers</p>
        {pills}
      </div>
      <div className="grid w-full max-w-[600px] grid-cols-1 md:grid-cols-2 items-start gap-4">
        <div className="md:col-span-2 flex justify-center">{calculator}</div>
        <div className="hidden md:block w-full">{stack}</div>
        <div className="w-full">{tape}</div>
      </div>
      {buttons}
      <ShortcutsMap model={model} />
      {notices}
    </main>
  );
}
