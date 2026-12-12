import { useLayoutEffect, useRef, useState } from 'react';
import type { DisplayState } from './engine';
import { FaceArt } from './art';
import { paint } from './paint';
import { FACE_HEIGHT, FACE_WIDTH, hitTest, keyCell } from './hitTest';
import { COLS, ROWS, codeAt, keysOf } from './keyNames';
import { keyFor, type Model } from './keymap';
import { fontFamily, LAYOUTS } from './layout';
import { Lcd } from './Lcd';

const HIGHLIGHT_MS = 350;

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
};

interface Props {
  model: Model;
  display: DisplayState | null;
  ready: boolean;
  onPress: (code: number) => void;
}

/**
 * The faceplate with its LCD. Pointer presses are hit-tested on the
 * faceplate; every key is also a transparent button (one Tab stop for the
 * whole keypad, arrows move between keys, Enter or Space presses the key),
 * and the physical keyboard works while the calculator has focus.
 */
export function Calculator({ model, display, ready, onPress }: Props) {
  const outer = useRef<HTMLDivElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<number, HTMLButtonElement>());
  const [scale, setScale] = useState(1);
  const [pressed, setPressed] = useState<number | null>(null);
  // The keypad's Tab stop, as a grid cell (ENTER covers two).
  const [cell, setCell] = useState<[number, number]>([0, 0]);
  const highlightTimer = useRef(0);
  const keys = keysOf(model);
  const layout = LAYOUTS[model];

  // Measure before the first paint so the faceplate never renders wider than
  // its column, then follow resizes.
  useLayoutEffect(() => {
    const el = outer.current;
    if (!el) return;
    setScale(Math.min(1, el.clientWidth / FACE_WIDTH));
    const ro = new ResizeObserver(([entry]) => setScale(Math.min(1, entry.contentRect.width / FACE_WIDTH)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const press = (code: number) => {
    if (!ready) return;
    onPress(code);
    window.clearTimeout(highlightTimer.current);
    setPressed(code);
    highlightTimer.current = window.setTimeout(() => setPressed(null), HIGHLIGHT_MS);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const rect = face.current?.getBoundingClientRect();
    if (!rect) return;
    if (e.pointerType === 'touch') e.preventDefault();
    // A click anywhere on the calculator gives it the keyboard (a tap
    // doesn't, so no on-screen keyboard pops up).
    else if (!group.current?.contains(document.activeElement)) group.current?.focus({ preventScroll: true });
    const hit = hitTest(e.clientX - rect.left, e.clientY - rect.top, rect.width, model);
    if (hit) press(hit.code);
  };

  const moveFocus = (row: number, col: number) => {
    const next: [number, number] = [Math.min(ROWS - 1, Math.max(0, row)), Math.min(COLS - 1, Math.max(0, col))];
    setCell(next);
    buttons.current.get(codeAt(...next))?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const onKey = e.target instanceof HTMLButtonElement;
    if (onKey && (e.key === 'Enter' || e.key === ' ')) return; // the button's own activation
    if (onKey && e.key in ARROWS) {
      e.preventDefault();
      const [dr, dc] = ARROWS[e.key];
      moveFocus(cell[0] + dr, cell[1] + dc);
      return;
    }
    if (onKey && (e.key === 'Home' || e.key === 'End')) {
      e.preventDefault();
      moveFocus(cell[0], e.key === 'Home' ? 0 : COLS - 1);
      return;
    }
    const code = keyFor(model, e.key);
    if (code === null) return;
    e.preventDefault();
    press(code);
  };

  const tabStop = codeAt(...cell);
  const annunciators = display?.annunciators ?? {};
  return (
    <div ref={outer} className="w-full max-w-[600px]">
      <div
        ref={group}
        role="group"
        tabIndex={0}
        onKeyDown={onKeyDown}
        data-ready={ready ? 'true' : 'false'}
        aria-label={`HP-${model.toUpperCase()} calculator. Click to use the keyboard.`}
        className="relative overflow-hidden rounded-lg shadow-2xl focus:outline-2 focus:outline-solid focus:outline-offset-2 focus:outline-mt-accent"
        style={{ width: FACE_WIDTH * scale, height: FACE_HEIGHT * scale }}
      >
        <div
          ref={face}
          onPointerDown={onPointerDown}
          onMouseDown={(e) => e.preventDefault()}
          className="absolute left-0 top-0 origin-top-left touch-none select-none"
          style={{ width: FACE_WIDTH, height: FACE_HEIGHT, transform: `scale(${scale})` }}
        >
          <FaceArt layout={layout} pressed={pressed} />
          {display && <Lcd model={model} cells={display.cells} text={display.text} />}
          <svg viewBox={`0 0 ${FACE_WIDTH} ${FACE_HEIGHT}`} className="absolute inset-0 z-[1] h-full w-full">
            {layout.annunciators.map((a) => {
              const role = layout.fonts.roles[a.role];
              return (
                <text
                  key={a.id}
                  data-testid={`ann-${a.id}`}
                  x={a.x}
                  y={a.y}
                  fill={paint(layout, '', role.color)}
                  fontFamily={fontFamily(layout, role)}
                  fontSize={role.size}
                  fontWeight={role.weight}
                >
                  {annunciators[a.id] ?? ''}
                </text>
              );
            })}
          </svg>
          {keys.map((k) => {
            const r = keyCell(k.code, model)!;
            return (
              <button
                key={k.code}
                ref={(el) => {
                  if (el) buttons.current.set(k.code, el);
                  else buttons.current.delete(k.code);
                }}
                type="button"
                aria-label={k.name}
                tabIndex={k.code === tabStop ? 0 : -1}
                onFocus={() => {
                  if (codeAt(...cell) !== k.code) setCell([k.row, k.col]);
                }}
                onClick={(e) => {
                  // Pointer presses are handled on pointerdown; this is
                  // Enter, Space or an assistive technology.
                  if (e.detail === 0) press(k.code);
                }}
                className="absolute z-[3] rounded-[5px] bg-transparent focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-mt-accent"
                style={{ left: r.left, top: r.top, width: r.width, height: r.height }}
              />
            );
          })}
        </div>
      </div>
      <div className="sr-only" aria-live="polite">
        {display?.text.trim()}
      </div>
    </div>
  );
}
