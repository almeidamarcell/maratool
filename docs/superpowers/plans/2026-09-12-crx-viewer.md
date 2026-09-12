# CRX Viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship `/crx-viewer` — open a Chrome extension from a local file or a Web Store ID, explain its permissions in plain English, and browse every file inside it.

**Architecture:** Two pure, unit-tested modules (`crx-core.js` parses the CRX container and the ZIP inside it; `crx-manifest.js` turns `manifest.json` into a report), one DOM module that draws the UI, and a separate Cloudflare Worker that proxies store downloads because the store sends no CORS headers.

**Tech Stack:** Vanilla ES modules bundled by Astro, `DecompressionStream('deflate-raw')` for inflation, WebCrypto for signature verification, vitest for the core tests, Cloudflare Workers for the proxy. No new npm dependencies.

**Spec:** `docs/superpowers/specs/2026-09-12-crx-viewer-design.md`

## Global Constraints

- **No new npm dependencies.** Not for ZIP, not for highlighting, not for protobuf. `package.json` is unchanged by this work.
- **`src/tools/*` files import only from `src/tools/*`.** No framework, no bundler magic.
- **Astro script tag is `<script src="../tools/crx-viewer.js"></script>`** with no `type="module"`. Adding `type="module"` makes the bundle 404 in production.
- **Every `<style>` on the page is `<style is:global>`.** The tree, the viewer and the search results are built by JS and never receive Astro's scoping attribute.
- **Every filename from the archive goes through `escapeHtml`** before touching `innerHTML`. Archive contents are attacker-controlled.
- **Visibility is `setVisible(el, bool)` from `tool-utils.js`,** never `el.style.display` alone. Global CSS carries `[hidden] { display: none !important }`.
- **Copy buttons use `attachCopyButton` / `copyWithFeedback`** from `tool-utils.js`. Downloads use `downloadBlob`.
- **The tool container carries a `min-height`** so the page does not shift when JS loads.
- **The reference implementation this tool competes with is never named** in code, comments, commit messages, or page copy.
- Design tokens only: `--bg`, `--bg-soft`, `--bg-hover`, `--border`, `--text`, `--text-2`, `--text-3`, `--accent` (`#c4553a`), `--radius` (6px), Fira Mono for code and data.
- Signature states are exactly `valid` / `invalid` / `unsigned` / `unsupported`. Never report `invalid` for a signature algorithm we cannot check.

## File Structure

| File | Responsibility |
|---|---|
| `src/tools/crx-core.js` | CRX container + ZIP reading. Pure, no DOM. |
| `src/tools/crx-core.test.js` | Builds CRX/ZIP bytes in-process and drives the above. |
| `src/tools/crx-manifest.js` | `manifest.json` → permission explanations + observations. Pure, no DOM. |
| `src/tools/crx-manifest.test.js` | MV2/MV3 manifests, unknown permissions, malformed input. |
| `src/tools/crx-highlight.js` | Tokenizer for JS/JSON/CSS/HTML + re-indenter. Pure, no DOM. |
| `src/tools/crx-highlight.test.js` | Token boundaries and escaping. |
| `src/tools/crx-viewer.js` | All DOM: dropzone, URL field, header card, tree, viewer, search, downloads. |
| `src/pages/crx-viewer.astro` | SEO block, schema, ToolShell, markup skeleton, global CSS. |
| `src/pages/blog/crx-viewer.astro` | Guide post with `BlogToolEmbed`. |
| `src/data/tools.ts` | Registry entry. |
| `worker-crx/src/index.js` | Store download proxy. |
| `worker-crx/wrangler.toml` | Worker config. |

Split rationale: the highlighter is its own file because it is pure, testable, and would otherwise push `crx-viewer.js` past the size where edits get unreliable. `crx-core.js` stays one file because container parsing and ZIP reading are used together and change together.

---

### Task 1: CRC-32 and the extension-ID alphabet

The two smallest pure functions, both with real test vectors. They come first because later tasks assert against them.

**Files:**
- Create: `src/tools/crx-core.js`
- Test: `src/tools/crx-core.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `crc32(bytes: Uint8Array) => number` (unsigned), `idFromKeyHash(hash: Uint8Array) => string` (32 chars, a-p).

- [ ] **Step 1: Write the failing test**

```js
import { describe, it, expect } from 'vitest'
import { crc32, idFromKeyHash } from './crx-core.js'

const bytesOf = (s) => new TextEncoder().encode(s)

describe('crc32', () => {
  it('matches the known vector for "hello world"', () => {
    expect(crc32(bytesOf('hello world'))).toBe(0x0d4a1185)
  })
  it('is 0 for empty input', () => {
    expect(crc32(new Uint8Array(0))).toBe(0)
  })
  it('stays unsigned for input that sets the high bit', () => {
    expect(crc32(bytesOf('a'))).toBe(0xe8b7be43)
  })
})

