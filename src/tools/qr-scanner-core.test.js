import { describe, it, expect } from 'vitest'
import { detectPayloadType, parseWifi, safeHref, pickDecodeScale } from './qr-scanner-core.js'

describe('detectPayloadType', () => {
  it('labels http and https URLs', () => {
    expect(detectPayloadType('https://example.com').type).toBe('url')
    expect(detectPayloadType('http://example.com/path?q=1').type).toBe('url')
  })

  it('is case-insensitive on the scheme prefixes', () => {
    expect(detectPayloadType('WIFI:T:WPA;S:net;P:pw;;').type).toBe('wifi')
    expect(detectPayloadType('MailTo:a@b.com').type).toBe('email')
    expect(detectPayloadType('TEL:+15551234').type).toBe('tel')
  })

  it('detects contact, event, sms, geo payloads', () => {
    expect(detectPayloadType('BEGIN:VCARD\nFN:Ada').type).toBe('vcard')
    expect(detectPayloadType('MECARD:N:Ada;;').type).toBe('mecard')
    expect(detectPayloadType('BEGIN:VEVENT\nSUMMARY:x').type).toBe('event')
    expect(detectPayloadType('SMSTO:+15551234:hi').type).toBe('sms')
    expect(detectPayloadType('geo:37.7,-122.4').type).toBe('geo')
  })

  it('falls back to text for bare strings and bare hostnames', () => {
    expect(detectPayloadType('just some text').type).toBe('text')
    // No scheme → not a clickable URL, stays text.
    expect(detectPayloadType('example.com/path').type).toBe('text')
    expect(detectPayloadType('').type).toBe('text')
    expect(detectPayloadType(null).type).toBe('text')
  })
})

describe('parseWifi', () => {
  it('parses a standard payload', () => {
    var w = parseWifi('WIFI:T:WPA;S:HomeNet;P:s3cret;;')
    expect(w.ssid).toBe('HomeNet')
    expect(w.password).toBe('s3cret')
    expect(w.encryption).toBe('WPA')
    expect(w.hidden).toBe(false)
  })

  it('honours the hidden flag', () => {
    expect(parseWifi('WIFI:T:WPA;S:x;P:y;H:true;;').hidden).toBe(true)
  })

  it('unescapes delimiters inside ssid and password', () => {
    // SSID "My;Net" and password "a:b\c" with the spec escapes.
    var w = parseWifi('WIFI:T:WPA;S:My\\;Net;P:a\\:b\\\\c;;')
    expect(w.ssid).toBe('My;Net')
    expect(w.password).toBe('a:b\\c')
  })

  it('handles open networks (no password)', () => {
    var w = parseWifi('WIFI:T:nopass;S:Guest;;')
    expect(w.ssid).toBe('Guest')
    expect(w.password).toBe('')
    expect(w.encryption).toBe('NOPASS')
  })
})

describe('safeHref', () => {
  it('returns the href for http and https', () => {
    expect(safeHref('https://example.com')).toBe('https://example.com/')
    expect(safeHref('  http://example.com/a  ')).toBe('http://example.com/a')
  })

  it('rejects dangerous and non-web schemes', () => {
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref('data:text/html,<script>alert(1)</script>')).toBeNull()
    expect(safeHref('vbscript:msgbox')).toBeNull()
    expect(safeHref('file:///etc/passwd')).toBeNull()
    expect(safeHref('tel:+15551234')).toBeNull()
    expect(safeHref('mailto:a@b.com')).toBeNull()
  })

  it('rejects non-URL text and empty input', () => {
    expect(safeHref('not a url')).toBeNull()
    expect(safeHref('example.com')).toBeNull()
    expect(safeHref('')).toBeNull()
    expect(safeHref(null)).toBeNull()
  })
})

describe('pickDecodeScale', () => {
  it('does not scale images within the cap', () => {
    expect(pickDecodeScale(640, 480, 1000)).toBe(1)
    expect(pickDecodeScale(1000, 1000, 1000)).toBe(1)
  })

  it('scales the longest side down to the cap', () => {
    expect(pickDecodeScale(2000, 1000, 1000)).toBe(0.5)
    expect(pickDecodeScale(1000, 4000, 1000)).toBe(0.25)
  })

  it('never upscales and guards bad input', () => {
    expect(pickDecodeScale(0, 0, 1000)).toBe(1)
    expect(pickDecodeScale(500, 500, 0)).toBe(1)
    expect(pickDecodeScale(-5, 10, 1000)).toBe(1)
  })
})
