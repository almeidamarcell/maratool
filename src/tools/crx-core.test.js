import { describe, it, expect } from 'vitest'
import {
  crc32,
  idFromKeyHash,
  detectFormat,
  parseCrx,
  extensionIdFor,
  readZip,
  openArchive,
  readEntry,
  hasInflate,
  verifyArchive,
  parseExtensionSource,
} from './crx-core.js'

const bytesOf = (s) => new TextEncoder().encode(s)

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

// ─────────────────────────────────────────────────────── Task 1: primitives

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

// ──────────────────────────────────────────────────── Task 2: CRX container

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
    expect(detectFormat(bytesOf('<!DOCTYPE html><html>'))).toBe('unknown')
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
    expect(out.declaredId).toBe('abababababababababababababababab')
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
    expect(() => parseCrx(bytesOf('not an archive at all')))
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

// ─────────────────────────────────────────────────────────── Task 3: ZIP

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
    const cdAt = patched.length - 22 - (46 + 'odd.bin'.length)
    new DataView(patched.buffer).setUint16(cdAt + 10, 12, true)
    const entry = readZip(patched, 0).entries[0]
    expect(entry.method).toBe(12)
    expect(entry.supported).toBe(false)
  })

  it('decodes the DOS timestamp', async () => {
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

// ─────────────────────────────────────────────────────── Task 4: inflation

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

// ────────────────────────────────────────────── Task 5: signature verifying

const CRX3_PREFIX = new TextEncoder().encode('CRX3 SignedData\0')

async function rsaKeyPair() {
  return crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )
}

async function signedCrx3(zip) {
  const pair = await rsaKeyPair()
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', spki))
  const crxId = digest.subarray(0, 16)
  const signedData = pbBytes(1, crxId)
  const payload = concat([CRX3_PREFIX, u32le(signedData.length), signedData, zip])
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, payload))
  return { spki, sig, crxId }
}

// A Web Store CRX3 carries several RSA proofs. This builds that shape: the
// decoy proof comes first, the publisher key whose hash is the crx_id second.
function makeCrx3MultiProof(proofs, crxId, zip) {
  const parts = proofs.map((pr) => pbBytes(2, concat([pbBytes(1, pr.publicKey), pbBytes(2, pr.signature)])))
  const header = concat(parts.concat([pbBytes(10000, pbBytes(1, crxId))]))
  return concat([CR24, u32le(3), u32le(header.length), header, zip])
}

describe('verifyArchive', () => {
  it('reports a genuine CRX3 signature as valid and derives a matching id', async () => {
    const zip = await makeZip([{ name: 'manifest.json', data: bytesOf('{"manifest_version":3}') }])
    const { spki, sig, crxId } = await signedCrx3(zip)
    const archive = openArchive(makeCrx3(spki, sig, crxId, zip))
    const out = await verifyArchive(archive, null)
    expect(out.signature).toBe('valid')
    expect(out.idMatchesKey).toBe(true)
    expect(out.derivedId).toBe(out.declaredId)
    expect(out.matchesExpected).toBe(null)
  })

  it('reports invalid when the ZIP has been altered after signing', async () => {
    const zip = await makeZip([{ name: 'manifest.json', data: bytesOf('{"manifest_version":3}') }])
    const { spki, sig, crxId } = await signedCrx3(zip)
    const tampered = await makeZip([{ name: 'manifest.json', data: bytesOf('{"manifest_version":2}') }])
    const archive = openArchive(makeCrx3(spki, sig, crxId, tampered))
    expect((await verifyArchive(archive, null)).signature).toBe('invalid')
  })

  it('flags a repack: the signature verifies but the id is not the one asked for', async () => {
    const zip = await makeZip([{ name: 'manifest.json', data: bytesOf('{}') }])
    const { spki, sig, crxId } = await signedCrx3(zip)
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

  it('picks the proof whose key hashes to the declared id, not the first one', async () => {
    // The real-world regression: taking proofs[0] names the wrong key and
    // reports a repack warning on an extension straight from the store.
    const zip = await makeZip([{ name: 'manifest.json', data: bytesOf('{}') }])
    const { spki, sig, crxId } = await signedCrx3(zip)
    const decoy = await rsaKeyPair()
    const decoySpki = new Uint8Array(await crypto.subtle.exportKey('spki', decoy.publicKey))

    const archive = openArchive(makeCrx3MultiProof(
      [{ publicKey: decoySpki, signature: new Uint8Array(256) }, { publicKey: spki, signature: sig }],
      crxId,
      zip,
    ))
    const out = await verifyArchive(archive, null)
    expect(out.proofCount).toBe(2)
    expect(out.derivedId).toBe(out.declaredId)
    expect(out.idMatchesKey).toBe(true)
    expect(out.signature).toBe('valid')
  })

  it('still reports a mismatch when no proof matches the declared id', async () => {
    const zip = await makeZip([{ name: 'manifest.json', data: bytesOf('{}') }])
    const { spki, sig } = await signedCrx3(zip)
    const archive = openArchive(makeCrx3(spki, sig, new Uint8Array(16).fill(0xff), zip))
    const out = await verifyArchive(archive, null)
    expect(out.idMatchesKey).toBe(false)
    expect(out.declaredId).toBe('pppppppppppppppppppppppppppppppp')
  })

  it('reports a CRX2 with a garbage key as unsupported, not a crash', async () => {
    const zip = await makeZip([{ name: 'a.txt', data: bytesOf('x') }])
    const archive = openArchive(makeCrx2(new Uint8Array([1, 2, 3]), new Uint8Array([4, 5]), zip))
    const out = await verifyArchive(archive, null)
    expect(['invalid', 'unsupported']).toContain(out.signature)
  })
})

// ───────────────────────────────────────────── Task 13: source parsing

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
