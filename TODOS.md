# TODOS

Real open items, pulled from the README's "Contributing" section and open GitHub issues. Keep this current — stale entries are worse than none.

## Open issues

- **[#104](https://github.com/almeidamarcell/maratool/issues/104) — PDF to PPT converter with editable elements (client-side).** Fully-specced feature: drop a PDF, get an editable `.pptx` (text boxes, image objects, native shapes for simple vectors), 100% in-browser via CDN-loaded `pdfjs-dist` + `PptxGenJS`, with an OCR fallback (Tesseract.js) for scanned PDFs. See the issue body for the full design (conversion pipeline, file list, SEO plan, acceptance criteria).

## Security

- **Add a Content-Security-Policy to `public/_headers`.** **Priority:** P2. Every page pulls two third-party scripts from unpinned, mutable URLs (`static.cloudflareinsights.com/beacon.min.js` and `marapulse.com/widget.js`, with AdSense to come), and the site sends no `script-src`/`connect-src`. Tool pages are where people paste JWTs, private keys and API keys, so a content swap at any of those origins reads real secrets. SRI is not an option on rolling files. Two prerequisites before it can land: the two injectors in `Base.astro` are `is:inline`, so the policy needs per-script hashes or a nonce rather than `unsafe-inline`; and `applyEmbedFrameHeaders()` in `public/_worker.js` does `next.set("Content-Security-Policy", "frame-ancestors *")`, which would overwrite rather than merge the new policy on every `?embed=1` response. Start in `Content-Security-Policy-Report-Only`. Raised by the security specialist during the Cloudflare Web Analytics review (2026-09-12).

## From the README's "Contributing" section

- **Health calculators.** Over a hundred clinical scores live under `src/pages/` and `src/tools/`, each implemented from primary literature. Needs clinician review: formula errors, outdated guidelines, missing calculators.
- **New tools.** See `src/data/tools.ts` for the tool registry; copy a small existing tool (e.g. `uuid-generator`) as a template for new submissions.
- **Bug fixes.** Triage and fix reproducible bugs reported via GitHub Issues.

## Process notes (from CLAUDE.md, for contributors)

- Every new live tool needs a matching blog post (`blogPost: true` in `tools.ts`) with a `BlogToolEmbed` — enforced by `npm test`.
- Every tool page with a companion JS file that creates DOM elements must use `<style is:global>` (Astro's default scoped styles silently fail on JS-created elements).
- Run `npm test` and `npm run build` before considering any tool change done.