describe('idFromKeyHash', () => {
  it('maps hex digits 0-f onto letters a-p', () => {
    const hash = new Uint8Array([0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef,
                                 0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef])
    expect(idFromKeyHash(hash)).toBe('abcdefghijklmnopabcdefghijklmnop')
  })
  it('uses only the first 16 bytes of the hash', () => {
    const short = new Uint8Array(16).fill(0)
    const long = new Uint8Array(32).fill(0)
    expect(idFromKeyHash(long)).toBe(idFromKeyHash(short))
  })
  it('always returns 32 characters in the a-p range', () => {
    const hash = new Uint8Array(32)
    for (let i = 0; i < 32; i++) hash[i] = i * 7
    expect(idFromKeyHash(hash)).toMatch(/^[a-p]{32}$/)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tools/crx-core.test.js`
Expected: FAIL — "Failed to resolve import './crx-core.js'"

- [ ] **Step 3: Write minimal implementation**

```js
// Reads the CRX container format and the ZIP archive inside it. Pure: no DOM,
// no imports. Written from the published CRX (Cr24) and ZIP APPNOTE formats.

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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/tools/crx-core.test.js`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add src/tools/crx-core.js src/tools/crx-core.test.js
git commit -m "feat(crx): CRC-32 and extension-ID derivation"
```

---

### Task 2: CRX container detection and header parsing

**Files:**
- Modify: `src/tools/crx-core.js`
- Test: `src/tools/crx-core.test.js`

**Interfaces:**
- Consumes: `idFromKeyHash` from Task 1.
- Produces:
  - `detectFormat(bytes) => 'crx2' | 'crx3' | 'zip' | 'unknown'`
  - `parseCrx(bytes) => { format, zipOffset, publicKey: Uint8Array|null, signature: Uint8Array|null, signedHeaderData: Uint8Array|null, declaredId: string|null, algorithm: 'rsa'|'ecdsa'|null }`
  - `extensionIdFor(publicKey) => Promise<string>`
  - `parseCrx` throws `Error` with a user-facing message on truncated input.

- [ ] **Step 1: Write the failing test**

Append to `src/tools/crx-core.test.js`:

```js
import { detectFormat, parseCrx, extensionIdFor } from './crx-core.js'

// --- byte builders -------------------------------------------------------
function u32le(n) {
  const b = new Uint8Array(4)
  new DataView(b.buffer).setUint32(0, n, true)
  return b
}
function concat(parts) {
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
// protobuf length-delimited field
function pbBytes(field, payload) {
  const key = []
  let k = (field << 3) | 2
  while (k > 0x7f) { key.push((k & 0x7f) | 0x80); k >>>= 7 }
  key.push(k)
  const len = []
  let l = payload.length
  do { const byte = l & 0x7f; l >>>= 7; len.push(l > 0 ? byte | 0x80 : byte) } while (l > 0)
  return concat([new Uint8Array(key), new Uint8Array(len), payload])
}
const CR24 = new Uint8Array([0x43, 0x72, 0x32, 0x34])
const PK = new Uint8Array([0x50, 0x4b, 0x03, 0x04])

function makeCrx2(pubKey, sig, zip) {
  return concat([CR24, u32le(2), u32le(pubKey.length), u32le(sig.length), pubKey, sig, zip])
}
function makeCrx3(pubKey, sig, crxId, zip) {
  const proof = concat([pbBytes(1, pubKey), pbBytes(2, sig)])
  const signedData = pbBytes(1, crxId)
  const header = concat([pbBytes(2, proof), pbBytes(10000, signedData)])
  return concat([CR24, u32le(3), u32le(header.length), header, zip])
}

describe('detectFormat', () => {
  it('recognises a CRX2 container', () => {
    expect(detectFormat(makeCrx2(new Uint8Array(4), new Uint8Array(4), PK))).toBe('crx2')
  })
  it('recognises a CRX3 container', () => {
    expect(detectFormat(makeCrx3(new Uint8Array(4), new Uint8Array(4), new Uint8Array(16), PK))).toBe('crx3')
  })
  it('recognises a bare ZIP, which is how .zip and .xpi work', () => {
    expect(detectFormat(PK)).toBe('zip')
  })
  it('rejects a store page saved as .crx', () => {
    expect(detectFormat(new TextEncoder().encode('<!DOCTYPE html><html>'))).toBe('unknown')
  })
  it('rejects input too short to hold a magic number', () => {
    expect(detectFormat(new Uint8Array([0x43, 0x72]))).toBe('unknown')
  })
})

describe('parseCrx', () => {
  it('pulls key, signature and ZIP offset out of a CRX2', () => {
    const key = new Uint8Array([1, 2, 3, 4, 5])
    const sig = new Uint8Array([9, 9, 9])
    const out = parseCrx(makeCrx2(key, sig, PK))
    expect(out.format).toBe('crx2')
    expect(Array.from(out.publicKey)).toEqual([1, 2, 3, 4, 5])
    expect(Array.from(out.signature)).toEqual([9, 9, 9])
    expect(out.zipOffset).toBe(16 + 5 + 3)
    expect(out.declaredId).toBe(null)
  })

  it('walks the CRX3 protobuf header for key, signature and declared id', () => {
    const key = new Uint8Array([7, 7, 7, 7])
    const sig = new Uint8Array([8, 8])
    const crxId = new Uint8Array(16).fill(0x01)
    const out = parseCrx(makeCrx3(key, sig, crxId, PK))
    expect(out.format).toBe('crx3')
    expect(Array.from(out.publicKey)).toEqual([7, 7, 7, 7])
    expect(Array.from(out.signature)).toEqual([8, 8])
    expect(out.algorithm).toBe('rsa')
    expect(out.declaredId).toBe('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')
    expect(out.signedHeaderData).not.toBe(null)
  })

  it('reports ecdsa separately so it is never called an invalid signature', () => {
    const proof = concat([pbBytes(1, new Uint8Array([1])), pbBytes(2, new Uint8Array([2]))])
    const header = concat([pbBytes(3, proof), pbBytes(10000, pbBytes(1, new Uint8Array(16)))])
    const bytes = concat([CR24, u32le(3), u32le(header.length), header, PK])
    expect(parseCrx(bytes).algorithm).toBe('ecdsa')
  })

  it('treats a bare ZIP as offset zero with no signature', () => {
    const out = parseCrx(PK)
    expect(out.format).toBe('zip')
    expect(out.zipOffset).toBe(0)
    expect(out.publicKey).toBe(null)
  })

  it('throws a readable error on a truncated CRX2 body', () => {
    const truncated = concat([CR24, u32le(2), u32le(9999), u32le(9999)])
    expect(() => parseCrx(truncated)).toThrow(/truncated/i)
  })

  it('throws a readable error on a CRX3 header longer than the file', () => {
    const truncated = concat([CR24, u32le(3), u32le(9999)])
    expect(() => parseCrx(truncated)).toThrow(/truncated/i)
  })

  it('throws on an unknown container rather than guessing', () => {
    expect(() => parseCrx(new TextEncoder().encode('not an archive at all')))
      .toThrow(/not a CRX or ZIP/i)
  })
})

describe('extensionIdFor', () => {
  it('hashes the DER key bytes and returns a 32-char id', async () => {
    const key = new Uint8Array([0x30, 0x82, 0x01, 0x22, 0x05, 0x06, 0x07])
    const id = await extensionIdFor(key)
    expect(id).toMatch(/^[a-p]{32}$/)
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', key))
    expect(id).toBe(idFromKeyHash(digest))
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tools/crx-core.test.js`
Expected: FAIL — `detectFormat is not a function`.

- [ ] **Step 3: Write minimal implementation**

Append to `src/tools/crx-core.js`:

```js
var CRX_MAGIC = 0x34327243 // 'Cr24' read as a little-endian u32
var ZIP_LOCAL = 0x04034b50 // 'PK\x03\x04'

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

// Yields { field, wire, payload } for each length-delimited field, skipping
// the rest. `payload` is a subarray — no copying.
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
      if (at + len.value > bytes.length) throw new Error('This CRX header is truncated.')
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
  var empty = {
    format: format,
    zipOffset: 0,
    publicKey: null,
    signature: null,
    signedHeaderData: null,
    declaredId: null,
    algorithm: null,
  }

  if (format === 'zip') return empty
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
  var rsaProof = firstField(fields, 2)
  var ecdsaProof = firstField(fields, 3)
  var proof = rsaProof || ecdsaProof
  var publicKey = null
  var signature = null
  if (proof) {
    var parts = pbFields(proof)
    publicKey = firstField(parts, 1)
    signature = firstField(parts, 2)
  }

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
    algorithm: rsaProof ? 'rsa' : ecdsaProof ? 'ecdsa' : null,
  }
}

export async function extensionIdFor(publicKey) {
  var digest = await crypto.subtle.digest('SHA-256', publicKey)
  return idFromKeyHash(new Uint8Array(digest))
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/tools/crx-core.test.js`
Expected: PASS, 20 tests.

- [ ] **Step 5: Commit**

```bash
git add src/tools/crx-core.js src/tools/crx-core.test.js
git commit -m "feat(crx): CRX2 and CRX3 container parsing"
```

---

### Task 3: ZIP central directory reading

The central directory is authoritative and sits at the end of the file, so reading it costs one backwards scan instead of streaming the whole archive.

**Files:**
- Modify: `src/tools/crx-core.js`
- Test: `src/tools/crx-core.test.js`

**Interfaces:**
- Consumes: `view`, `crc32` from Tasks 1-2.
- Produces:
  - `readZip(bytes, zipOffset) => { entries, comment }`
  - Each entry: `{ name, method, flags, crc, compressedSize, size, localOffset, modified: Date|null, isDirectory: boolean, encrypted: boolean, supported: boolean }`
  - `readZip` throws on a missing EOCD.

- [ ] **Step 1: Write the failing test**

Append to `src/tools/crx-core.test.js`:

```js
import { readZip } from './crx-core.js'

async function deflateRaw(bytes) {
  const cs = new CompressionStream('deflate-raw')
  const writer = cs.writable.getWriter()
  writer.write(bytes)
  writer.close()
  const reader = cs.readable.getReader()
  const chunks = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
  }
  return concat(chunks)
}

// Builds a real ZIP: local headers + data, then the central directory, then
// the EOCD. `opts.comment` exercises the backwards EOCD scan; `opts.zip64`
// switches the EOCD to sentinel values backed by a ZIP64 record.
async function makeZip(entries, opts) {
  opts = opts || {}
  const enc = new TextEncoder()
  const locals = []
  const centrals = []
  let offset = 0

  for (const e of entries) {
    const nameBytes = enc.encode(e.name)
    const raw = e.data || new Uint8Array(0)
    const method = e.method === undefined ? 8 : e.method
    const stored = method === 8 ? await deflateRaw(raw) : raw
    const crc = e.crcOverride !== undefined ? e.crcOverride : crc32(raw)
    const flags = e.flags || 0

    const lh = new Uint8Array(30 + nameBytes.length)
    const ldv = new DataView(lh.buffer)
    ldv.setUint32(0, 0x04034b50, true)
    ldv.setUint16(4, 20, true)
    ldv.setUint16(6, flags, true)
    ldv.setUint16(8, method, true)
    ldv.setUint16(10, e.time || 0, true)
    ldv.setUint16(12, e.date || 0, true)
    ldv.setUint32(14, crc, true)
    ldv.setUint32(18, stored.length, true)
    ldv.setUint32(22, raw.length, true)
    ldv.setUint16(26, nameBytes.length, true)
    lh.set(nameBytes, 30)
    locals.push(lh, stored)

    const ch = new Uint8Array(46 + nameBytes.length)
    const cdv = new DataView(ch.buffer)
    cdv.setUint32(0, 0x02014b50, true)
    cdv.setUint16(4, 20, true)
    cdv.setUint16(6, 20, true)
    cdv.setUint16(8, flags, true)
    cdv.setUint16(10, method, true)
    cdv.setUint16(12, e.time || 0, true)
    cdv.setUint16(14, e.date || 0, true)
    cdv.setUint32(16, crc, true)
    cdv.setUint32(20, stored.length, true)
    cdv.setUint32(24, raw.length, true)
    cdv.setUint16(28, nameBytes.length, true)
    cdv.setUint32(42, offset, true)
    ch.set(nameBytes, 46)
    centrals.push(ch)
    offset += lh.length + stored.length
  }

  const cd = concat(centrals)
  const body = concat([concat(locals), cd])

  if (!opts.zip64) {
    const comment = opts.comment || new Uint8Array(0)
    const eocd = new Uint8Array(22 + comment.length)
    const edv = new DataView(eocd.buffer)
    edv.setUint32(0, 0x06054b50, true)
    edv.setUint16(8, entries.length, true)
    edv.setUint16(10, entries.length, true)
    edv.setUint32(12, cd.length, true)
    edv.setUint32(16, offset, true)
    edv.setUint16(20, comment.length, true)
    eocd.set(comment, 22)
    return concat([body, eocd])
  }

  // ZIP64: the classic EOCD carries sentinels and the real numbers live in a
  // ZIP64 record found through a locator sitting just before it.
  const z64 = new Uint8Array(56)
  const zdv = new DataView(z64.buffer)
  zdv.setUint32(0, 0x06064b50, true)
  zdv.setBigUint64(4, BigInt(44), true)
  zdv.setUint16(12, 45, true)
  zdv.setUint16(14, 45, true)
  zdv.setBigUint64(24, BigInt(entries.length), true)
  zdv.setBigUint64(32, BigInt(entries.length), true)
  zdv.setBigUint64(40, BigInt(cd.length), true)
  zdv.setBigUint64(48, BigInt(offset), true)

  const loc = new Uint8Array(20)
  const ldv2 = new DataView(loc.buffer)
  ldv2.setUint32(0, 0x07064b50, true)
  ldv2.setBigUint64(8, BigInt(body.length), true)
  ldv2.setUint32(16, 1, true)

  const eocd = new Uint8Array(22)
  const edv = new DataView(eocd.buffer)
  edv.setUint32(0, 0x06054b50, true)
  edv.setUint16(8, 0xffff, true)
  edv.setUint16(10, 0xffff, true)
  edv.setUint32(12, 0xffffffff, true)
  edv.setUint32(16, 0xffffffff, true)
  return concat([body, z64, loc, eocd])
}

describe('readZip', () => {
  it('lists every entry from the central directory', async () => {
    const zip = await makeZip([
      { name: 'manifest.json', data: bytesOf('{"name":"x"}') },
      { name: 'background.js', data: bytesOf('console.log(1)') },
    ])
    const out = readZip(zip, 0)
    expect(out.entries.map((e) => e.name)).toEqual(['manifest.json', 'background.js'])
    expect(out.entries[0].size).toBe(12)
    expect(out.entries[0].method).toBe(8)
  })

  it('finds the EOCD behind a 64 KB archive comment', async () => {
    const comment = new Uint8Array(65535).fill(0x41)
    const zip = await makeZip([{ name: 'a.txt', data: bytesOf('hi') }], { comment })
    expect(readZip(zip, 0).entries).toHaveLength(1)
  })

  it('reads counts and offsets from the ZIP64 record when the EOCD is sentinelled', async () => {
    const zip = await makeZip([{ name: 'big.bin', data: bytesOf('payload') }], { zip64: true })
    const out = readZip(zip, 0)
    expect(out.entries).toHaveLength(1)
    expect(out.entries[0].name).toBe('big.bin')
  })

  it('marks trailing-slash names as directories', async () => {
    const zip = await makeZip([{ name: '_locales/', data: new Uint8Array(0), method: 0 }])
    expect(readZip(zip, 0).entries[0].isDirectory).toBe(true)
  })

  it('marks an entry with the encryption flag as encrypted and unsupported', async () => {
    const zip = await makeZip([{ name: 'secret.js', data: bytesOf('x'), method: 0, flags: 1 }])
    const entry = readZip(zip, 0).entries[0]
    expect(entry.encrypted).toBe(true)
    expect(entry.supported).toBe(false)
  })

  it('keeps an entry with an unsupported compression method but flags it', async () => {
    const zip = await makeZip([{ name: 'odd.bin', data: bytesOf('x'), method: 0 }])
    const patched = new Uint8Array(zip)
    // rewrite the central directory method field to bzip2 (12)
    const cdAt = patched.length - 22 - (46 + 'odd.bin'.length)
    new DataView(patched.buffer).setUint16(cdAt + 10, 12, true)
    const entry = readZip(patched, 0).entries[0]
    expect(entry.method).toBe(12)
    expect(entry.supported).toBe(false)
  })

  it('decodes the DOS timestamp', async () => {
    // 2024-03-15 14:30:00 → date bits (2024-1980)<<9 | 3<<5 | 15, time 14<<11 | 30<<5 | 0
    const date = ((2024 - 1980) << 9) | (3 << 5) | 15
    const time = (14 << 11) | (30 << 5)
    const zip = await makeZip([{ name: 'a.txt', data: bytesOf('x'), date, time }])
    const modified = readZip(zip, 0).entries[0].modified
    expect(modified.getFullYear()).toBe(2024)
    expect(modified.getMonth()).toBe(2)
    expect(modified.getDate()).toBe(15)
    expect(modified.getHours()).toBe(14)
  })

  it('keeps a traversal path as a literal name', async () => {
    const zip = await makeZip([{ name: '../../etc/passwd', data: bytesOf('x'), method: 0 }])
    expect(readZip(zip, 0).entries[0].name).toBe('../../etc/passwd')
  })

  it('throws when there is no EOCD to find', () => {
    expect(() => readZip(bytesOf('this is not a zip file at all'), 0))
      .toThrow(/could not find the end of this archive/i)
  })

  it('reads a ZIP that starts partway into the file, as it does inside a CRX', async () => {
    const zip = await makeZip([{ name: 'manifest.json', data: bytesOf('{}') }])
    const prefixed = concat([new Uint8Array(64).fill(0xaa), zip])
    expect(readZip(prefixed, 64).entries[0].name).toBe('manifest.json')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tools/crx-core.test.js`
Expected: FAIL — `readZip is not a function`.

- [ ] **Step 3: Write minimal implementation**

Append to `src/tools/crx-core.js`:

```js
var EOCD_SIG = 0x06054b50
var ZIP64_EOCD_SIG = 0x06064b50
var ZIP64_LOCATOR_SIG = 0x07064b50
var CD_SIG = 0x02014b50
var METHOD_STORE = 0
var METHOD_DEFLATE = 8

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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/tools/crx-core.test.js`
Expected: PASS, 30 tests.

- [ ] **Step 5: Commit**

```bash
git add src/tools/crx-core.js src/tools/crx-core.test.js
git commit -m "feat(crx): ZIP central directory reader with ZIP64 support"
```

---

### Task 4: Inflating an entry, with CRC verification

**Files:**
- Modify: `src/tools/crx-core.js`
- Test: `src/tools/crx-core.test.js`

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `openArchive(bytes) => { crx, entries, bytes, zipOffset }`
  - `readEntry(archive, entry) => Promise<{ bytes: Uint8Array|null, crcOk: boolean, error: string|null }>`
  - `hasInflate() => boolean`

- [ ] **Step 1: Write the failing test**

Append to `src/tools/crx-core.test.js`:

```js
import { openArchive, readEntry, hasInflate } from './crx-core.js'

describe('readEntry', () => {
  it('inflates a deflated entry back to the original bytes', async () => {
    const body = 'chrome.runtime.onInstalled.addListener(() => {})'
    const zip = await makeZip([{ name: 'bg.js', data: bytesOf(body) }])
    const archive = openArchive(zip)
    const out = await readEntry(archive, archive.entries[0])
    expect(new TextDecoder().decode(out.bytes)).toBe(body)
    expect(out.crcOk).toBe(true)
    expect(out.error).toBe(null)
  })

  it('copies a stored entry without inflating', async () => {
    const zip = await makeZip([{ name: 'a.txt', data: bytesOf('plain'), method: 0 }])
    const archive = openArchive(zip)
    const out = await readEntry(archive, archive.entries[0])
    expect(new TextDecoder().decode(out.bytes)).toBe('plain')
    expect(out.crcOk).toBe(true)
  })

  it('returns the bytes but reports crcOk false when the stored CRC disagrees', async () => {
    const zip = await makeZip([{ name: 'a.txt', data: bytesOf('plain'), method: 0, crcOverride: 0 }])
    const archive = openArchive(zip)
    const out = await readEntry(archive, archive.entries[0])
    expect(new TextDecoder().decode(out.bytes)).toBe('plain')
    expect(out.crcOk).toBe(false)
  })

  it('refuses an encrypted entry with a reason instead of throwing', async () => {
    const zip = await makeZip([{ name: 'e.js', data: bytesOf('x'), method: 0, flags: 1 }])
    const archive = openArchive(zip)
    const out = await readEntry(archive, archive.entries[0])
    expect(out.bytes).toBe(null)
    expect(out.error).toMatch(/password/i)
  })

  it('names the compression method it cannot handle', async () => {
    const archive = openArchive(await makeZip([{ name: 'odd.bin', data: bytesOf('x'), method: 0 }]))
    archive.entries[0].method = 12
    archive.entries[0].supported = false
    const out = await readEntry(archive, archive.entries[0])
    expect(out.bytes).toBe(null)
    expect(out.error).toMatch(/method 12/)
  })

  it('reads an entry out of a real CRX3 container', async () => {
    const zip = await makeZip([{ name: 'manifest.json', data: bytesOf('{"manifest_version":3}') }])
    const crx = makeCrx3(new Uint8Array([1, 2, 3]), new Uint8Array([4]), new Uint8Array(16), zip)
    const archive = openArchive(crx)
    expect(archive.crx.format).toBe('crx3')
    const out = await readEntry(archive, archive.entries[0])
    expect(new TextDecoder().decode(out.bytes)).toBe('{"manifest_version":3}')
  })

  it('reports whether the browser can inflate at all', () => {
    expect(typeof hasInflate()).toBe('boolean')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tools/crx-core.test.js`
Expected: FAIL — `openArchive is not a function`.

- [ ] **Step 3: Write minimal implementation**

Append to `src/tools/crx-core.js`:

```js
var LOCAL_SIG = 0x04034b50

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
  if (at + 30 > bytes.length || dv.getUint32(at, true) !== LOCAL_SIG) return null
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/tools/crx-core.test.js`
Expected: PASS, 37 tests.

- [ ] **Step 5: Commit**

```bash
git add src/tools/crx-core.js src/tools/crx-core.test.js
git commit -m "feat(crx): inflate entries and verify stored CRC-32"
```

---

### Task 5: Signature verification

Three facts, reported separately, because they disagree in the interesting case: a repackaged extension has a valid signature over a key whose ID is not the one you asked for.

**Files:**
- Modify: `src/tools/crx-core.js`
- Test: `src/tools/crx-core.test.js`

**Interfaces:**
- Consumes: `openArchive`, `extensionIdFor`.
- Produces: `verifyArchive(archive, expectedId) => Promise<{ signature, derivedId, declaredId, idMatchesKey, matchesExpected }>` where `signature` is `'valid' | 'invalid' | 'unsigned' | 'unsupported'` and `matchesExpected` is `true | false | null` (null when no ID was asked for).

- [ ] **Step 1: Write the failing test**

Append to `src/tools/crx-core.test.js`:

```js
import { verifyArchive } from './crx-core.js'

const CRX3_PREFIX = new TextEncoder().encode('CRX3 SignedData\0')

async function rsaKeyPair() {
  return crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )
}

describe('verifyArchive', () => {
  it('reports a genuine CRX3 signature as valid and derives a matching id', async () => {
    const pair = await rsaKeyPair()
    const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))
    const zip = await makeZip([{ name: 'manifest.json', data: bytesOf('{"manifest_version":3}') }])

    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', spki))
    const crxId = digest.subarray(0, 16)
    const signedData = pbBytes(1, crxId)
    const payload = concat([CRX3_PREFIX, u32le(signedData.length), signedData, zip])
    const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, payload))

    const archive = openArchive(makeCrx3(spki, sig, crxId, zip))
    const out = await verifyArchive(archive, null)
    expect(out.signature).toBe('valid')
    expect(out.idMatchesKey).toBe(true)
    expect(out.derivedId).toBe(out.declaredId)
    expect(out.matchesExpected).toBe(null)
  })

  it('reports invalid when the ZIP has been altered after signing', async () => {
    const pair = await rsaKeyPair()
    const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))
    const zip = await makeZip([{ name: 'manifest.json', data: bytesOf('{"manifest_version":3}') }])
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', spki))
    const crxId = digest.subarray(0, 16)
    const signedData = pbBytes(1, crxId)
    const payload = concat([CRX3_PREFIX, u32le(signedData.length), signedData, zip])
    const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, payload))

    const tampered = await makeZip([{ name: 'manifest.json', data: bytesOf('{"manifest_version":2}') }])
    const archive = openArchive(makeCrx3(spki, sig, crxId, tampered))
    expect((await verifyArchive(archive, null)).signature).toBe('invalid')
  })

  it('flags a repack: the signature verifies but the id is not the one asked for', async () => {
    const pair = await rsaKeyPair()
    const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))
    const zip = await makeZip([{ name: 'manifest.json', data: bytesOf('{}') }])
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', spki))
    const crxId = digest.subarray(0, 16)
    const signedData = pbBytes(1, crxId)
    const payload = concat([CRX3_PREFIX, u32le(signedData.length), signedData, zip])
    const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, payload))

    const archive = openArchive(makeCrx3(spki, sig, crxId, zip))
    const out = await verifyArchive(archive, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
    expect(out.signature).toBe('valid')
    expect(out.matchesExpected).toBe(false)
  })

  it('calls a bare ZIP unsigned rather than invalid', async () => {
    const archive = openArchive(await makeZip([{ name: 'a.txt', data: bytesOf('x') }]))
    expect((await verifyArchive(archive, null)).signature).toBe('unsigned')
  })

  it('calls an ECDSA-signed CRX unsupported rather than invalid', async () => {
    const zip = await makeZip([{ name: 'a.txt', data: bytesOf('x') }])
    const proof = concat([pbBytes(1, new Uint8Array([1, 2])), pbBytes(2, new Uint8Array([3]))])
    const header = concat([pbBytes(3, proof), pbBytes(10000, pbBytes(1, new Uint8Array(16)))])
    const archive = openArchive(concat([CR24, u32le(3), u32le(header.length), header, zip]))
    expect((await verifyArchive(archive, null)).signature).toBe('unsupported')
  })

  it('reports a CRX2 with a garbage key as unsupported, not a crash', async () => {
    const zip = await makeZip([{ name: 'a.txt', data: bytesOf('x') }])
    const archive = openArchive(makeCrx2(new Uint8Array([1, 2, 3]), new Uint8Array([4, 5]), zip))
    const out = await verifyArchive(archive, null)
    expect(['invalid', 'unsupported']).toContain(out.signature)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tools/crx-core.test.js`
Expected: FAIL — `verifyArchive is not a function`.

- [ ] **Step 3: Write minimal implementation**

Append to `src/tools/crx-core.js`:

```js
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
  var total = CRX3_SIGN_PREFIX.length + 4 + header.length + zip.length
  var out = new Uint8Array(total)
  var at = 0
  out.set(CRX3_SIGN_PREFIX, at); at += CRX3_SIGN_PREFIX.length
  out.set(lengthField, at); at += 4
  out.set(header, at); at += header.length
  out.set(zip, at)
  return out
}

export async function verifyArchive(archive, expectedId) {
  var crx = archive.crx
  var result = {
    signature: 'unsigned',
    derivedId: null,
    declaredId: crx.declaredId,
    idMatchesKey: false,
    matchesExpected: null,
  }

  if (!crx.publicKey || !crx.signature) return result

  try {
    result.derivedId = await extensionIdFor(crx.publicKey)
  } catch (e) {
    result.derivedId = null
  }

  result.idMatchesKey = !!result.derivedId && (!crx.declaredId || crx.declaredId === result.derivedId)

  if (expectedId) {
    var wanted = String(expectedId).toLowerCase()
    result.matchesExpected = !!result.derivedId && result.derivedId === wanted
  }

  // Saying "invalid" about an algorithm we cannot check would be a lie that
  // reads as an accusation, so ECDSA gets its own state.
  if (crx.algorithm !== 'rsa') {
    result.signature = 'unsupported'
    return result
  }

  try {
    var key = await crypto.subtle.importKey(
      'spki',
      crx.publicKey,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    )
    var ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, crx.signature, signedPayload(archive))
    result.signature = ok ? 'valid' : 'invalid'
  } catch (e) {
    result.signature = 'unsupported'
  }

  return result
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/tools/crx-core.test.js`
Expected: PASS, 43 tests.

- [ ] **Step 5: Commit**

```bash
git add src/tools/crx-core.js src/tools/crx-core.test.js
git commit -m "feat(crx): verify CRX signatures and derived extension identity"
```

---

### Task 6: Manifest analysis and the permission dictionary

The substance of the tool. A permission string tells you nothing; one sentence of plain English tells you everything.

**Files:**
- Create: `src/tools/crx-manifest.js`
- Test: `src/tools/crx-manifest.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `PERMISSIONS` — object mapping permission id to a one-sentence explanation.
  - `explainPermission(id) => { id, explanation, known }`
  - `classifyHosts(patterns) => { broad, specific }`
  - `analyzeManifest(json) => report` (see the test for the shape; `json` is a parsed object or a string)

- [ ] **Step 1: Write the failing test**

```js
import { describe, it, expect } from 'vitest'
import { analyzeManifest, explainPermission, classifyHosts, PERMISSIONS } from './crx-manifest.js'

describe('explainPermission', () => {
  it('explains a permission in one plain sentence', () => {
    const out = explainPermission('tabs')
    expect(out.known).toBe(true)
    expect(out.explanation).toMatch(/tab/i)
  })
  it('passes an unknown permission through instead of dropping it', () => {
    const out = explainPermission('someFuturePermission')
    expect(out.known).toBe(false)
    expect(out.id).toBe('someFuturePermission')
    expect(out.explanation).toMatch(/not a permission this tool recognises/i)
  })
  it('treats a URL pattern in the permissions array as a host permission', () => {
    expect(explainPermission('*://*/*').isHost).toBe(true)
  })
  it('covers the permissions that carry real capability', () => {
    for (const id of ['webRequest', 'debugger', 'nativeMessaging', 'cookies', 'proxy', 'management', 'scripting', 'clipboardRead']) {
      expect(PERMISSIONS[id], id).toBeTruthy()
    }
  })
})

describe('classifyHosts', () => {
  it('separates whole-web access from specific sites', () => {
    const out = classifyHosts(['<all_urls>', 'https://example.com/*', '*://*/*'])
    expect(out.broad).toEqual(['<all_urls>', '*://*/*'])
    expect(out.specific).toEqual(['https://example.com/*'])
  })
  it('counts a bare scheme wildcard as broad', () => {
    expect(classifyHosts(['https://*/*']).broad).toHaveLength(1)
  })
  it('returns empty lists for no input', () => {
    expect(classifyHosts(undefined)).toEqual({ broad: [], specific: [] })
  })
})

describe('analyzeManifest', () => {
  const mv3 = {
    manifest_version: 3,
    name: 'Test Extension',
    version: '1.4.2',
    description: 'Does a thing',
    permissions: ['storage', 'tabs', 'webRequest'],
    host_permissions: ['<all_urls>'],
    background: { service_worker: 'sw.js' },
    content_scripts: [{ matches: ['https://mail.google.com/*'], js: ['inject.js'], run_at: 'document_idle' }],
    content_security_policy: { extension_pages: "script-src 'self' 'unsafe-eval'" },
    update_url: 'https://clients2.google.com/service/update2/crx',
  }

  it('reads the headline fields', () => {
    const out = analyzeManifest(mv3)
    expect(out.error).toBe(null)
    expect(out.name).toBe('Test Extension')
    expect(out.version).toBe('1.4.2')
    expect(out.manifestVersion).toBe(3)
  })

  it('accepts a JSON string as well as an object', () => {
    expect(analyzeManifest(JSON.stringify(mv3)).name).toBe('Test Extension')
  })

  it('explains every declared permission', () => {
    const ids = analyzeManifest(mv3).permissions.map((p) => p.id)
    expect(ids).toEqual(['storage', 'tabs', 'webRequest'])
    expect(analyzeManifest(mv3).permissions.every((p) => p.explanation.length > 10)).toBe(true)
  })

  it('classifies host permissions from the MV3 key', () => {
    expect(analyzeManifest(mv3).hostPermissions.broad).toEqual(['<all_urls>'])
  })

  it('takes host permissions out of the MV2 permissions array', () => {
    const out = analyzeManifest({
      manifest_version: 2,
      name: 'Old',
      version: '1',
      permissions: ['tabs', 'https://example.com/*', '<all_urls>'],
    })
    expect(out.permissions.map((p) => p.id)).toEqual(['tabs'])
    expect(out.hostPermissions.broad).toEqual(['<all_urls>'])
    expect(out.hostPermissions.specific).toEqual(['https://example.com/*'])
  })

  it('identifies an MV3 service worker background', () => {
    expect(analyzeManifest(mv3).background).toEqual({ type: 'service_worker', scripts: ['sw.js'] })
  })

  it('identifies an MV2 persistent background page', () => {
    const out = analyzeManifest({ manifest_version: 2, background: { scripts: ['bg.js'], persistent: true } })
    expect(out.background.type).toBe('persistent')
    expect(out.background.scripts).toEqual(['bg.js'])
  })

  it('identifies an MV2 event page', () => {
    const out = analyzeManifest({ manifest_version: 2, background: { scripts: ['bg.js'], persistent: false } })
    expect(out.background.type).toBe('event')
  })

  it('reports no background when there is none', () => {
    expect(analyzeManifest({ manifest_version: 3, name: 'x' }).background.type).toBe('none')
  })

  it('lists content scripts with their match patterns and run stage', () => {
    const cs = analyzeManifest(mv3).contentScripts
    expect(cs).toHaveLength(1)
    expect(cs[0].matches).toEqual(['https://mail.google.com/*'])
    expect(cs[0].js).toEqual(['inject.js'])
    expect(cs[0].runAt).toBe('document_idle')
  })

  it('finds unsafe-eval in an MV3 policy object', () => {
    const out = analyzeManifest(mv3)
    expect(out.csp.unsafeEval).toBe(true)
    expect(out.csp.value).toMatch(/unsafe-eval/)
  })

  it('finds unsafe-eval in an MV2 policy string', () => {
    const out = analyzeManifest({ manifest_version: 2, content_security_policy: "script-src 'self' 'unsafe-eval'" })
    expect(out.csp.unsafeEval).toBe(true)
  })

  it('spots a policy that allows script from a remote origin', () => {
    const out = analyzeManifest({ manifest_version: 2, content_security_policy: "script-src 'self' https://cdn.example.com" })
    expect(out.csp.remoteScript).toBe(true)
  })

  it('observes broad host access and names where it came from', () => {
    const titles = analyzeManifest(mv3).observations.map((o) => o.title)
    expect(titles.some((t) => /every website/i.test(t))).toBe(true)
    const hostObs = analyzeManifest(mv3).observations.find((o) => /every website/i.test(o.title))
    expect(hostObs.source).toBe('host_permissions')
  })

  it('observes network interception from webRequest', () => {
    expect(analyzeManifest(mv3).observations.some((o) => /network/i.test(o.title))).toBe(true)
  })

  it('observes an update URL that is not the Chrome Web Store', () => {
    const out = analyzeManifest({ manifest_version: 3, update_url: 'https://updates.example.com/x.xml' })
    expect(out.observations.some((o) => o.source === 'update_url')).toBe(true)
  })

  it('makes no observation about the ordinary Web Store update URL', () => {
    expect(analyzeManifest(mv3).observations.some((o) => o.source === 'update_url')).toBe(false)
  })

  it('produces no observations for a manifest that only stores data', () => {
    const out = analyzeManifest({ manifest_version: 3, name: 'Quiet', version: '1', permissions: ['storage', 'alarms'] })
    expect(out.observations).toEqual([])
  })

  it('reports unparsable JSON as an error instead of throwing', () => {
    expect(analyzeManifest('{ not json').error).toMatch(/could not be read/i)
  })

  it('reports a JSON array as an error, because a manifest is an object', () => {
    expect(analyzeManifest('[1,2,3]').error).toMatch(/not a manifest/i)
  })

  it('survives a manifest whose permissions key is the wrong type', () => {
    const out = analyzeManifest({ manifest_version: 3, permissions: 'storage' })
    expect(out.error).toBe(null)
    expect(out.permissions).toEqual([])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tools/crx-manifest.test.js`
Expected: FAIL — cannot resolve `./crx-manifest.js`.

- [ ] **Step 3: Write minimal implementation**

Create `src/tools/crx-manifest.js`. The dictionary is the deliverable; write every entry as one sentence in the second person, describing what the extension can do, not what the API is called.

```js
// Turns a parsed manifest.json into something a person can read. Pure: no DOM,
// no imports.

// One sentence per permission, phrased as a capability rather than an API
// name. "activeTab" means nothing; "read and change the page you are looking
// at, but only after you click the extension" is the whole point.
export var PERMISSIONS = {
  'accessibilityFeatures.modify': 'Change your accessibility settings, such as high contrast or the screen reader.',
  'accessibilityFeatures.read': 'Read which accessibility features you have turned on.',
  activeTab: 'Read and change the page you are currently looking at, but only after you click the extension.',
  alarms: 'Schedule code to run later, even when the extension is otherwise idle.',
  audio: 'See and change your audio input and output devices.',
  background: 'Keep running in the background and start with the browser.',
  bookmarks: 'Read, add, change and delete every bookmark you have.',
  browsingData: 'Delete your browsing history, cookies, cache and saved form data.',
  certificateProvider: 'Supply TLS client certificates to the browser.',
  clipboardRead: 'Read whatever you have copied to the clipboard.',
  clipboardWrite: 'Replace the contents of your clipboard.',
  contentSettings: 'Change per-site settings such as whether JavaScript, images or cookies are allowed.',
  contextMenus: 'Add its own items to the right-click menu.',
  cookies: 'Read and change cookies for the sites it has access to, which includes login sessions.',
  debugger: 'Attach the browser debugger to any page, which grants complete control over that page.',
  declarativeContent: 'Act on the contents of a page without being able to read it directly.',
  declarativeNetRequest: 'Block or rewrite network requests using rules the browser applies on its behalf.',
  declarativeNetRequestFeedback: 'See which of its blocking rules matched your requests.',
  declarativeNetRequestWithHostAccess: 'Rewrite requests on the sites it already has permission for.',
  desktopCapture: 'Record your screen, an application window or a tab.',
  documentScan: 'Use attached document scanners.',
  downloads: 'Start downloads and see everything you have downloaded.',
  'downloads.open': 'Open the files you have downloaded.',
  'downloads.shelf': 'Hide the download bar.',
  'downloads.ui': 'Change how the download interface appears.',
  'enterprise.deviceAttributes': 'Read managed device identifiers set by an administrator.',
  'enterprise.hardwarePlatform': 'Read the make and model of the machine.',
  'enterprise.networkingAttributes': 'Read the network configuration of a managed device.',
  'enterprise.platformKeys': 'Use certificates provisioned by an administrator.',
  favicon: 'Read the site icons of pages in your history.',
  fileBrowserHandler: 'Handle files you open from the file manager.',
  fileSystemProvider: 'Present its own storage as a drive in the file manager.',
  fontSettings: 'Read and change your browser font settings.',
  gcm: 'Receive push messages from its developer.',
  geolocation: 'Read your physical location without asking each time.',
  history: 'Read and delete your entire browsing history, including pages it has no site access to.',
  identity: 'Sign you in to its developer using your Google account.',
  'identity.email': 'Read the email address of the Google account signed into the browser.',
  idle: 'Tell when you have stopped using the machine.',
  loginState: 'See whether the session is a normal profile or a sign-in screen.',
  management: 'See, disable and uninstall your other extensions.',
  nativeMessaging: 'Exchange messages with a program installed on your computer, outside the browser sandbox.',
  notifications: 'Show desktop notifications.',
  offscreen: 'Run a hidden document to do work the service worker cannot.',
  pageCapture: 'Save any page you have open as a complete archive file.',
  platformKeys: 'Use client certificates stored on the device.',
  power: 'Stop your screen or system from sleeping.',
  printerProvider: 'Act as a printer.',
  printing: 'Send documents to your printers.',
  printingMetrics: 'Read your printing history.',
  privacy: 'Read and change privacy settings such as autofill, safe browsing and network prediction.',
  processes: 'See the browser processes running and how much they use.',
  proxy: 'Route all of your browser traffic through a server of its choosing.',
  readingList: 'Read and change your reading list.',
  runtime: 'Use basic extension messaging and lifecycle features.',
  scripting: 'Inject scripts and styles into the sites it has permission for.',
  search: 'Run searches through your default search engine.',
  sessions: 'Read and restore your recently closed tabs and windows.',
  sidePanel: 'Show its own panel beside the page.',
  storage: 'Store its own settings and data in the browser.',
  'system.cpu': 'Read your processor make and model.',
  'system.display': 'Read your monitor layout and resolution.',
  'system.memory': 'Read how much memory the machine has.',
  'system.storage': 'Read your drives and how full they are.',
  tabCapture: 'Capture the video and audio of a tab.',
  tabGroups: 'Read and change your tab groups.',
  tabs: 'Read the URL, title and favicon of every open tab, in every window.',
  topSites: 'Read the list of sites you visit most.',
  tts: 'Use the speech synthesiser.',
  ttsEngine: 'Provide speech synthesis to the rest of the browser.',
  unlimitedStorage: 'Store an unlimited amount of data on your machine.',
  vpnProvider: 'Act as a VPN and carry all of your traffic.',
  wallpaper: 'Change the desktop wallpaper.',
  webAuthenticationProxy: 'Intercept and answer security key prompts.',
  webNavigation: 'See every page you navigate to, including the URL, as it happens.',
  webRequest: 'Watch every network request the browser makes on the sites it has access to.',
  webRequestAuthProvider: 'Answer HTTP authentication prompts on your behalf.',
  webRequestBlocking: 'Block or rewrite network requests before they are sent.',
}

// Permissions worth calling out on their own line, with the reason. Everything
// absent from this list is reported without comment, which is the point: a
// tool that flags storage as noteworthy teaches people to ignore it.
var NOTABLE = {
  debugger: 'The debugger API gives complete control of any page, including reading passwords typed into it.',
  nativeMessaging: 'This extension talks to a program installed outside the browser, which the browser cannot sandbox.',
  management: 'This extension can see, disable and uninstall your other extensions.',
  proxy: 'This extension can route all of your browsing through a server it chooses.',
  vpnProvider: 'This extension can carry all of your network traffic.',
  cookies: 'This extension can read cookies, which includes the sessions that keep you logged in.',
  history: 'This extension can read your whole browsing history, not just the sites it has access to.',
  clipboardRead: 'This extension can read anything you copy, including passwords copied out of a manager.',
  desktopCapture: 'This extension can record your screen.',
  tabCapture: 'This extension can record the contents of a tab.',
  pageCapture: 'This extension can save complete copies of the pages you have open.',
  topSites: 'This extension can read the list of sites you visit most.',
  bookmarks: 'This extension can read and change every bookmark you have.',
  privacy: 'This extension can change privacy settings, including safe browsing.',
  webRequest: 'This extension can watch the network requests made by the sites it has access to.',
  webRequestBlocking: 'This extension can block or rewrite requests before they leave the browser.',
  declarativeNetRequest: 'This extension can block or rewrite network requests through browser-applied rules.',
}

var BROAD_HOSTS = /^(<all_urls>|\*:\/\/\*\/\*|\*:\/\/\*\/|https?:\/\/\*\/\*|file:\/\/\*)$/

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function isHostPattern(value) {
  return typeof value === 'string' && (value === '<all_urls>' || value.indexOf('://') !== -1)
}

export function explainPermission(id) {
  if (isHostPattern(id)) {
    return { id: id, explanation: 'Access to ' + id, known: true, isHost: true }
  }
  var known = Object.prototype.hasOwnProperty.call(PERMISSIONS, id)
  return {
    id: id,
    explanation: known ? PERMISSIONS[id] : 'This is not a permission this tool recognises. It may be new, or specific to a fork of Chrome.',
    known: known,
    isHost: false,
  }
}

export function classifyHosts(patterns) {
  var broad = []
  var specific = []
  asArray(patterns).forEach(function (pattern) {
    if (typeof pattern !== 'string') return
    if (BROAD_HOSTS.test(pattern)) broad.push(pattern)
    else specific.push(pattern)
  })
  return { broad: broad, specific: specific }
}

function readBackground(manifest) {
  var bg = manifest.background
  if (!bg || typeof bg !== 'object') return { type: 'none', scripts: [] }
  if (bg.service_worker) return { type: 'service_worker', scripts: [bg.service_worker] }
  var scripts = asArray(bg.scripts)
  if (bg.page) scripts = scripts.concat([bg.page])
  if (!scripts.length) return { type: 'none', scripts: [] }
  return { type: bg.persistent === false ? 'event' : 'persistent', scripts: scripts }
}

function readCsp(manifest) {
  var raw = manifest.content_security_policy
  var value = ''
  if (typeof raw === 'string') value = raw
  else if (raw && typeof raw === 'object') {
    value = [raw.extension_pages, raw.sandbox].filter(Boolean).join(' | ')
  }
  return {
    value: value,
    unsafeEval: /'unsafe-eval'/.test(value),
    unsafeInline: /'unsafe-inline'/.test(value),
    // A script-src naming an http(s) origin lets code arrive from the network
    // after review, which is the mechanism behind most extension takeovers.
    remoteScript: /script-src[^;]*https?:\/\/(?!\s)/.test(value),
  }
}

function readContentScripts(manifest) {
  return asArray(manifest.content_scripts).map(function (cs) {
    return {
      matches: asArray(cs && cs.matches),
      js: asArray(cs && cs.js),
      css: asArray(cs && cs.css),
      runAt: (cs && cs.run_at) || 'document_idle',
      allFrames: !!(cs && cs.all_frames),
    }
  })
}

function observe(report, manifest) {
  var out = []
  var seen = {}

  function add(title, detail, source) {
    if (seen[title]) return
    seen[title] = true
    out.push({ title: title, detail: detail, source: source })
  }

  if (report.hostPermissions.broad.length) {
    add(
      'Can read and change every website you visit',
      'The pattern ' + report.hostPermissions.broad.join(', ') + ' covers the whole web, so page content on any site is readable and modifiable.',
      report.manifestVersion === 3 ? 'host_permissions' : 'permissions',
    )
  }

  report.permissions.forEach(function (p) {
    if (NOTABLE[p.id]) add(NOTABLE[p.id], p.explanation, 'permissions')
  })

  report.contentScripts.forEach(function (cs) {
    var broad = classifyHosts(cs.matches).broad
    if (broad.length) {
      add(
        'Injects a script into every page you open',
        'A content script matching ' + broad.join(', ') + ' runs on every site, without you clicking anything.',
        'content_scripts',
      )
    }
  })

  if (report.csp.unsafeEval) {
    add(
      "Allows 'unsafe-eval'",
      'The extension can build and run code from strings at runtime, so what it executes is not fully visible in its source.',
      'content_security_policy',
    )
  }
  if (report.csp.remoteScript) {
    add(
      'Allows script loaded from a remote origin',
      'Code can arrive from the network after the extension was reviewed, so the published source is not necessarily what runs.',
      'content_security_policy',
    )
  }

  var connectable = manifest.externally_connectable
  if (connectable && classifyHosts(asArray(connectable.matches)).broad.length) {
    add(
      'Any website can send it messages',
      'externally_connectable matches every site, so any page can talk to this extension.',
      'externally_connectable',
    )
  }

  if (report.updateUrl && report.updateUrl.indexOf('clients2.google.com') === -1) {
    add(
      'Updates come from outside the Chrome Web Store',
      'Updates are fetched from ' + report.updateUrl + ', so new versions are not subject to store review.',
      'update_url',
    )
  }

  return out
}

export function analyzeManifest(json) {
  var manifest = json
  if (typeof json === 'string') {
    try {
      manifest = JSON.parse(json)
    } catch (e) {
      return { error: 'This extension\'s manifest.json could not be read as JSON.' }
    }
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { error: 'This file is not a manifest: the top level is not a JSON object.' }
  }

  var declared = asArray(manifest.permissions)
  var hostsFromPermissions = declared.filter(isHostPattern)
  var plainPermissions = declared.filter(function (p) { return typeof p === 'string' && !isHostPattern(p) })

  var report = {
    error: null,
    name: typeof manifest.name === 'string' ? manifest.name : '',
    version: typeof manifest.version === 'string' ? manifest.version : '',
    description: typeof manifest.description === 'string' ? manifest.description : '',
    manifestVersion: Number(manifest.manifest_version) || null,
    defaultLocale: manifest.default_locale || '',
    homepageUrl: manifest.homepage_url || '',
    updateUrl: manifest.update_url || '',
    hasKey: !!manifest.key,
    permissions: plainPermissions.map(explainPermission),
    optionalPermissions: asArray(manifest.optional_permissions)
      .filter(function (p) { return typeof p === 'string' })
      .map(explainPermission),
    hostPermissions: classifyHosts(hostsFromPermissions.concat(asArray(manifest.host_permissions))),
    optionalHostPermissions: classifyHosts(asArray(manifest.optional_host_permissions)),
    contentScripts: readContentScripts(manifest),
    background: readBackground(manifest),
    csp: readCsp(manifest),
    webAccessibleResources: asArray(manifest.web_accessible_resources),
    externallyConnectable: manifest.externally_connectable ? asArray(manifest.externally_connectable.matches) : [],
    observations: [],
  }

  report.observations = observe(report, manifest)
  return report
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/tools/crx-manifest.test.js`
Expected: PASS, 25 tests.

- [ ] **Step 5: Commit**

```bash
git add src/tools/crx-manifest.js src/tools/crx-manifest.test.js
git commit -m "feat(crx): manifest analysis with plain-English permissions"
```

---

### Task 7: Syntax highlighting and re-indentation

A tokenizer, not a regex pass. The regex-pass version of this fails the first time an extension's code contains `/["']/` or a comment with an apostrophe, and it fails by swallowing the rest of the file into a string.

**Files:**
- Create: `src/tools/crx-highlight.js`
- Test: `src/tools/crx-highlight.test.js`

**Interfaces:**
- Consumes: `escapeHtml` from `./tool-utils.js`.
- Produces:
  - `languageFor(name) => 'js' | 'json' | 'css' | 'html' | 'text'`
  - `tokenize(text, language) => [{ type, value }]` with `type` in `comment | string | regex | keyword | number | tag | attr | text`
  - `highlight(text, language) => string` (HTML, fully escaped)
  - `reindent(text, language) => string`

- [ ] **Step 1: Write the failing test**

```js
import { describe, it, expect } from 'vitest'
import { languageFor, tokenize, highlight, reindent } from './crx-highlight.js'

describe('languageFor', () => {
  it('maps extensions onto languages', () => {
    expect(languageFor('background.js')).toBe('js')
    expect(languageFor('manifest.json')).toBe('json')
    expect(languageFor('popup.css')).toBe('css')
    expect(languageFor('popup.html')).toBe('html')
    expect(languageFor('LICENSE')).toBe('text')
  })
  it('treats bundled TypeScript sources as js', () => {
    expect(languageFor('content.ts')).toBe('js')
  })
})

describe('highlight', () => {
  it('escapes HTML so archive contents cannot inject markup', () => {
    const out = highlight('var x = "<img src=x onerror=alert(1)>"', 'js')
    expect(out).not.toContain('<img')
    expect(out).toContain('&lt;img')
  })

  it('does not let a quote inside a regex literal open a string', () => {
    const out = highlight("var re = /['\"]/g; var after = 1", 'js')
    // If the regex opened a string, "after" would be swallowed into it.
    expect(out).toContain('after')
    expect(out).toContain('class="tok-regex"')
  })

  it('does not let a quote inside a comment open a string', () => {
    const out = highlight("// it's fine\nvar after = 1", 'js')
    expect(out).toContain('class="tok-comment"')
    expect(out).toContain('after')
  })

  it('does not treat // inside a string as a comment', () => {
    const out = highlight('var url = "https://example.com"', 'js')
    expect(out).not.toContain('tok-comment')
  })

  it('marks keywords', () => {
    expect(highlight('function f() { return 1 }', 'js')).toContain('class="tok-keyword"')
  })

  it('marks numbers', () => {
    expect(highlight('var n = 42', 'js')).toContain('class="tok-number"')
  })

  it('handles an unterminated string without losing the rest of the file', () => {
    const out = highlight('var a = "oops\nvar b = 2', 'js')
    expect(out).toContain('var')
  })

  it('marks JSON strings and numbers', () => {
    const out = highlight('{"manifest_version": 3}', 'json')
    expect(out).toContain('tok-string')
    expect(out).toContain('tok-number')
  })

  it('marks CSS comments without breaking on a URL', () => {
    const out = highlight('/* note */ a { background: url(http://x/y.png) }', 'css')
    expect(out).toContain('tok-comment')
    expect(out).toContain('y.png')
  })

  it('marks HTML tags and comments', () => {
    const out = highlight('<!-- hi --><div class="a">text</div>', 'html')
    expect(out).toContain('tok-comment')
    expect(out).toContain('tok-tag')
  })

  it('returns escaped plain text for an unknown language', () => {
    expect(highlight('a < b', 'text')).toBe('a &lt; b')
  })
})

describe('reindent', () => {
  it('breaks minified JS onto indented lines', () => {
    const out = reindent('function a(){return 1}', 'js')
    expect(out.split('\n').length).toBeGreaterThan(2)
    expect(out).toMatch(/\n {2}return 1/)
  })

  it('does not treat a brace inside a string as structure', () => {
    const out = reindent('var s = "a{b}c";', 'js')
    expect(out).toContain('"a{b}c"')
  })

  it('keeps the semicolons of a for-header on one line', () => {
    const out = reindent('for(var i=0;i<3;i++){x()}', 'js')
    expect(out).toMatch(/for\(var i=0;i<3;i\+\+\)/)
  })

  it('formats JSON through the parser when it is valid', () => {
    expect(reindent('{"a":1}', 'json')).toBe('{\n  "a": 1\n}')
  })

  it('leaves invalid JSON alone rather than mangling it', () => {
    expect(reindent('{"a":', 'json')).toBe('{"a":')
  })

  it('returns other languages untouched', () => {
    expect(reindent('<div></div>', 'html')).toBe('<div></div>')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tools/crx-highlight.test.js`
Expected: FAIL — cannot resolve `./crx-highlight.js`.

- [ ] **Step 3: Write minimal implementation**

```js
// Token-based highlighter for the file viewer. A regex pass over the whole
// source is the usual shortcut and it breaks on real extension code: a regex
// literal holding a quote, or a comment holding an apostrophe, opens a string
// that eats the rest of the file. Walking the text once in order costs about
// the same and cannot make that mistake.

import { escapeHtml } from './tool-utils.js'

var JS_KEYWORDS = ('await break case catch class const continue debugger default delete do else export extends ' +
  'finally for function if import in instanceof let new of return static super switch this throw try typeof ' +
  'var void while with yield async true false null undefined').split(' ')

var JS_KEYWORD_SET = {}
JS_KEYWORDS.forEach(function (k) { JS_KEYWORD_SET[k] = true })

// A slash starts a regex only where a value is expected. After an identifier
// or a closing bracket it is division.
var REGEX_OK_AFTER = { keyword: true, null: true }
var REGEX_OK_PUNCT = '([{,;:=!&|?+-*%~^<>\n'

export function languageFor(name) {
  var lower = String(name || '').toLowerCase()
  if (/\.(js|mjs|cjs|jsx|ts|tsx)$/.test(lower)) return 'js'
  if (/\.(json|webmanifest)$/.test(lower)) return 'json'
  if (/\.css$/.test(lower)) return 'css'
  if (/\.(html?|xhtml|svg|xml)$/.test(lower)) return 'html'
  return 'text'
}

function readQuoted(src, start) {
  var quote = src.charAt(start)
  var i = start + 1
  while (i < src.length) {
    var c = src.charAt(i)
    if (c === '\\') { i += 2; continue }
    if (c === quote) return i + 1
    // A single-quoted or double-quoted string cannot span a line. Stopping at
    // the newline is what keeps one unterminated quote from eating the file.
    if (c === '\n' && quote !== '`') return i
    i++
  }
  return src.length
}

function readRegex(src, start) {
  var i = start + 1
  var inClass = false
  while (i < src.length) {
    var c = src.charAt(i)
    if (c === '\\') { i += 2; continue }
    if (c === '\n') return -1
    if (inClass) { if (c === ']') inClass = false }
    else if (c === '[') inClass = true
    else if (c === '/') { i++; break }
    i++
  }
  if (i > src.length) return -1
  while (i < src.length && /[a-z]/.test(src.charAt(i))) i++
  return i
}

function tokenizeJs(src) {
  var tokens = []
  var i = 0
  var lastMeaningful = null

  function push(type, value) {
    tokens.push({ type: type, value: value })
    if (!/^\s*$/.test(value)) lastMeaningful = tokens[tokens.length - 1]
  }

  function regexAllowed() {
    if (!lastMeaningful) return true
    if (lastMeaningful.type === 'keyword') return true
    if (lastMeaningful.type === 'text') {
      var last = lastMeaningful.value.charAt(lastMeaningful.value.length - 1)
      return REGEX_OK_PUNCT.indexOf(last) !== -1
    }
    return false
  }

  while (i < src.length) {
    var c = src.charAt(i)

    if (c === '/' && src.charAt(i + 1) === '/') {
      var lineEnd = src.indexOf('\n', i)
      if (lineEnd < 0) lineEnd = src.length
      push('comment', src.slice(i, lineEnd))
      i = lineEnd
      continue
    }
    if (c === '/' && src.charAt(i + 1) === '*') {
      var blockEnd = src.indexOf('*/', i + 2)
      blockEnd = blockEnd < 0 ? src.length : blockEnd + 2
      push('comment', src.slice(i, blockEnd))
      i = blockEnd
      continue
    }
    if (c === '"' || c === "'" || c === '`') {
      var strEnd = readQuoted(src, i)
      push('string', src.slice(i, strEnd))
      i = strEnd
      continue
    }
    if (c === '/' && regexAllowed()) {
      var reEnd = readRegex(src, i)
      if (reEnd > 0) {
        push('regex', src.slice(i, reEnd))
        i = reEnd
        continue
      }
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src.charAt(i + 1)))) {
      var numEnd = i
      while (numEnd < src.length && /[0-9a-fx.eE_+-]/.test(src.charAt(numEnd))) {
        // Stop at a sign unless it is part of an exponent.
        var ch = src.charAt(numEnd)
        if ((ch === '+' || ch === '-') && !/[eE]/.test(src.charAt(numEnd - 1))) break
        numEnd++
      }
      push('number', src.slice(i, numEnd))
      i = numEnd
      continue
    }
    if (/[A-Za-z_$]/.test(c)) {
      var wordEnd = i
      while (wordEnd < src.length && /[A-Za-z0-9_$]/.test(src.charAt(wordEnd))) wordEnd++
      var word = src.slice(i, wordEnd)
      push(JS_KEYWORD_SET[word] ? 'keyword' : 'text', word)
      i = wordEnd
      continue
    }
    push('text', c)
    i++
  }
  return tokens
}

function tokenizeJson(src) {
  var tokens = []
  var i = 0
  while (i < src.length) {
    var c = src.charAt(i)
    if (c === '"') {
      var end = readQuoted(src, i)
      tokens.push({ type: 'string', value: src.slice(i, end) })
      i = end
      continue
    }
    if (/[-0-9]/.test(c)) {
      var numEnd = i + 1
      while (numEnd < src.length && /[0-9.eE+-]/.test(src.charAt(numEnd))) numEnd++
      tokens.push({ type: 'number', value: src.slice(i, numEnd) })
      i = numEnd
      continue
    }
    if (/[a-z]/.test(c)) {
      var wordEnd = i
      while (wordEnd < src.length && /[a-z]/.test(src.charAt(wordEnd))) wordEnd++
      var word = src.slice(i, wordEnd)
      tokens.push({ type: /^(true|false|null)$/.test(word) ? 'keyword' : 'text', value: word })
      i = wordEnd
      continue
    }
    tokens.push({ type: 'text', value: c })
    i++
  }
  return tokens
}

function tokenizeCss(src) {
  var tokens = []
  var i = 0
  while (i < src.length) {
    var c = src.charAt(i)
    if (c === '/' && src.charAt(i + 1) === '*') {
      var end = src.indexOf('*/', i + 2)
      end = end < 0 ? src.length : end + 2
      tokens.push({ type: 'comment', value: src.slice(i, end) })
      i = end
      continue
    }
    if (c === '"' || c === "'") {
      var strEnd = readQuoted(src, i)
      tokens.push({ type: 'string', value: src.slice(i, strEnd) })
      i = strEnd
      continue
    }
    if (c === '@') {
      var atEnd = i + 1
      while (atEnd < src.length && /[a-zA-Z-]/.test(src.charAt(atEnd))) atEnd++
      tokens.push({ type: 'keyword', value: src.slice(i, atEnd) })
      i = atEnd
      continue
    }
    if (/[0-9]/.test(c)) {
      var numEnd = i
      while (numEnd < src.length && /[0-9.]/.test(src.charAt(numEnd))) numEnd++
      while (numEnd < src.length && /[a-z%]/.test(src.charAt(numEnd))) numEnd++
      tokens.push({ type: 'number', value: src.slice(i, numEnd) })
      i = numEnd
      continue
    }
    tokens.push({ type: 'text', value: c })
    i++
  }
  return tokens
}

function tokenizeHtml(src) {
  var tokens = []
  var i = 0
  while (i < src.length) {
    if (src.slice(i, i + 4) === '<!--') {
      var end = src.indexOf('-->', i)
      end = end < 0 ? src.length : end + 3
      tokens.push({ type: 'comment', value: src.slice(i, end) })
      i = end
      continue
    }
    if (src.charAt(i) === '<') {
      var tagEnd = i
      var quote = ''
      while (tagEnd < src.length) {
        var ch = src.charAt(tagEnd)
        if (quote) { if (ch === quote) quote = '' }
        else if (ch === '"' || ch === "'") quote = ch
        else if (ch === '>') { tagEnd++; break }
        tagEnd++
      }
      var tag = src.slice(i, tagEnd)
      // Split the tag so attribute values read differently from the tag name.
      var parts = tag.split(/("[^"]*"|'[^']*')/)
      parts.forEach(function (part) {
        if (!part) return
        tokens.push({ type: /^["']/.test(part) ? 'string' : 'tag', value: part })
      })
      i = tagEnd
      continue
    }
    var next = src.indexOf('<', i)
    if (next < 0) next = src.length
    tokens.push({ type: 'text', value: src.slice(i, next) })
    i = next
  }
  return tokens
}

export function tokenize(text, language) {
  var src = String(text == null ? '' : text)
  if (language === 'js') return tokenizeJs(src)
  if (language === 'json') return tokenizeJson(src)
  if (language === 'css') return tokenizeCss(src)
  if (language === 'html') return tokenizeHtml(src)
  return [{ type: 'text', value: src }]
}

export function highlight(text, language) {
  return tokenize(text, language)
    .map(function (t) {
      var escaped = escapeHtml(t.value)
      if (t.type === 'text') return escaped
      return '<span class="tok-' + t.type + '">' + escaped + '</span>'
    })
    .join('')
}

// Indentation only. It does not reflow expressions, reorder anything, or claim
// to be a formatter — the label in the UI says "re-indent" for that reason.
export function reindent(text, language) {
  if (language === 'json') {
    try {
      return JSON.stringify(JSON.parse(text), null, 2)
    } catch (e) {
      return text
    }
  }
  if (language !== 'js' && language !== 'css') return text

  var tokens = tokenize(text, language)
  var out = ''
  var depth = 0
  var parens = 0
  var fresh = true

  function pad() { return new Array(Math.max(0, depth) + 1).join('  ') }
  function write(value) {
    if (fresh) { out += pad(); fresh = false }
    out += value
  }
  function newline() {
    out = out.replace(/[ \t]+$/, '')
    if (out && !/\n$/.test(out)) out += '\n'
    fresh = true
  }

  for (var i = 0; i < tokens.length; i++) {
    var t = tokens[i]
    var v = t.value

    if (t.type === 'text' && /^\s+$/.test(v)) {
      if (!fresh && !/[\s]$/.test(out)) out += ' '
      continue
    }
    if (t.type === 'comment') {
      write(v)
      if (v.slice(0, 2) === '//') newline()
      continue
    }
    if (t.type === 'text' && v === '(') { parens++; write(v); continue }
    if (t.type === 'text' && v === ')') { parens = Math.max(0, parens - 1); write(v); continue }

    // Inside parentheses, a brace or semicolon is an argument or a for-header,
    // not a block. Breaking there turns `for(;;)` into three broken lines.
    if (parens === 0 && t.type === 'text' && v === '{') {
      if (!fresh) out = out.replace(/\s+$/, '') + ' '
      write('{')
      depth++
      newline()
      continue
    }
    if (parens === 0 && t.type === 'text' && v === '}') {
      depth--
      if (!fresh) newline()
      write('}')
      newline()
      continue
    }
    if (parens === 0 && t.type === 'text' && v === ';') {
      write(';')
      newline()
      continue
    }
    write(v)
  }

  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/tools/crx-highlight.test.js`
Expected: PASS, 19 tests. If `reindent` off-by-one whitespace assertions fail, fix the implementation, not the test — the assertions describe the intended output.

- [ ] **Step 5: Commit**

```bash
git add src/tools/crx-highlight.js src/tools/crx-highlight.test.js
git commit -m "feat(crx): tokenizing highlighter and re-indenter"
```

---

### Task 8: The page, the registry entry, and the CSS

Ships a page that renders and passes every SEO invariant, before any tool JS exists. That ordering means a build break here is never confused with a bug in the viewer.

**Files:**
- Create: `src/pages/crx-viewer.astro`
- Modify: `src/data/tools.ts` (add the entry next to the other Developer / Security tools)

**Interfaces:**
- Consumes: nothing.
- Produces: the DOM ids `crx-viewer.js` binds to in Task 9:
  `crx-drop`, `crx-file`, `crx-url`, `crx-url-go`, `crx-error`, `crx-progress`, `crx-progress-text`, `crx-progress-fill`, `crx-result`, `crx-summary`, `crx-manifest`, `crx-tree`, `crx-view`, `crx-view-path`, `crx-view-meta`, `crx-view-body`, `crx-copy`, `crx-reindent`, `crx-download-file`, `crx-download-zip`, `crx-search`, `crx-search-go`, `crx-search-cancel`, `crx-search-results`.

- [ ] **Step 1: Add the registry entry**

In `src/data/tools.ts`, in the Developer block, add:

```ts
  {
    slug: 'crx-viewer',
    name: 'Open CRX File Online',
    emoji: '🧩',
    description: 'Open a Chrome extension file and read what is inside it: the manifest, every permission in plain English, and the full source of every file.',
    category: 'Developer',
    subcategory: 'Security',
    keywords: ['open crx file', 'crx viewer', 'extract crx file', 'crx to zip', 'view chrome extension source code', 'how to open crx file', 'chrome extension manifest viewer', 'unpack crx'],
    live: true,
    blogPost: true,
    tags: ['file-upload', 'no-upload'],
    sitemapFrom: '2026-10-11',
  },
```

- [ ] **Step 2: Create the page**

```astro
---
import Base from '../layouts/Base.astro'
import Layout from '../components/Layout.astro'
import ToolShell from '../components/ToolShell.astro'
import { toBreadcrumbSchema } from '../lib/breadcrumb-schema'

const desc = 'Open a .crx file in your browser: read the manifest, see every permission explained in plain English, browse all the source, and save it as a .zip.'

const seo = {
  title: 'Open CRX File Online — View Chrome Extension Source | maratool',
  description: desc,
  canonical: 'https://maratool.com/crx-viewer',
  schema: {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: 'Open CRX File Online',
    url: 'https://maratool.com/crx-viewer',
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Any',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    description: desc,
  },
  faqSchema: {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      { '@type': 'Question', name: 'What is a .crx file?', acceptedAnswer: { '@type': 'Answer', text: 'A .crx file is a ZIP archive with a signature header bolted on the front. That header is why double-clicking it does nothing and why an archive tool often refuses it. Strip the header and what remains is an ordinary ZIP holding the extension’s manifest.json, scripts, styles and icons.' } },
      { '@type': 'Question', name: 'How do I open a CRX file without installing the extension?', acceptedAnswer: { '@type': 'Answer', text: 'Drop it here. The header is parsed, the ZIP inside is read, and every file is listed for you to read. Nothing is installed and no extension is enabled, which is the point of inspecting one before you trust it.' } },
      { '@type': 'Question', name: 'Can I see the source code of an extension already in the Chrome Web Store?', acceptedAnswer: { '@type': 'Answer', text: 'Yes. Paste the store URL or the 32-character extension ID and the packed extension is fetched and unpacked. Most store extensions ship minified JavaScript, so use the re-indent toggle to make it readable.' } },
      { '@type': 'Question', name: 'Is my file uploaded anywhere?', acceptedAnswer: { '@type': 'Answer', text: 'A file you drop in is parsed in your browser and never leaves your machine. Loading one from the Web Store is different: the store refuses direct browser requests, so that download is routed through our proxy, which passes the bytes through and keeps no copy.' } },
    ],
  },
}

const whatIs = 'Open CRX File Online unpacks a Chrome extension so you can read it. A .crx file is a signed ZIP, so this tool strips the signature header, lists every file inside, translates each requested permission into a plain sentence, and shows the source of any file you click. It also verifies the signature and derives the extension ID from the embedded public key, which is how you tell an original from a repack.'

const howTo = [
  'Drop in a .crx, .zip or .xpi file, or paste a Chrome Web Store URL or extension ID.',
  'Read the permission summary first: it says, in plain English, what the extension can reach.',
  'Click any file in the tree to read its source, or search across every file at once.',
]

const faq = [
  { q: 'What is a .crx file?', a: 'A .crx file is a ZIP archive with a signature header bolted on the front. That header is why double-clicking it does nothing and why an archive tool often refuses it. Strip the header and what remains is an ordinary ZIP holding the extension’s manifest.json, scripts, styles and icons.' },
  { q: 'How do I open a CRX file without installing the extension?', a: 'Drop it here. The header is parsed, the ZIP inside is read, and every file is listed for you to read. Nothing is installed and no extension is enabled, which is the point of inspecting one before you trust it.' },
  { q: 'Can I see the source code of an extension already in the Chrome Web Store?', a: 'Yes. Paste the store URL or the 32-character extension ID and the packed extension is fetched and unpacked. Most store extensions ship minified JavaScript, so use the re-indent toggle to make it readable.' },
  { q: 'Is my file uploaded anywhere?', a: 'A file you drop in is parsed in your browser and never leaves your machine. Loading one from the Web Store is different: the store refuses direct browser requests, so that download is routed through our proxy, which passes the bytes through and keeps no copy.' },
]

const relatedTools = [
  { slug: 'json-formatter', name: 'JSON Formatter' },
  { slug: 'hash-generator', name: 'Hash Generator' },
  { slug: 'jwt-security-checker', name: 'JWT Security Checker' },
]

const breadcrumbs = [
  { label: 'Home', href: '/' },
  { label: 'Developer', href: '/developer' },
  { label: 'Security', href: '/developer/security' },
  { label: 'Open CRX File Online' },
]
---
<Base {...seo} breadcrumbSchema={toBreadcrumbSchema(breadcrumbs, seo.canonical)}>
  <Layout>
    <ToolShell slug="crx-viewer" name="Open CRX File Online" description="Unpack a Chrome extension and read it: the manifest, every permission in plain English, and the source of every file inside." howTo={howTo} faq={faq} relatedTools={relatedTools} breadcrumbs={breadcrumbs} whatIs={whatIs}>
      <div class="tool-container" style="min-height:520px;">
        <div class="crx-input">
          <div class="tool-dropzone" id="crx-drop" role="button" tabindex="0" aria-label="Choose a CRX, ZIP or XPI file">
            <strong>Drop a .crx, .zip or .xpi file</strong>
            <span>or click to choose one. It is read in your browser and never uploaded.</span>
            <input type="file" id="crx-file" accept=".crx,.zip,.xpi,application/zip,application/x-chrome-extension" hidden />
          </div>
          <div class="crx-or">or</div>
          <div class="crx-url-row">
            <label for="crx-url">Load from the Chrome Web Store</label>
            <div class="crx-url-field">
              <input type="text" id="crx-url" placeholder="Store URL or 32-character extension ID" spellcheck="false" autocomplete="off" />
              <button type="button" class="tool-btn" id="crx-url-go">Load</button>
            </div>
            <p class="crx-note">Store downloads are routed through our proxy, because the store blocks browsers from fetching them directly. The proxy passes the bytes through and keeps no copy.</p>
          </div>
        </div>

        <p class="tool-error" id="crx-error" hidden></p>

        <div class="tool-progress" id="crx-progress" hidden>
          <p id="crx-progress-text"></p>
          <div class="tool-progress-bar"><div id="crx-progress-fill" class="tool-progress-fill"></div></div>
        </div>

        <div id="crx-result" hidden>
          <div id="crx-summary" class="crx-summary"></div>
          <div id="crx-manifest" class="crx-manifest"></div>

          <div class="crx-search-row">
            <input type="text" id="crx-search" placeholder="Search every file in this extension" spellcheck="false" autocomplete="off" />
            <button type="button" class="tool-btn" id="crx-search-go">Search</button>
            <button type="button" class="tool-btn crx-btn-quiet" id="crx-search-cancel" hidden>Cancel</button>
            <button type="button" class="tool-btn crx-btn-quiet" id="crx-download-zip">Download as .zip</button>
          </div>
          <div id="crx-search-results" class="crx-search-results" hidden></div>

          <div class="crx-panes">
            <nav id="crx-tree" class="crx-tree" aria-label="Files in this extension"></nav>
            <section id="crx-view" class="crx-view">
              <header class="crx-view-head">
                <code id="crx-view-path">Select a file</code>
                <span id="crx-view-meta"></span>
                <span class="crx-view-actions">
                  <button type="button" class="tool-btn crx-btn-quiet" id="crx-reindent" hidden>Re-indent</button>
                  <button type="button" class="tool-btn crx-btn-quiet" id="crx-download-file" hidden>Download</button>
                  <button type="button" class="tool-btn crx-btn-quiet" id="crx-copy" hidden>Copy</button>
                </span>
              </header>
              <div id="crx-view-body" class="crx-view-body"><p class="crx-empty">Pick a file from the list to read it.</p></div>
            </section>
          </div>
        </div>
      </div>
    </ToolShell>
  </Layout>
</Base>

<style is:global>
  /* Every node below the input row is built by JS, so these rules must be
     global: a scoped <style> adds an attribute selector that JS-created
     elements never carry, and the whole panel silently renders unstyled. */
  .crx-input { display: grid; grid-template-columns: 1fr auto 1fr; gap: 1rem; align-items: center; }
  .crx-input .tool-dropzone { display: flex; flex-direction: column; gap: 0.25rem; }
  .crx-or { color: var(--text-3); font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; }
  .crx-url-row label { display: block; font-size: 13px; color: var(--text-2); margin-bottom: 0.35rem; }
  .crx-url-field { display: flex; gap: 0.5rem; }
  .crx-url-field input { flex: 1; min-width: 0; font-family: 'Fira Mono', monospace; font-size: 13px; padding: 0.5rem 0.6rem; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg); color: var(--text); }
  .crx-note { font-size: 12px; color: var(--text-3); margin: 0.4rem 0 0; line-height: 1.4; }

  .crx-summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 0.75rem; margin: 1.25rem 0; }
  .crx-card { border: 1px solid var(--border); border-radius: var(--radius); padding: 0.7rem 0.8rem; background: var(--bg-soft); }
  .crx-card dt { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-3); margin: 0 0 0.2rem; }
  .crx-card dd { margin: 0; font-family: 'Fira Mono', monospace; font-size: 13px; word-break: break-all; }
  .crx-sig-valid { color: #2f9e44; }
  .crx-sig-invalid { color: #c0264f; }
  .crx-sig-unknown { color: var(--text-2); }

  .crx-manifest { border: 1px solid var(--border); border-radius: var(--radius); padding: 1rem; margin-bottom: 1.25rem; }
  .crx-manifest h3 { margin: 0 0 0.6rem; font-size: 1rem; }
  .crx-manifest h4 { margin: 1.1rem 0 0.5rem; font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-3); }
  .crx-perm-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.45rem; }
  .crx-perm-list li { display: grid; grid-template-columns: minmax(120px, 200px) 1fr; gap: 0.75rem; font-size: 13px; align-items: baseline; }
  .crx-perm-list code { font-family: 'Fira Mono', monospace; font-size: 12px; color: var(--text); word-break: break-all; }
  .crx-perm-list span { color: var(--text-2); line-height: 1.45; }
  .crx-perm-unknown code { color: var(--text-3); }
  .crx-observations { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.6rem; }
  .crx-observations li { border-left: 3px solid var(--accent); padding: 0.15rem 0 0.15rem 0.7rem; }
  .crx-observations strong { display: block; font-size: 13px; }
  .crx-observations span { font-size: 13px; color: var(--text-2); line-height: 1.45; }
  .crx-observations em { font-family: 'Fira Mono', monospace; font-size: 11px; color: var(--text-3); font-style: normal; }
  .crx-quiet-note { font-size: 13px; color: var(--text-2); margin: 0; }

  .crx-search-row { display: flex; gap: 0.5rem; margin-bottom: 0.75rem; flex-wrap: wrap; }
  .crx-search-row input { flex: 1; min-width: 200px; font-size: 13px; padding: 0.5rem 0.6rem; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg); color: var(--text); }
  .crx-btn-quiet { background: var(--bg-soft); color: var(--text); border: 1px solid var(--border); }
  .crx-search-results { border: 1px solid var(--border); border-radius: var(--radius); padding: 0.75rem; margin-bottom: 1rem; max-height: 260px; overflow: auto; }
  .crx-hit { display: block; width: 100%; text-align: left; background: none; border: 0; padding: 0.25rem 0; font-family: 'Fira Mono', monospace; font-size: 12px; color: var(--text-2); cursor: pointer; }
  .crx-hit:hover { color: var(--accent); }
  .crx-hit-file { font-size: 13px; font-weight: 600; color: var(--text); margin: 0.6rem 0 0.2rem; font-family: var(--font); }
  .crx-hit-file:first-child { margin-top: 0; }

  .crx-panes { display: grid; grid-template-columns: 280px 1fr; gap: 1rem; align-items: start; }
  .crx-tree { border: 1px solid var(--border); border-radius: var(--radius); max-height: 560px; overflow: auto; padding: 0.5rem; }
  .crx-node { display: flex; width: 100%; gap: 0.4rem; align-items: baseline; background: none; border: 0; padding: 0.2rem 0.3rem; border-radius: 4px; cursor: pointer; font-family: 'Fira Mono', monospace; font-size: 12px; color: var(--text); text-align: left; }
  .crx-node:hover { background: var(--bg-hover); }
  .crx-node[aria-current='true'] { background: var(--bg-hover); color: var(--accent); }
  .crx-node-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .crx-node-size { color: var(--text-3); font-size: 11px; }
  .crx-node-flag { color: #c0264f; font-size: 11px; }
  .crx-dir > .crx-node-name { font-weight: 600; }
  .crx-children { margin-left: 0.7rem; border-left: 1px solid var(--border); padding-left: 0.3rem; }

  .crx-view { border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; min-width: 0; }
  .crx-view-head { display: flex; gap: 0.75rem; align-items: center; padding: 0.5rem 0.7rem; border-bottom: 1px solid var(--border); background: var(--bg-soft); flex-wrap: wrap; }
  .crx-view-head code { font-family: 'Fira Mono', monospace; font-size: 12px; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .crx-view-head span { font-size: 12px; color: var(--text-3); }
  .crx-view-actions { display: flex; gap: 0.4rem; }
  .crx-view-body { max-height: 560px; overflow: auto; }
  .crx-empty { padding: 2rem; text-align: center; color: var(--text-3); font-size: 13px; margin: 0; }
  .crx-code { margin: 0; display: grid; grid-template-columns: auto 1fr; font-family: 'Fira Mono', monospace; font-size: 12px; line-height: 1.55; }
  .crx-code-gutter { text-align: right; padding: 0.6rem 0.5rem; color: var(--text-3); background: var(--bg-soft); user-select: none; white-space: pre; }
  .crx-code-text { padding: 0.6rem 0.7rem; white-space: pre; overflow-x: auto; }
  .crx-code-line-hit { background: var(--bg-hover); }
  .crx-image-wrap { padding: 1.5rem; text-align: center; background: var(--bg-soft); }
  .crx-image-wrap img { max-width: 100%; image-rendering: pixelated; }
  .crx-hex { margin: 0; padding: 0.6rem 0.7rem; font-family: 'Fira Mono', monospace; font-size: 12px; line-height: 1.5; white-space: pre; overflow-x: auto; }

  .tok-comment { color: var(--text-3); font-style: italic; }
  .tok-string { color: #0d8a5f; }
  .tok-regex { color: #b5179e; }
  .tok-keyword { color: #1c5fe0; }
  .tok-number { color: #c4553a; }
  .tok-tag { color: #1c5fe0; }

  @media (max-width: 900px) {
    .crx-input { grid-template-columns: 1fr; }
    .crx-or { text-align: center; }
    .crx-panes { grid-template-columns: 1fr; }
  }
</style>

<script src="../tools/crx-viewer.js"></script>
```

- [ ] **Step 3: Check the description length, which the invariants pin to 140-160**

```bash
node -e "const d='Open a .crx file in your browser: read the manifest, see every permission explained in plain English, browse all the source, and save it as a .zip.';console.log(d.length)"
```
Expected: a number between 140 and 160. If it is outside, edit `desc` in the page and re-run before moving on.

- [ ] **Step 4: Run the gates**

```bash
npm test
npm run build
```
Expected: PASS and a clean build. `npm test` will fail the `blogPost:true` invariant until Task 14 adds the post — that specific failure is expected here and nothing else should be failing. If it is inconvenient, leave `blogPost` off the entry and add it in Task 14.

- [ ] **Step 5: Commit**

```bash
git add src/pages/crx-viewer.astro src/data/tools.ts src/data/page-lastmod.json
git commit -m "feat(crx): page shell, registry entry and styles"
```

---

### Task 9: Loading an archive and drawing the tree

**Files:**
- Create: `src/tools/crx-viewer.js`

**Interfaces:**
- Consumes: `openArchive`, `readEntry`, `verifyArchive`, `hasInflate` (Tasks 2-5); `analyzeManifest` (Task 6); `setVisible`, `formatSize`, `escapeHtml`, `makeProgress`, `nextPaint` (`tool-utils.js`).
- Produces: module-level `state = { archive, verification, manifest, current, inflated: Map, searchToken }` and the functions `loadBytes(bytes, expectedId)`, `renderSummary()`, `renderManifest()`, `renderTree()`, `buildTree(entries)`.

- [ ] **Step 1: Write the module**

```js
// UI for the CRX viewer. Parsing lives in crx-core.js, the manifest report in
// crx-manifest.js, and highlighting in crx-highlight.js — this file is the only
// one that touches the DOM.

import { openArchive, readEntry, verifyArchive, hasInflate } from './crx-core.js'
import { analyzeManifest } from './crx-manifest.js'
import { languageFor, highlight, reindent } from './crx-highlight.js'
import {
  setVisible, formatSize, escapeHtml, makeProgress, nextPaint,
  downloadBlob, attachCopyButton,
} from './tool-utils.js'

var el = function (id) { return document.getElementById(id) }

var dom = {}
var state = {
  archive: null,
  verification: null,
  manifest: null,
  current: null,
  inflated: null,
  searchToken: 0,
}

var TEXT_EXT = /\.(js|mjs|cjs|jsx|ts|tsx|json|webmanifest|css|html?|xhtml|xml|svg|txt|md|markdown|csv|yml|yaml|properties|map|license|gitignore)$/i
var IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|avif)$/i

function showError(message) {
  dom.error.textContent = message
  setVisible(dom.error, !!message)
}

function clearError() { showError('') }

// ---------------------------------------------------------------- loading

export async function loadBytes(bytes, expectedId) {
  clearError()
  setVisible(dom.result, false)
  setVisible(dom.progress, true)
  var progress = makeProgress(dom.progressText, dom.progressFill)
  progress.pending('Reading the archive…')
  await nextPaint()

  try {
    var archive = openArchive(bytes)
    state.archive = archive
    state.inflated = new Map()
    state.current = null

    progress.pending('Checking the signature…')
    state.verification = await verifyArchive(archive, expectedId || null)

    progress.pending('Reading manifest.json…')
    state.manifest = await loadManifest(archive)

    renderSummary()
    renderManifest()
    renderTree()
    resetViewer()
    setVisible(dom.searchResults, false)

    progress.done('Done.')
    setVisible(dom.progress, false)
    setVisible(dom.result, true)

    if (!hasInflate()) {
      showError('This browser cannot decompress archives, so most files will not open. Chrome 103, Safari 16.4 or Firefox 113 and newer can.')
    }
  } catch (e) {
    setVisible(dom.progress, false)
    showError(e && e.message ? e.message : 'This file could not be read.')
  }
}

function findEntry(name) {
  var entries = state.archive.entries
  for (var i = 0; i < entries.length; i++) if (entries[i].name === name) return entries[i]
  return null
}

async function loadManifest(archive) {
  var entry = findEntry('manifest.json')
  if (!entry) return { error: 'This archive has no manifest.json, so it is not a browser extension. The file list below still works.' }
  var read = await readEntry(archive, entry)
  if (!read.bytes) return { error: read.error }
  return analyzeManifest(new TextDecoder('utf-8').decode(read.bytes))
}

// ---------------------------------------------------------------- summary

function card(label, value, className) {
  return '<dl class="crx-card"><dt>' + escapeHtml(label) + '</dt><dd' +
    (className ? ' class="' + className + '"' : '') + '>' + value + '</dd></dl>'
}

// Signature, derived identity and requested identity are three separate
// findings. A repack passes the first two and fails the third, and collapsing
// them into one badge is exactly how that case gets missed.
function signatureCards(v) {
  var labels = {
    valid: ['Signature verified', 'crx-sig-valid'],
    invalid: ['Signature does not match', 'crx-sig-invalid'],
    unsigned: ['Not signed', 'crx-sig-unknown'],
    unsupported: ['Cannot be checked here', 'crx-sig-unknown'],
  }
  var pick = labels[v.signature] || labels.unsupported
  var html = card('Signature', escapeHtml(pick[0]), pick[1])

  if (v.derivedId) {
    html += card('Extension ID', escapeHtml(v.derivedId))
    if (v.declaredId && !v.idMatchesKey) {
      html += card('Identity', 'ID in the header is ' + escapeHtml(v.declaredId) + ', which is not the ID of the signing key', 'crx-sig-invalid')
    }
    if (v.matchesExpected === false) {
      html += card('Repack warning', 'This is not the extension ID you asked for. It has been signed by a different key.', 'crx-sig-invalid')
    }
  }
  return html
}

export function renderSummary() {
  var archive = state.archive
  var v = state.verification
  var m = state.manifest || {}
  var files = archive.entries.filter(function (e) { return !e.isDirectory })
  var unpacked = files.reduce(function (n, e) { return n + e.size }, 0)
  var packed = files.reduce(function (n, e) { return n + e.compressedSize }, 0)
  var formatLabel = { crx2: 'CRX 2', crx3: 'CRX 3', zip: 'ZIP (no CRX header)' }

  var html = ''
  if (m.name) html += card('Extension', escapeHtml(m.name) + (m.version ? ' ' + escapeHtml(m.version) : ''))
  if (m.manifestVersion) html += card('Manifest version', 'MV' + m.manifestVersion)
  html += card('Container', escapeHtml(formatLabel[archive.crx.format] || 'Unknown'))
  html += signatureCards(v)
  html += card('Files', String(files.length))
  html += card('Unpacked size', escapeHtml(formatSize(unpacked)))
  if (packed && unpacked) {
    html += card('Packed size', escapeHtml(formatSize(packed)) + ' (' + Math.round((packed / unpacked) * 100) + '%)')
  }
  dom.summary.innerHTML = html
}

// --------------------------------------------------------------- manifest

function permissionList(items, extraClass) {
  if (!items.length) return ''
  return '<ul class="crx-perm-list">' + items.map(function (p) {
    return '<li' + (p.known ? '' : ' class="crx-perm-unknown"') + '><code>' +
      escapeHtml(p.id) + '</code><span>' + escapeHtml(p.explanation) + '</span></li>'
  }).join('') + '</ul>' + (extraClass || '')
}

function hostList(label, hosts) {
  if (!hosts.length) return ''
  return '<h4>' + escapeHtml(label) + '</h4><ul class="crx-perm-list">' + hosts.map(function (h) {
    return '<li><code>' + escapeHtml(h) + '</code><span></span></li>'
  }).join('') + '</ul>'
}

export function renderManifest() {
  var m = state.manifest
  if (!m || m.error) {
    dom.manifest.innerHTML = '<h3>Manifest</h3><p class="crx-quiet-note">' +
      escapeHtml((m && m.error) || 'No manifest could be read.') + '</p>'
    return
  }

  var html = '<h3>What this extension can do</h3>'

  if (m.observations.length) {
    html += '<ul class="crx-observations">' + m.observations.map(function (o) {
      return '<li><strong>' + escapeHtml(o.title) + '</strong><span>' + escapeHtml(o.detail) +
        '</span> <em>' + escapeHtml(o.source) + '</em></li>'
    }).join('') + '</ul>'
  } else {
    html += '<p class="crx-quiet-note">Nothing here reaches beyond the extension itself. It declares no broad site access and no permission that reads your browsing, your clipboard or your other extensions.</p>'
  }

  if (m.permissions.length) {
    html += '<h4>Permissions requested</h4>' + permissionList(m.permissions)
  }
  if (m.optionalPermissions.length) {
    html += '<h4>Optional permissions, asked for later</h4>' + permissionList(m.optionalPermissions)
  }
  html += hostList('Site access: the whole web', m.hostPermissions.broad)
  html += hostList('Site access: specific sites', m.hostPermissions.specific)

  if (m.contentScripts.length) {
    html += '<h4>Scripts injected into pages</h4><ul class="crx-perm-list">' + m.contentScripts.map(function (cs) {
      var files = cs.js.concat(cs.css).join(', ')
      return '<li><code>' + escapeHtml(files || '(inline)') + '</code><span>runs on ' +
        escapeHtml(cs.matches.join(', ') || 'nothing declared') + ' at ' + escapeHtml(cs.runAt) +
        (cs.allFrames ? ', in every frame' : '') + '</span></li>'
    }).join('') + '</ul>'
  }

  var bgLabel = {
    service_worker: 'A service worker, started on demand',
    persistent: 'A persistent background page, always running',
    event: 'An event page, started on demand',
    none: 'No background code',
  }
  html += '<h4>Background</h4><ul class="crx-perm-list"><li><code>' +
    escapeHtml(m.background.scripts.join(', ') || '—') + '</code><span>' +
    escapeHtml(bgLabel[m.background.type]) + '</span></li></ul>'

  if (m.csp.value) {
    html += '<h4>Content security policy</h4><ul class="crx-perm-list"><li><code>' +
      escapeHtml(m.csp.value) + '</code><span></span></li></ul>'
  }

  dom.manifest.innerHTML = html
}

// ------------------------------------------------------------------- tree

// Central-directory order is arbitrary, so the flat name list becomes a tree
// here: directories first, then files, each sorted by name.
export function buildTree(entries) {
  var root = { name: '', dirs: {}, files: [] }
  entries.forEach(function (entry) {
    if (entry.isDirectory) return
    var parts = entry.name.split('/')
    var node = root
    for (var i = 0; i < parts.length - 1; i++) {
      var part = parts[i]
      if (!node.dirs[part]) node.dirs[part] = { name: part, dirs: {}, files: [] }
      node = node.dirs[part]
    }
    node.files.push(entry)
  })
  return root
}

function nodeHtml(node, depth) {
  var html = ''
  Object.keys(node.dirs).sort().forEach(function (key) {
    var dir = node.dirs[key]
    html += '<div class="crx-node crx-dir"><span class="crx-node-name">' + escapeHtml(dir.name) + '/</span></div>'
    html += '<div class="crx-children">' + nodeHtml(dir, depth + 1) + '</div>'
  })
  node.files.slice().sort(function (a, b) { return a.name < b.name ? -1 : 1 }).forEach(function (entry) {
    var flag = ''
    if (entry.encrypted) flag = 'locked'
    else if (!entry.supported) flag = 'method ' + entry.method
    html += '<button type="button" class="crx-node" data-name="' + escapeHtml(entry.name) + '">' +
      '<span class="crx-node-name">' + escapeHtml(entry.name.split('/').pop()) + '</span>' +
      (flag ? '<span class="crx-node-flag">' + escapeHtml(flag) + '</span>' : '') +
      '<span class="crx-node-size">' + escapeHtml(formatSize(entry.size)) + '</span></button>'
  })
  return html
}

export function renderTree() {
  dom.tree.innerHTML = nodeHtml(buildTree(state.archive.entries), 0)
}

function markCurrent(name) {
  var nodes = dom.tree.querySelectorAll('.crx-node[data-name]')
  for (var i = 0; i < nodes.length; i++) {
    nodes[i].setAttribute('aria-current', nodes[i].getAttribute('data-name') === name ? 'true' : 'false')
  }
}

function resetViewer() {
  dom.viewPath.textContent = 'Select a file'
  dom.viewMeta.textContent = ''
  dom.viewBody.innerHTML = '<p class="crx-empty">Pick a file from the list to read it.</p>'
  setVisible(dom.reindent, false)
  setVisible(dom.downloadFile, false)
  setVisible(dom.copy, false)
}
```

- [ ] **Step 2: Wire up the input handlers at the bottom of the same file**

```js
// ------------------------------------------------------------------ boot

function readFileBytes(file) {
  return new Promise(function (resolve, reject) {
    var reader = new FileReader()
    reader.onload = function () { resolve(new Uint8Array(reader.result)) }
    reader.onerror = function () { reject(new Error('Could not read ' + file.name + '.')) }
    reader.readAsArrayBuffer(file)
  })
}

async function handleFile(file) {
  if (!file) return
  state.sourceName = file.name
  try {
    await loadBytes(await readFileBytes(file), null)
  } catch (e) {
    showError(e.message)
  }
}

function init() {
  dom = {
    drop: el('crx-drop'), file: el('crx-file'), url: el('crx-url'), urlGo: el('crx-url-go'),
    error: el('crx-error'), progress: el('crx-progress'), progressText: el('crx-progress-text'),
    progressFill: el('crx-progress-fill'), result: el('crx-result'), summary: el('crx-summary'),
    manifest: el('crx-manifest'), tree: el('crx-tree'), viewPath: el('crx-view-path'),
    viewMeta: el('crx-view-meta'), viewBody: el('crx-view-body'), copy: el('crx-copy'),
    reindent: el('crx-reindent'), downloadFile: el('crx-download-file'),
    downloadZip: el('crx-download-zip'), search: el('crx-search'), searchGo: el('crx-search-go'),
    searchCancel: el('crx-search-cancel'), searchResults: el('crx-search-results'),
  }
  if (!dom.drop) return

  dom.drop.addEventListener('click', function () { dom.file.click() })
  dom.drop.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); dom.file.click() }
  })
  dom.file.addEventListener('change', function () { handleFile(dom.file.files[0]) })
  dom.drop.addEventListener('dragover', function (e) { e.preventDefault(); dom.drop.classList.add('dragging') })
  dom.drop.addEventListener('dragleave', function () { dom.drop.classList.remove('dragging') })
  dom.drop.addEventListener('drop', function (e) {
    e.preventDefault()
    dom.drop.classList.remove('dragging')
    handleFile(e.dataTransfer.files[0])
  })

  dom.tree.addEventListener('click', function (e) {
    var button = e.target.closest('.crx-node[data-name]')
    if (button) openFile(button.getAttribute('data-name'))
  })
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init)
else init()
```

- [ ] **Step 3: Verify in the browser**

```bash
npm run dev
```
Open `http://localhost:4321/crx-viewer`, drop in any `.zip`, and confirm: the summary cards appear, the manifest panel reports there is no manifest, and the tree lists the files. Inspect a `.crx-node` in devtools and confirm it has the `crx-node` styles — that is the scoped-CSS check the project rule demands.

`openFile` does not exist until Task 10, so clicking a file will throw in the console. That is expected at this point.

- [ ] **Step 4: Commit**

```bash
git add src/tools/crx-viewer.js
git commit -m "feat(crx): load an archive, summarise it and draw the file tree"
```

---

### Task 10: The viewer pane

Three renderers chosen by what the bytes actually are, not by the extension alone. An extension that ships a `.js` file containing a PNG gets shown as a hexdump rather than as line after line of replacement characters.

**Files:**
- Modify: `src/tools/crx-viewer.js`

**Interfaces:**
- Consumes: `readEntry`, `languageFor`, `highlight`, `reindent`, `attachCopyButton`, `downloadBlob`.
- Produces: `openFile(name, hitLine)`, `decodeText(bytes) => string|null`, `renderCode(text, language, hitLine)`, `renderHex(bytes)`.

- [ ] **Step 1: Add the renderers**

Insert above the `// ---- boot` section of `src/tools/crx-viewer.js`:

```js
// ----------------------------------------------------------------- viewer

// Returns null when the bytes are not text. `fatal: true` throws on an invalid
// sequence, which is the only reliable way to tell a UTF-8 file from a binary
// one — the lenient decoder happily returns a page of replacement characters.
export function decodeText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch (e) {
    return null
  }
}

export function renderCode(text, language, hitLine) {
  var lines = text.split('\n')
  var gutter = ''
  var body = ''
  for (var i = 0; i < lines.length; i++) {
    var n = i + 1
    gutter += n + '\n'
    var rendered = highlight(lines[i], language)
    body += n === hitLine
      ? '<span class="crx-code-line-hit" id="crx-line-' + n + '">' + rendered + '</span>\n'
      : rendered + '\n'
  }
  return '<div class="crx-code"><div class="crx-code-gutter">' + gutter +
    '</div><div class="crx-code-text">' + body + '</div></div>'
}

export function renderHex(bytes) {
  var limit = Math.min(bytes.length, 4096)
  var out = ''
  for (var offset = 0; offset < limit; offset += 16) {
    var hex = ''
    var ascii = ''
    for (var i = 0; i < 16; i++) {
      if (offset + i < limit) {
        var b = bytes[offset + i]
        hex += (b < 16 ? '0' : '') + b.toString(16) + ' '
        ascii += b >= 32 && b < 127 ? String.fromCharCode(b) : '.'
      } else {
        hex += '   '
      }
    }
    out += ('0000000' + offset.toString(16)).slice(-8) + '  ' + hex + ' ' + ascii + '\n'
  }
  if (bytes.length > limit) out += '\n… ' + formatSize(bytes.length - limit) + ' more not shown.\n'
  return '<pre class="crx-hex">' + escapeHtml(out) + '</pre>'
}

// An object URL assigned to an <img> outlives the element unless it is
// revoked, so every new preview releases the previous one. Without this, each
// icon clicked leaks for the lifetime of the page.
var previewUrl = null
function releasePreview() {
  if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null }
}

function renderImage(bytes, name) {
  releasePreview()
  previewUrl = URL.createObjectURL(new Blob([bytes]))
  return '<div class="crx-image-wrap"><img src="' + previewUrl + '" alt="' + escapeHtml(name) + '" /></div>'
}

export async function openFile(name, hitLine) {
  var entry = findEntry(name)
  if (!entry) return

  markCurrent(name)
  dom.viewPath.textContent = name
  dom.viewBody.innerHTML = '<p class="crx-empty">Reading…</p>'
  setVisible(dom.reindent, false)
  setVisible(dom.copy, false)
  setVisible(dom.downloadFile, false)

  var read = state.inflated.get(name)
  if (!read) {
    read = await readEntry(state.archive, entry)
    state.inflated.set(name, read)
  }

  var meta = [formatSize(entry.size)]
  if (entry.modified) meta.push(entry.modified.toISOString().slice(0, 10))
  if (!read.crcOk && read.bytes) meta.push('CRC mismatch — this entry may be corrupt')
  dom.viewMeta.textContent = meta.join(' · ')

  if (!read.bytes) {
    dom.viewBody.innerHTML = '<p class="crx-empty">' + escapeHtml(read.error) + '</p>'
    return
  }

  setVisible(dom.downloadFile, true)

  if (IMAGE_EXT.test(name)) {
    dom.viewBody.innerHTML = renderImage(read.bytes, name)
    return
  }

  var text = decodeText(read.bytes)
  if (text === null) {
    dom.viewBody.innerHTML = renderHex(read.bytes)
    return
  }

  var language = languageFor(name)
  state.current = { name: name, text: text, language: language, bytes: read.bytes, reindented: false }
  dom.viewBody.innerHTML = renderCode(text, language, hitLine || 0)
  setVisible(dom.copy, true)
  setVisible(dom.reindent, language === 'js' || language === 'css' || language === 'json')
  dom.reindent.textContent = 'Re-indent'

  if (hitLine) {
    var target = document.getElementById('crx-line-' + hitLine)
    if (target && target.scrollIntoView) target.scrollIntoView({ block: 'center' })
  }
}
```

- [ ] **Step 2: Wire the three viewer buttons inside `init()`**

```js
  attachCopyButton(dom.copy, function () {
    return state.current ? state.current.text : ''
  })

  dom.reindent.addEventListener('click', function () {
    if (!state.current) return
    var cur = state.current
    if (cur.reindented) {
      cur.text = new TextDecoder('utf-8').decode(cur.bytes)
      cur.reindented = false
      dom.reindent.textContent = 'Re-indent'
    } else {
      cur.text = reindent(cur.text, cur.language)
      cur.reindented = true
      dom.reindent.textContent = 'Original'
    }
    dom.viewBody.innerHTML = renderCode(cur.text, cur.language, 0)
  })

  dom.downloadFile.addEventListener('click', function () {
    var name = dom.viewPath.textContent
    var read = state.inflated.get(name)
    if (!read || !read.bytes) return
    downloadBlob(new Blob([read.bytes]), name.split('/').pop())
  })
```

- [ ] **Step 3: Verify in the browser**

With `npm run dev` running, load a real extension archive and check each renderer: a `.js` file shows line numbers and coloured tokens, `manifest.json` re-indents through the JSON parser, an icon renders as an image, and a `.woff` or `.bin` shows as a hexdump. Click between two icons and confirm in devtools that only one blob URL is live at a time.

- [ ] **Step 4: Commit**

```bash
git add src/tools/crx-viewer.js
git commit -m "feat(crx): file viewer with code, image and hexdump renderers"
```

---

### Task 11: Search across every file

The reason to build this rather than unzip locally. It has to inflate the whole archive, so it yields to the event loop, reports progress, and can be cancelled.

**Files:**
- Modify: `src/tools/crx-viewer.js`

**Interfaces:**
- Consumes: `readEntry`, `decodeText`, `openFile`.
- Produces: `compileQuery(query) => RegExp|null`, `searchArchive(query) => Promise<[{ name, hits: [{ line, text }] }]>`, `renderSearchResults(results, query)`.

- [ ] **Step 1: Add the search functions**

```js
// ----------------------------------------------------------------- search

var SEARCH_SIZE_LIMIT = 4 * 1024 * 1024

// A slash-delimited query is treated as a regex, anything else as a literal.
// Escaping the literal matters: searching for "manifest.json" should not have
// the dot match any character.
export function compileQuery(query) {
  var trimmed = String(query || '').trim()
  if (!trimmed) return null
  var asRegex = trimmed.match(/^\/(.+)\/([gimsu]*)$/)
  try {
    if (asRegex) return new RegExp(asRegex[1], asRegex[2].replace('g', '') + 'g')
    return new RegExp(trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
  } catch (e) {
    return null
  }
}

export async function searchArchive(query) {
  var pattern = compileQuery(query)
  if (!pattern) return []

  var token = ++state.searchToken
  var entries = state.archive.entries.filter(function (e) {
    return !e.isDirectory && e.supported && TEXT_EXT.test(e.name)
  })
  var results = []
  var skipped = []
  var progress = makeProgress(dom.progressText, dom.progressFill)
  setVisible(dom.progress, true)
  setVisible(dom.searchCancel, true)

  for (var i = 0; i < entries.length; i++) {
    if (token !== state.searchToken) break
    var entry = entries[i]
    progress.set('Searching ' + (i + 1) + ' of ' + entries.length + '…', (i + 1) / entries.length)

    if (entry.size > SEARCH_SIZE_LIMIT) { skipped.push(entry.name); continue }

    var read = state.inflated.get(entry.name)
    if (!read) {
      read = await readEntry(state.archive, entry)
      state.inflated.set(entry.name, read)
    }
    if (!read.bytes) continue
    var text = decodeText(read.bytes)
    if (text === null) continue

    var hits = []
    var lines = text.split('\n')
    for (var l = 0; l < lines.length && hits.length < 50; l++) {
      pattern.lastIndex = 0
      if (pattern.test(lines[l])) {
        hits.push({ line: l + 1, text: lines[l].length > 200 ? lines[l].slice(0, 200) + '…' : lines[l] })
      }
    }
    if (hits.length) results.push({ name: entry.name, hits: hits })

    // Yield so the progress bar paints and the cancel button stays clickable.
    if (i % 5 === 0) await nextPaint()
  }

  setVisible(dom.progress, false)
  setVisible(dom.searchCancel, false)
  if (token !== state.searchToken) return null
  state.searchSkipped = skipped
  return results
}

export function renderSearchResults(results, query) {
  if (!results) return
  var total = results.reduce(function (n, r) { return n + r.hits.length }, 0)
  if (!total) {
    dom.searchResults.innerHTML = '<p class="crx-quiet-note">No file contains ' +
      escapeHtml(query) + '.</p>'
    setVisible(dom.searchResults, true)
    return
  }

  var html = '<p class="crx-quiet-note">' + total + ' match' + (total === 1 ? '' : 'es') +
    ' in ' + results.length + ' file' + (results.length === 1 ? '' : 's') + '.</p>'

  results.forEach(function (r) {
    html += '<p class="crx-hit-file">' + escapeHtml(r.name) + '</p>'
    r.hits.forEach(function (h) {
      html += '<button type="button" class="crx-hit" data-name="' + escapeHtml(r.name) +
        '" data-line="' + h.line + '">' + h.line + ': ' + escapeHtml(h.text.trim()) + '</button>'
    })
  })

  // Naming what was skipped beats dropping it silently: a 6 MB bundle is
  // exactly the file someone is looking through.
  if (state.searchSkipped && state.searchSkipped.length) {
    html += '<p class="crx-quiet-note">Skipped as too large to scan: ' +
      escapeHtml(state.searchSkipped.join(', ')) + '. Open them directly to read them.</p>'
  }

  dom.searchResults.innerHTML = html
  setVisible(dom.searchResults, true)
}
```

- [ ] **Step 2: Wire the search controls inside `init()`**

```js
  async function runSearch() {
    if (!state.archive) return
    var query = dom.search.value
    if (!query.trim()) { setVisible(dom.searchResults, false); return }
    if (!compileQuery(query)) { showError('That search is not a valid pattern.'); return }
    clearError()
    renderSearchResults(await searchArchive(query), query)
  }

  dom.searchGo.addEventListener('click', runSearch)
  dom.search.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); runSearch() }
  })
  // Bumping the token is what stops the loop: it checks the token each turn.
  dom.searchCancel.addEventListener('click', function () { state.searchToken++ })
  dom.searchResults.addEventListener('click', function (e) {
    var hit = e.target.closest('.crx-hit')
    if (hit) openFile(hit.getAttribute('data-name'), Number(hit.getAttribute('data-line')))
  })
```

- [ ] **Step 3: Verify in the browser**

Load a real extension, search for `chrome.` and confirm: the progress bar moves, results group by file with line numbers, clicking a result opens that file scrolled to the highlighted line, and Cancel stops a search over a large archive immediately. Run the same search twice and confirm the second is instant because the inflated text is cached.

- [ ] **Step 4: Commit**

```bash
git add src/tools/crx-viewer.js
git commit -m "feat(crx): search across every file in the archive"
```

---

### Task 12: Download the whole extension as a plain ZIP

Answers the `crx to zip` query directly. The CRX header is dropped and the ZIP inside is written out byte for byte, so nothing is recompressed and nothing is lost.

**Files:**
- Modify: `src/tools/crx-viewer.js`

**Interfaces:**
- Consumes: `state.archive`, `downloadBlob`.
- Produces: `zipBytes(archive) => Uint8Array`, `zipFilename(sourceName, manifest) => string`.

- [ ] **Step 1: Add the two functions**

```js
// --------------------------------------------------------------- downloads

// The ZIP inside a CRX is already a complete, valid archive: the container is
// a prefix, not a wrapper. So "convert to zip" is a slice, which is why this
// neither recompresses nor needs a ZIP writer.
//
// The one catch: central-directory offsets are relative to the start of the
// ZIP, and slicing preserves that, so the offsets stay correct. Prepending or
// stripping anything inside the ZIP would not be safe this way.
export function zipBytes(archive) {
  return archive.bytes.subarray(archive.zipOffset)
}

export function zipFilename(sourceName, manifest) {
  var base = ''
  if (manifest && manifest.name) base = manifest.name
  else if (sourceName) base = sourceName.replace(/\.(crx|zip|xpi)$/i, '')
  base = (base || 'extension').replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase()
  var version = manifest && manifest.version ? '-' + manifest.version : ''
  return (base || 'extension') + version + '.zip'
}
```

- [ ] **Step 2: Wire the button inside `init()`**

```js
  dom.downloadZip.addEventListener('click', function () {
    if (!state.archive) return
    downloadBlob(
      new Blob([zipBytes(state.archive)], { type: 'application/zip' }),
      zipFilename(state.sourceName, state.manifest),
    )
  })
```

- [ ] **Step 3: Verify by round-tripping**

With `npm run dev`, load a `.crx`, click "Download as .zip", then open the downloaded file with the system archive tool. Every file must be present and readable. Then drop the downloaded `.zip` back into the tool: it should load with the container reported as "ZIP (no CRX header)" and the same file list.

- [ ] **Step 4: Commit**

```bash
git add src/tools/crx-viewer.js
git commit -m "feat(crx): download an extension as a plain zip"
```

---

### Task 13: Loading from a store, and the proxy that makes it possible

**Files:**
- Modify: `src/tools/crx-core.js`, `src/tools/crx-core.test.js`, `src/tools/crx-viewer.js`
- Create: `worker-crx/src/index.js`, `worker-crx/wrangler.toml`, `worker-crx/package.json`, `worker-crx/README.md`

**Interfaces:**
- Consumes: `loadBytes` (Task 9).
- Produces: `parseExtensionSource(input) => { kind, id, slug, url } | null` with `kind` in `chrome | edge | firefox | url`; the worker route `GET /api/crx`.

- [ ] **Step 1: Write the failing test for source parsing**

Append to `src/tools/crx-core.test.js`:

```js
import { parseExtensionSource } from './crx-core.js'

describe('parseExtensionSource', () => {
  const ID = 'abcdefghijklmnopabcdefghijklmnop'

  it('takes the id out of a current Chrome Web Store URL', () => {
    expect(parseExtensionSource('https://chromewebstore.google.com/detail/some-name/' + ID))
      .toEqual({ kind: 'chrome', id: ID, slug: null, url: null })
  })
  it('takes the id out of the older webstore URL', () => {
    expect(parseExtensionSource('https://chrome.google.com/webstore/detail/some-name/' + ID).id).toBe(ID)
  })
  it('accepts a bare extension id', () => {
    expect(parseExtensionSource(ID)).toEqual({ kind: 'chrome', id: ID, slug: null, url: null })
  })
  it('lowercases an id typed in caps', () => {
    expect(parseExtensionSource(ID.toUpperCase()).id).toBe(ID)
  })
  it('recognises an Edge add-ons URL', () => {
    expect(parseExtensionSource('https://microsoftedge.microsoft.com/addons/detail/name/' + ID))
      .toEqual({ kind: 'edge', id: ID, slug: null, url: null })
  })
  it('recognises a Firefox add-on URL and keeps the slug', () => {
    expect(parseExtensionSource('https://addons.mozilla.org/en-US/firefox/addon/ublock-origin/'))
      .toEqual({ kind: 'firefox', id: null, slug: 'ublock-origin', url: null })
  })
  it('passes a direct archive URL through', () => {
    const out = parseExtensionSource('https://github.com/a/b/releases/download/v1/ext.crx')
    expect(out.kind).toBe('url')
    expect(out.url).toBe('https://github.com/a/b/releases/download/v1/ext.crx')
  })
  it('rejects an id of the wrong length', () => {
    expect(parseExtensionSource('abcdefg')).toBe(null)
  })
  it('rejects an id containing letters outside a-p', () => {
    expect(parseExtensionSource('zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz')).toBe(null)
  })
  it('rejects empty input', () => {
    expect(parseExtensionSource('   ')).toBe(null)
  })
  it('rejects a non-https URL', () => {
    expect(parseExtensionSource('http://example.com/x.crx')).toBe(null)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tools/crx-core.test.js`
Expected: FAIL — `parseExtensionSource is not a function`.

- [ ] **Step 3: Implement source parsing**

Append to `src/tools/crx-core.js`:

```js
// Extension IDs use only a-p because they are a hex hash rewritten into
// letters, so anything outside that range is not an ID and should be rejected
// rather than sent to the store as a guess.
var EXTENSION_ID = /^[a-p]{32}$/

export function parseExtensionSource(input) {
  var raw = String(input || '').trim()
  if (!raw) return null

  var bare = raw.toLowerCase()
  if (EXTENSION_ID.test(bare)) return { kind: 'chrome', id: bare, slug: null, url: null }

  var withScheme = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw
  var url
  try {
    url = new URL(withScheme)
  } catch (e) {
    return null
  }
  if (url.protocol !== 'https:') return null

  var host = url.hostname.toLowerCase()
  var path = url.pathname

  var chromeMatch = path.match(/\/detail\/[^/]+\/([a-p]{32})/i)
  if (host === 'chromewebstore.google.com' || host === 'chrome.google.com') {
    if (chromeMatch) return { kind: 'chrome', id: chromeMatch[1].toLowerCase(), slug: null, url: null }
  }
  if (host === 'microsoftedge.microsoft.com' && chromeMatch) {
    return { kind: 'edge', id: chromeMatch[1].toLowerCase(), slug: null, url: null }
  }
  var amo = path.match(/\/(?:firefox|android)\/addon\/([^/]+)/i)
  if (host === 'addons.mozilla.org' && amo) {
    return { kind: 'firefox', id: null, slug: decodeURIComponent(amo[1]), url: null }
  }

  return { kind: 'url', id: null, slug: null, url: url.href }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/tools/crx-core.test.js`
Expected: PASS, 54 tests.

- [ ] **Step 5: Write the worker**

`worker-crx/wrangler.toml`:

```toml
name = "maratool-crx-api"
main = "src/index.js"
compatibility_date = "2026-01-01"

[vars]
ALLOWED_ORIGIN = "https://maratool.com"
```

`worker-crx/package.json`:

```json
{
  "name": "maratool-crx-api",
  "version": "1.0.0",
  "type": "module",
  "private": true,
  "scripts": {
    "dev": "wrangler dev",
    "deploy": "wrangler deploy"
  },
  "devDependencies": {
    "wrangler": "^4.123.0"
  }
}
```

`worker-crx/src/index.js`:

```js
/**
 * Cloudflare Worker: extension archive proxy for maratool.com
 *
 * Extension stores send no CORS headers, so a browser cannot fetch a packed
 * extension directly. This resolves a store ID to a download URL, streams the
 * bytes back, and adds the CORS header the browser needs.
 *
 * Routes:
 *   GET /api/crx?id=<32-char id>&store=chrome|edge   → stream the packed extension
 *   GET /api/crx?url=<https url on the allowlist>    → stream that archive
 *   GET /health                                      → health check
 *
 * Deliberately not an open proxy: only the extension stores and GitHub release
 * assets are reachable. Anyone who needs to inspect something else can drop the
 * file into the page, which never touches this worker at all.
 */

const MAX_BYTES = 48 * 1024 * 1024
const RATE_LIMIT_WINDOW = 60_000
const RATE_LIMIT_MAX = 20

// The version the Chrome update endpoint is told to expect. It lives here so
// bumping it is a worker deploy and never a site rebuild.
const PRODVERSION = '131.0.0.0'

const EXTENSION_ID = /^[a-p]{32}$/

const ALLOWED_HOSTS = new Set([
  'clients2.google.com',
  'clients2.googleusercontent.com',
  'edge.microsoft.com',
  'addons.mozilla.org',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
])

const ALLOWED_SUFFIXES = ['.gvt1.com', '.googleusercontent.com', '.deploy.static.microsoft']

const rateLimitMap = new Map()

function isRateLimited(ip) {
  const now = Date.now()
  const entry = rateLimitMap.get(ip)
  if (!entry || now - entry.start > RATE_LIMIT_WINDOW) {
    rateLimitMap.set(ip, { start: now, count: 1 })
    return false
  }
  entry.count++
  return entry.count > RATE_LIMIT_MAX
}

function corsHeaders(env) {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || 'https://maratool.com',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  }
}

function errorResponse(message, status, env) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(env) },
  })
}

function hostAllowed(url) {
  if (url.protocol !== 'https:') return false
  const host = url.hostname.toLowerCase()
  if (ALLOWED_HOSTS.has(host)) return true
  if (host === 'github.com') return /^\/[^/]+\/[^/]+\/releases\/download\//.test(url.pathname)
  return ALLOWED_SUFFIXES.some((suffix) => host.endsWith(suffix))
}

function storeUrl(store, id) {
  const x = `id%3D${id}%26installsource%3Dondemand%26uc`
  if (store === 'edge') {
    return `https://edge.microsoft.com/extensionwebstorebase/v1/crx?response=redirect&x=${x}`
  }
  return `https://clients2.google.com/service/update2/crx` +
    `?response=redirect&acceptformat=crx2,crx3&prodversion=${PRODVERSION}&x=${x}`
}

function looksLikeArchive(prefix) {
  // 'Cr24' or 'PK'. Anything else is a store error page or a login redirect
  // dressed as a download, and it is far kinder to say so here than to hand
  // the browser HTML and let the parser call it a corrupt archive.
  if (prefix.length < 2) return false
  if (prefix[0] === 0x50 && prefix[1] === 0x4b) return true
  return prefix.length >= 4 && prefix[0] === 0x43 && prefix[1] === 0x72 &&
    prefix[2] === 0x32 && prefix[3] === 0x34
}

// Streams the upstream body through a size cap and a magic-byte check, so an
// oversized or bogus response is cut off rather than buffered whole.
function guardBody(body) {
  let total = 0
  let prefix = new Uint8Array(0)
  let verified = false

  return body.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        total += chunk.byteLength
        if (total > MAX_BYTES) {
          controller.error(new Error('too-large'))
          return
        }
        if (!verified) {
          const merged = new Uint8Array(prefix.length + chunk.byteLength)
          merged.set(prefix, 0)
          merged.set(chunk, prefix.length)
          prefix = merged
          if (prefix.length < 4) return
          verified = true
          if (!looksLikeArchive(prefix)) {
            controller.error(new Error('not-archive'))
            return
          }
          controller.enqueue(prefix)
          return
        }
        controller.enqueue(chunk)
      },
      flush(controller) {
        if (!verified && prefix.length) {
          if (!looksLikeArchive(prefix)) {
            controller.error(new Error('not-archive'))
            return
          }
          controller.enqueue(prefix)
        }
      },
    }),
  )
}

async function handleCrx(request, env, ctx) {
  const params = new URL(request.url).searchParams
  const id = params.get('id')
  const direct = params.get('url')
  let target

  if (id) {
    if (!EXTENSION_ID.test(id)) return errorResponse('That is not a valid extension ID.', 400, env)
    const store = params.get('store') === 'edge' ? 'edge' : 'chrome'
    target = storeUrl(store, id)
  } else if (direct) {
    let parsed
    try {
      parsed = new URL(direct)
    } catch (e) {
      return errorResponse('That URL could not be read.', 400, env)
    }
    if (!hostAllowed(parsed)) {
      return errorResponse('This proxy only fetches from the extension stores and GitHub release assets. Download the file and drop it into the page instead.', 403, env)
    }
    target = parsed.href
  } else {
    return errorResponse('Pass either an extension ID or a URL.', 400, env)
  }

  // Extension builds are immutable per version, so a hit here is free.
  const cacheKey = new Request(target, { method: 'GET' })
  const cache = caches.default
  const cached = await cache.match(cacheKey)
  if (cached) {
    const headers = new Headers(cached.headers)
    Object.entries(corsHeaders(env)).forEach(([k, v]) => headers.set(k, v))
    headers.set('X-Proxy-Cache', 'hit')
    return new Response(cached.body, { status: 200, headers })
  }

  let upstream
  try {
    upstream = await fetch(target, { redirect: 'follow', headers: { 'User-Agent': 'maratool-crx-viewer' } })
  } catch (e) {
    return errorResponse('The store could not be reached. Try again, or download the file and drop it in.', 502, env)
  }

  if (upstream.status === 404) {
    return errorResponse('The store has no extension with that ID.', 404, env)
  }
  if (!upstream.ok) {
    return errorResponse(`The store answered with ${upstream.status}.`, 502, env)
  }

  const declared = Number(upstream.headers.get('Content-Length') || 0)
  if (declared > MAX_BYTES) {
    return errorResponse('That extension is larger than this proxy will fetch. Download it and drop it into the page.', 413, env)
  }

  const headers = new Headers({
    'Content-Type': 'application/octet-stream',
    'Cache-Control': 'public, max-age=86400',
    ...corsHeaders(env),
  })

  const [toClient, toCache] = guardBody(upstream.body).tee()
  ctx.waitUntil(cache.put(cacheKey, new Response(toCache, { headers: new Headers(headers) })))
  return new Response(toClient, { status: 200, headers })
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env) })
    }
    if (url.pathname === '/health') {
      return new Response('ok', { headers: corsHeaders(env) })
    }
    if (url.pathname !== '/api/crx') {
      return errorResponse('Not found.', 404, env)
    }
    if (request.method !== 'GET') {
      return errorResponse('Use GET.', 405, env)
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
    if (isRateLimited(ip)) {
      return errorResponse('Too many requests. Wait a minute, or drop the file in directly.', 429, env)
    }

    return handleCrx(request, env, ctx)
  },
}
```

`worker-crx/README.md`:

```markdown
# maratool-crx-api

