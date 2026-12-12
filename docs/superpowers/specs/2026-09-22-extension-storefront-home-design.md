# Extension storefront and product-first home — design

> **Implementation status, 2026-10-02:** The current storefront uses the v2
> “Frame” design handoff (Albert Sans, JetBrains Mono, green/lime and stone
> neutrals), shared through `public/styles/maratool-ds.css`. Tool routes and
> the browse directory now live under `/web-tools/`, with permanent redirects
> from all previous tool paths; category hubs retain their existing URLs.
> The pricing and refund copy use `src/data/extension.ts` (currently a 7-day
> refund window). These changes supersede the original scope and visual rules below.
>
> Checkout remains disabled. Before accepting money, replace the KV receipt
> and counter writes with an atomic store and enforce the launch inventory
> server-side. The current counter cannot enforce a 300-copy cap or guarantee
> idempotency across concurrent deliveries. The webhook filters for live,
> paid, one-time launch sessions with `metadata.maratool_offer=extension_launch`
> and handles delayed-payment success. See `TODOS.md` for the activation gates.

> **Amendments, 2026-09-22 (after review of the first build):**
>
> - **D6 reversed.** The extension is called **maratool** — "maratool for
>   Chrome and Firefox", "the maratool extension" — not Maraplugin. The
>   brand query already carries 42 of the home's 87 quarterly clicks, one
>   name removes the "Maraplugin is the extension version of maratool"
>   sentence from every surface, and "plugin" is a weak word. Maraplugin
>   survives only as the extension repo's working name; older changelog
>   entries say it and the changelog page says so.
> - **Routes moved** from `/maraplugin/*` to `/extension/*`. Nothing was
>   ever published at the old paths, so no redirects.
> - **The home drops the web-tools band** (search box + 12 category chips).
>   Tool SEO lives on the tool pages and hubs, not on the home; the topbar
>   already carries a "Web tools" link and the ⌘K search on every page. The
>   home keeps one line in the closing band pointing at `/all/`, and the FAQ
>   entry answering "are the web tools free?".
> - **Nav label** is "Web tools", not "Tools", now that the extension is also
>   a set of tools. The sidebar on tool pages keeps "All tools".
> - **Visual system** follows the reference approved the same day: display
>   serif at hero scale, Inter 600–800 body, full-bleed cream/ink bands,
>   24px cards. DESIGN.md's utilitarian rules still govern the tool pages.
> - The extension is at **0.24.3 with sixteen shipped features**, not 0.5.0
>   with three. The three feature pages stand; the other thirteen are listed
>   on the home as a numbered list, and get a page each as they earn one.
>
> Paths below are as written originally; the current ones are `src/data/extension.ts`,
> `src/lib/extension-core.js`, `scripts/gen-extension-worker.mjs`,
> `public/extension-{core,bands}.js`, `src/components/Extension{Pricing,Styles}.astro`
> and `src/pages/extension/`.

**Date:** 2026-09-22
**Routes:** `/`, `/extension/*`, `/refund/`
**Touches:** `index.astro`, `Topbar.astro`, `public/_worker.js`, `public/_redirects`, `about.astro`, new `src/data/extension.ts`

## The job

Maraplugin is a paid browser extension (screenshots, video speed, Tab
Cleaner at 0.5.0; roadmap in its own repo). It needs a place to be bought.
maratool.com is that place: it has the domain, the brand search, and the
deploy pipeline, and there is no plan for a paid tier on the web tools
themselves. The web tools stay free, ad-supported, and untouched.

The home page becomes the product page. The tool directory it replaces
lives on at `/all/` and the twelve category hubs, and stays reachable from
the home in one scroll or one keypress.

## Why the home, and why nothing on the tool pages

Search Console, 13 Jun to 12 Sep 2026: 87 clicks in 92 days. 62 of them
landed on `/`. 42 came from the query `maratool`. Every tool page combined
made 25 clicks in three months. 250 of 2,535 known URLs are indexed;
1,812 are "discovered, not indexed".

