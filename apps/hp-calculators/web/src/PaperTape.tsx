import { useLayoutEffect, useRef } from 'react';

interface Props {
  lines: string[];
  /** Stable ids per line; rows keep their identity as old lines scroll out. */
  ids?: number[];
  onCopy: () => void;
  onClear: () => void;
}

/** A rolling log of results, newest at the bottom and kept in view. */
export function PaperTape({ lines, ids, onCopy, onClear }: Props) {
  const list = useRef<HTMLDivElement>(null);
  // The tape follows the newest line unless the user scrolled up to read.
  const following = useRef(true);
  const toBottom = () => {
    const el = list.current;
    if (el && following.current) el.scrollTo({ top: el.scrollHeight, behavior: 'instant' });
  };
  // Only scrolling the person does (wheel, touch, scrollbar, keys) changes
  // whether the tape follows; the tape's own jumps never do.
  const userScrolledAt = useRef(0);
  const markUser = () => {
    userScrolledAt.current = performance.now();
  };
  const onScroll = () => {
    const el = list.current;
    if (!el || performance.now() - userScrolledAt.current > 1000) return;
    following.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 2;
  };
  // Jump (not smooth-scroll) to the newest line after each update, and again
  // whenever the list or its content changes size: quick results otherwise
  // interrupt each other, and a growing panel can leave the last line hidden.
  useLayoutEffect(toBottom, [lines]);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const ro = new ResizeObserver(toBottom);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => ro.disconnect();
  }, [lines]);
  return (
    <div className="w-full bg-white border border-mt-border rounded-[10px] p-4 flex flex-col h-[380px] animate-fade-in">
      <div className="flex justify-between items-center mb-3 border-b border-mt-border pb-2">
        <p className="text-xs font-semibold text-mt-text3 uppercase tracking-wider">Paper Tape</p>
        <div className="flex gap-2">
          <button type="button" onClick={onCopy} className="text-xs font-medium text-mt-accent hover:text-mt-accent-hover transition-colors" title="Copy All">
            COPY
          </button>
          <button type="button" onClick={onClear} className="text-xs font-medium text-mt-text2 hover:text-mt-text transition-colors" title="Clear History">
            CLR
          </button>
        </div>
      </div>
      <div
        ref={list}
        onScroll={onScroll}
        onWheel={markUser}
        onTouchMove={markUser}
        onPointerDown={markUser}
        onKeyDown={markUser}
        role="log"
        aria-label="Paper tape"
        className="flex-1 overflow-y-auto font-mono text-sm space-y-1 pr-1 custom-scrollbar"
        style={{ scrollBehavior: 'smooth' }}
      >
        {lines.length === 0 ? (
          <div className="text-mt-text3 text-center italic mt-10 text-xs">No operations yet</div>
        ) : (
          lines.map((line, i) => (
            <div key={ids?.[i] ?? i} className="text-mt-text border-b border-mt-border/60 pb-1 last:border-0 break-all whitespace-pre-wrap">
              {line}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