Proxies packed-extension downloads for `/crx-viewer`. The extension stores send
no CORS headers, so the browser cannot fetch a `.crx` itself.

## Deploy

    cd worker-crx
    npm install
    npx wrangler deploy

The page calls `https://maratool-crx-api.maravilhosa.workers.dev`. If the
worker is not deployed, the page still works: the file dropzone never touches
this service, and the URL field reports that store loading is unavailable.

## Maintenance

`PRODVERSION` in `src/index.js` is the Chrome version the update endpoint is
told to expect. If Google starts refusing it, bump it here — this is a worker
deploy, not a site rebuild.
```

- [ ] **Step 6: Wire URL loading into the UI**

Add to `src/tools/crx-viewer.js`, above the boot section:

```js
// ------------------------------------------------------------ store loading

var API_BASE = 'https://maratool-crx-api.maravilhosa.workers.dev'

var PROXY_ERRORS = {
  400: 'That does not look like an extension ID or a store URL.',
  403: 'This tool only fetches from the extension stores. Download the file and drop it in instead.',
  404: 'The store has no extension with that ID.',
  413: 'That extension is too large to fetch through the proxy. Download it and drop it in.',
  429: 'Too many requests in the last minute. Wait a moment, or drop the file in directly.',
}

// addons.mozilla.org serves its API with CORS open, so the browser resolves a
// Firefox slug to a download URL itself and the proxy only carries the bytes.
async function resolveFirefox(slug) {
  var res = await fetch('https://addons.mozilla.org/api/v5/addons/addon/' + encodeURIComponent(slug) + '/')
  if (!res.ok) throw new Error('No Firefox add-on with that name was found.')
  var data = await res.json()
  var file = data && data.current_version && data.current_version.file
  if (!file || !file.url) throw new Error('That add-on has no downloadable file.')
  return file.url
}

