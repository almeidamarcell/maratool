/**
 * @vitest-environment jsdom
 *
 * What the pricing card says once license.maratool.com/v1/offer answers, and
 * what it keeps saying when it does not.
 *
 * Every state worth testing here is one nobody sees in a browser until it is
 * already live: the service answering 500 while its Stripe secrets are set,
 * the founders seats running out, a visitor in a PPP tier paying in reais.
 */

import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { renderOffer, init } from './tools/extension-pricing.js'
import { parseOffer } from './lib/extension-offer.js'
import { fallbackPrice, licensing } from './data/extension.ts'

const ROOT = resolve(import.meta.dirname, '..')
const DATA = { offerUrl: licensing.offerUrl, foundersCap: fallbackPrice.foundersCap }

// The ids the card and the hero expose, mirrored from the two templates. The
// first test keeps this fixture honest against the real markup.
const FIXTURE = `
  <p class="ext-launch-line" id="ext-launch-line">
    Founders price for the first 300 licences<span id="ext-launch-count"></span>
  </p>
  <div id="ext-regional" hidden><span id="ext-regional-detail">generic</span></div>
  <b id="ext-price-amount">US$29</b>
  <s id="ext-price-was">US$49</s>
  <p id="ext-price-note">fallback note</p>
  <div id="ext-scarcity" data-empty>
    <span id="ext-scarcity-label"></span>
    <span id="ext-scarcity-left"></span>
    <div id="ext-scarcity-track" hidden><i id="ext-scarcity-fill"></i></div>
  </div>
  <a id="ext-buy" data-ext-buy href="${licensing.buyUrl}">Buy the lifetime licence ›</a>
  <span data-ext-price>US$29</span>
  <script type="application/json" id="ext-pricing-data">${JSON.stringify(DATA)}</script>
`

const $ = id => document.getElementById(id)

const body = (over = {}) => ({
  offer: 'founders',
  tier: 'base',
  currency: 'usd',
  amount: 2900,
  regularAmount: 4900,
  foundersRemaining: 212,
  buyUrl: licensing.buyUrl,
  ...over,
})

const render = over => renderOffer(parseOffer(body(over)), DATA)

beforeEach(() => {
  document.body.innerHTML = FIXTURE
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the fixture matches the shipping markup', () => {
  test('every id this test drives exists in the component or the home', () => {
    const markup =
      readFileSync(resolve(ROOT, 'src/components/ExtensionPricing.astro'), 'utf-8') +
      readFileSync(resolve(ROOT, 'src/pages/index.astro'), 'utf-8')
    const ids = [...FIXTURE.matchAll(/id="([^"]+)"/g)].map(m => m[1])
    const missing = ids.filter(id => !markup.includes(`id="${id}"`))
    expect(missing, `ids in the fixture with no home in the markup: ${missing.join(', ')}`).toEqual([])
  })
})

describe('when the licensing service cannot be read', () => {
  // The card must stay exactly as it was rendered: static fallback price, no
  // seat count, a working buy link.
  const untouched = () => {
    expect($('ext-price-amount').textContent).toBe('US$29')
    expect($('ext-price-was').textContent).toBe('US$49')
    expect($('ext-price-note').textContent).toBe('fallback note')
    expect($('ext-scarcity').hasAttribute('data-empty')).toBe(true)
    expect($('ext-scarcity-track').hidden).toBe(true)
    expect($('ext-launch-count').textContent).toBe('')
    expect($('ext-buy').getAttribute('href')).toBe(licensing.buyUrl)
    expect($('ext-buy').textContent).toBe('Buy the lifetime licence ›')
  }

  test('a 500 leaves the static fallback', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('error code: 1101', { status: 500 })))
    await init()
    untouched()
  })

  test('a network failure leaves the static fallback', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    await init()
    untouched()
  })

  test('a 200 that is not the contract leaves the static fallback', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ amount: null, offer: 'founders' })))
    await init()
    untouched()
  })

  test('it asks the licensing service, from the browser, without cookies', async () => {
    const fetchMock = vi.fn(async () => Response.json(body()))
    vi.stubGlobal('fetch', fetchMock)
    await init()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init_] = fetchMock.mock.calls[0]
    expect(url).toBe('https://license.maratool.com/v1/offer')
    expect(init_.credentials).toBe('omit')
    expect($('ext-price-amount').textContent).toBe('US$29')
    expect($('ext-scarcity-label').textContent).toBe('212 of 300 founders licences left')
  })
})

