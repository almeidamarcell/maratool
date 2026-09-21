import { describe, test, expect } from 'vitest'
import {
  DUO, getState, viewport, physical, aspectLabel, ppi,
  activeTier, activeTiers, nextTier, ladderReport, foldReport, foldDelta,
  foldCss, creaseAxis, LADDERS,
} from './iphone-duo-core.js'

describe('panel geometry', () => {
  test('physical pixels are the logical viewport times the scale factor', () => {
    expect(physical(DUO.states.folded, false)).toEqual({ w: 1398, h: 2034 })
    expect(physical(DUO.states.unfolded, false)).toEqual({ w: 2670, h: 1878 })
  })

  test('rotating swaps the axes without changing the panel', () => {
    expect(viewport(DUO.states.unfolded, true)).toEqual({ w: 626, h: 890 })
    expect(physical(DUO.states.unfolded, true)).toEqual({ w: 1878, h: 2670 })
  })

  test('aspect label keeps the orientation readable', () => {
    // Quoting the inner panel as "1 : 0.70" is technically true and useless.
    expect(aspectLabel(890, 626)).toBe('1.42 : 1')
    expect(aspectLabel(466, 678)).toBe('1 : 1.45')
    expect(aspectLabel(0, 10)).toBe('—')
  })

  test('PPI is derived from the physical grid, not hardcoded', () => {
    expect(ppi(DUO.states.folded)).toBe(457)
    expect(ppi(DUO.states.unfolded)).toBe(430)
  })

  test('an unknown state id falls back instead of throwing', () => {
    expect(getState('nonsense').id).toBe('folded')
  })
})

describe('breakpoint ladders', () => {
  const tw = LADDERS[0].steps
  const bs = LADDERS[1].steps

  test('the folded panel sits below every named tier', () => {
    expect(activeTiers(466, tw)).toEqual([])
    expect(activeTier(466, tw)).toBeNull()
    expect(activeTier(466, bs)).toBeNull()
  })

  // The regression this file exists for. min-width queries are cumulative, so
  // the unfolded panel has sm AND md live at once. Reporting only the widest
  // and calling the rest skipped told people their sm: rules would not apply.
  // Confirmed in a browser: at 890x626 a declaration made only inside
  // @media (min-width: 640px) is still in the computed style.
  test('the unfolded panel has every lower tier active, not just the widest', () => {
    expect(activeTiers(890, tw).map(t => t.label)).toEqual(['sm', 'md'])
    expect(activeTiers(890, bs).map(t => t.label)).toEqual(['sm', 'md'])
  })

  test('the widest active tier is the one that wins', () => {
    expect(activeTier(890, tw).label).toBe('md')
    expect(activeTier(890, bs).label).toBe('md')
  })

  test('a tier is active at exactly its min-width', () => {
    expect(activeTier(640, tw).label).toBe('sm')
    expect(activeTier(639, tw)).toBeNull()
  })

  test('next tier names what the layout would hit next', () => {
    expect(nextTier(890, tw)).toEqual({ label: 'lg', min: 1024 })
    expect(nextTier(2000, tw)).toBeNull()
  })

  test('the hinge switches sm and md on together', () => {
    const tailwind = foldReport(false).find(r => r.id === 'tailwind')
    expect(tailwind.activated).toEqual(['sm', 'md'])
    expect(tailwind.deactivated).toEqual([])
  })

  test('no fold state renders with sm as the widest active tier', () => {
    for (const r of foldReport(false)) {
      expect(r.neverTop).toEqual(['sm'])
      expect(r.unfoldedTop.label).toBe('md')
      expect(r.foldedTop).toBeNull()
    }
  })

  test('nothing is reported as never rendering', () => {
    // Guards the wording as well as the maths: every tier the hinge switches
    // on is one the device really does render.
    for (const r of foldReport(false)) {
      for (const label of r.activated) {
        expect(r.unfoldedActive.map(t => t.label)).toContain(label)
      }
    }
  })

  test('rotating narrows the viewport, so the hinge switches sm off', () => {
    // Rotated the panels are 678 and 626 wide, so opening the device loses
    // 52px instead of gaining 424.
    const tailwind = foldReport(true).find(r => r.id === 'tailwind')
    expect(tailwind.activated).toEqual([])
    expect(tailwind.deactivated).toEqual(['sm'])
  })

  test('fold delta is signed and orientation-aware', () => {
    expect(foldDelta(false)).toBe(424)
    expect(foldDelta(true)).toBe(-52)
  })

  test('ladderReport covers every framework in the table', () => {
    expect(ladderReport(890).map(r => r.id)).toEqual(['tailwind', 'bootstrap'])
    expect(ladderReport(890)[0].active.map(t => t.label)).toEqual(['sm', 'md'])
    expect(ladderReport(890)[0].top.label).toBe('md')
  })
})

describe('crease', () => {
  test('the hinge band follows the panel through a rotation', () => {
    expect(creaseAxis(false)).toBe('vertical')
    expect(creaseAxis(true)).toBe('horizontal')
  })
})

describe('generated CSS', () => {
  const css = foldCss()

  test('quotes both panels at their real logical widths', () => {
    expect(css).toContain('max-width: 466px')
    expect(css).toContain('max-width: 890px')
  })

  test('the two width queries do not overlap', () => {
    expect(css).toContain('min-width: 467px')
  })

  test('includes the segment query and says Safari lacks it', () => {
    expect(css).toContain('horizontal-viewport-segments: 2')
    expect(css).toMatch(/Safari does not/)
  })

  test('braces balance, so it pastes into a stylesheet as-is', () => {
    expect((css.match(/\{/g) || []).length).toBe((css.match(/\}/g) || []).length)
  })
})