async function loadFromInput(input) {
  var source = parseExtensionSource(input)
  if (!source) {
    showError('Paste a Chrome Web Store URL, a 32-character extension ID, or a direct https link to a .crx or .xpi file.')
    return
  }

  clearError()
  setVisible(dom.result, false)
  setVisible(dom.progress, true)
  var progress = makeProgress(dom.progressText, dom.progressFill)
  progress.pending('Fetching the extension…')
  await nextPaint()

  try {
    var endpoint
    if (source.kind === 'firefox') {
      progress.pending('Looking up the add-on…')
      endpoint = API_BASE + '/api/crx?url=' + encodeURIComponent(await resolveFirefox(source.slug))
      state.sourceName = source.slug
    } else if (source.kind === 'url') {
      endpoint = API_BASE + '/api/crx?url=' + encodeURIComponent(source.url)
      state.sourceName = source.url.split('/').pop()
    } else {
      endpoint = API_BASE + '/api/crx?id=' + source.id + '&store=' + source.kind
      state.sourceName = source.id
    }

    var res
    try {
      res = await fetch(endpoint)
    } catch (e) {
      throw new Error('The download proxy could not be reached. Store loading is unavailable right now — downloading the file and dropping it in still works.')
    }

    if (!res.ok) {
      var body = null
      try { body = await res.json() } catch (e) { /* not JSON */ }
      throw new Error((body && body.error) || PROXY_ERRORS[res.status] || 'The download failed with status ' + res.status + '.')
    }

    var bytes = new Uint8Array(await res.arrayBuffer())
    setVisible(dom.progress, false)
    await loadBytes(bytes, source.id)
  } catch (e) {
    setVisible(dom.progress, false)
    showError(e.message)
  }
}
```

Then inside `init()`:

```js
  dom.urlGo.addEventListener('click', function () { loadFromInput(dom.url.value) })
  dom.url.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); loadFromInput(dom.url.value) }
  })
