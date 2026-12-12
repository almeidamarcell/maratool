# TODOS

Real open items, pulled from the README's "Contributing" section and open GitHub issues. Keep this current — stale entries are worse than none.

## Open issues

- **[#104](https://github.com/almeidamarcell/maratool/issues/104) — PDF to PPT converter with editable elements (client-side).** Fully-specced feature: drop a PDF, get an editable `.pptx` (text boxes, image objects, native shapes for simple vectors), 100% in-browser via CDN-loaded `pdfjs-dist` + `PptxGenJS`, with an OCR fallback (Tesseract.js) for scanned PDFs. See the issue body for the full design (conversion pipeline, file list, SEO plan, acceptance criteria).

## Extension storefront — before it can take money

The storefront ships as a preview. Payment activation needs the following
configuration and backend work. Until these land, the pricing block says so on the page rather than rendering a
button that goes nowhere.

- **Stripe Payment Links.** `paymentLinks` in `src/data/extension.ts` is empty, so every buy button reads "Checkout opens at launch". Needs one link per price the bands and the launch cap can produce (currently $19, $49, $25, $15).
- **Launch enforcement and atomic accounting (required before selling).** KV is eventually consistent, so concurrent webhook deliveries can lose increments or count a session twice. Replace the receipt/counter writes with an atomic store and enforce the shared 300-copy cap server-side, including already-open or shared Payment Links. The current UI counter does not deactivate a Stripe link. Keep `paymentLinks` empty until this is verified.
- **Stripe webhook filtering.** Launch Payment Links must copy `metadata.maratool_offer=extension_launch` into Checkout Sessions, sell exactly one licence, and deliver both `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Only live, paid, one-time sessions with that marker count; test, unpaid and unrelated purchases are ignored.
- **KV namespace + webhook secret.** `/api/launch-count` and `/api/stripe-webhook` in `public/_worker.js` need the `EXTENSION` KV binding and the `STRIPE_WEBHOOK_SECRET` secret. Without them the launch counter simply does not render — never a fake number.
- **Store listings.** `storeLinks` is empty because the extension has not been submitted (see `docs/STORE-LISTING.md` in `almeidamarcell/maratool-plugin`, including media downloads and the single-purpose review). The free tier's button reads "Store listing in preparation" until a URL is pasted in.
- **Licence lifecycle.** Implement and verify issuing a key after payment, delivery by email, activation in the extension, free-tier limits, recovery and revocation after refunds. Verify one licence per successful payment across retries. Update the preview copy, pricing FAQ, support and refund pages together when these flows are live.
- **Licence re-send endpoint.** `RESEND_ENDPOINT` in `src/pages/extension/license.astro` is empty, so the form is disabled behind a `mailto:` fallback.
- **Changelog.** Summarize the public changes from the extension changelog in `src/data/extension-changelog.md` and bump `version` in `src/data/extension.ts` at each release; `npm test` fails if the two disagree.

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
