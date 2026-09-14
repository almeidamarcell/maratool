// Device geometry and breakpoint maths for the iPhone Duo simulator.
//
// Kept apart from the DOM layer so the numbers are unit-testable. Everything
// here is derived from two measured pairs — the cover panel's logical viewport
// (466 x 678 at 3x) and the inner panel's (890 x 626 at 3x). Physical pixels,
// aspect ratios and PPI are computed from those rather than pasted in, so a
// spec correction only has to land in one place.

export const DUO = {
  model: 'iPhone Duo',
  states: {
    folded: {
      id: 'folded',
      label: 'Folded',
      panel: 'Cover display',
      diagonal: 5.4,
      css: { w: 466, h: 678 },
      dpr: 3,
      // Frame drawing hints, in CSS px of the simulated viewport.
      radius: 42,
      bezel: 11,
      hinge: false,
    },
    unfolded: {
      id: 'unfolded',
      label: 'Unfolded',
      panel: 'Inner display',
      diagonal: 7.6,
      css: { w: 890, h: 626 },
      dpr: 3,
      radius: 28,
      bezel: 13,
      hinge: true,
    },
  },
}

export const STATE_IDS = ['folded', 'unfolded']

export function getState(id) {
  return DUO.states[id] || DUO.states.folded
}

// The viewport the page inside the frame actually reports. Rotating swaps the
// axes; it does not change the panel.
export function viewport(state, rotated) {
  return rotated
    ? { w: state.css.h, h: state.css.w }
    : { w: state.css.w, h: state.css.h }
}

export function physical(state, rotated) {
  const v = viewport(state, rotated)
  return { w: v.w * state.dpr, h: v.h * state.dpr }
}

// "1.42 : 1" for landscape panels, "1 : 1.45" for portrait ones. Reading a
// foldable spec sheet as a single number hides which way round the panel is.
export function aspectLabel(w, h) {
  if (!w || !h) return '—'
  return w >= h
    ? (w / h).toFixed(2) + ' : 1'
    : '1 : ' + (h / w).toFixed(2)
}

export function ppi(state) {
  const p = physical(state, false)
  return Math.round(Math.sqrt(p.w * p.w + p.h * p.h) / state.diagonal)
}

// Breakpoint ladders of the two frameworks most sites are built on. Values are
// the min-width each tier switches on at.
export const LADDERS = [
  {
    id: 'tailwind',
    name: 'Tailwind CSS',
    steps: [['sm', 640], ['md', 768], ['lg', 1024], ['xl', 1280], ['2xl', 1536]],
  },
  {
    id: 'bootstrap',
    name: 'Bootstrap 5',
    steps: [['sm', 576], ['md', 768], ['lg', 992], ['xl', 1200], ['xxl', 1400]],
  },
]

// The widest tier whose min-width the viewport clears. Below the first tier a
// framework is on its unprefixed base styles, which is not the same as "no
// styles" — so report it as base rather than as nothing.
export function activeTier(width, steps) {
  let active = null
  for (const [label, min] of steps) {
    if (width >= min) active = { label, min }
  }
  return active
}

export function nextTier(width, steps) {
  for (const [label, min] of steps) {
    if (width < min) return { label, min }
  }
  return null
}

// Which tiers a fold transition crosses. This is the part that bites: the Duo
// goes from 466 to 890 CSS px in one hinge movement, so a Tailwind layout
// leaves base styles and lands on `md` without ever rendering at `sm`.
export function tiersCrossed(fromWidth, toWidth, steps) {
  const lo = Math.min(fromWidth, toWidth)
  const hi = Math.max(fromWidth, toWidth)
  return steps.filter(([, min]) => min > lo && min <= hi).map(([label]) => label)
}

export function ladderReport(width) {
  return LADDERS.map(l => ({
    id: l.id,
    name: l.name,
    active: activeTier(width, l.steps),
    next: nextTier(width, l.steps),
  }))
}

export function foldReport() {
  const f = viewport(DUO.states.folded, false).w
  const u = viewport(DUO.states.unfolded, false).w
  return LADDERS.map(l => ({
    id: l.id,
    name: l.name,
    folded: activeTier(f, l.steps),
    unfolded: activeTier(u, l.steps),
    skipped: tiersCrossed(f, u, l.steps).slice(0, -1),
  }))
}

// A copy-paste starting point. Targets the two panels by their exact logical
// widths, then adds the segment query for the browsers that expose the hinge.
export function foldCss() {
  const f = DUO.states.folded
  const u = DUO.states.unfolded
  return [
    '/* iPhone Duo — cover panel, device folded (' + f.css.w + '×' + f.css.h + ' CSS px @' + f.dpr + 'x) */',
    '@media (max-width: ' + f.css.w + 'px) and (orientation: portrait) {',
    '  /* single column, thumb-reachable actions */',
    '}',
    '',
    '/* iPhone Duo — inner panel, device unfolded (' + u.css.w + '×' + u.css.h + ' CSS px @' + u.dpr + 'x) */',
    '@media (min-width: ' + (f.css.w + 1) + 'px) and (max-width: ' + u.css.w + 'px) and (orientation: landscape) {',
    '  /* short and wide: watch vertical space, not horizontal */',
    '}',
    '',
    '/* Hinge-aware layout. Chromium ships this; Safari does not yet, so treat',
    '   it as an enhancement on top of the width queries above. */',
    '@media (horizontal-viewport-segments: 2) {',
    '  /* keep interactive elements out of the crease */',
    '}',
  ].join('\n')
}

// Where the hinge falls across the inner panel, as a percentage from the left.
export function creasePosition() {
  return 50
}
