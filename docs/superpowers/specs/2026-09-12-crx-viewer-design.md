# CRX Viewer — design

**Date:** 2026-09-12
**Slug:** `/crx-viewer`
**Category:** Developer / Security

## The job

Someone has a Chrome extension and wants to know what is inside it: what
permissions it asks for, what its content scripts touch, whether its
background script phones home, and what the source actually says. The
Web Store shows a name, a screenshot and a permission list written by the
publisher. It does not show the code.

Today that person downloads a `.crx`, discovers it is not a file any
archive tool will open on a double-click, and gives up or goes hunting
for a command line.

The tool answers three questions, in this order of importance:

1. **What does this extension have access to?** — the manifest, decoded
   into plain English.
2. **What does the code do?** — every file, browsable and readable.
3. **Is this the extension it claims to be?** — the CRX signature, the
   public key, and the extension ID derived from it.

## Naming

Page title: `Open CRX File Online — View Chrome Extension Source | maratool`
H1 / `tools.ts` name: `Open CRX File Online`

The searches are job-phrased, not format-phrased: people type *how to open
a crx file*, *extract crx*, *crx to zip*, *view chrome extension source
code*. Keywords array picks those up.

Semrush API units were exhausted at design time, so these volumes are
unverified. Confirm through the logged-in web UI before the page ships; if
*extract crx file* outranks *open crx file*, the title leads with that
instead. The rest of the design does not depend on the answer.

## Architecture

Four modules. The first two are pure and unit-tested; the third is DOM; the
fourth is a separate deploy.

```
src/tools/crx-core.js        parse CRX + ZIP → entry list, inflate on demand
src/tools/crx-manifest.js    manifest.json → permission explanations, flags
src/tools/crx-viewer.js      UI: dropzone, tree, viewer, search, downloads
worker-crx/src/index.js      CORS proxy for store fetches
```

`crx-core.js` and `crx-manifest.js` have no DOM access and no imports, so
`crx-core.test.js` and `crx-manifest.test.js` can drive them with byte
arrays built in the test. Everything is written from the published CRX and
ZIP (APPNOTE.TXT) format specifications.

### crx-core.js

```
detectFormat(bytes)   → 'crx2' | 'crx3' | 'zip' | 'unknown'
parseCrx(bytes)       → { format, zipOffset, publicKey, signature,
                          signedHeaderData, declaredId }
extensionIdFor(key)   → 32-char id  (SHA-256 of the DER key, first 16
                          bytes, hex digits mapped 0-9a-f → a-p)
verifySignature(...)  → 'valid' | 'invalid' | 'unsigned' | 'unsupported'
readZip(bytes, off)   → entry[]  from the central directory
inflate(bytes, entry) → Uint8Array
```

**CRX container.** Magic `Cr24`, then a little-endian u32 version.

- Version 2: u32 public-key length, u32 signature length, then those two
  byte runs, then the ZIP.
- Version 3: u32 header length, then a `CrxFileHeader` protobuf. Read it
  with a small varint/field walker (~40 lines) rather than a protobuf
  runtime: field 2 and 3 are `AsymmetricKeyProof` messages holding the
  public key and signature, field 10000 is `signed_header_data`, whose
  own field 1 is the 16-byte `crx_id`.
- Anything else, including a bare `PK\x03\x04`: treat the whole file as a
  ZIP. That is what makes `.zip` and `.xpi` work for free.

**Signature check** uses WebCrypto `RSASSA-PKCS1-v1_5` / SHA-256 over the
CRX3 signed payload (`"CRX3 SignedData\x00"`, the u32 length of the signed
header, the signed header, then the ZIP bytes). Three separate facts get
reported, because they can disagree:

- the signature verifies against the embedded public key,
- the `crx_id` inside the signed header matches the ID derived from that
  key,
- that ID matches the Web Store ID the user asked for.

An extension repacked by a third party fails the third check while passing
the first two. That distinction is the interesting one and it is the reason
to show all three rather than a single green tick. ECDSA-signed CRX3 files
report `unsupported` rather than `invalid` — saying "invalid" about a
signature we simply cannot check is worse than saying nothing.

**ZIP reading** starts from the End of Central Directory record, scanned
backwards over the last 64 KB (the comment field can be up to 64 KB long).
If the EOCD holds the ZIP64 sentinel values, follow the ZIP64 locator
instead. Entries come from the central directory, not from local headers:
the central directory is authoritative and streaming the local headers
means reading the whole file.

