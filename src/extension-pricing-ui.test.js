/**
 * @vitest-environment jsdom
 *
 * What the pricing card actually says once the two endpoints answer.
 *
 * Every state worth testing here is one nobody sees in a browser until it is
 * already live: the counter endpoint being down, the launch copies running
 * out, a band-3 visitor. Each of them is a sentence about money, and a wrong
 * one is either a lie or a refund.
 */

import { describe, test, expect, beforeEach } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import {
  renderPrice,
  renderRegional,
  renderCounter,
  renderLaunchLine,
} from './tools/extension-pricing.js'
import { resolvePrice } from './lib/extension-core.js'
import { pricing } from './data/extension.ts'

const ROOT = resolve(import.meta.dirname, '..')

// The ids the card and the hero expose, mirrored from the two templates. The
// test below keeps this fixture honest against the real markup.
const FIXTURE = `
  <p class="ext-launch-line" id="ext-launch-line">
    Checkout opens at launch<span id="ext-launch-count"></span>
  </p>
  <div id="ext-regional" hidden><span id="ext-regional-detail">generic</span></div>
  <b id="ext-price-amount">$19</b>
  <s id="ext-price-was">$49</s>
  <div id="ext-scarcity" data-empty>
    <span id="ext-scarcity-label"></span>
    <span id="ext-scarcity-left"></span>
    <div id="ext-scarcity-track" hidden><i id="ext-scarcity-fill"></i></div>
    <p id="ext-scarcity-claimed"></p>
  </div>
  <a id="ext-buy" data-ext-buy href="#">Get it for $19 ›</a>
  <span data-ext-price>$19</span>
`

const $ = id => document.getElementById(id)

function render(country, count, links = {}) {
  const price = resolvePrice(pricing, country, count)
  renderPrice(price, links)
  renderRegional(price, country)
  renderCounter(price)
  renderLaunchLine(price)
  return price
}

beforeEach(() => {
  document.body.innerHTML = FIXTURE
})

describe('the fixture matches the shipping markup', () => {
  // A fixture that drifts turns every test below green against a card that no
  // longer has these ids.
  test('every id this test drives exists in the component or the home', () => {
    const markup =
      readFileSync(resolve(ROOT, 'src/components/ExtensionPricing.astro'), 'utf-8') +
      readFileSync(resolve(ROOT, 'src/pages/index.astro'), 'utf-8')
    const ids = [...FIXTURE.matchAll(/id="([^"]+)"/g)].map(m => m[1])
    const missing = ids.filter(id => !markup.includes(`id="${id}"`))
    expect(missing, `ids in the fixture with no home in the markup: ${missing.join(', ')}`).toEqual([])
  })
})

describe('when the counter endpoint says nothing', () => {
  test('no counter is rendered and none is invented', () => {
    render('US', null)
    expect($('ext-scarcity').hasAttribute('data-empty')).toBe(true)
    expect($('ext-scarcity-claimed').textContent).toBe('')
    expect($('ext-scarcity-left').textContent).toBe('')
    expect($('ext-scarcity-track').hidden).toBe(true)
  })

  test('the hero keeps the launch price without a number beside it', () => {
    render('US', null)
    expect($('ext-launch-line').hidden).toBe(false)
    expect($('ext-launch-count').textContent).toBe('')
    expect($('ext-price-amount').textContent).toBe('$19')
  })
})

describe('while launch copies remain', () => {
  test('the counter reports the real remainder', () => {
    render('US', { claimed: 217, cap: 300 })
    expect($('ext-scarcity-left').textContent).toBe('83 left')
    expect($('ext-scarcity-claimed').textContent).toBe('217 of 300 claimed')
    expect($('ext-scarcity-fill').style.width).toBe('72%')
    expect($('ext-scarcity').hasAttribute('data-empty')).toBe(false)
  })

  test('the hero repeats the remainder', () => {
    render('US', { claimed: 217, cap: 300 })
    expect($('ext-launch-count').textContent).toContain('83 of 300 launch copies left')
  })
})

describe('when the launch copies are gone', () => {
  test('the price becomes the list price and the strike-through goes', () => {
    render('US', { claimed: 300, cap: 300 })
    expect($('ext-price-amount').textContent).toBe('$49')
    expect($('ext-price-was').hidden).toBe(true)
  })

  test('the launch UI disappears instead of becoming a sold-out badge', () => {
    // "80 of 300 left" is urgency about an offer you can still take. "Sold
    // out" is urgency about one you cannot, which is the manufactured kind.
    render('US', { claimed: 300, cap: 300 })
    expect($('ext-scarcity').hasAttribute('data-empty')).toBe(true)
    expect($('ext-scarcity-label').textContent).toBe('')
    expect($('ext-scarcity-track').hidden).toBe(true)
  })

  test('the hero stops advertising a price nobody can get', () => {
    render('US', { claimed: 300, cap: 300 })
    expect($('ext-launch-line').hidden).toBe(true)
  })
})