```

And add `parseExtensionSource` to the `crx-core.js` import list at the top of the file.

- [ ] **Step 7: Verify both halves**

Worker, locally:

```bash
cd worker-crx && npm install && npx wrangler dev
curl -s -o /tmp/ext.crx -w '%{http_code} %{size_download}\n' \
  'http://localhost:8787/api/crx?id=cjpalhdlnbpafiamejdnhcphjbkeiagm'
head -c 4 /tmp/ext.crx | xxd
curl -s -w '%{http_code}\n' 'http://localhost:8787/api/crx?url=https://example.com/x.crx'
```
Expected: `200` with a non-trivial size, the first four bytes reading `Cr24`, and `403` for the off-allowlist URL.

Then deploy and check the page:

```bash
cd worker-crx && npx wrangler deploy
```
Paste a store URL into the page and confirm it loads. Then check the failure copy by pasting `https://example.com/x.crx` — the message must name the dropzone as the way around it.

- [ ] **Step 8: Commit**

```bash
git add src/tools/crx-core.js src/tools/crx-core.test.js src/tools/crx-viewer.js worker-crx
git commit -m "feat(crx): load extensions from the stores through a scoped proxy"
```

---

### Task 14: The blog post, the changelog, and the gates

**Files:**
- Create: `src/pages/blog/crx-viewer.astro`
- Modify: `src/pages/blog/index.astro`, `CHANGELOG.md`, `VERSION`, `TODOS.md`

