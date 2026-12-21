# Changelog

All notable changes to this project. Format: [X.Y.Z] - YYYY-MM-DD.

<!-- reconstructed from merged PRs on 2026-09-08 by /standardize -->

## [0.12.0] - 2026-12-21

### Added
- `/extension/privacy/`: the browser extension's own privacy policy, for the store listings. It restates the extension's policy for the current tools (video speed, Picture-in-Picture, Tab Cleaner, social media blocks and screenshots): what is stored on the device and for how long, what the licensing service at `license.maratool.com` and Stripe receive, the permissions asked for and when, and how to delete the data. Publisher Maravilhosa Holding, contact maratool@marcell.com.br.

### Changed
- The extension pages' footer links (pricing, licence recovery, changelog, feature pages) and the refund page link to the extension privacy policy, and the website's `/privacy/` page points extension users to it.

## [0.11.1] - 2026-12-20

### Changed
- The extension pages describe the smaller, focused extension: five tools for focus and time in the browser (video speed, Picture-in-Picture, Tab Cleaner, social media blocks and screenshots). The home's hero, tool counts, ticker, FAQ, meta description and JSON-LD, the pricing page, the changelog page description, the about page and the footer tagline (no longer "the only plugin you need") follow.
- The free-vs-licence comparison follows the new reverse trial: every tool for 7 days on a new install, then screenshots of the visible area or a selected region (PNG, JPEG, copy or PDF), video speed up to 2× and Picture-in-Picture stay free. The lifetime licence adds speeds above 2× (up to 16×) with always-visible controls on chosen sites, Tab Cleaner, social media blocks, full-page screenshots, the capture editor, text extraction and delayed, screen or window and imported-image captures. Each feature page says which part of its tool is free and which needs the licence.

### Fixed
- One licence key is active in up to 3 browsers at a time, with slots freed from the extension's settings. The pricing page no longer says there is no device limit.
- The licence key is shown on screen at checkout; the site no longer promises an e-mailed copy. Lost keys point to the recovery page and maratool@marcell.com.br, the same address as refunds, and the recovery page says to write in if no e-mail arrives within a few minutes.
- The invented free-tier quotas (10 captures a day, one Tab Cleaner rule, "stated limits") are gone.

### Removed
- From the extension's tool list: the redirect tracer, page ruler, design panel, element export, table extraction, typography swap, site stack, page themes, cookie dialog refusal, JavaScript toggle, Google extras and video saving. They are not in the current Maratool extension and are coming as extensions of their own.

## [0.11.0] - 2026-12-20

### Changed
- Buying the extension now goes through the licensing service: the buy button is a plain link to `license.maratool.com/buy`, which picks the regional price, reserves one of the 300 founders licences and opens Stripe Checkout.
- The pricing card reads the visitor's own offer from `license.maratool.com/v1/offer` in the browser and shows the live price (in reais for Brazil), the regional line and "N of 300 founders licences left". When the service cannot be reached it shows the static US$29 founders / US$49 regular fallback and the buy link still works.
- Lost-key recovery links to `license.maratool.com/recover`, next to the buy button and on `/extension/license/`, whose form is now live.
- Pricing, refund and privacy pages describe founders and regional pricing as the licensing service applies them.

### Removed
- The site's own extension storefront backend: `/api/geo`, `/api/launch-count` and `/api/stripe-webhook` in the Pages worker, the KV launch counter, Stripe webhook filtering, the empty Payment Links config, the price-band table and the generated `public/extension-bands.js` / `public/extension-core.js`.

## [0.10.1] - 2026-12-20

### Removed
- The "Featured on CodeHype" badge from the site footer.

## [0.10.0] - 2026-12-12

### Added
- Extension storefront, feature pages, regional pricing preview, changelog, licence recovery fallback and refund page.
- Shared Frame design system and a dedicated `/web-tools/` directory for 542 free tools.
- A Cloudflare Pages smoke test for redirects, embeds, exercise media and regional pricing (`npm run check:pages`).

### Changed
- Move tool pages under `/web-tools/` and permanently redirect their old URLs, including exercise detail routes.
- Update navigation, embeds, structured data, tool citations and sitemap handling for the migrated routes.

### Fixed
- Keep the exercise search index, photos and illustrations available at their original URLs.
- Label the extension as a preview, remove preorder markup and hide launch scarcity when regional pricing wins.
- Preserve clinical styles, category preview images and page history after the route migration.
- Remove stale checkout links when the visitor's resolved price is unavailable, and filter webhook accounting to paid launch purchases.

## [0.9.0] - 2026-11-05

