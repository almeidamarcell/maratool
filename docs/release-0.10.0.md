# Maratool 0.10.0 release checklist

[PR #147](https://github.com/almeidamarcell/maratool/pull/147) updates the website.
The 542 web tools remain free. The homepage previews extension 0.29.0.
There is no public download or purchase in this release.

## Before merging

- [ ] Confirm the branch includes current main. Match VERSION, package.json, package-lock.json and CHANGELOG.md to the intended release date and version.
- [ ] Use the Node version in .nvmrc locally and check the Pages build environment for an overriding NODE_VERSION. Build with npm run build and publish dist.
- [ ] Run the commands below and check generated changes. Commit the page date snapshot after source edits. Pages uses a shallow checkout.
- [ ] Review the npm audit report. At preparation time four moderate findings remained through Astro, SVGO, css-select and css-what. The proposed forced change would downgrade Astro across major versions.
- [ ] Verify that storeLinks and paymentLinks remain empty. Confirm that no live Stripe secret or launch counter is attached to the preview.
- [ ] Confirm GitHub CI passes on the updated PR. Record the current production commit and Cloudflare Pages deployment ID before merging.

```sh
nvm use
npm ci
npm run build
npm test
npm audit
git diff --check
npx wrangler@4.173.1 pages dev dist --ip 127.0.0.1 --port 8793 --compatibility-date=2026-09-01
```

Run `npm run check:pages` in another terminal while Pages is running.
The check makes over 1,600 local requests. It covers every old tool URL with
and without a trailing slash, every destination, and selected assets and APIs.
Astro preview does not execute the Cloudflare Worker or redirect rules.

## Publish and verify

- [ ] Merge only when ready to publish. Follow CI and the Mirror main to maratool-archive workflow, then confirm the matching Pages build and production deployment.
- [ ] Verify the home links directly to /web-tools/ on desktop and mobile. Search for an HP calculator, use the keypad, open a movie result and search for an exercise with a thumbnail.
- [ ] Check /jwt-decoder/?embed=1 redirects once to /web-tools/jwt-decoder/?embed=1 with framing allowed. Open a blog embed and check it sends no duplicate page view.
- [ ] Confirm the extension shows preview pricing with no active payment link, preorder or invented sales count. /api/geo should return JSON with no-store. A 503 from /api/launch-count is expected without the optional binding.
- [ ] Inspect /sitemap-index.xml, the sitemap entries and canonical URLs. Watch 404s, 5xx responses and analytics for the first hour. Compare organic traffic and indexing for old and new paths over the next week.

## Rollback

If the homepage, tools or embeds fail, pause further releases. Prefer a fix
that retains /web-tools/ because clients may cache permanent redirects.
For a widespread outage, restore the recorded Pages deployment. Verify the
root tools immediately. The previous release lacks /web-tools/, so restore
those paths promptly with a compatibility build serving the same HTML at
both locations. A reverse redirect can loop for clients with cached 301s.
Reconcile main with the recovery before the next automatic deployment.

## Separate commercial launch

Follow [the activation checklist](../TODOS.md#extension-storefront--before-it-can-take-money).
Require approved store URLs, verified licence activation and delivery,
server-enforced inventory shared across prices, webhook retries and delayed
payments, refund revocation and recovery. Exercise the entire flow in a test
environment before adding live links. Keep secrets outside this repository.