**Inflation** is `DecompressionStream('deflate-raw')` for method 8 and a
byte copy for method 0, so nothing is added to `package.json`. Support
starts at Chrome 103, Safari 16.4 and Firefox 113 — all 2022-2023, so the
tool feature-detects and, where it is missing, says the browser cannot
open compressed archives instead of rendering garbage. Hand-rolling an
inflate for that tail is not worth ~120 lines of bit-level code; revisit
only if the analytics say otherwise.

(There is an `inflate()` in `wave4-ui-factory.js` that looks like prior
art but is a stub returning its input unchanged in both branches. It is a
separate pre-existing bug in the spreadsheet readers, not a base to build
on. Flagged, out of scope here.)

Inflated bytes are checked against the entry's stored CRC-32. A mismatch
is surfaced on the file, not thrown — a single corrupt entry must not take
down the archive.

### Robustness rules

Each is a test case, and each is a place where a naive reader dies on a
real-world file:

| Input | Behaviour |
|---|---|
| Encrypted entry (GP flag bit 0) | Entry listed, marked encrypted, not openable |
| Method other than 0 or 8 | Entry listed, marked "method N not supported" |
| CRC mismatch | Content shown, flagged as corrupt |
| No EOCD found | "This is not a CRX or ZIP file" before any parsing |
| `Cr24` with a truncated body | Same error, not a crash on a short read |
| Directory entries, zero-length files | Listed, no viewer attempt |
| Path traversal in a name (`../`) | Displayed literally, never used for a path |
| Duplicate names | Both kept, disambiguated in the tree |

Filenames are attacker-controlled and land in `innerHTML`, so every one
goes through `escapeHtml` from `tool-utils.js`.

### crx-manifest.js

Turns `manifest.json` into a report. The permission dictionary is the
substance here: `~90` Chrome permission strings, each with one sentence of
plain English. `tabs` becomes "Read the URL, title and favicon of every
open tab." `<all_urls>` becomes "Read and change data on every website you
visit."

It also derives, for both MV2 and MV3:

- manifest version, name, version, description, default locale
- host permissions, split into broad (`<all_urls>`, `*://*/*`) and specific
- content scripts: which URL patterns, which files, which run stage
- background: persistent page, event page, or service worker
- the CSP, and whether it permits `unsafe-eval` or remote script
- `externally_connectable`, `update_url`, `key`, declared `web_accessible_resources`

**Things worth knowing** is a flat list of observations, not a score.
A VPN extension legitimately needs `proxy` and `<all_urls>`; a scoring
widget that calls that "high risk" is noise and trains people to ignore
it. So: state the capability, state where it came from, let the reader
judge. Each observation names the manifest key it came from and links to
the file, so nothing is unfalsifiable.

## UI

Two panes below a header card, inside a `min-height` container so there is
no layout shift when the JS lands.

**Input row.** A dropzone taking `.crx` / `.zip` / `.xpi` (click, drop, or
paste), and next to it a text field taking a Web Store URL or a bare
32-character extension ID.

**Header card.** Extension name and version, icon rendered from the
archive, extension ID, CRX version, the three signature facts, file count,
packed vs unpacked size, and a "Download as .zip" button.

**Manifest panel** — the permission report, open by default. This is the
answer most visitors came for, so it is above the file tree, not behind a
tab.

**File tree** (left, ~280px) **and viewer** (right). Folders collapse,
each row shows its unpacked size, and the tree is sorted directories-first.
The viewer picks a renderer by content, not by extension alone:

- JS / JSON / CSS / HTML → line-numbered, highlighted by a small tokenizer
  in `crx-viewer.js` (strings, comments, keywords, numbers — four span
  classes, no highlight.js)
- images → rendered, with a note if an `<img>` refuses the bytes
- everything else → UTF-8 if it decodes cleanly, hexdump if it does not

A pretty-print toggle re-indents minified JS and CSS. Indentation only —
brace and bracket depth tracking that respects strings, comments and
regex literals. It is not a formatter and the label does not claim to be.

**Search across every file** is the feature that pays for the tool.
Substring or regex, run over every text entry, results grouped by file
with line numbers, click to jump. Because it has to inflate the whole
archive, it runs as a chunked async loop: progress bar, cancel button,
yields to the event loop between files, and inflated text cached so the
second search is instant. Entries over 4 MB are skipped and named in the
results, rather than silently dropped or freezing the tab.

Every panel gets `<style is:global>` — the tree, the viewer and the
results are all built by JS, so scoped styles would attach nothing.

