// Turns the server-rendered Lifetime card (static US$ fallback, no seat
// count) into the offer that applies to the visitor in front of it.
//
// One fetch, from the visitor's browser: GET license.maratool.com/v1/offer.
// The licensing service reads the country from its own Cloudflare edge, so
// this cannot happen at build time (that would price the build machine's
// country) or through this site's worker. The URL comes from the page's JSON
// block, which takes it from src/data/extension.ts.
//
// If the fetch fails, times out, or answers anything that is not the contract
// (the service returns 500 while its Stripe secrets are being set), nothing is
// invented: the card keeps the static fallback it was rendered with, the seat
// row stays empty, and the buy button still works, because /buy prices the
// visitor server-side whatever this page shows.

import { parseOffer, describeOffer } from '../lib/extension-offer.js'

const FETCH_TIMEOUT_MS = 6000

async function fetchOffer(url) {
  try {
    const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout
      ? AbortSignal.timeout(FETCH_TIMEOUT_MS)
      : undefined
    const res = await fetch(url, {
      headers: { accept: 'application/json' },
      credentials: 'omit',
      signal,
    })
    if (!res.ok) return null
    return parseOffer(await res.json())
  } catch (e) {
    return null
  }
}

/**
 * Write a parsed offer into the card and the hero. Exported for
 * src/extension-pricing-ui.test.js.
 *
 * @param {NonNullable<ReturnType<typeof parseOffer>>} offer
 * @param {{ foundersCap: number }} data
 */
export function renderOffer(offer, data) {
  const view = describeOffer(offer, data.foundersCap)
  const $ = id => document.getElementById(id)

  const amountEl = $('ext-price-amount')
  if (amountEl) amountEl.textContent = view.price

  const wasEl = $('ext-price-was')
  if (wasEl) {
    wasEl.textContent = view.was || ''
    wasEl.hidden = !view.was
  }

  const noteEl = $('ext-price-note')
  if (noteEl) {
    noteEl.textContent = offer.offer === 'founders'
      ? (view.was ? 'Founders price, then ' + view.was + '.' : 'Founders price.')
      : ''
  }

  const buyEl = $('ext-buy')
  if (buyEl) buyEl.textContent = view.buyLabel + ' ›'

  for (const el of document.querySelectorAll('[data-ext-price]')) {
    el.textContent = view.price
  }

  renderRegional(offer)
  renderSeats(view)
  renderFoundersLine(offer, view)
}

function renderRegional(offer) {
  const wrap = document.getElementById('ext-regional')
  const detail = document.getElementById('ext-regional-detail')
  if (!wrap || !detail) return
  // Base tier pays the base price: there is nothing country-specific to say.
  if (offer.tier === 'base') {
    wrap.hidden = true
    return
  }
  detail.textContent = offer.currency === 'brl'
    ? 'This is the regional price for where you are, charged in Brazilian reais.'
    : 'This is the regional price for where you are.'
  wrap.hidden = false
}

function renderSeats(view) {
  const wrap = document.getElementById('ext-scarcity')
  if (!wrap) return
  const label = document.getElementById('ext-scarcity-label')
  const left = document.getElementById('ext-scarcity-left')
  const track = document.getElementById('ext-scarcity-track')

  // No number, no row. Once the founders seats are gone the row disappears
  // rather than turning into a "sold out" badge: the offer simply ended.
  if (view.seatsLeft === null) {
    wrap.setAttribute('data-empty', '')
    label.textContent = ''
    left.textContent = ''
    track.hidden = true
    return
  }

  label.textContent = view.seatsLeft
  left.textContent = view.was ? 'then ' + view.was : ''
  track.hidden = false
  document.getElementById('ext-scarcity-fill').style.width = view.claimedShare + '%'
  wrap.removeAttribute('data-empty')
}

function renderFoundersLine(offer, view) {
  const line = document.getElementById('ext-launch-line')
  const count = document.getElementById('ext-launch-count')
  if (!line || !count) return
  line.hidden = offer.offer !== 'founders'
  // The line itself already says "the first N"; the count adds how many remain.
  count.textContent = !line.hidden && offer.foundersRemaining !== null
    ? ' · ' + offer.foundersRemaining + ' left'
    : ''
}

export async function init() {
  const node = document.getElementById('ext-pricing-data')
  if (!node) return

  let data
  try {
    data = JSON.parse(node.textContent)
  } catch (e) {
    return
  }
  if (!data || !data.offerUrl) return

  const offer = await fetchOffer(data.offerUrl)
  if (offer) renderOffer(offer, data)
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }
}
