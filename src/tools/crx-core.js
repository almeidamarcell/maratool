// Reads the CRX container format and the ZIP archive inside it. Pure: no DOM,
// no imports. Written from the published CRX (Cr24) and ZIP APPNOTE formats.

var CRX_MAGIC = 0x34327243 // 'Cr24' read as a little-endian u32
var ZIP_LOCAL = 0x04034b50 // 'PK\x03\x04'
var EOCD_SIG = 0x06054b50
var ZIP64_EOCD_SIG = 0x06064b50
var ZIP64_LOCATOR_SIG = 0x07064b50
var CD_SIG = 0x02014b50
var METHOD_STORE = 0
var METHOD_DEFLATE = 8

var CRC_TABLE = null

function crcTable() {
  if (CRC_TABLE) return CRC_TABLE
  var t = new Int32Array(256)
  for (var i = 0; i < 256; i++) {
    var c = i
    for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[i] = c
  }
  CRC_TABLE = t
  return t
}

// ZIP stores a CRC-32 per entry. Checking it is how a truncated or tampered
// archive gets caught instead of rendering as mojibake.
export function crc32(bytes) {
  var t = crcTable()
  var c = -1
  for (var i = 0; i < bytes.length; i++) c = t[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

// Chrome derives an extension's 32-character ID from the SHA-256 of its DER
// public key: take the first 16 bytes, write them as hex, then shift each hex
// digit into the letters a-p (0 becomes a, f becomes p). The letters exist so
// the ID reads as a hostname in chrome-extension:// URLs.
export function idFromKeyHash(hash) {
  var out = ''
  for (var i = 0; i < 16; i++) {
    var byte = hash[i] || 0
    out += String.fromCharCode(97 + (byte >> 4))
    out += String.fromCharCode(97 + (byte & 0x0f))
  }
  return out
}

function view(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

export function detectFormat(bytes) {
  if (!bytes || bytes.length < 4) return 'unknown'
  var dv = view(bytes)
  if (dv.getUint32(0, true) === ZIP_LOCAL) return 'zip'
  if (dv.getUint32(0, true) !== CRX_MAGIC) return 'unknown'
  if (bytes.length < 8) return 'unknown'
  var version = dv.getUint32(4, true)
  if (version === 2) return 'crx2'
  if (version === 3) return 'crx3'
  return 'unknown'
}

// Minimal protobuf reader. CRX3 headers are the only protobuf this site
// touches, and they use exactly one wire type we care about (length-delimited,
// type 2), so a full runtime would be 40 KB to avoid 40 lines.
function readVarint(bytes, at) {
  var result = 0
  var shift = 0
  while (at < bytes.length) {
    var byte = bytes[at++]
    result += (byte & 0x7f) * Math.pow(2, shift)
    if ((byte & 0x80) === 0) return { value: result, next: at }
    shift += 7
    if (shift > 49) break
  }
  throw new Error('This CRX has a malformed header and cannot be read.')
}

// Yields { field, payload } for each length-delimited field, skipping the
// rest. `payload` is a subarray — no copying.
function pbFields(bytes) {
  var out = []
  var at = 0
  while (at < bytes.length) {
    var key = readVarint(bytes, at)
    at = key.next
    var field = Math.floor(key.value / 8)
    var wire = key.value & 7
    if (wire === 2) {
      var len = readVarint(bytes, at)
      at = len.next
      if (at + len.value > bytes.length) throw new Error('This CRX file is truncated.')
      out.push({ field: field, payload: bytes.subarray(at, at + len.value) })
      at += len.value
    } else if (wire === 0) {
      at = readVarint(bytes, at).next
    } else if (wire === 5) {
      at += 4
    } else if (wire === 1) {
      at += 8
    } else {
      throw new Error('This CRX has a malformed header and cannot be read.')
    }
  }
  return out
}

function firstField(fields, number) {
  for (var i = 0; i < fields.length; i++) if (fields[i].field === number) return fields[i].payload
  return null
}

export function parseCrx(bytes) {
  var format = detectFormat(bytes)

  if (format === 'zip') {
    return {
      format: 'zip',
      zipOffset: 0,
      publicKey: null,
      signature: null,
      signedHeaderData: null,
      declaredId: null,
      algorithm: null,
      proofs: [],
    }
  }
  if (format === 'unknown') {
    throw new Error('This file is not a CRX or ZIP archive. Extensions downloaded from the Chrome Web Store end in .crx.')
  }

  var dv = view(bytes)

  if (format === 'crx2') {
    if (bytes.length < 16) throw new Error('This CRX file is truncated.')
    var keyLen = dv.getUint32(8, true)
    var sigLen = dv.getUint32(12, true)
    var end = 16 + keyLen + sigLen
    if (end > bytes.length) throw new Error('This CRX file is truncated: its header claims more bytes than the file holds.')
    return {
      format: 'crx2',
      zipOffset: end,
      publicKey: bytes.subarray(16, 16 + keyLen),
      signature: bytes.subarray(16 + keyLen, end),
      signedHeaderData: null,
      declaredId: null,
      algorithm: keyLen ? 'rsa' : null,
      proofs: keyLen
        ? [{
            publicKey: bytes.subarray(16, 16 + keyLen),
            signature: bytes.subarray(16 + keyLen, end),
            algorithm: 'rsa',
          }]
        : [],
    }
  }

  // CRX3: u32 header length, then a CrxFileHeader protobuf.
  //   field 2      repeated AsymmetricKeyProof sha256_with_rsa
  //   field 3      repeated AsymmetricKeyProof sha256_with_ecdsa
  //   field 10000  bytes signed_header_data → SignedData { bytes crx_id = 1 }
  if (bytes.length < 12) throw new Error('This CRX file is truncated.')
  var headerLen = dv.getUint32(8, true)
  var headerEnd = 12 + headerLen
  if (headerEnd > bytes.length) throw new Error('This CRX file is truncated: its header claims more bytes than the file holds.')

  var fields = pbFields(bytes.subarray(12, headerEnd))

  // sha256_with_rsa and sha256_with_ecdsa are *repeated* fields. A Web Store
  // CRX carries at least two RSA proofs: the publisher's own key and Google's
  // publisher proof. Both sign the same payload, so picking the first one and
  // deriving an ID from it names the wrong key roughly half the time — which
  // reads as a repack warning on a perfectly honest extension. Keep them all
  // and let verifyArchive pick the one that matches the declared crx_id.
  var proofs = []
  fields.forEach(function (f) {
    if (f.field !== 2 && f.field !== 3) return
    var parts = pbFields(f.payload)
    proofs.push({
      publicKey: firstField(parts, 1),
      signature: firstField(parts, 2),
      algorithm: f.field === 2 ? 'rsa' : 'ecdsa',
    })
  })

  var primary = null
  for (var pi = 0; pi < proofs.length; pi++) {
    if (proofs[pi].algorithm === 'rsa') { primary = proofs[pi]; break }
  }
  if (!primary) primary = proofs[0] || null

  var publicKey = primary ? primary.publicKey : null
  var signature = primary ? primary.signature : null

  var declaredId = null
  var signedHeaderData = firstField(fields, 10000)
  if (signedHeaderData) {
    var crxId = firstField(pbFields(signedHeaderData), 1)
    if (crxId && crxId.length >= 16) declaredId = idFromKeyHash(crxId)
  }

  return {
    format: 'crx3',
    zipOffset: headerEnd,
    publicKey: publicKey,
    signature: signature,
    signedHeaderData: signedHeaderData,
    declaredId: declaredId,
    algorithm: primary ? primary.algorithm : null,
    proofs: proofs,
  }
}

export async function extensionIdFor(publicKey) {
  var digest = await crypto.subtle.digest('SHA-256', publicKey)
  return idFromKeyHash(new Uint8Array(digest))
}

// ─────────────────────────────────────────────────────────────────── ZIP

// The EOCD is the last thing in the file except for an optional comment of up
// to 65535 bytes, so it has to be found by scanning backwards. Reading it as
// "the last 22 bytes" works on most files and fails on any archive with a
// comment, which is how this bug usually ships.
function findEocd(bytes, from) {
  var dv = view(bytes)
  var earliest = Math.max(from, bytes.length - (22 + 0xffff))
  for (var i = bytes.length - 22; i >= earliest; i--) {
    if (dv.getUint32(i, true) === EOCD_SIG) return i
  }
  return -1
}

function dosDate(date, time) {
  if (!date && !time) return null
  var day = date & 0x1f
  var month = (date >> 5) & 0x0f
  var year = ((date >> 9) & 0x7f) + 1980
  if (!day || !month || month > 12) return null
  return new Date(year, month - 1, day, (time >> 11) & 0x1f, (time >> 5) & 0x3f, (time & 0x1f) * 2)
}

// ZIP64 puts the real 64-bit sizes in an extra field, present only for the
// values that overflowed. Order is fixed: uncompressed, compressed, offset.
function readZip64Extra(extra, entry) {
  var dv = view(extra)
  var at = 0
  while (at + 4 <= extra.length) {
    var id = dv.getUint16(at, true)
    var size = dv.getUint16(at + 2, true)
    var body = at + 4
    if (id === 0x0001) {
      var cursor = body
      if (entry.size === 0xffffffff && cursor + 8 <= extra.length) {
        entry.size = Number(dv.getBigUint64(cursor, true)); cursor += 8
      }
      if (entry.compressedSize === 0xffffffff && cursor + 8 <= extra.length) {
        entry.compressedSize = Number(dv.getBigUint64(cursor, true)); cursor += 8
      }
      if (entry.localOffset === 0xffffffff && cursor + 8 <= extra.length) {
        entry.localOffset = Number(dv.getBigUint64(cursor, true))
      }
      return
    }
    at = body + size
  }
}

export function readZip(bytes, zipOffset) {
  var start = zipOffset || 0
  var eocdAt = findEocd(bytes, start)
  if (eocdAt < 0) {
    throw new Error('Could not find the end of this archive. The file is either truncated or not a ZIP.')
  }

  var dv = view(bytes)
  var total = dv.getUint16(eocdAt + 10, true)
  var cdSize = dv.getUint32(eocdAt + 12, true)
  var cdOffset = dv.getUint32(eocdAt + 16, true)
  var commentLen = dv.getUint16(eocdAt + 20, true)

  // Sentinel values mean the real numbers live in the ZIP64 record, reached
  // through a locator that sits immediately before the classic EOCD.
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    var locAt = eocdAt - 20
    if (locAt >= start && dv.getUint32(locAt, true) === ZIP64_LOCATOR_SIG) {
      var z64At = start + Number(dv.getBigUint64(locAt + 8, true))
      if (z64At >= 0 && z64At + 56 <= bytes.length && dv.getUint32(z64At, true) === ZIP64_EOCD_SIG) {
        total = Number(dv.getBigUint64(z64At + 32, true))
        cdSize = Number(dv.getBigUint64(z64At + 40, true))
        cdOffset = Number(dv.getBigUint64(z64At + 48, true))
      }
    }
  }

  var entries = []
  var at = start + cdOffset
  for (var i = 0; i < total; i++) {
    if (at + 46 > bytes.length || dv.getUint32(at, true) !== CD_SIG) break
    var flags = dv.getUint16(at + 8, true)
    var method = dv.getUint16(at + 10, true)
    var nameLen = dv.getUint16(at + 28, true)
    var extraLen = dv.getUint16(at + 30, true)
    var commentFieldLen = dv.getUint16(at + 32, true)
    var nameBytes = bytes.subarray(at + 46, at + 46 + nameLen)
    // Bit 11 promises UTF-8. Plenty of packers omit it while writing UTF-8
    // anyway, so decode as UTF-8 either way and let replacement chars show.
    var name = new TextDecoder('utf-8').decode(nameBytes)
    var encrypted = (flags & 1) === 1

    var entry = {
      name: name,
      method: method,
      flags: flags,
      crc: dv.getUint32(at + 16, true),
      compressedSize: dv.getUint32(at + 20, true),
      size: dv.getUint32(at + 24, true),
      localOffset: dv.getUint32(at + 42, true),
      modified: dosDate(dv.getUint16(at + 14, true), dv.getUint16(at + 12, true)),
      isDirectory: name.charAt(name.length - 1) === '/',
      encrypted: encrypted,
      supported: !encrypted && (method === METHOD_STORE || method === METHOD_DEFLATE),
    }
    if (extraLen) readZip64Extra(bytes.subarray(at + 46 + nameLen, at + 46 + nameLen + extraLen), entry)
    entries.push(entry)
    at += 46 + nameLen + extraLen + commentFieldLen
  }

  return {
    entries: entries,
    comment: commentLen ? new TextDecoder('utf-8').decode(bytes.subarray(eocdAt + 22, eocdAt + 22 + commentLen)) : '',
  }
}

// ───────────────────────────────────────────────────────────── inflation

export function hasInflate() {
  return typeof DecompressionStream !== 'undefined'
}

export function openArchive(bytes) {
  var crx = parseCrx(bytes)
  var zip = readZip(bytes, crx.zipOffset)
  return { crx: crx, entries: zip.entries, comment: zip.comment, bytes: bytes, zipOffset: crx.zipOffset }
}

// The central directory says where the local header is, but the local header's
// extra field can be a different length from the central one, so the data
// offset has to come from the local header itself.
function dataRange(archive, entry) {
  var bytes = archive.bytes
  var at = archive.zipOffset + entry.localOffset
  var dv = view(bytes)
  if (at + 30 > bytes.length || dv.getUint32(at, true) !== ZIP_LOCAL) return null
  var nameLen = dv.getUint16(at + 26, true)
  var extraLen = dv.getUint16(at + 28, true)
  var from = at + 30 + nameLen + extraLen
  var to = from + entry.compressedSize
  if (to > bytes.length) return null
  return { from: from, to: to }
}

async function inflateRaw(compressed) {
  var stream = new DecompressionStream('deflate-raw')
  var writer = stream.writable.getWriter()
  writer.write(compressed)
  writer.close()
  var reader = stream.readable.getReader()
  var chunks = []
  var total = 0
  for (;;) {
    var step = await reader.read()
    if (step.done) break
    chunks.push(step.value)
    total += step.value.length
  }
  var out = new Uint8Array(total)
  var at = 0
  for (var i = 0; i < chunks.length; i++) { out.set(chunks[i], at); at += chunks[i].length }
  return out
}

export async function readEntry(archive, entry) {
  var fail = function (message) { return { bytes: null, crcOk: false, error: message } }

  if (entry.isDirectory) return fail('This is a folder, not a file.')
  if (entry.encrypted) return fail('This entry is password-protected, so its contents cannot be read.')
  if (entry.method !== METHOD_STORE && entry.method !== METHOD_DEFLATE) {
    return fail('This entry uses compression method ' + entry.method + ', which browsers cannot decompress.')
  }

  var range = dataRange(archive, entry)
  if (!range) return fail('This entry points outside the archive. The file is probably truncated.')

  var stored = archive.bytes.subarray(range.from, range.to)
  var raw
  if (entry.method === METHOD_STORE) {
    raw = stored
  } else {
    if (!hasInflate()) {
      return fail('This browser cannot decompress archives. Chrome 103, Safari 16.4 or Firefox 113 and newer can.')
    }
    try {
      raw = await inflateRaw(stored)
    } catch (e) {
      return fail('This entry is compressed in a way that failed to decompress. It may be corrupt.')
    }
  }

  return { bytes: raw, crcOk: crc32(raw) === entry.crc, error: null }
}

// ──────────────────────────────────────────────────── signature verifying

// CRX3 signs a framed payload rather than the archive alone: a fixed prefix,
// the length of the signed header, the signed header, then the ZIP. Signing
// the ZIP alone would let anyone move a signature onto a different header.
var CRX3_SIGN_PREFIX = new Uint8Array([
  0x43, 0x52, 0x58, 0x33, 0x20, 0x53, 0x69, 0x67,
  0x6e, 0x65, 0x64, 0x44, 0x61, 0x74, 0x61, 0x00,
])

function signedPayload(archive) {
  var crx = archive.crx
  var zip = archive.bytes.subarray(archive.zipOffset)
  // CRX2 signs the archive bytes directly.
  if (crx.format === 'crx2') return zip
  var header = crx.signedHeaderData || new Uint8Array(0)
  var lengthField = new Uint8Array(4)
  new DataView(lengthField.buffer).setUint32(0, header.length, true)
  var out = new Uint8Array(CRX3_SIGN_PREFIX.length + 4 + header.length + zip.length)
  var at = 0
  out.set(CRX3_SIGN_PREFIX, at); at += CRX3_SIGN_PREFIX.length
  out.set(lengthField, at); at += 4
  out.set(header, at); at += header.length
  out.set(zip, at)
  return out
}

// Of the several keys a CRX3 header can carry, exactly one establishes the
// extension's identity: the one whose SHA-256 is the crx_id in the signed
// header. Find it rather than assuming it comes first.
async function selectProof(crx) {
  var usable = (crx.proofs || []).filter(function (p) { return p.publicKey && p.signature })
  if (!usable.length) return null

  if (crx.declaredId) {
    for (var i = 0; i < usable.length; i++) {
      try {
        var id = await extensionIdFor(usable[i].publicKey)
        if (id === crx.declaredId) return { proof: usable[i], derivedId: id }
      } catch (e) { /* try the next proof */ }
    }
  }

  // No key hashes to the declared ID. Fall back to the primary proof and let
  // the caller report the mismatch — that is the repack case worth surfacing.
  var fallback = null
  for (var j = 0; j < usable.length; j++) {
    if (usable[j].algorithm === 'rsa') { fallback = usable[j]; break }
  }
  if (!fallback) fallback = usable[0]
  var derived = null
  try {
    derived = await extensionIdFor(fallback.publicKey)
  } catch (e) { /* leave null */ }
  return { proof: fallback, derivedId: derived }
}

export async function verifyArchive(archive, expectedId) {
  var crx = archive.crx
  var result = {
    signature: 'unsigned',
    derivedId: null,
    declaredId: crx.declaredId,
    idMatchesKey: false,
    matchesExpected: null,
    proofCount: (crx.proofs || []).length,
  }

  var selected = await selectProof(crx)
  if (!selected) return result

  result.derivedId = selected.derivedId
  result.idMatchesKey = !!result.derivedId && (!crx.declaredId || crx.declaredId === result.derivedId)

  if (expectedId) {
    var wanted = String(expectedId).toLowerCase()
    result.matchesExpected = !!result.derivedId && result.derivedId === wanted
  }

  // Saying "invalid" about an algorithm we cannot check would be a lie that
  // reads as an accusation, so ECDSA gets its own state.
  if (selected.proof.algorithm !== 'rsa') {
    result.signature = 'unsupported'
    return result
  }

  try {
    var key = await crypto.subtle.importKey(
      'spki',
      selected.proof.publicKey,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    )
    var ok = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5', key, selected.proof.signature, signedPayload(archive),
    )
    result.signature = ok ? 'valid' : 'invalid'
  } catch (e) {
    result.signature = 'unsupported'
  }

  return result
}

// ─────────────────────────────────────────────────────── source parsing

// Extension IDs use only a-p because they are a hex hash rewritten into
// letters, so anything outside that range is not an ID and should be rejected
// rather than sent to the store as a guess.
var EXTENSION_ID = /^[a-p]{32}$/

export function parseExtensionSource(input) {
  var raw = String(input || '').trim()
  if (!raw) return null

  var bare = raw.toLowerCase()
  if (EXTENSION_ID.test(bare)) return { kind: 'chrome', id: bare, slug: null, url: null }

  if (!/^https?:\/\//i.test(raw)) {
    // Only treat it as a URL if it plausibly is one. A typo'd ID should be
    // rejected, not silently sent to the proxy as https://<typo>.
    if (!/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(raw)) return null
    raw = 'https://' + raw
  }

  var url
  try {
    url = new URL(raw)
  } catch (e) {
    return null
  }
  if (url.protocol !== 'https:') return null

  var host = url.hostname.toLowerCase()
  var path = url.pathname

  var storeMatch = path.match(/\/detail\/[^/]+\/([a-p]{32})/i)
  if (host === 'chromewebstore.google.com' || host === 'chrome.google.com') {
    if (storeMatch) return { kind: 'chrome', id: storeMatch[1].toLowerCase(), slug: null, url: null }
  }
  if (host === 'microsoftedge.microsoft.com' && storeMatch) {
    return { kind: 'edge', id: storeMatch[1].toLowerCase(), slug: null, url: null }
  }
  var amo = path.match(/\/(?:firefox|android)\/addon\/([^/]+)/i)
  if (host === 'addons.mozilla.org' && amo) {
    return { kind: 'firefox', id: null, slug: decodeURIComponent(amo[1]), url: null }
  }

  return { kind: 'url', id: null, slug: null, url: url.href }
}
