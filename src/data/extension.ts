// Single source of truth for everything the extension storefront prints:
// the feature list, the stated free-tier limits, and the static price fallback.
//
// The sale itself belongs to the licensing service at license.maratool.com
// (almeidamarcell/maratool-plugin, services/licensing): it picks the price
// tier from the visitor's country, holds the only count of the 300 founders
// seats, and runs the Stripe checkout. This site links to it and, in the
// visitor's browser, reads its /v1/offer to show the live price. Nothing here
// computes a regional price or counts a sale.
//
// Nothing under src/pages/extension/, index.astro, Topbar.astro or
// ExtensionPricing.astro may write a price literal — src/extension-pages.test.js
// fails if one appears. A price that lives in two places drifts, and the one
// that drifts is always the one a buyer screenshots.

import { formatMoney } from '../lib/extension-offer.js'

export interface ExtensionFeature {
  /** URL segment under /extension/ when the feature has its own page. */
  key: string
  name: string
  /** Job-phrased H1 for the feature page. Not the feature's name. */
  h1: string
  /** One sentence: what it does. */
  summary: string
  /** Second sentence: the part that is not obvious from the name. */
  detail: string
  /** What the free tier gives you. A stated limit, not an enforced guarantee. */
  free: string
  /** What Lifetime removes. */
  lifetime: string
  /** `fit` is how the shot sits in the card's 150px box; portrait shots need contain.
   *  `position` is object-position for the cover crop, carried over from the
   *  framing the designer set on each slot in the handoff. */
  image: {
    src: string
    width: number
    height: number
    alt: string
    fit: 'cover' | 'contain'
    position?: string
  }
  /** Maratool tools that do the same job on an uploaded file. */
  relatedTools: string[]
  steps: string[]
}

/** The three features with their own page. One page ships per feature. */
export const features: ExtensionFeature[] = [
  {
    key: 'screenshot',
    name: 'Screenshots',
    h1: 'Full-page screenshot extension for Chrome and Firefox',
    summary:
      'Capture the visible area, a region you drag, or the whole page stitched at full resolution.',
    detail:
      'The editor opens locally with crop, PNG and JPEG export, and the original stays recoverable for 24 hours.',
    free: '10 full-page captures a day',
    lifetime: 'Unlimited captures, at whatever size the page turns out to be',
    // capture-studio.jpg is the same frame at 1200px, kept alongside for
    // schema.org `image` only: seo-invariants.test.js requires PNG/JPG there,
    // and a crawler is the one consumer of this image that is not a browser.
    // Re-export both together or they drift.
    image: {
      src: '/img/extension/capture-studio.webp',
      width: 2200,
      height: 1288,
      alt: 'The maratool capture editor showing a stitched full-page screenshot with crop controls',
      fit: 'cover',
      position: '100% 50%',
    },
    relatedTools: ['video-screenshot', 'crop-image', 'image-converter'],
    steps: [
      'Click the maratool button in the toolbar and pick visible area, region, or full page.',
      'For a region, drag the part of the page you want. For a full page, leave the tab alone while it scrolls and stitches.',
      'The editor opens when it finishes. Crop it, then download PNG for every captured pixel or JPEG for a smaller file.',
    ],
  },
  {
    key: 'video-speed',
    name: 'Video speed',
    h1: 'Change video playback speed on any site',
    summary:
      'Set the playback rate of any video or audio element from the toolbar, a keyboard shortcut, or a control that sits on the player itself.',
    detail:
      'The rate is remembered per site and offered next time rather than imposed, and the control follows the video into fullscreen and back.',
    free: 'Playback up to 2×',
    lifetime: 'Up to 16×, with per-site memory and a configurable step',
    image: {
      src: '/img/extension/speed-controls.webp',
      width: 762,
      height: 430,
      alt: 'maratool speed controls sitting on top of a video player',
      fit: 'cover',
      position: '50% 50%',
    },
    relatedTools: ['video-speed', 'audio-speed', 'fps-converter'],
    steps: [
      'Open a page with a video. The control appears at the top of every player-sized video.',
      'Use − and + to change the rate, or press Alt+Shift+S from anywhere on the page.',
      'Click the rate in the middle to go back to normal. The speed you picked is offered again next time you visit that site.',
    ],
  },
  {
    key: 'tab-cleaner',
    name: 'Tab Cleaner',
    h1: 'Close idle browser tabs automatically, and get them back',
    summary:
      'Closes tabs you have not touched for a period you choose, from one minute to a year, and keeps a list so you can reopen any of them.',
    detail:
      'It never touches the tab you are on, a pinned tab, one playing sound, the last tab in a window, or a site you excluded.',
    free: 'One rule, no exclusions',
    lifetime: 'Unlimited rules, per-site exclusions and full recovery history',
    image: {
      src: '/img/extension/popup.webp',
      width: 762,
      height: 717,
      alt: 'The maratool Tab Cleaner settings panel, with the idle timer, the never-close list and the recently-closed list',
      fit: 'cover',
      position: '50% 3%',
    },
    relatedTools: ['url-parser', 'utm-builder', 'qr-code-generator'],
    steps: [
      'Switch Tab Cleaner on. That is the step that asks your browser for permission to see and close tabs.',
      'Type how long a tab may sit untouched, and pick minutes, hours or days.',
      'Closed tabs go on a list in the popup. Click any of them to bring it back.',
    ],
  },
]

