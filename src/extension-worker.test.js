// public/_worker.js is a pass-through again. The extension storefront used to
// add /api/geo, /api/launch-count and /api/stripe-webhook here, backed by a KV
// counter; the licensing service at license.maratool.com now owns the price,
// the 300 founders seats and the Stripe webhook. A second counter or webhook
// on this site would be a second source of truth for the same seats, so these
// tests make sure none of the three routes comes back.

import { describe, test, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import worker from '../public/_worker.js'

const ROOT = resolve(import.meta.dirname, '..')

/** Static asset origin: every path falls through to this. */
const ASSETS = {
  async fetch() {
    return new Response('<html></html>', {
      headers: { 'content-type': 'text/html', 'X-Frame-Options': 'SAMEORIGIN' },
    })
  },
}

function req(path, init = {}) {
  return new Request(`https://maratool.com${path}`, init)
}

describe('the old storefront API is gone', () => {
  for (const [path, method] of [
    ['/api/geo', 'GET'],
    ['/api/launch-count', 'GET'],
    ['/api/stripe-webhook', 'POST'],
  ]) {
    test(`${method} ${path} is not answered by the worker`, async () => {
      const init = method === 'POST' ? { method, body: '{}' } : { method }
      const res = await worker.fetch(req(path, init), { ASSETS })
      expect(res.headers.get('content-type')).toBe('text/html')
    })
  }

  test('the worker needs no KV namespace and no Stripe secret', () => {
    const src = readFileSync(resolve(ROOT, 'public/_worker.js'), 'utf-8')
    expect(src).not.toMatch(/env\.EXTENSION\b/)
    expect(src).not.toMatch(/STRIPE_WEBHOOK_SECRET/)
    expect(src).not.toMatch(/stripe-signature/i)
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

  test('legacy exercise URLs still redirect', async () => {
    const res = await worker.fetch(req('/exercises/squat'), { ASSETS })
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe('https://maratool.com/web-tools/exercises/squat/')
  })
})
