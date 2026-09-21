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

// Every tier whose min-width the viewport clears. `min-width` queries are
// cumulative, so this is a set, not a single answer: at 890px a Tailwind
// layout has both `sm` (640) and `md` (768) live at once. An earlier version
// of this file reported only the widest one and described the rest as
// skipped, which told people their `sm:` rules would not apply on this
// device. They do apply. Verified in a browser: at 890x626 a declaration
// made only inside `@media (min-width: 640px)` is still in the computed
// style.
export function activeTiers(width, steps) {
  return steps.filter(([, min]) => width >= min).map(([label, min]) => ({ label, min }))
}

// The widest tier the viewport clears, which is the one whose layout rules
// win where tiers disagree. Below the first tier a framework is on its
// unprefixed base styles, which is not the same as "no styles" — so report it
// as base rather than as nothing.
export function activeTier(width, steps) {
  const active = activeTiers(width, steps)
  return active.length ? active[active.length - 1] : null
}

export function nextTier(width, steps) {
  for (const [label, min] of steps) {
    if (width < min) return { label, min }
  }
  return null
}

function labels(tiers) {
  return tiers.map(t => t.label)
}

export function ladderReport(width) {
  return LADDERS.map(l => ({
    id: l.id,
    name: l.name,
    active: activeTiers(width, l.steps),
    top: activeTier(width, l.steps),
    next: nextTier(width, l.steps),
  }))
}

// What the hinge does to each framework's tier set. Opening the device is a
// 466 -> 890 jump in the default orientation, so `sm` and `md` switch on
// together rather than one at a time the way a resizing window would do it.
//
// `neverTop` is the claim that does survive: the device has exactly these two
// widths, so no state of it ever renders with `sm` as the widest active tier.
// That is a much narrower statement than "sm never renders", and it is the
// one that is true.
export function foldReport(rotated) {
  const f = viewport(DUO.states.folded, rotated).w
  const u = viewport(DUO.states.unfolded, rotated).w
  return LADDERS.map(l => {
    const foldedActive = activeTiers(f, l.steps)
    const unfoldedActive = activeTiers(u, l.steps)
    const foldedSet = new Set(labels(foldedActive))
    const unfoldedSet = new Set(labels(unfoldedActive))
    const foldedTop = activeTier(f, l.steps)
    const unfoldedTop = activeTier(u, l.steps)
    const tops = new Set([foldedTop && foldedTop.label, unfoldedTop && unfoldedTop.label])
    return {
      id: l.id,
      name: l.name,
      foldedActive,
      unfoldedActive,
      foldedTop,
      unfoldedTop,
      activated: labels(unfoldedActive).filter(x => !foldedSet.has(x)),
      deactivated: labels(foldedActive).filter(x => !unfoldedSet.has(x)),
      neverTop: [...new Set([...foldedSet, ...unfoldedSet])].filter(x => !tops.has(x)),
    }
  })
}

// Signed width change from folded to unfolded, in CSS px. Positive in the
// default orientation (+424) and negative when rotated (-52), which is why
// the explanation under the table has to be derived rather than written out.
export function foldDelta(rotated) {
  return viewport(DUO.states.unfolded, rotated).w - viewport(DUO.states.folded, rotated).w
}

// A copy-paste starting point. Targets the two panels by their exact logical
// widths, then adds the segment query for the browsers that expose the hinge.
export function foldCss() {
  const f = DUO.states.folded
  const u = DUO.states.unfolded
  return [
    '/* iPhone Duo \u2014 cover panel, device folded (' + f.css.w + '\u00d7' + f.css.h + ' CSS px @' + f.dpr + 'x) */',
    '@media (max-width: ' + f.css.w + 'px) and (orientation: portrait) {',
    '  /* single column, thumb-reachable actions */',
    '}',
    '',
    '/* iPhone Duo \u2014 inner panel, device unfolded (' + u.css.w + '\u00d7' + u.css.h + ' CSS px @' + u.dpr + 'x) */',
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

// Where the hinge falls across the inner panel, as a percentage from the
// leading edge. The band runs down the middle of the panel in its native
// landscape orientation; rotating the panel makes it horizontal.
export function creaseAxis(rotated) {
  return rotated ? 'horizontal' : 'vertical'
}
