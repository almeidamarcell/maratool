import { describe, test, expect } from 'vitest'
import {
  DUO, getState, viewport, physical, aspectLabel, ppi,
  activeTier, nextTier, tiersCrossed, ladderReport, foldReport, foldCss, LADDERS,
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
    expect(activeTier(466, tw)).toBeNull()
    expect(activeTier(466, bs)).toBeNull()
  })

  test('the unfolded panel lands on md in both frameworks', () => {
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

  test('unfolding crosses sm and md in one movement', () => {
    expect(tiersCrossed(466, 890, tw)).toEqual(['sm', 'md'])
  })

  test('the crossing is direction-agnostic', () => {
    expect(tiersCrossed(890, 466, tw)).toEqual(['sm', 'md'])
  })

  test('foldReport flags the tier the device never renders at', () => {
    const tailwind = foldReport().find(r => r.id === 'tailwind')
    expect(tailwind.folded).toBeNull()
    expect(tailwind.unfolded.label).toBe('md')
    // md is where it lands, so sm is the one that gets skipped entirely.
    expect(tailwind.skipped).toEqual(['sm'])
  })

  test('ladderReport covers every framework in the table', () => {
    expect(ladderReport(890).map(r => r.id)).toEqual(['tailwind', 'bootstrap'])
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
