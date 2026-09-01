// Pure logic for the QR Code Scanner. No DOM, no canvas — everything here is
// unit-tested. The camera loop, canvas plumbing and DOM live in
// qr-scanner.js; the parsing and the security boundary live here so they can
// be tested in isolation.

// ── Payload type detection ────────────────────────────────────────────────
// A decoded QR payload is just a string. We label it by prefix so the UI can
// show a badge and offer the right affordance. Matching is case-insensitive
// because real-world encoders emit `wifi:`, `WIFI:`, `MailTo:` and friends.
export function detectPayloadType(text) {
  var raw = text == null ? '' : String(text)
  var s = raw.trim()
  if (!s) return { type: 'text', label: 'Text' }
  var lower = s.toLowerCase()

  if (/^https?:\/\//.test(lower)) return { type: 'url', label: 'URL' }
  if (lower.indexOf('wifi:') === 0) return { type: 'wifi', label: 'Wi-Fi' }
  if (lower.indexOf('begin:vcard') === 0) return { type: 'vcard', label: 'vCard' }
  if (lower.indexOf('mecard:') === 0) return { type: 'mecard', label: 'Contact' }
  if (lower.indexOf('begin:vevent') === 0 || lower.indexOf('begin:vcalendar') === 0) {
    return { type: 'event', label: 'Calendar event' }
  }
  if (lower.indexOf('mailto:') === 0 || lower.indexOf('matmsg:') === 0) {
    return { type: 'email', label: 'Email' }
  }
  if (lower.indexOf('tel:') === 0) return { type: 'tel', label: 'Phone' }
  if (lower.indexOf('smsto:') === 0 || lower.indexOf('sms:') === 0) {
    return { type: 'sms', label: 'SMS' }
  }
  if (lower.indexOf('geo:') === 0) return { type: 'geo', label: 'Location' }
  // A bare hostname with no scheme (example.com/path) reads as a link to most
  // people, but we deliberately do NOT treat it as a clickable URL — see
  // safeHref. It stays plain text here.
  return { type: 'text', label: 'Text' }
}

// ── Wi-Fi payload parsing ─────────────────────────────────────────────────
// Format: WIFI:T:WPA;S:<ssid>;P:<password>;H:<true|false>;;
// The MECARD-style grammar backslash-escapes the delimiters \; \: \, \\ inside
// a value, so a naive split(';') mangles any SSID or password containing them.
// We walk the string field by field, honouring the escapes.
export function parseWifi(text) {
  var s = text == null ? '' : String(text)
  var body = s.replace(/^wifi:/i, '')
  var fields = {}
  var i = 0
  var key = ''
  var val = ''
  var readingKey = true

  function commit() {
    if (key) fields[key.toUpperCase()] = val
    key = ''
    val = ''
    readingKey = true
  }

  while (i < body.length) {
    var ch = body[i]
    if (ch === '\\' && i + 1 < body.length) {
      // Escaped char — take the next one literally.
      if (readingKey) key += body[i + 1]
      else val += body[i + 1]
      i += 2
      continue
    }
    if (readingKey && ch === ':') {
      readingKey = false
      i++
      continue
    }
    if (ch === ';') {
      commit()
      i++
      continue
    }
    if (readingKey) key += ch
    else val += ch
    i++
  }
  commit()

  var hidden = String(fields.H || '').toLowerCase() === 'true'
  return {
    ssid: fields.S || '',
    password: fields.P || '',
    encryption: (fields.T || '').toUpperCase() || 'nopass',
    hidden: hidden,
  }
}

// ── Security boundary ─────────────────────────────────────────────────────
// The only place a decoded string becomes a navigable href. A QR code is
// attacker-controlled input; a decoded `javascript:` or `data:` URL turned
// into a live link is a real attack, so this is deny-by-default: an href comes
// back ONLY for a well-formed http/https URL. Everything else returns null and
// the UI shows text + copy, never a link. Callers must also never auto-open
// the result — the user clicks.
export function safeHref(text) {
  var s = text == null ? '' : String(text).trim()
  if (!s) return null
  var url
  try {
    url = new URL(s)
  } catch (e) {
    return null
  }
  if (url.protocol === 'http:' || url.protocol === 'https:') return url.href
  return null
}

// ── Decode downscaling ────────────────────────────────────────────────────
// jsQR walks every pixel, so decoding a 12-megapixel phone screenshot every
// camera frame (or even once) is wasteful and can blow past mobile canvas
// limits. Cap the longest side and return the scale factor to draw at. Never
// upscales (factor <= 1) — enlarging can't recover detail and only costs time.
export function pickDecodeScale(width, height, maxSide) {
  var w = Number(width) || 0
  var h = Number(height) || 0
  var cap = Number(maxSide) || 0
  if (w <= 0 || h <= 0 || cap <= 0) return 1
  var longest = Math.max(w, h)
  if (longest <= cap) return 1
  return cap / longest
}