So today the home is the funnel, the brand search is the audience, and a
conversion layer threaded through 553 tool pages would be optimising a
flow that does not exist. This design puts the pitch where the clicks
are and leaves the tool pages alone. If tool-page traffic ever justifies
it, a relevance-gated CTA layer is a separate spec.

## Decisions already made

| # | Decision |
|---|---|
| D1 | No paid tier for the web tools, ever. Maratool is the funnel; the Maraplugin licence is the product. |
| D2 | Storefront lives on maratool.com under `/extension/`, in this repo. No new domain, no adapter. |
| D3 | Sell from day one at a launch price capped by copies, delivered as a licence key. Not a waitlist. |
| D4 | Free tier limited by usage quotas and features; one lifetime purchase unlocks everything. |
| D5 | Home is product-first. No sticky bar, no ad-column promo, no inline CTAs on tool pages. |
| D6 | Product name stays **Maraplugin**. The H1 says it. |

## Scope

**In**

- New `/` (product-first, no sidebar, no ad column).
- `/extension/pricing/`, `/extension/screenshot/`, `/extension/video-speed/`,
  `/extension/tab-cleaner/`, `/extension/changelog/`, `/extension/license/`.
- `/extension/` → 301 `/` (the home *is* the landing; a second one is a duplicate).
- `/refund/`, linked from the pricing block and the footer next to Privacy and Terms.
- Three endpoints in `public/_worker.js`: `/api/geo`, `/api/launch-count`,
  `/api/stripe-webhook`. One KV namespace.
- `src/data/extension.ts`: single source of truth for prices, cap, regional
  bands, free-tier limits, feature list, roadmap.
- Copy fixes: home FAQ, `about.astro`, the tagline.
- Invariant tests for the new pages and the data file.

**Out**

- Anything on the 553 tool pages, their layout, their ad slots.
- Sticky launch bar, ad-column promo, inline pair CTAs.
- Feature pages for unshipped features. One page ships per feature as it ships.
- Quota enforcement inside the extension. The site *states* limits; it does not enforce them.
- The licensing service, key validation, refunds workflow. `/extension/license/` posts to it; it does not implement it.
- Index hygiene for the 237 redirect and 176 alternate-canonical URLs. Separate task.
- Renaming either product.

## Pages

### `/` — home

Rendered with `Base` + `Topbar` + `Footer` directly, not `Layout`. No sidebar,
no ad column. Max content width 1120px, centred.

Top to bottom:

1. **Topbar.** The shared component gains one nav link, `Pricing` →
   `/extension/pricing/`, sitewide; that is the only change the 553 tool
   pages see. On the home only, a solid `Buy · $19` button sits after the
   search field. Nav order: `Tools · Pricing · Blog · About`; Contact
   moves to the footer.
2. **Hero.** Two columns.
   Left: kicker `Extension for Chrome and Firefox · 0.5.0`;
   H1 `Maraplugin: full-page screenshots, video speed and tab cleanup, on the page you are already on.`;
   one paragraph; buttons `Buy lifetime licence · $19` (solid) and
   `Add to Chrome, free` (outline); launch line in mono:
   `● Launch price, $49 later · N of 300 launch copies left`.
   Right: real screenshot. Use `docs/images/capture-studio.png` from the
   Maraplugin repo (exists today) as a static PNG; a short looping video
   replaces it when one exists. Explicit width/height to hold layout.
3. **Browser row.** `Works in Chrome · Firefox · Edge · Brave · Arc · Opera · Vivaldi`
   left; `Manifest V3 · no telemetry · runs locally` right. Hairline below.
4. **Features.** Kicker `What it does today`, H2 `Three tools. Each one complete.`
   Three cards: visual, index, title, two-sentence description, and a
   footer line `Free: <limit>` read from the data file. Card links to its
   feature page. Below the grid, a `Coming:` row of dashed chips from
   `roadmap[]`. Chips are plain text, not links.
5. **Pricing block.** See *Pricing* below. Identical component on
   `/extension/pricing/`.
6. **The free tools.** H2 `And the 553 tools stay free, in your browser.`
   (count from `tools.ts`), one paragraph, the search box, 12 category
   chips with counts, link `See all 553 ›` to `/all/`.
