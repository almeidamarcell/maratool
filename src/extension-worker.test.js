// public/_worker.js grew from a pass-through into a three-route router. The
// routes decide what the pricing page is allowed to print, and two of them
// fail in ways nobody sees: a cached /api/geo quietly serves one country's
// band to everyone, and an unverified webhook lets anyone move the launch
// counter. Both build, deploy and look fine.

import { describe, test, expect, beforeEach } from 'vitest'
import worker from '../public/_worker.js'
import { pricing } from '../public/extension-bands.js'

const SECRET = 'whsec_test_secret'

/** In-memory stand-in for the EXTENSION KV namespace. */
function kv(initial = {}) {
  const store = new Map(Object.entries(initial))
  return {
    store,
    async get(key) {
      return store.has(key) ? store.get(key) : null
    },
    async put(key, value) {
      store.set(key, value)
    },
  }
}

/** Static asset origin: every non-API path falls through to this. */
const ASSETS = {
  async fetch() {
    return new Response('<html></html>', {
      headers: { 'content-type': 'text/html', 'X-Frame-Options': 'SAMEORIGIN' },
    })
  },
}

function req(path, init = {}) {
  const request = new Request(`https://maratool.com${path}`, init)
  if (init.cf) Object.defineProperty(request, 'cf', { value: init.cf })
  return request
}