describe('the regional sentence says what actually applied', () => {
  test('band 1 gets the generic line, not a discount claim', () => {
    render('US', { claimed: 0, cap: 300 })
    expect($('ext-regional-detail').textContent).not.toMatch(/regional price for/)
  })

  test('band 2 during launch is told the launch price won', () => {
    // The regional price is above the launch price here. A banner offering
    // "your regional discount" would be promising money that is not moving.
    render('BR', { claimed: 0, cap: 300 })
    const text = $('ext-regional-detail').textContent
    expect(text).toContain('Brazil')
    expect(text).toContain('The launch price is lower')
    expect($('ext-price-amount').textContent).toBe('$19')
  })

  test('band 3 is told the regional price is the one it pays', () => {
    render('IN', { claimed: 0, cap: 300 })
    expect($('ext-regional-detail').textContent).toContain('and it is the one you pay')
    expect($('ext-price-amount').textContent).toBe('$15')
  })

  test('the lower regional price never shows launch scarcity', () => {
    render('US', { claimed: 217 })
    render('IN', { claimed: 217 })
    expect($('ext-launch-line').hidden).toBe(true)
    expect($('ext-launch-count').textContent).toBe('')
    expect($('ext-scarcity-track').hidden).toBe(true)
    render('BR', null)
    expect($('ext-launch-line').hidden).toBe(false)
  })

  test('band 2 after launch falls back to the regional price', () => {
    render('BR', { claimed: 300, cap: 300 })
    expect($('ext-price-amount').textContent).toBe('$25')
    expect($('ext-regional-detail').textContent).toContain('and it is the one you pay')
  })

  // The row ships hidden (v2 design). At band 1 there is no country-specific
  // number, and the generic sentence it used to show said nothing — so it has
  // to stay hidden there and appear only where the price really differs.
  test('band 1 leaves the row hidden', () => {
    render('US', { claimed: 0, cap: 300 })
    expect($('ext-regional').hidden).toBe(true)
  })

  test('an unknown country leaves the row hidden', () => {
    render(null, { claimed: 0, cap: 300 })
    expect($('ext-regional').hidden).toBe(true)
  })

  test('bands 2 and 3 reveal the row', () => {
    render('BR', { claimed: 0, cap: 300 })
    expect($('ext-regional').hidden).toBe(false)
    document.body.innerHTML = FIXTURE
    render('IN', { claimed: 0, cap: 300 })
    expect($('ext-regional').hidden).toBe(false)
  })

  test('a band 1 render after a band 2 one hides the row again', () => {
    render('BR', { claimed: 0, cap: 300 })
    expect($('ext-regional').hidden).toBe(false)
    render('US', { claimed: 0, cap: 300 })
    expect($('ext-regional').hidden).toBe(true)
  })
})

describe('the buy button never points at the wrong amount', () => {
  test('a price with a Payment Link gets the link and the amount', () => {
    render('US', { claimed: 0, cap: 300 }, { 19: 'https://buy.stripe.com/launch' })
    expect($('ext-buy').getAttribute('href')).toBe('https://buy.stripe.com/launch')
    expect($('ext-buy').textContent).toContain('$19')
  })

  test('a price with no Payment Link does not keep the previous link', () => {
    // Band 3 resolves to a different amount. Reusing the launch link would
    // charge the buyer something other than the number on the screen.
    render('US', { claimed: 0, cap: 300 }, { 19: 'https://buy.stripe.com/launch' })
    render('IN', { claimed: 0, cap: 300 }, { 19: 'https://buy.stripe.com/launch' })
    expect($('ext-buy').textContent).toBe('Checkout opens at launch')
    expect($('ext-buy').hasAttribute('href')).toBe(false)
    expect($('ext-buy').getAttribute('aria-disabled')).toBe('true')
  })

  test('a regional checkout can activate even if the initial launch checkout is missing', () => {
    $('ext-buy').outerHTML = '<p id="ext-buy" data-ext-buy>Checkout opens at launch</p>'
    render('IN', { claimed: 0, cap: 300 }, { 15: 'https://buy.stripe.com/regional' })
    expect($('ext-buy').tagName).toBe('A')
    expect($('ext-buy').getAttribute('href')).toBe('https://buy.stripe.com/regional')
  })

  test('an updated exhausted counter clears the previously displayed scarcity', () => {
    render('US', { claimed: 217 })
    render('US', { claimed: 300 })
    expect($('ext-scarcity').hasAttribute('data-empty')).toBe(true)
    expect($('ext-scarcity-left').textContent).toBe('')
    expect($('ext-scarcity-track').hidden).toBe(true)
  })

  test('every [data-ext-price] on the page follows the resolved amount', () => {
    // The topbar button is one of these. A topbar saying $19 next to a card
    // saying $15 is the same defect as a wrong link.
    render('IN', { claimed: 0, cap: 300 })
    for (const el of document.querySelectorAll('[data-ext-price]')) {
      expect(el.textContent).toBe('$15')
    }
  })
})