7. **FAQ.** Six questions, `FAQPage` schema:
   Are the tools on this site still free? · What is Maraplugin? ·
   What are the free tier's limits? · Is it really a one-time payment? ·
   Which browsers does it work in? · Do you offer refunds?
   The first answer states plainly that the web tools are free, ad-supported,
   no account, and that Maraplugin is a separate, paid extension.
8. **Footer.** Existing wordmark. Add `Refund` and `Contact` next to `Privacy` and `Terms`.

Copy passes through the `humanizer` skill before it ships, same rule as
blog posts.

**SEO.** Title `Maraplugin — Full-page screenshot, video speed & tab cleaner extension | maratool`
(check it against the SERP budget test; trim the middle clause if it fails). Description 140–160 chars. Schema:
`SoftwareApplication` (`applicationCategory: BrowserApplication`,
`operatingSystem: Chrome, Firefox`, `offers` with the launch price in USD)
plus `FAQPage`. The home drops its `ItemList` of every tool; `/all/`
already carries one via `buildToolItemList`.

**Language.** English, like the rest of the site. The prototypes in
`.context/prototypes/` are in Portuguese because they were for review;
the strings above are the shipping ones.

### `/extension/pricing/`

Kicker, H2 `Pay once. Keep it forever.`, sub line, regional banner, the
two-column card, delivery strip, then a purchase FAQ (payment processor,
what a licence key is, how many devices, refund window, what happens when
the store listing goes live). `Layout scope="page"` with sidebar, so
someone arriving from a tool page keeps their bearings.

### `/extension/<feature>/` × 3

`Layout scope="page"`. H1 job-phrased (`Full-page screenshot extension for
Chrome and Firefox`, not `Screenshots`). Sections: what it does (three
sentences), how it works (three numbered steps), free-tier limit and what
Lifetime removes, a `Related free tools` list of 2–3 maratool tools that do
the same job on an uploaded file (`/crop-image/`, `/video-screenshot/`,
`/video-speed/`), CTA row. `WebApplication` schema is wrong here; use
`SoftwareApplication` with the same `offers`.

### `/extension/changelog/`

Rendered from a copy of Maraplugin's `CHANGELOG.md` committed at
`src/data/extension-changelog.md`. Updated by hand at each release; a
stale changelog is a visible bug, not a silent one.

### `/extension/license/`

One email field, one button. Posts to the licensing service's
resend-endpoint. Until that endpoint exists the page ships with the form
disabled and a `mailto:` fallback, so the link in the delivery strip never
404s.

### `/refund/`

Plain page. 30-day window, how to ask, what happens to the key.

## Pricing

All numbers live in `src/data/extension.ts`. Nothing renders a price
literal.

```ts
export const pricing = {
  currency: 'USD',
  list: 49,
  launch: { price: 19, cap: 300 },
  bands: {
    1: { off: 0,   countries: ['US','CA','GB','IE','DE','FR','NL','SE','NO','DK','FI','CH','AT','BE','AU','NZ','JP','SG'] },
    2: { off: 0.5, countries: ['BR','MX','AR','CL','CO','PL','CZ','HU','PT','GR','TR','ZA','MY','TH'] },
    3: { off: 0.7, countries: ['IN','ID','PH','VN','PK','BD','NG','KE','EG','UA'] },
  },
}
```

Unlisted countries are band 1.

**Resolution rule.** `regional = round(list × (1 − off))`. Buyer pays
`min(launch, regional)` while launch copies remain, `regional` after. The
two never stack. The UI labels whichever won: `Launch price` or `Regional
price for <country>`. During launch a band-2 visitor sees $19 labelled as
launch price and a banner that says the regional price applies after
launch, not a banner promising a discount that does not apply.

**Checkout.** Stripe Payment Links, one per resolved price. The page picks
the link; there is no server-side session. Payment Links cannot enforce
the 300 cap by themselves; the webhook handles it (below).