async function stripeSignature(payload, secret, timestamp) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${payload}`))
  const hex = [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('')
  return `t=${timestamp},v1=${hex}`
}

function completedEvent(sessionId, session = {}, event = {}) {
  return JSON.stringify({
    type: 'checkout.session.completed',
    livemode: true,
    data: { object: { id: sessionId, mode: 'payment', payment_status: 'paid', metadata: { maratool_offer: 'extension_launch' }, ...session } },
    ...event,
  })
}

describe('/api/geo', () => {
  test('answers with the country and its band', async () => {
    const res = await worker.fetch(req('/api/geo', { cf: { country: 'BR' } }), { ASSETS })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ country: 'BR', band: 2 })
  })

  test('is never cached', async () => {
    // The edge cache is keyed by URL, not by country. A cacheable response
    // here serves the first visitor's band to everyone behind that POP.
    const res = await worker.fetch(req('/api/geo', { cf: { country: 'IN' } }), { ASSETS })
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  test('a request with no cf data is band 1, not an error', async () => {
    const res = await worker.fetch(req('/api/geo'), { ASSETS })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ country: null, band: 1 })
  })
})

describe('/api/launch-count', () => {
  test('reads the counter out of KV', async () => {
    const res = await worker.fetch(req('/api/launch-count'), { ASSETS, EXTENSION: kv({ 'launch:claimed': '220' }) })
    await expect(res.json()).resolves.toEqual({ claimed: 220, cap: pricing.launch.cap })
  })

  test('an unset counter is zero, not a crash', async () => {
    const res = await worker.fetch(req('/api/launch-count'), { ASSETS, EXTENSION: kv() })
    await expect(res.json()).resolves.toEqual({ claimed: 0, cap: pricing.launch.cap })
  })

  test('without the KV binding it fails loudly instead of inventing a number', async () => {
    // The page drops the counter when this is not 200. Returning a plausible
    // zero instead would print "300 of 300 left" on a site whose whole pitch
    // is that nothing about it is fake.
    const res = await worker.fetch(req('/api/launch-count'), { ASSETS })
    expect(res.status).toBe(503)
  })
})

describe('/api/stripe-webhook', () => {
  let env
  beforeEach(() => {
    env = { ASSETS, EXTENSION: kv(), STRIPE_WEBHOOK_SECRET: SECRET }
  })

  async function post(payload, { secret = SECRET, timestamp = Math.floor(Date.now() / 1000) } = {}) {
    return worker.fetch(
      req('/api/stripe-webhook', {
        method: 'POST',
        body: payload,
        headers: { 'stripe-signature': await stripeSignature(payload, secret, timestamp) },
      }),
      env,
    )
  }

  test('a valid completed checkout increments the counter', async () => {
    const res = await post(completedEvent('cs_1'))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ claimed: 1, cap: pricing.launch.cap })
  })

  test('a retried delivery is not counted twice', async () => {
    // Stripe retries for three days when it does not get a 2xx. Without the
    // receipt key the counter climbs on retries alone.
    await post(completedEvent('cs_1'))
    const again = await post(completedEvent('cs_1'))
    await expect(again.json()).resolves.toEqual({ duplicate: true })
    expect(env.EXTENSION.store.get('launch:claimed')).toBe('1')
  })

  test('two different sessions both count', async () => {
    await post(completedEvent('cs_1'))
    await post(completedEvent('cs_2'))
    expect(env.EXTENSION.store.get('launch:claimed')).toBe('2')
  })

  test.each([
    [{ payment_status: 'unpaid' }, {}],
    [{ metadata: {} }, {}],
    [{ mode: 'subscription' }, {}],
    [{}, { livemode: false }],
  ])('does not count unpaid, unrelated, subscription or test purchases', async (session, event) => {
    const res = await post(completedEvent('cs_other', session, event))
    expect(res.status).toBe(200)
    expect(env.EXTENSION.store.has('launch:claimed')).toBe(false)
  })

  test('delayed payments count only once they succeed', async () => {
    await post(completedEvent('cs_delayed', { payment_status: 'unpaid' }))
    await post(completedEvent('cs_delayed', {}, { type: 'checkout.session.async_payment_succeeded' }))
    await post(completedEvent('cs_delayed'))
    expect(env.EXTENSION.store.get('launch:claimed')).toBe('1')
  })

  test('a malformed counter does not create a receipt or invent a sale total', async () => {
    env.EXTENSION.store.set('launch:claimed', 'broken')
    expect((await post(completedEvent('cs_1'))).status).toBe(503)
    expect(env.EXTENSION.store.has('stripe:session:cs_1')).toBe(false)
    expect((await worker.fetch(req('/api/launch-count'), env)).status).toBe(503)
  })

  test('an unsigned request is refused', async () => {
    const res = await worker.fetch(
      req('/api/stripe-webhook', { method: 'POST', body: completedEvent('cs_forged') }),
      env,
    )
    expect(res.status).toBe(400)
    expect(env.EXTENSION.store.has('launch:claimed')).toBe(false)
  })

  test('a signature from the wrong secret is refused', async () => {
    const res = await post(completedEvent('cs_forged'), { secret: 'whsec_wrong' })
    expect(res.status).toBe(400)
    expect(env.EXTENSION.store.has('launch:claimed')).toBe(false)
  })

  test('an old signature is refused', async () => {
    // A captured request replayed later would otherwise still verify.
    const stale = Math.floor(Date.now() / 1000) - 3600
    const res = await post(completedEvent('cs_replay'), { timestamp: stale })
    expect(res.status).toBe(400)
  })

  test('other event types are acknowledged without counting', async () => {
    const res = await post(JSON.stringify({ type: 'payment_intent.created', data: { object: { id: 'pi_1' } } }))
    expect(res.status).toBe(200)
    expect(env.EXTENSION.store.has('launch:claimed')).toBe(false)
  })

  test('GET is not a way to increment the counter', async () => {
    const res = await worker.fetch(req('/api/stripe-webhook'), env)
    expect(res.status).toBe(405)
  })
})

describe('everything else still falls through to the static assets', () => {
  test('a page request is served by ASSETS', async () => {
    const res = await worker.fetch(req('/jwt-decoder/'), { ASSETS })
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Frame-Options')).toBe('SAMEORIGIN')
  })

  test('?embed=1 still gets the frame-ancestors rewrite', async () => {
    const res = await worker.fetch(req('/jwt-decoder/?embed=1'), { ASSETS })
    expect(res.headers.get('X-Frame-Options')).toBeNull()
    expect(res.headers.get('Content-Security-Policy')).toBe('frame-ancestors *')
  })
})
