// Pure helpers for the extension's price, as the licensing service states it.
//
// The licensing service (license.maratool.com, in almeidamarcell/maratool-plugin)
// owns everything about a sale: the price tiers, the visitor's country, the
// 300 founders seats and the Stripe checkout. This site only reads
// GET /v1/offer from the visitor's own browser and prints what it says. It
// never computes a price and never counts a seat.
//
// Used by the Astro components (the static fallback a crawler and a JS-less
// visitor see) and by src/tools/extension-pricing.js (the live price). No I/O,
// no DOM, so src/extension-offer.test.js can drive it directly.

const OFFERS = new Set(['founders', 'regular'])
const TIERS = new Set(['base', 'mid', 'ppp'])
const CURRENCIES = new Set(['usd', 'brl'])

const isMinorAmount = n => Number.isSafeInteger(n) && n > 0

/**
 * Validate a /v1/offer body. Anything that does not match the contract is
 * null, and null means "show the static fallback". A half-understood answer
 * must never reach the page as a price.
 *
 * @param {unknown} body
 * @returns {null | {
 *   offer: 'founders' | 'regular', tier: 'base' | 'mid' | 'ppp',
 *   currency: 'usd' | 'brl', amount: number, regularAmount: number | null,
 *   foundersRemaining: number | null,
 * }}
 */
export function parseOffer(body) {
  if (!body || typeof body !== 'object') return null
  const { offer, tier, currency, amount, regularAmount, foundersRemaining } = body
  if (!OFFERS.has(offer) || !TIERS.has(tier) || !CURRENCIES.has(currency)) return null
  // No amount = the service could not price this tier. Fall back rather than
  // print "null" or a guessed number.
  if (!isMinorAmount(amount)) return null
  return {
    offer,
    tier,
    currency,
    amount,
    regularAmount: isMinorAmount(regularAmount) ? regularAmount : null,
    foundersRemaining:
      Number.isSafeInteger(foundersRemaining) && foundersRemaining >= 0 ? foundersRemaining : null,
  }
}

/**
 * Minor units → display string, through Intl.NumberFormat in the offer's own
 * currency. Whole amounts drop the cents. USD is written "US$" rather than a
 * bare "$": the licence is sold worldwide, and a visitor in Mexico or Chile
 * reads "$" as their own currency.
 *
 * @param {number} minor e.g. 2900
 * @param {string} currency ISO 4217, any case
 */
export function formatMoney(minor, currency) {
  const code = String(currency).toUpperCase()
  const major = minor / 100
  const whole = Number.isInteger(major)
  const parts = new Intl.NumberFormat('en', {
    style: 'currency',
    currency: code,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).formatToParts(major)
  return parts
    .map(p => (p.type === 'currency' && code === 'USD' && p.value === '$' ? 'US$' : p.value))
    .join('')
}

/**
 * What the Lifetime card says for a parsed offer.
 *
 * @param {NonNullable<ReturnType<typeof parseOffer>>} offer
 * @param {number} foundersCap Copy only ("N of 300"). The real count is
 *   `foundersRemaining`, which only the licensing service knows.
 */
export function describeOffer(offer, foundersCap) {
  const price = formatMoney(offer.amount, offer.currency)
  const founders = offer.offer === 'founders'
  // Striking through the regular price only says something when it is higher.
  const was =
    founders && offer.regularAmount !== null && offer.regularAmount > offer.amount
      ? formatMoney(offer.regularAmount, offer.currency)
      : null
  const remaining = founders ? offer.foundersRemaining : null
  return {
    price,
    was,
    buyLabel: `Get it for ${price}`,
    regional: offer.tier !== 'base',
    seatsLeft: remaining === null ? null : `${remaining} of ${foundersCap} founders licences left`,
    claimedShare:
      remaining === null ? null : Math.min(100, Math.max(0, Math.round(((foundersCap - remaining) / foundersCap) * 100))),
  }
}