## Loading from a URL

The Web Store CDN sends no CORS headers, so the browser cannot fetch a CRX
directly. A Cloudflare Worker at `worker-crx/`, deployed as
`maratool-crx-api.maravilhosa.workers.dev`, mirrors the conventions of the
existing `worker/`: `ALLOWED_ORIGIN`, per-IP rate limiting, a CORS helper.

```
GET /api/crx?id=<extension-id>&store=chrome|edge
GET /api/crx?url=<allowlisted-url>
```

It resolves a store ID to a download URL, fetches it following redirects,
and streams the bytes back. The `prodversion` the Chrome endpoint wants
lives in the worker, so bumping it is a worker deploy and never a site
rebuild.

**It is not an open proxy.** Arbitrary URLs are refused; the allowlist is
the three stores and the two GitHub release hosts:

```
clients2.google.com, clients2.googleusercontent.com, *.gvt1.com
microsoftedge.microsoft.com, *.deploy.static.microsoft
addons.mozilla.org
github.com (release assets only), raw.githubusercontent.com
```

Plus: HTTPS only, no request cookies forwarded, a 64 MB response cap
enforced while streaming, a first-bytes magic check for `Cr24` or `PK`,
and the response cached in the Cloudflare cache keyed on the resolved URL
(extension builds are immutable per version, so this is nearly free after
the first hit).

Anyone wanting to inspect a URL outside that list downloads the file and
drops it in. That path has no restrictions at all, which is the honest
trade: the unrestricted mode is the one that does not touch our servers.

**The page ships before the worker does.** If `/api/crx` is unreachable,
the URL field reports that store loading is unavailable and points at the
dropzone. File mode never depends on the worker.

## The privacy claim has to change, carefully

Most of this site says "nothing is uploaded" and means it. Here, that is
true of one of two modes, so the page says which:

> Drop a file and it is parsed in your browser — the extension never
> leaves your machine. Load one from the Web Store and the download is
> routed through our proxy, because the store blocks browsers from
> fetching it directly. The proxy passes the bytes through and keeps no
> copy.

That wording goes in the tool hint and in an FAQ answer. Overclaiming
here would be the one thing that could actually damage the site's
credibility, and the distinction costs three sentences.

## Errors

Every failure names the file and says what to do next. No stack traces,
no "something went wrong."

- Not an archive → "This file is not a CRX or ZIP. Extensions downloaded
  from the Web Store end in .crx."
- A store page's HTML saved as `.crx` → detected by magic bytes, named as
  such, since it is a common mistake.
- Worker unreachable or rate-limited → reported as the proxy's problem,
  with the dropzone as the way around it.
- Extension ID that the store does not know → "The store has no extension
  with that ID" rather than a raw 404.

## Tests

`crx-core.test.js` builds ZIP and CRX byte arrays in-process — no fixture
binaries committed — and covers: format detection across crx2/crx3/zip,
extension ID derivation against a known key/ID pair, EOCD scanning with a
64 KB comment, ZIP64, stored and deflated entries, CRC mismatch, encrypted
and unsupported-method entries, truncated input, and traversal in names.

`crx-manifest.test.js` covers MV2 and MV3 manifests, an unknown permission
string (must pass through, not crash), broad vs specific host splitting,
CSP `unsafe-eval` detection, and a manifest that is not an object.

Then the repo gates: `npm test` for the SEO invariants, `npm run build`
clean. Manual verification in the browser after the CSS is written, per
the scoping rule — inspect a JS-built tree row and confirm the styles
actually applied.

## Deliverables

- `src/tools/crx-core.js` + `crx-core.test.js`
- `src/tools/crx-manifest.js` + `crx-manifest.test.js`
- `src/tools/crx-viewer.js`
- `src/pages/crx-viewer.astro` — SEO block, WebApplication + FAQPage
  schema, breadcrumbs, how-to, 4 FAQs, related tools
- `src/pages/blog/crx-viewer.astro` — `BlogToolEmbed`, humanizer pass
- blog index entry, `tools.ts` entry (`blogPost: true`,
  `sitemapFrom: '2026-10-11'`, following the staging cadence)
- `worker-crx/` — worker, `wrangler.toml`, README note on deploying it
- `CHANGELOG.md` + `VERSION` bump

## Out of scope

- Diffing two versions of an extension
- Source-map resolution or bundle un-minification beyond re-indenting
- Static analysis of the JavaScript itself
- Repacking or re-signing an archive
- A permission risk score (see above — deliberate)
