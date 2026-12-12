// Pure pricing and webhook logic for the extension storefront.
//
// Imported by public/_worker.js (which only wires it to requests) and by the
// browser bundle that renders the price on the page, so both surfaces answer
// the same question the same way. Tests live in src/extension-core.test.js.
//
// No I/O, no Cloudflare globals, no DOM — everything here takes its inputs as
// arguments so it can be exercised without a worker runtime.

/** Stripe retries an undelivered webhook for 3 days; outlive that comfortably. */
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

/**
 * Which pricing band a country sits in. Anything unlisted is band 1 — the
 * full price is the default, so an unclassified country is never handed a
 * discount by accident.
 *
 * @param {string | null | undefined} country ISO 3166-1 alpha-2, any case.
 * @param {Record<string, { off: number, countries: string[] }>} bands
 * @returns {number}
 */
export function bandForCountry(country, bands) {
  if (!country) return 1;
  const code = String(country).toUpperCase();
  for (const [id, band] of Object.entries(bands)) {
    if (band.countries.includes(code)) return Number(id);
  }
  return 1;
}

/**
 * What a buyer in `country` pays right now.
 *
 * Both discounts are computed off the list price and the buyer pays the lower
 * of the two — they never stack. The label follows whichever won, so the page
 * cannot promise a regional discount while charging the launch price.
 *
 * @param {{ list: number, launch: { price: number, cap: number }, bands: object }} pricing
 * @param {string | null | undefined} country
 * @param {{ claimed?: number | null }} [count] `claimed` null/absent = unknown.
 * @returns {{
 *   amount: number, kind: 'launch' | 'regional' | 'list', band: number,
 *   list: number, regional: number, launchPrice: number, launchCap: number,
 *   launchRemaining: number | null, launchOpen: boolean,
 * }}
 */
export function resolvePrice(pricing, country, count) {
  const band = bandForCountry(country, pricing.bands);
  const off = pricing.bands[band]?.off ?? 0;
  const regional = Math.round(pricing.list * (1 - off));

  const claimed = Number.isSafeInteger(count?.claimed) && count.claimed >= 0 ? count.claimed : null;
  const launchRemaining = claimed === null ? null : Math.max(0, pricing.launch.cap - claimed);
  // Unknown count keeps the launch offer open. The alternative is quietly
  // charging the list price because an endpoint was down.
  const launchOpen = launchRemaining === null || launchRemaining > 0;

  const candidate = launchOpen ? Math.min(pricing.launch.price, regional) : regional;
  let kind;
  if (launchOpen && candidate === pricing.launch.price && pricing.launch.price <= regional) {
    kind = "launch";
  } else if (off > 0) {
    kind = "regional";
  } else {
    kind = "list";
  }

  return {
    amount: candidate,
    kind,
    band,
    list: pricing.list,
    regional,
    launchPrice: pricing.launch.price,
    launchCap: pricing.launch.cap,
    launchRemaining,
    launchOpen,
  };
}

/**
 * KV key for a Stripe checkout session, or null when there is no id to key on.
 * @param {string | null | undefined} sessionId
 * @returns {string | null}
 */
export function sessionKey(sessionId) {
  return sessionId ? `stripe:session:${sessionId}` : null;
}

/**
 * Whether this webhook delivery should increment the counter.
 *
 * `existing` is whatever KV returned for `sessionKey(sessionId)`: null means
 * never seen. A delivery with no session id is never counted, because there
 * is nothing to deduplicate it against.
 *
 * @param {string | null | undefined} sessionId
 * @param {string | null | undefined} existing
 * @returns {boolean}
 */
export function shouldCountSession(sessionId, existing) {
  if (!sessionId) return false;
  return existing === null || existing === undefined;
}
