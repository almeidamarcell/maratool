# TODOS

Real open items, pulled from the README's "Contributing" section and open GitHub issues. Keep this current — stale entries are worse than none.

## Open issues

- **[#104](https://github.com/almeidamarcell/maratool/issues/104) — PDF to PPT converter with editable elements (client-side).** Fully-specced feature: drop a PDF, get an editable `.pptx` (text boxes, image objects, native shapes for simple vectors), 100% in-browser via CDN-loaded `pdfjs-dist` + `PptxGenJS`, with an OCR fallback (Tesseract.js) for scanned PDFs. See the issue body for the full design (conversion pipeline, file list, SEO plan, acceptance criteria).

## Extension storefront

Purchases go through the licensing service at `license.maratool.com`
(`services/licensing` in `almeidamarcell/maratool-plugin`). It picks the price
from the visitor's country, holds the only count of the 300 founders seats,
runs the Stripe checkout and its webhook, and re-sends lost keys. This site
links to `/buy` and `/recover` and reads `/v1/offer` from the visitor's
browser. Do not add a price table, counter or webhook back here.

- **Verify the live purchase end to end.** `/v1/offer` answered 500 on 2026-12-20 while the service's Stripe secrets were being set, so the card had only been seen in its static fallback (US$29 founders / US$49). On 2026-12-20 a local preview did get a live offer (R$79, 300 left), so the remaining steps can start: check the card shows the live price, the regional line for a mid/PPP country (Brazil in reais), and "N of 300 founders licences left"; then make one real purchase through `/buy` and a key recovery through `/recover`.
- **Delete the old storefront's leftovers in the accounts.** Removed from code in 0.11.0, still to delete by hand if they exist: the `EXTENSION` KV binding and the `STRIPE_WEBHOOK_SECRET` secret on the Cloudflare Pages project that serves maratool.com, the KV namespace behind that binding, any Stripe webhook endpoint pointing at `https://maratool.com/api/stripe-webhook`, and any Stripe Payment Links carrying `metadata.maratool_offer=extension_launch`.
- **Extension privacy policy.** `/extension/privacy/` is the privacy-policy URL for the store listings. It restates `docs/PRIVACY.md` in `almeidamarcell/maratool-plugin`; when that file changes, update the page and its "Last updated" line in the same release.
- **Store listings.** `storeLinks` is empty because the extension has not been submitted (see `docs/STORE-LISTING.md` in `almeidamarcell/maratool-plugin`, including media downloads and the single-purpose review). The free tier's button reads "Store listing in preparation" until a URL is pasted in. Checkout is open before the listings are, so a buyer gets a key for an extension they cannot install from a store yet; the delivery strip on the pricing card says so.
- **E-mail delivery of keys.** Not reliable for every address until the hosting plan for the licensing service's mail is decided, so the site says the key is shown on screen at checkout and points lost keys to `/recover` and `maratool@marcell.com.br` (`supportEmail` in `src/data/extension.ts`). Once delivery is reliable, the pricing card's delivery strip and the pricing FAQ can mention the e-mailed copy again; `src/extension-pages.test.js` blocks that wording until then, so change the test with the copy.
- **Five-tool extension: make the extension match the site.** On 2026-12-20 the owner cut the extension to five tools (video speed, Picture-in-Picture, Tab Cleaner, social media blocks, screenshots) with a new split: free after the trial are visible-area/region screenshots (PNG, JPEG, copy, PDF), video speed up to 2× and Picture-in-Picture; the licence adds speeds above 2× up to 16× with always-visible controls, Tab Cleaner, social media blocks, full-page screenshots, the editor, OCR and delayed/screen/imported captures. The site describes that now. The extension repo still ships 0.29.0 with the old tools and `FREE_CORE = ['capture.', 'speed.', 'always.', 'pip.', 'ruler.', 'license.']` in `packages/core/entitlement-gate.ts`, which leaves all of screenshots, every speed and the ruler free. Until a release matches, the site's free/licensed copy is ahead of the product. When it ships: bump `version`, add the release to `src/data/extension-changelog.md` (saying the removed tools are coming as extensions of their own), and check the hero kicker.
- **Free/licensed split.** `freeCore`, `licensedTools` and `speed` in `src/data/extension.ts` must match the extension's gate. A tool can be in both lists (free up to a point). Update both when anything moves; the home FAQ and the pricing lede describe the split in prose, and `src/extension-pages.test.js` pins the exact lists.
- **Roadmap line.** The home still prints "Designed, not built yet: Watch and repeat" (`roadmap` in `src/data/extension.ts`). Confirm it still belongs in the focused extension or empty the array.
- **Removed tools as their own extensions.** When one of them ships as a separate extension, it gets its own page; do not add it back to `alsoIncluded`, which lists only what is in the Maratool extension.
- **Changelog.** Summarize the public changes from the extension changelog in `src/data/extension-changelog.md` and bump `version` in `src/data/extension.ts` at each release; `npm test` fails if the two disagree.

## Security

- **Add a Content-Security-Policy to `public/_headers`.** **Priority:** P2. Every page pulls a third-party script from an unpinned, mutable URL (`static.cloudflareinsights.com/beacon.min.js`, with AdSense to come), and the site sends no `script-src`/`connect-src`. Tool pages are where people paste JWTs, private keys and API keys, so a content swap at that origin reads real secrets. SRI is not an option on rolling files. Two prerequisites before it can land: the injector in `Base.astro` is `is:inline`, so the policy needs per-script hashes or a nonce rather than `unsafe-inline`; and `applyEmbedFrameHeaders()` in `public/_worker.js` does `next.set("Content-Security-Policy", "frame-ancestors *")`, which would overwrite rather than merge the new policy on every `?embed=1` response. Start in `Content-Security-Policy-Report-Only`. Raised by the security specialist during the Cloudflare Web Analytics review (2026-09-12).

## From the README's "Contributing" section

- **Health calculators.** Over a hundred clinical scores live under `src/pages/` and `src/tools/`, each implemented from primary literature. Needs clinician review: formula errors, outdated guidelines, missing calculators.
- **New tools.** See `src/data/tools.ts` for the tool registry; copy a small existing tool (e.g. `uuid-generator`) as a template for new submissions.
- **Bug fixes.** Triage and fix reproducible bugs reported via GitHub Issues.

## Process notes (from CLAUDE.md, for contributors)

- Every new live tool needs a matching blog post (`blogPost: true` in `tools.ts`) with a `BlogToolEmbed` — enforced by `npm test`.
- Every tool page with a companion JS file that creates DOM elements must use `<style is:global>` (Astro's default scoped styles silently fail on JS-created elements).
- Run `npm test` and `npm run build` before considering any tool change done.