- [ ] **Step 1: Write the post**

Copy the structure of `src/pages/blog/ai-token-calculator.astro` exactly: `Base` + `Layout` + `BlogPostShell` + `BlogToolEmbed`, a `BlogPosting` schema with `datePublished: '2026-09-12'`, a breadcrumb schema, and `image: 'https://maratool.com/og/developer.png'`.

Required content, in order:
1. A job-phrased headline: "How to open a .crx file and read what an extension actually does".
2. A one-sentence lead.
3. `<BlogToolEmbed slug="crx-viewer" />`
4. "How it works" — three numbered steps.
5. A section explaining the container: `Cr24`, the version word, the signature header, the ZIP behind it. This is the part that earns the `how to open crx file` query, because it explains *why* the double-click does nothing.
6. A section on reading the permission list: which permissions describe reach over your data and which are routine.
7. A closing note linking `/crx-viewer/` and `/developer/`.

Constraints from the invariants: the description is 140-160 characters, contains no em dash, must not paraphrase the tool page's description, and every internal href ends with a trailing slash.

- [ ] **Step 2: Run the humanizer on the prose**

Invoke the `/humanizer` skill against the post body. Required by project rules for every new post. Specifically: no em dashes, no bold-header bullet lists, no "-ing" filler analyses, none of the AI vocabulary set, varied sentence length, concrete specifics rather than vague claims.

