// The pure half of the extension storefront: which band a country is in,
// what a buyer in that band actually pays right now, and whether a Stripe
// webhook delivery has already been counted.
//
// These three decide what a page prints and how many copies the counter
// claims are gone. All three are trivially testable and none of them are
// testable through the worker, so they live outside it.

import { describe, test, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import {
  bandForCountry,
  resolvePrice,
  sessionKey,
  shouldCountSession,
  SESSION_TTL_SECONDS,
} from './lib/extension-core.js'
import { pricing } from './data/extension.ts'

const ROOT = resolve(import.meta.dirname, '..')
const { bands, list, launch } = pricing

describe('bandForCountry', () => {
  test('puts a listed country in its band', () => {
    expect(bandForCountry('US', bands)).toBe(1)
    expect(bandForCountry('BR', bands)).toBe(2)
    expect(bandForCountry('IN', bands)).toBe(3)
  })

  test('an unlisted country is band 1', () => {
    // Stated in the spec and in the pricing copy: the full price is the
    // default, so a country nobody has classified is never accidentally
    // handed a discount.
    expect(bandForCountry('IS', bands)).toBe(1)
    expect(bandForCountry('XX', bands)).toBe(1)
  })

  test('country codes are matched case-insensitively', () => {
    // request.cf.country is upper case, but a query string or a test fixture
    // is whatever someone typed. A lower-case "br" silently falling through
    // to band 1 is a Brazilian buyer quoted the full price.
    expect(bandForCountry('br', bands)).toBe(2)
    expect(bandForCountry('in', bands)).toBe(3)
  })

  test('a missing country is band 1, not a crash', () => {
    // request.cf is absent in local dev and on some Cloudflare plans.
    expect(bandForCountry(undefined, bands)).toBe(1)
    expect(bandForCountry(null, bands)).toBe(1)
    expect(bandForCountry('', bands)).toBe(1)
  })

  test('no country appears in two bands', () => {
    const seen = new Set()
    const dupes = []
    for (const band of Object.values(bands)) {
      for (const country of band.countries) {
        if (seen.has(country)) dupes.push(country)
        seen.add(country)
      }
    }
    expect(dupes, `countries listed in more than one band: ${dupes.join(', ')}`).toEqual([])
  })
})

describe('resolvePrice during the launch', () => {
  const duringLaunch = { claimed: 0 }

  test('band 1 pays the launch price', () => {
    const r = resolvePrice(pricing, 'US', duringLaunch)
    expect(r.amount).toBe(launch.price)
    expect(r.kind).toBe('launch')
    expect(r.band).toBe(1)
  })

  test('band 2 pays the launch price, because it beats the regional one', () => {
    // 50% off 49 is above the launch price, so the launch discount wins and
    // the page has to say so. Labelling this as a regional discount would be
    // promising a discount that is not being applied.
    const r = resolvePrice(pricing, 'BR', duringLaunch)
    expect(r.amount).toBe(launch.price)
    expect(r.kind).toBe('launch')
    expect(r.regional).toBe(Math.round(list * (1 - bands[2].off)))
  })

  test('band 3 pays the regional price, because it beats the launch one', () => {
    const expected = Math.round(list * (1 - bands[3].off))
    const r = resolvePrice(pricing, 'IN', duringLaunch)
    expect(r.amount).toBe(expected)
    expect(r.kind).toBe('regional')
    expect(expected).toBeLessThan(launch.price)
  })

  test('the two discounts never stack', () => {
    // Regional off the already-discounted launch price would sell band 3 at
    // 30% of 19. Both are computed off the list price and the buyer pays the
    // lower of the two, never the product of both.
    for (const country of ['US', 'BR', 'IN']) {
      const r = resolvePrice(pricing, country, duringLaunch)
      const stacked = Math.round(launch.price * (1 - bands[r.band].off))
      expect(r.amount).toBeGreaterThanOrEqual(Math.min(launch.price, r.regional))
      if (bands[r.band].off > 0) expect(r.amount).toBeGreaterThan(stacked)
    }
  })

  test('it reports how many launch copies are left', () => {
    expect(resolvePrice(pricing, 'US', { claimed: 0 }).launchRemaining).toBe(launch.cap)
    expect(resolvePrice(pricing, 'US', { claimed: 220 }).launchRemaining).toBe(launch.cap - 220)
  })
})

describe('resolvePrice after the launch copies run out', () => {
  const soldOut = { claimed: pricing.launch.cap }

  test('band 1 pays the list price', () => {
    const r = resolvePrice(pricing, 'US', soldOut)
    expect(r.amount).toBe(list)
    expect(r.kind).toBe('list')
  })

  test('the regional price becomes the live mechanic', () => {
    const r = resolvePrice(pricing, 'BR', soldOut)
    expect(r.amount).toBe(Math.round(list * (1 - bands[2].off)))
    expect(r.kind).toBe('regional')
  })

  test('overshooting the cap does not resurrect the launch price', () => {
    // The webhook counts deliveries, not seats, so claimed can pass the cap.
    const r = resolvePrice(pricing, 'US', { claimed: pricing.launch.cap + 40 })
    expect(r.amount).toBe(list)
    expect(r.launchRemaining).toBe(0)
  })
})

describe('resolvePrice when the counter is unknown', () => {
  // /api/launch-count can fail. The spec forbids inventing a number, so the
  // page falls back to the launch price with no counter rather than to a
  // guess at how many are left.
  test('an unknown count keeps the launch price and reports no remainder', () => {
    const r = resolvePrice(pricing, 'US', { claimed: null })
    expect(r.amount).toBe(launch.price)
    expect(r.kind).toBe('launch')
    expect(r.launchRemaining).toBeNull()
  })

  test('the same holds with no count object at all', () => {
    const r = resolvePrice(pricing, 'US')
    expect(r.amount).toBe(launch.price)
    expect(r.launchRemaining).toBeNull()
  })
})

describe('Stripe webhook idempotency', () => {
  test('a session is counted once', () => {
    expect(shouldCountSession('cs_test_123', null)).toBe(true)
  })

  test('a session already stored is not counted again', () => {
    // Stripe retries a delivery it did not get a 2xx for, and it retries for
    // three days. Without this the counter climbs on retries alone.
    expect(shouldCountSession('cs_test_123', '1')).toBe(false)
    expect(shouldCountSession('cs_test_123', '')).toBe(false)
  })

  test('a delivery with no session id is never counted', () => {
    expect(shouldCountSession(undefined, null)).toBe(false)
    expect(shouldCountSession('', null)).toBe(false)
    expect(shouldCountSession(null, null)).toBe(false)
  })

  test('the KV key is namespaced and carries the session id', () => {
    expect(sessionKey('cs_test_123')).toBe('stripe:session:cs_test_123')
    expect(sessionKey('')).toBeNull()
  })

  test('the TTL outlives Stripe’s retry window', () => {
    // Stripe retries for up to 3 days. A TTL shorter than that lets a late
    // retry land on an expired key and double-count.
    expect(SESSION_TTL_SECONDS).toBeGreaterThan(3 * 24 * 60 * 60)
  })
})

describe('the worker\u2019s generated copies are not stale', () => {
  // A Pages worker can only import from public/, and cannot read TypeScript,
  // so prebuild copies the price table and the pure logic in there. A hand
  // edit to either source without a regenerate means /api/geo answers with
  // the old bands, or the webhook deduplicates with the old key, while every
  // page prints the new ones. Both are invisible until someone is charged.
  test('public/extension-bands.js matches src/data/extension.ts', async () => {
    const { buildBandsModule } = await import('../scripts/gen-extension-worker.mjs')
    const onDisk = readFileSync(resolve(ROOT, 'public/extension-bands.js'), 'utf-8')
    expect(
      onDisk,
      'public/extension-bands.js is stale \u2014 run `npm run gen:extension-worker` and commit it',
    ).toBe(buildBandsModule())
  })

  test('public/extension-core.js matches src/lib/extension-core.js', async () => {
    const { buildCoreModule } = await import('../scripts/gen-extension-worker.mjs')
    const onDisk = readFileSync(resolve(ROOT, 'public/extension-core.js'), 'utf-8')
    expect(
      onDisk,
      'public/extension-core.js is stale \u2014 run `npm run gen:extension-worker` and commit it',
    ).toBe(buildCoreModule())
  })
})