describe('while founders seats remain', () => {
  test('the card reports the real remainder', () => {
    render()
    expect($('ext-scarcity-label').textContent).toBe('212 of 300 founders licences left')
    expect($('ext-scarcity-left').textContent).toBe('then US$49')
    expect($('ext-scarcity-fill').style.width).toBe('29%')
    expect($('ext-scarcity').hasAttribute('data-empty')).toBe(false)
  })

  test('the hero repeats the remainder', () => {
    render()
    expect($('ext-launch-line').hidden).toBe(false)
    expect($('ext-launch-count').textContent).toBe(' · 212 left')
  })

  test('the buy button names the amount and still goes to /buy', () => {
    render()
    expect($('ext-buy').textContent).toBe('Get it for US$29 ›')
    expect($('ext-buy').getAttribute('href')).toBe(licensing.buyUrl)
  })

  test('a founders offer with no count shows no count', () => {
    render({ foundersRemaining: null })
    expect($('ext-scarcity').hasAttribute('data-empty')).toBe(true)
    expect($('ext-launch-count').textContent).toBe('')
  })
})

describe('when the founders seats are gone', () => {
  test('the price is the regular price and the strike-through goes', () => {
    render({ offer: 'regular', amount: 4900, foundersRemaining: 0 })
    expect($('ext-price-amount').textContent).toBe('US$49')
    expect($('ext-price-was').hidden).toBe(true)
    expect($('ext-price-note').textContent).toBe('')
  })

  test('the founders UI disappears instead of becoming a sold-out badge', () => {
    render({ offer: 'regular', amount: 4900, foundersRemaining: 0 })
    expect($('ext-scarcity').hasAttribute('data-empty')).toBe(true)
    expect($('ext-scarcity-label').textContent).toBe('')
    expect($('ext-launch-line').hidden).toBe(true)
  })

  test('a later regular render clears a previously shown count', () => {
    render()
    render({ offer: 'regular', amount: 4900, foundersRemaining: 0 })
    expect($('ext-scarcity').hasAttribute('data-empty')).toBe(true)
    expect($('ext-scarcity-track').hidden).toBe(true)
  })
})

describe('the regional line says what actually applies', () => {
  test('the base tier leaves the row hidden', () => {
    render()
    expect($('ext-regional').hidden).toBe(true)
  })

  test('a mid tier reveals it', () => {
    render({ tier: 'mid', amount: 1900, regularAmount: 3500 })
    expect($('ext-regional').hidden).toBe(false)
    expect($('ext-regional-detail').textContent).toMatch(/regional price for where you are/)
  })

  test('Brazil is told it pays in reais, and every price is in reais', () => {
    render({ tier: 'ppp', currency: 'brl', amount: 4900, regularAmount: 7900 })
    expect($('ext-regional-detail').textContent).toMatch(/Brazilian reais/)
    expect($('ext-price-amount').textContent).toBe('R$49')
    expect($('ext-price-was').textContent).toBe('R$79')
    for (const el of document.querySelectorAll('[data-ext-price]')) expect(el.textContent).toBe('R$49')
  })

  test('a base render after a regional one hides the row again', () => {
    render({ tier: 'ppp', amount: 1200, regularAmount: 1900 })
    render()
    expect($('ext-regional').hidden).toBe(true)
  })
})
