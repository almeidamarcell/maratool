// The pure half of the price on the extension card: validating what
// license.maratool.com/v1/offer returned, formatting it in its own currency,
// and deciding what the card says. A wrong answer here is a sentence about
// money that is either a lie or a refund.

import { describe, test, expect } from 'vitest'
import { parseOffer, formatMoney, describeOffer } from './lib/extension-offer.js'
import { fallbackPrice, formatPrice } from './data/extension.ts'

const founders = (over = {}) => ({
  offer: 'founders',
  tier: 'base',
  currency: 'usd',
  amount: 2900,
  regularAmount: 4900,
  foundersRemaining: 212,
  buyUrl: 'https://license.maratool.com/buy',
  ...over,
})

describe('parseOffer', () => {
  test('accepts the documented contract', () => {
    expect(parseOffer(founders())).toEqual({
      offer: 'founders',
      tier: 'base',
      currency: 'usd',
      amount: 2900,
      regularAmount: 4900,
      foundersRemaining: 212,
    })
  })

  test('anything that is not the contract means "use the fallback"', () => {
    for (const body of [
      null,
      'Internal Server Error',
      {},
      { error: 'stripe not configured' },
      founders({ offer: 'launch' }),
      founders({ tier: 'band2' }),
      founders({ currency: 'eur' }),
      founders({ amount: null }),
      founders({ amount: 0 }),
      founders({ amount: 29.5 }),
      founders({ amount: '2900' }),
    ]) {
      expect(parseOffer(body), JSON.stringify(body)).toBeNull()
    }
  })

  test('a missing regular price or seat count is dropped, not guessed', () => {
    const parsed = parseOffer(founders({ regularAmount: null, foundersRemaining: -1 }))
    expect(parsed.regularAmount).toBeNull()
    expect(parsed.foundersRemaining).toBeNull()
  })
})

describe('formatMoney', () => {
  test('USD is written US$ and whole amounts drop the cents', () => {
    expect(formatMoney(2900, 'usd')).toBe('US$29')
    expect(formatMoney(4900, 'USD')).toBe('US$49')
  })

  test('a fractional amount keeps two decimals', () => {
    expect(formatMoney(1450, 'usd')).toBe('US$14.50')
  })

  test('Brazil is formatted in reais', () => {
    expect(formatMoney(7900, 'brl')).toBe('R$79')
  })

  test('formatPrice in the data file is the same formatter', () => {
    expect(formatPrice(fallbackPrice.founders)).toBe(formatMoney(fallbackPrice.founders, 'usd'))
  })
})

describe('describeOffer', () => {
  const cap = fallbackPrice.foundersCap

  test('founders: price, struck regular price and the real seat count', () => {
    const view = describeOffer(parseOffer(founders()), cap)
    expect(view.price).toBe('US$29')
    expect(view.was).toBe('US$49')
    expect(view.buyLabel).toBe('Get it for US$29')
    expect(view.seatsLeft).toBe(`212 of ${cap} founders licences left`)
    expect(view.claimedShare).toBe(29)
    expect(view.regional).toBe(false)
  })

  test('regular: no strike-through and no seat count', () => {
    const view = describeOffer(parseOffer(founders({ offer: 'regular', amount: 4900, foundersRemaining: 0 })), cap)
    expect(view.price).toBe('US$49')
    expect(view.was).toBeNull()
    expect(view.seatsLeft).toBeNull()
  })

  test('founders without a count shows no count rather than a guess', () => {
    const view = describeOffer(parseOffer(founders({ foundersRemaining: null })), cap)
    expect(view.seatsLeft).toBeNull()
    expect(view.claimedShare).toBeNull()
  })

  test('a regional tier is flagged and priced in its own currency', () => {
    const view = describeOffer(
      parseOffer(founders({ tier: 'ppp', currency: 'brl', amount: 4900, regularAmount: 7900 })),
      cap,
    )
    expect(view.regional).toBe(true)
    expect(view.price).toBe('R$49')
    expect(view.was).toBe('R$79')
  })
})