### Added
- What Book Is This Movie Based On? (`/what-book-is-this-movie-based-on`): search 62 movies and TV series adapted from books and see the book behind each one, its author, its number in the series, every other adaptation of each book, and what to read next. Shareable result in the URL hash, copyable answer, and a crawlable list of every adaptation grouped by book series
- Book data is a committed snapshot of [MoviesBooks](https://moviesbooks.com) (24 sagas), taken from the schema.org JSON-LD on their pages by `scripts/sync-moviesbooks.mjs`; nothing is fetched at runtime and every result links to the matching MoviesBooks page
- `src/tools/book-movie-core.js` with unit tests: search ranking, reading-order model, and an origin check on every outbound link
- Guide post at `/blog/what-book-is-this-movie-based-on`

## [0.8.1] - 2026-10-24

### Added
- Google Analytics 4 (G-G7M06KJXZF, Banana Holding account) on every page next to Cloudflare Web Analytics: loaded on `load`, skipped in embeds, one page view per document, page address reduced to origin + path so tool input in the URL never reaches Google
- Privacy policy updated to disclose Google Analytics and its cookies

## [0.8.0] - 2026-10-13

### Added
- HP 12C calculator (`/hp-12c-calculator`): the full financial keyboard in the browser, with RPN, time value of money, NPV and IRR, amortization, bonds, depreciation, dates, statistics and programs, plus a live stack and financial-register panel and a paper tape
- HP 15C calculator (`/hp-15c-calculator`): the full scientific keyboard, with complex numbers, matrices, SOLVE, numeric integration, statistics and programs
- Both keep continuous memory in the browser, save and load memory files, map the computer keyboard to every key, and open a program editor window
- The calculator app lives in `apps/hp-calculators` (Rust engine compiled to WebAssembly, React page), restyled to the maratool palette; `npm run build:hp-calculators` rebuilds it into `public/hp-calculators/`
- Guide posts at `/blog/hp-12c-calculator` and `/blog/hp-15c-calculator`

## [0.7.0] - 2026-09-14

### Added
- iPhone Duo simulator (`/iphone-duo-simulator`): renders a URL or pasted HTML at both panels of Apple's foldable, 466x678 folded and 890x626 unfolded, with a side-by-side view that draws the two at one shared scale
- Breakpoint table showing which Tailwind and Bootstrap tier each fold state lands on, and which tier the 424px hinge jump skips entirely
- Copyable media queries for both panels plus the `horizontal-viewport-segments` enhancement
- Crease overlay, rotation, zoom, and shareable state in the URL hash
- `src/tools/iphone-duo-core.js` with unit tests: panel geometry, aspect labels, PPI and the breakpoint maths derived from the two measured viewports rather than hardcoded
- Guide post at `/blog/iphone-duo-simulator`

## [0.6.0] - 2026-09-12

### Added
- CRX viewer (`/crx-viewer`): opens a Chrome extension from a file or a Web Store ID, explains every requested permission in plain English, verifies the CRX signature and derived extension ID, browses and searches all of the source, and saves the archive as a plain `.zip`
- `worker-crx`: a scoped download proxy for the extension stores, needed because they send no CORS headers

## [0.5.1] - 2026-09-12

### Added
- Cloudflare Web Analytics beacon on every page, cookieless and skipped inside blog tool embeds
- Privacy policy section documenting what the beacon sends, plus disclosure of the feedback button and web font
- Build-time invariants in `src/seo-invariants.test.js` that fail `npm test` if the beacon token, its embed guard, `spa: 'false'`, the load-time injection or the built output goes missing

### Fixed
- Privacy policy and `llms.txt` no longer claim the site runs no analytics
- Privacy policy "Last updated" date now reflects the change

## [0.5.0] - 2026-09-08

### Added
- QR Code Scanner — decode from image, paste, or camera (#122)
- YouTube tutorial video embeds on 3 pilot tool posts (#123)

### Changed
- Fix silent runtime failures across all tools + structured-data and SERP SEO gaps (#128)
- SEO and content pass: SERP-length meta, and 121 pages with a cloned FAQ (#129)

### Fixed
- Restore ffmpeg progress reporting across all 16 ffmpeg tools (#124)
- Real per-page sitemap lastmod + qrcode spelling coverage (#125)

## [0.4.0] - 2026-08-27

### Added
- Max model tier, paragraphs, anti-repetition & vocab biasing (#100)
- ASCVD + PREVENT cardiovascular risk calculators & blog guides (#106)
- PDF to PPT converter with editable elements (client-side) (#105)
- 10-min GIFs, until-end option, cancel button + UX fixes (#108)

### Changed
- 15 new tool pages, 14 broken ones fixed, and a staged sitemap (#113)
- Exercise database: 1,035 exercises with muscle maps, hubs and search (#116)
- Exercise thumbnails on cards, and exercises in the ⌘K search (#118)
- 7 new tools: 6 debt/interest calculators + Excel formula translator (#117)
- Fix publish dates on the 7 new blog posts (Aug 18 → Aug 26) (#120)

### Fixed
- Resolve 8 Dependabot vulnerabilities (#98)
- Bundle 82 broken tool scripts + add JPG-to-PDF & Rearrange-PDF tools (#107)
- Kill 308 redirect hops and retarget the pages that actually rank (#109)
- Unbreak 12 GIF tools and handle GIFs that used to crash the tab (#110)
- One streaming GIF decoder, replacing 4 copies that crashed the tab (#111)
- Unbreak 70 upload tools that went blank and add real progress (#112)
- Patch undici and nanoid to clear 10 Dependabot alerts (#114)

## [0.3.0] - 2026-07-31

### Added
- Shoe size converter (Brannock + sneaker fit standards) (#76)
- Target sneaker & tennis shoe size keywords (#77)
- OGG to MP3 and Opus to MP3 converters (browser-based) (#85)
- Wave 5 — unit & sizing converters (45 tools) (#86)

### Changed
- Add Video to Text tool (browser-based Whisper transcription) (#84)
- Add Describe Video with AI tool — frame-by-frame vision AI captions (#87)
- describe-video: promptable SmolVLM with context field, model badge, non-speech filter (#88)
- describe-video: multi-phase loading bars for better UX (#91)
- Repo-wide review: fix timezone, race, dead CSS and internal 404s (#94)

### Fixed
- Bring PR #77 sneaker/tennis keywords to main (#78)
- Label URL bar button "Fetch" not "Download" (#82)
- Align bubbles without tails (#93)
- Correct WebGPU Whisper dtype so transcription isn't empty (#97)

## [0.2.0] - 2026-06-29

### Added
- Browser-based video editor suite + GIF compressor (#31)
- 86 browser tools — full UI, TDD cores, blogs (#65)

### Changed
- Add Marapulse feedback widget site-wide (#40)
- Add Wave A & C tools: AI calculators, markdown converter, image compressor, marketing math (#41)
- Add Wave B SEO audit tools with paste-only limitations (#42)
- Add blog posts for Wave B SEO audit tools with embeds (#43)
- Consolidate 10 Dependabot PRs — Astro 6, vitest 4, security patches (#44)
- Upgrade to Astro 7 (#47)
- Add PR checks and close stale Dependabot PRs (#48)
- Wave 1 tool expansion: Finance, Business, E-commerce + 20 new tools (#49)
- Wave 2: 23 new tools (Finance, Business, CSV, API, Date, E-commerce, AI) (#50)
- Skip marapulse widget on embed pages (#51)
- Wave 3: 18 new tools (SQL, AI, Security, HTML/Web, Education) with TDD (#52)
- Add EPUB Converter — convert e-books to PDF, HTML, or TXT (#53)
- Fix external iframe embeds blocked by X-Frame-Options (#55)
- Add Document Converter — DOCX to PDF, EPUB to HTML, and more (#54)
- Add MNG to APNG converter (#56)
- Add VERT-parity file converter (images, audio, video, documents) (#57)
- a (#58)
- Wave 4: 56 browser-native tools with TDD cores and blog posts (#59)
- Clean up tool categories: distinct colors, fix misfiles, merge E-commerce into Business (#61)
- Fix blog mobile layout: date overlap and sidebar drawer (#62)
- Add Fizzy task feed instructions to CLAUDE.md (#63)
- Add 13 GIF/image tools from Fizzy backlog (#64)
- Clarify video-to-video routing test description (rescues #60) (#68)
- Bump @imagemagick/magick-wasm from 0.0.32 to 0.0.41 (#67)
- Bump actions/setup-node from 4 to 6 (#66)
- Force-push main to archive to fix broken deploy (#69)

### Fixed
- Load pandoc.wasm from CDN to clear Cloudflare 25 MiB limit (#70)
- Version /styles CSS links so the mobile burger menu works (#71)

## [0.1.0] - 2026-05-24

### Changed
- Revert repo URLs to /maratool (post-rename) (#9)
- Bump wrangler from 4.76.0 to 4.94.0 in /worker (#1)
- Bump defu from 6.1.4 to 6.1.7 (#3)
- Bump postcss from 8.5.8 to 8.5.15 (#6)
- Bump devalue from 5.6.3 to 5.8.1 (#2)
- Bump ws and @astrojs/cloudflare (#7)
- Bump vite from 6.4.1 to 6.4.2 (#5)
- Bump picomatch from 2.3.1 to 2.3.2 (#10)
- Bump h3 from 1.15.5 to 1.15.11 (#11)
- Bump smol-toml from 1.6.0 to 1.6.1 (#12)
- Bump svgo from 4.0.0 to 4.0.1 (#14)
- Auto-mirror main to maratool-archive (eliminates manual sync step) (#15)
- Add Deployment section to README (#16)
- Announce open source: GitHub link, blog post, honest Instagram caveat (#17)
- Only run the mirror job on the source repo (#21)
- Ignore @astrojs/cloudflare major bumps until Astro 6 (#20)

### Fixed
- Pin @astrojs/cloudflare to ^12.x to restore Astro 5 compat (#18)
- Make search trigger styles available site-wide; misc updates (#22)