- [ ] **Step 3: Add the index entry**

In `src/pages/blog/index.astro`, add to the head of the `posts` array (newest first):

```js
  { slug: 'crx-viewer', title: 'How to open a .crx file and read what an extension actually does', date: 'September 12, 2026', description: '<the same 140-160 char description as the post>' },
```

Match the exact shape of the neighbouring entries — read them first rather than assuming these field names.

- [ ] **Step 4: Update the release files**

`CHANGELOG.md`, new top section, Keep a Changelog format:

```markdown
## [0.6.0] - 2026-09-12

### Added
- CRX viewer (`/crx-viewer`): opens a Chrome extension from a file or a Web Store ID, explains every requested permission in plain English, verifies the CRX signature and derived extension ID, browses and searches all the source, and saves the archive as a plain `.zip`.
- `worker-crx`: a scoped proxy for store downloads, needed because extension stores send no CORS headers.
```

Then set `VERSION` to `0.6.0` (the current value is `0.5.0`) and use that same number as the CHANGELOG heading. Remove any now-done CRX line from `TODOS.md`.

- [ ] **Step 5: Run every gate**

```bash
npm test
npm run build
```
Expected: both clean. `page-lastmod.json` will have changed from the prebuild — commit it with the rest, or the new pages carry a stale date the deploy box cannot recompute.

