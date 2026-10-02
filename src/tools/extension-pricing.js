// Turns the server-rendered pricing card (band 1, launch price, no counter)
// into the one that applies to the visitor in front of it.
//
// Two fetches, both optional:
//   /api/geo          → country and band, so the regional price can win
//   /api/launch-count → how many launch copies are actually gone
//
// If either fails nothing is invented. The card keeps the launch price it was
// rendered with, the counter row stays empty, and the regional line keeps its
// generic sentence. A scarcity counter that guesses is a dark pattern, and a
// regional banner that promises a discount nobody gets is the same thing with
// better manners.
//
// The price arithmetic is not repeated here — resolvePrice is the same module
// public/_worker.js uses, so the page and the edge can never disagree.

import { resolvePrice } from '../lib/extension-core.js'

/** Country names for the bands we price for. Anything else shows its code. */
const COUNTRY_NAMES = {
  AR: 'Argentina', AT: 'Austria', AU: 'Australia', BD: 'Bangladesh', BE: 'Belgium',
  BR: 'Brazil', CA: 'Canada', CH: 'Switzerland', CL: 'Chile', CO: 'Colombia',
  CZ: 'Czechia', DE: 'Germany', DK: 'Denmark', EG: 'Egypt', FI: 'Finland',
  FR: 'France', GB: 'the UK', GR: 'Greece', HU: 'Hungary', ID: 'Indonesia',
  IE: 'Ireland', IN: 'India', JP: 'Japan', KE: 'Kenya', MX: 'Mexico',
  MY: 'Malaysia', NG: 'Nigeria', NL: 'the Netherlands', NO: 'Norway', NZ: 'New Zealand',
  PH: 'the Philippines', PK: 'Pakistan', PL: 'Poland', PT: 'Portugal', SE: 'Sweden',
  SG: 'Singapore', TH: 'Thailand', TR: 'Türkiye', UA: 'Ukraine', US: 'the US',
  VN: 'Vietnam', ZA: 'South Africa',
}

function money(amount) {
  return '$' + amount
}

function countryName(code) {
  return COUNTRY_NAMES[code] || code
}

async function getJSON(path) {
  try {
    const res = await fetch(path, { headers: { accept: 'application/json' } })
    if (!res.ok) return null
    return await res.json()
  } catch (e) {
    return null
  }
}

export function renderPrice(price, links) {
  const amountEl = document.getElementById('ext-price-amount')
  const wasEl = document.getElementById('ext-price-was')
  let buyEl = document.getElementById('ext-buy')
  if (!amountEl) return

  amountEl.textContent = money(price.amount)

  // Striking through the list price only says something when it is higher.
  if (price.amount < price.list) {
    wasEl.textContent = money(price.list)
    wasEl.hidden = false
  } else {
    wasEl.hidden = true
  }

  if (!buyEl) return
  const href = links[price.amount]
  if (href) {
    if (buyEl.tagName !== 'A') {
      const link = document.createElement('a')
      link.id = buyEl.id
      link.setAttribute('data-ext-buy', '')
      buyEl.replaceWith(link)
      buyEl = link
    }
    buyEl.className = 'ext-btn-solid'
    buyEl.removeAttribute('aria-disabled')
    buyEl.href = href
    buyEl.textContent = 'Get it for ' + money(price.amount) + ' ›'
  } else {
    // A price we have no Payment Link for must not keep the previous link:
    // that would charge a different amount than the one on screen.
    buyEl.removeAttribute('href')
    buyEl.setAttribute('aria-disabled', 'true')
    buyEl.className = 'ext-btn-pending ext-btn-pending-primary'
    buyEl.textContent = 'Checkout opens at launch'
  }

  for (const el of document.querySelectorAll('[data-ext-price]')) {
    el.textContent = money(price.amount)
  }
}

export function renderRegional(price, country) {
  const detail = document.getElementById('ext-regional-detail')
  if (!detail) return
  const wrap = document.getElementById('ext-regional')

  // Band 1 pays the list price, so there is no regional sentence to make. The
  // row ships hidden (see ExtensionPricing.astro) and stays that way.
  if (price.band === 1 || !country) {
    detail.textContent = 'The price below is the one that applies where you are.'
    if (wrap) wrap.hidden = true
    return
  }

  if (wrap) wrap.hidden = false
  const where = countryName(country)
  if (price.kind === 'regional') {
    detail.textContent =
      'The regional price for ' + where + ' is ' + money(price.regional) + ', and it is the one you pay.'
  } else {
    // Launch price already beats the regional one. Saying "claim your
    // discount" here would promise something that is not being applied.
    detail.textContent =
      'The regional price for ' + where + ' is ' + money(price.regional) +
      '. The launch price is lower, so that is what you pay; the regional price takes over when the launch ends.'
  }
}

export function renderCounter(price) {
  const wrap = document.getElementById('ext-scarcity')
  if (!wrap) return
  // No number, no counter. Ever. And once the copies are gone the launch UI
  // disappears rather than turning into a "sold out" badge: the offer simply
  // ended, and announcing it is manufactured urgency for a price nobody can
  // still get.
  if (price.launchRemaining === null || !price.launchOpen) {
    wrap.setAttribute('data-empty', '')
    document.getElementById('ext-scarcity-track').hidden = true
    for (const id of ['ext-scarcity-label', 'ext-scarcity-left', 'ext-scarcity-claimed']) {
      document.getElementById(id).textContent = ''
    }
    return
  }

  const claimed = price.launchCap - price.launchRemaining
  document.getElementById('ext-scarcity-label').textContent =
    'Launch price for the first ' + price.launchCap + ' copies'
  document.getElementById('ext-scarcity-left').textContent = price.launchRemaining + ' left'
  document.getElementById('ext-scarcity-claimed').textContent =
    claimed + ' of ' + price.launchCap + ' claimed'

  const track = document.getElementById('ext-scarcity-track')
  track.hidden = false
  document.getElementById('ext-scarcity-fill').style.width =
    Math.min(100, Math.round((claimed / price.launchCap) * 100)) + '%'

  wrap.removeAttribute('data-empty')
}

export function renderLaunchLine(price) {
  const line = document.getElementById('ext-launch-line')
  const count = document.getElementById('ext-launch-count')
  if (!line || !count) return

  // The hero renders "Launch price, $49 afterwards" because that is true
  // before anything is known. Once the count says otherwise, the sentence has
  // to stop claiming a price the visitor cannot have.
  if (!price.launchOpen) {
    line.hidden = true
    return
  }
  if (price.launchRemaining === null) return
  count.textContent = ' · ' + price.launchRemaining + ' of ' + price.launchCap + ' launch copies left'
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

  const [geo, count] = await Promise.all([getJSON('/api/geo'), getJSON('/api/launch-count')])
  const country = geo && geo.country ? geo.country : null
  const price = resolvePrice(data.pricing, country, count)

  renderPrice(price, data.paymentLinks || {})
  renderRegional(price, country)
  renderCounter(price)
  renderLaunchLine(price)
}

// Exported above so src/extension-pricing-ui.test.js can drive them against a
// jsdom fixture: the states that matter (no counter, launch over, band 3 wins)
// are exactly the ones nobody sees in a browser until they are already live.
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }
}