/**
 * Shipped, but without a page of their own yet. Printed as plain text on the
 * home so the count is honest without publishing thin pages for each one.
 */
export const alsoIncluded: string[] = [
  'Picture-in-picture',
  'Save a video the page offers',
  'Light and dark themes per site',
  'Social media blocking',
  'Design panel with undo',
  'Export an element as HTML and CSS',
  'Extract a table to CSV, JSON or XLSX',
  'Typography swap',
  'Site stack, with the evidence',
  'Page ruler',
  'Maps and View image on Google',
  'Cookie dialog refusal',
  'JavaScript toggle per site',
  'Redirect tracer',
]

/** Designed but not built. Never printed as if it ships. */
export const roadmap: string[] = ['Watch and repeat']

export const browsers = ['Chrome', 'Firefox', 'Edge', 'Brave', 'Arc', 'Opera', 'Vivaldi']

/** Shown in the hero kicker. Read from the extension repo's package.json (`almeidamarcell/maratool-plugin`) at each release. */
export const version = '0.29.0'

/** The licensing service's public endpoints. Buy buttons are plain links. */
export const licensing = {
  /** Picks the price server-side, reserves a founders seat, 303s to Stripe. */
  buyUrl: 'https://license.maratool.com/buy',
  /** JSON, CORS *. Read from the visitor's browser only: see extension-pricing.js. */
  offerUrl: 'https://license.maratool.com/v1/offer',
  /** Lost-key recovery: a form that re-sends every key bought with an address. */
  recoverUrl: 'https://license.maratool.com/recover',
} as const

/**
 * What the page says when /v1/offer cannot be read: no JS, a crawler, or the
 * service answering an error. These are the base-tier USD prices the service
 * charges; regional prices are lower and only the service knows them.
 * Amounts are minor units, like the /v1/offer response.
 *
 * `foundersCap` is copy ("N of 300"), not a counter. The count of seats left
 * exists only in the licensing service.
 */
export const fallbackPrice = {
  currency: 'usd',
  founders: 2900,
  regular: 4900,
  foundersCap: 300,
} as const

/**
 * Web-store listings. Empty on purpose: the extension repo's own STORE-LISTING.md
 * records that no submission has happened, and the listing is still a draft. While these are empty the free tier's
 * button says the listing is in preparation instead of offering an "Add to
 * Chrome" that goes nowhere. Paste a URL here and the button turns into one.
 */
export const storeLinks: Record<'chrome' | 'firefox', string> = {
  chrome: '',
  firefox: '',
}

// Show each published store explicitly, including when only one has approved us.
export const listings = [
  { browser: 'Chrome', href: storeLinks.chrome },
  { browser: 'Firefox', href: storeLinks.firefox },
].filter(listing => listing.href)

export const storeIsLive = listings.length > 0

/** The only place an amount becomes a string. Minor units, as /v1/offer sends them. */
export function formatPrice(minor: number, currency: string = fallbackPrice.currency): string {
  return formatMoney(minor, currency)
}

export const refund = { days: 7 }

/** Free-tier promises that are not per-feature. */
export const freePromises = [
  'No account, and nothing is uploaded',
  'Every tool that needs no site access works everywhere',
]

export const lifetimePromises = [
  'Every future tool, at no extra cost',
  `Works in ${browsers.slice(0, 3).join(', ')} and every other Chromium browser`,
  `${refund.days}-day money back guarantee`,
]