**Launch counter.** Rendered only from `/api/launch-count`. If the fetch
fails or returns nothing, the counter and the progress bar are not
rendered and the launch line falls back to `Launch price, $49 later`.
Never a hardcoded or estimated number. A fake counter is a dark pattern
and this site's whole pitch is that nothing about it is fake.

When `claimed >= cap`, the pricing block renders the list price and the
launch UI disappears. No "sold out" banner; the offer simply ends.

## Worker

`public/_worker.js` grows from pass-through to a small router. It stays a
Pages worker; no Astro adapter.

| Route | Method | Does |
|---|---|---|
| `/api/geo` | GET | Returns `{ country, band }` from `request.cf.country` and the bands table. `Cache-Control: no-store`; the edge cache is keyed by URL, not country, so caching it would serve one country's band to everyone. |
| `/api/launch-count` | GET | Returns `{ claimed, cap }` from KV key `launch:claimed`. `Cache-Control: max-age=60`. |
| `/api/stripe-webhook` | POST | Verifies the Stripe signature, on `checkout.session.completed` increments `launch:claimed`. Idempotent on `session.id` (stores it as a KV key with a 30-day TTL and skips repeats). |

Everything else falls through to `env.ASSETS.fetch` as today, and the
`?embed=1` header rewrite is unchanged. Bindings: one KV namespace
`EXTENSION`, one secret `STRIPE_WEBHOOK_SECRET`. The worker cannot import
TypeScript from `src/`, so `scripts/gen-extension-bands.mjs` (added to
`prebuild`, loading the data file the way `scripts/lib/load-tools.mjs`
loads `tools.ts`) emits `public/extension-bands.js`. Generated, committed,
never hand-edited; the same pattern as `llms.txt`.

The pure parts (band lookup, price resolution, webhook idempotency check)
live in `public/extension-core.js` with unit tests. The worker only wires
them.

## Layout and CSS

- `index.astro` uses `<style is:global>` like every page with JS-created
  content (the counter and banner are JS-rendered).
- Every JS-rendered region has a `min-height` so the counter and banner
  arriving late cause no layout shift.
- The hero image has explicit dimensions.
- Design tokens from `DESIGN.md`: warm neutrals, terracotta accent, Instrument
  Serif italic only in the pricing headline and one word of the H1, Fira Mono
  for prices and counters. No gradients, no shadows beyond a hairline.
- Prototype at `.context/prototypes/v4.html` is the visual reference.

## Copy fixes outside the home

- `about.astro`: one paragraph explaining the two products and that the web
  tools stay free.
- Any remaining `No installs` phrasing site-wide is removed. `grep -ri "no installs"`.
- The home FAQ answers about "no paywalls" and "no accounts" are rewritten
  to scope to the web tools.

## Sitemap and indexing

The six new pages enter the sitemap immediately; six URLs are not a flood.
`prebuild` regenerates `page-lastmod.json`, which is committed with the
pages. `/extension/` is a redirect and does not appear.

## Tests

Existing invariants that the new pages must pass: trailing-slash hrefs,
unique titles and descriptions, brand suffix, SERP budget, 140–160
descriptions, `is:global` style, lastmod entry.

New:

- `extension-core.test.js`: band lookup for listed, unlisted and lowercase
  country codes; price resolution for all three bands during and after
  launch; the never-stack rule; webhook idempotency.
- `seo-invariants.test.js` additions: no `$<digits>` price literal in
  `index.astro`, `Topbar.astro` or anything under `src/pages/extension/`
  (prices come from the data file; the regex is `/\$\d+/`, which leaves
  template literals alone); `public/extension-bands.js` is not stale
  against `src/data/extension.ts`, same shape as the `llms.txt` check;
  the home has no `<aside class="sidebar">` and no `ad-slot-*`;
  `/refund/` exists and is linked from the footer.
- Manual, per CLAUDE.md: open the built home in the browser, confirm the
  counter renders from the endpoint, confirm the banner shows the right
  band with a forced country, confirm zero CLS as the JS lands.

## Reversibility

The directory home is one `git revert` away. `/all/` and the hubs never
change, so nothing a returning user relied on is gone.