- [ ] **Step 6: Verify the deployed result in a browser**

Per the project rule that a passing build is not evidence of a working page: open `/crx-viewer/`, load a real extension, and confirm the manifest panel, the tree, the viewer, the search and both downloads all work. Inspect a JS-created `.crx-node` and a `.crx-perm-list li` and confirm the global styles applied.

- [ ] **Step 7: Commit**

```bash
git add src/pages/blog/crx-viewer.astro src/pages/blog/index.astro CHANGELOG.md VERSION TODOS.md src/data/page-lastmod.json
git commit -m "docs(crx): guide post, changelog and version bump"
```

---

## Self-review against the spec

| Spec section | Covered by |
|---|---|
| CRX2 / CRX3 / ZIP detection, protobuf header walk | Task 2 |
| Extension ID from the public key | Tasks 1-2 |
| Three-part signature verification, ECDSA as `unsupported` | Task 5 |
| EOCD backwards scan, ZIP64, central directory | Task 3 |
| `DecompressionStream` inflation, no dependency, feature detect | Task 4 |
| CRC-32 check surfaced per file, not thrown | Tasks 1, 4, 10 |
| Robustness table (encrypted, bad method, truncated, traversal, directories) | Tasks 3-4 tests |
| Permission dictionary in plain English | Task 6 |
| MV2 and MV3 derivations, CSP, content scripts, background | Task 6 |
| Observations list with no risk score | Task 6 |
| Header card, manifest panel above the tree, tree + viewer | Tasks 8-10 |
| Code / image / hexdump renderers, re-indent | Tasks 7, 10 |
| Search across files, chunked, cancellable, size-capped | Task 11 |
| Download as clean `.zip`, download single file | Tasks 10, 12 |
| `<style is:global>`, min-height, escaped filenames, `setVisible` | Task 8, Global Constraints |
| Store loading, allowlist, size cap, magic check, cache, rate limit | Task 13 |
| Page ships before the worker; file mode never depends on it | Task 13 error copy |
| Honest privacy wording in the hint and the FAQ | Task 8 |
| Error copy naming the file and the next step | Tasks 2-4, 13 |
| Core and manifest unit tests | Tasks 1-7, 13 |
| Blog post with `BlogToolEmbed`, humanizer pass, index entry | Task 14 |
| No trace of the reference implementation | Global Constraints |

Out-of-scope items in the spec (version diffing, source maps, static analysis, repacking, risk score) have no task, which is correct.

Two notes carried forward for the executor:

- Task 8 leaves `npm test` failing the `blogPost:true` invariant until Task 14. Either accept that one known failure between the two tasks or add `blogPost: true` in Task 14 instead of Task 8.
- Task 9's `init()` grows in Tasks 10-13. Each of those tasks says where its listeners go; add them to the same function rather than creating a second one.
