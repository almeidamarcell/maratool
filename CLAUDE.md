# maratool.com — Project Context for Claude Code

> This file lives in the project root. Read it at the start of every session.

## What This Is

maratool.com is a collection of free, browser-based developer tools. Business model: AdSense. Traffic: 100% organic SEO. The whole bet is ranking fast on low-KD keywords with high CPC before competitors notice the opportunity.

Domain registered: maratool.com (March 2026)

## Stack — Non-Negotiable

| Layer | Choice | Why |
|---|---|---|
| Framework | Astro (static output) | Pre-rendered HTML = instant Google indexing |
| Styling | Plain CSS + CSS variables | Zero bundle overhead, no purge config |
| Tool logic | Vanilla JS | Astro doesn't need a framework for this |
| Deploy | Cloudflare Pages | Free, global CDN, zero config with Astro |
| Font | Inter via Google Fonts | Loaded in Base.astro head |

**Never introduce:** Tailwind, React, Vue, Alpine, any JS framework inside tools/.

## Astro Scoping Rule — CRITICAL

Tool pages create DOM elements dynamically with vanilla JS. Astro's default `<style>` tags are **scoped** — they add `[data-astro-cid-xxx]` attribute selectors to every CSS rule. JS-created elements don't get this attribute, so scoped styles silently fail on them with no build errors.

**Rule:** Every `.astro` page that has a companion JS file creating DOM elements MUST use `<style is:global>` instead of `<style>`. This includes all tool pages.

**Verification:** After any CSS change to a tool page, open the browser, inspect a JS-created element, and confirm the expected styles are applied (e.g., `border-radius`, `opacity`, `position`). Don't trust that "it built successfully" means styles are working.

## Design Reference Matching

When asked to match a reference design (screenshot or live site):
1. **Open the reference** in the browser and take a screenshot for comparison
2. **After implementing**, open the live deployed version side-by-side with the reference
3. **Verify key visual properties** by inspecting computed styles in the browser (height, border-radius, opacity, transitions)
4. **Never consider it done** until you've visually confirmed the deployed result matches the reference — build passing is not sufficient

## Design System

```css
--bg: #ffffff
--bg-soft: #f7f7f5
--bg-hover: #f1f1ef
--border: #e8e8e4
--text: #1a1a18
--text-2: #6b6b63
--text-3: #a8a8a0
--accent: #2d6ef6
--sidebar-width: 240px
--ad-col-width: 300px
--radius: 10px
--font: 'Inter', -apple-system, sans-serif
```

## Layout — 3-Column Grid

```
[Topbar — 52px sticky]
[Sidebar 240px sticky] | [Main fluid] | [AdColumn 300px sticky]
[Footer]
```

- Sidebar: lists all tools grouped by category, reads from tools.ts
- AdColumn: two placeholder divs (`ad-slot-1` 300x250 + `ad-slot-2` 300x600)
- Footer: wordmark "maravillosa" in oversized serif, clipped at ~40% height

## Project Structure

```
maratool/
├── CLAUDE.md                     ← you are here
├── astro.config.mjs
├── package.json
├── tsconfig.json
├── public/
│   ├── favicon.ico
│   ├── robots.txt
│   └── styles/                    # CSS lives here (served as static assets)
│       ├── global.css             # reset + variables + typography
│       ├── layout.css             # topbar, sidebar, grid, ad col, footer
│       └── tools.css              # shared tool UI: inputs, outputs, buttons, copy feedback
└── src/
    ├── components/
    │   ├── Layout.astro           # topbar + 3-col grid + footer
    │   ├── Topbar.astro           # logo + search bar
    │   ├── Sidebar.astro          # nav, reads tools.ts
    │   ├── AdColumn.astro         # two AdSense placeholders
    │   ├── Footer.astro           # maravillosa wordmark
    │   ├── ToolShell.astro        # per-tool wrapper: h1 + description + slot + how-to + faq
    │   └── ComingSoon.astro       # placeholder for live: false tools
    ├── layouts/
    │   └── Base.astro             # <html>, <head>, meta, schema, canonical
    ├── pages/
    │   ├── index.astro            # homepage: hero + tool cards grid
    │   ├── jwt-decoder.astro
    │   ├── unix-timestamp.astro
    │   ├── diff-checker.astro
    │   ├── hash-generator.astro
    │   ├── base64.astro
    │   ├── uuid-generator.astro
    │   ├── reading-time.astro
    │   └── text-to-binary.astro
    ├── tools/                     # pure vanilla JS, zero imports
    │   ├── jwt.js
    │   ├── unix.js
    │   ├── diff.js
    │   ├── hash.js
    │   ├── base64.js
    │   ├── uuid.js
    │   ├── reading.js
    │   └── binary.js
    └── data/
        └── tools.ts               # single source of truth for all tool metadata
```

## tools.ts — Central Registry

```ts
export interface Tool {
  slug: string        // URL path: /jwt-decoder
  name: string        // "JWT Decoder"
  emoji: string       // used in sidebar + cards
  description: string // one sentence; used in cards + meta description
  category: string    // "Developer" | "Text" | "Encoding" | "Generator"
  keywords: string[]  // for internal search + SEO context
  live: boolean       // false = ComingSoon component
}
```

Wave 1 (all live: true):
- jwt-decoder, unix-timestamp, diff-checker, hash-generator, base64, uuid-generator, reading-time, text-to-binary

## SEO: Every new tool starts with keyword research

Before naming, titling, or writing any description for a new tool, find the exact query people type into Google — not the technical name of the concept.

Steps for every new tool:
1. Search Google for the problem the tool solves. Look at autocomplete, "People also ask", and the titles of the top 3 results.
2. Access semrush to search for information https://pt.semrush.com/home/ (make sure you are logged in)
3. Pick the phrasing with the highest search intent that the tool can realistically rank for.
4. Use that phrase as: the page `<title>`, the `<h1>`, the `name` field in `tools.ts`, and the first sentence of `description`.
5. Add 5–8 related queries to the `keywords` array in `tools.ts`.

Wrong: "JWT Decoder" → Right: "Decode JWT token online"
Wrong: "Unix Timestamp Converter" → Right: "Epoch to date converter"
Wrong: "Diff Checker" → Right: "Compare two texts and find differences"

Never name a tool after the technology. Name it after the job the user is trying to do.

## SEO Rules — Every Tool Page

Each `.astro` in pages/ must:

1. Pass unique `title`, `description`, `canonical`, and `schema` to Base.astro
2. Title format: `"JWT Decoder — Decode tokens instantly | maratool"`
3. Description: 140–160 chars, includes keyword, action-oriented
4. Schema: `WebApplication` JSON-LD with `applicationCategory: "DeveloperApplication"`, `operatingSystem: "Any"`, `offers.price: "0"`
5. FAQ schema: `FAQPage` JSON-LD with exactly 4 Q&A pairs per tool page

**ToolShell.astro must include (in order):**
1. Tool UI (above the fold — no scroll required)
2. "How to use" — 3 steps, each one sentence
3. FAQ — 4 questions, structured with FAQ schema
4. "Related tools" — 2–3 internal links

## Blog Post — Every New Tool (required)

Every new live tool **must** ship with a matching blog post. This is enforced via `blogPost: true` in `tools.ts` (set on every new tool entry).

**File:** `src/pages/blog/<slug>.astro` (slug matches the tool page)

**Template:** Copy an existing tool guide (e.g. `blog/ai-token-calculator.astro`) or run `node scripts/archive/generate-tool-blog-posts.mjs` after adding entry config.

**Required content:**
1. `BlogPosting` schema with unique title, description, canonical, `datePublished`
2. Job-phrased headline (how-to angle, not product name alone)
3. Lead paragraph — one sentence, action-oriented
4. **`<BlogToolEmbed slug="..." />`** — live iframe embed of the tool (`?embed=1`). Prefer embed over static screenshots (always up to date, zero asset maintenance). Use a screenshot only when embed is impossible (e.g. file-upload tools where embed UX is poor).
5. "How it works" — 3 numbered steps
6. 1–2 explanatory sections (formulas, use cases, limitations)
7. Link back to tool + category hub in footer note

**Also required:**
- Add entry to `src/pages/blog/index.astro` posts array (newest first)
- Set `blogPost: true` on the tool in `tools.ts`
- **Always run the `/humanizer` skill on blog post prose** (every new post and any
  substantial edit to an existing one). Write the draft, then apply the humanizer
  pass: no em dashes, no bold-header bullet lists, no "-ing" filler analyses, no
  AI vocabulary (delve, crucial, showcase, landscape...), varied sentence rhythm,
  concrete specifics over vague claims.

**Quality gate:** `npm test` verifies every `blogPost: true` tool has a blog file containing `BlogToolEmbed`.

## Quality Gates — Run Before Considering Anything Done

```bash
npm test             # enforces the registry invariants below
npm run build        # zero errors, zero warnings
```

`src/seo-invariants.test.js` enforces, across every live tool: canonical matches
the slug, meta description is 140–160 chars, `relatedTools` slugs resolve to live
tools (a typo there is an internal 404), no page uses a scoped `<style>`,
`llms.txt` / `palette-tools.json` aren't stale, every blog post has an index
entry, and `page-lastmod.json` covers every live tool with well-formed dates
that don't collapse to the build date. Fix the invariant, don't relax the test.

CLS check: every tool container must have a `min-height` set so there's zero layout shift when the JS loads.

Copy buttons: must change text to "Copied!" for 2 seconds, then revert.

## Shared tool helpers — use these, don't re-hand-roll

`src/tools/tool-utils.js` is the home for cross-tool UI behavior:

- `copyWithFeedback(btn, text)` / `attachCopyButton(btn, getText)` — the "Copied!"
  + 2s revert convention, with a clipboard fallback and a visible failure state.
  A bare `navigator.clipboard.writeText(...).then(...)` silently does nothing
  when the write is rejected.
- `downloadBlob(blob, filename)` — revokes the object URL after 1s. Revoking
  synchronously after `.click()` aborts the download in Firefox/Safari.
- `formatSize(bytes)`.

Any tool that assigns `URL.createObjectURL()` to an `img`/`video` `src` must
revoke the previous URL before assigning a new one, and on reset — otherwise
every re-run orphans the last blob for the page lifetime.

Async tools that update on every keystroke need a sequence guard (`const seq =
++updateSeq` … `if (seq !== updateSeq) return`), or a slow early result can
land after a newer one and overwrite it.

## OG images

`og:image` must be PNG — Facebook, LinkedIn and X do not render SVG previews.
`scripts/gen-og-images.mjs` emits both `.svg` (editable source) and `.png` (what
the meta tags point at), derives per-vertical tool counts from `tools.ts`, and
reads card colors from the `--cat-*` tokens in `global.css` instead of
hardcoding either.

## Analytics — Cloudflare Web Analytics

The beacon is installed by hand in `src/layouts/Base.astro` (`CF_BEACON_TOKEN`,
injected on `load` at the bottom of `<body>`). Read the comment block above that
constant before touching it. Four things not to undo:

- **Keep the Cloudflare site on "Enable with JS Snippet installation".** The
  dashboard's plain "Enable" mode injects the beacon by rewriting HTML at the
  edge, and it does not rewrite Worker responses — every response here comes
  from the pass-through worker in `public/_worker.js`. Auto-inject was on for
  months and collected nothing. Turning it back on now double-counts every view.
- **`spa: 'false'` stays.** Cloudflare's SPA monitoring defaults to ON and fires
  a page view on every same-document navigation, with no same-URL dedupe.
  `src/tools/hash-state.js` calls `history.replaceState` on a 300ms debounce
  from every input handler across ~54 tools, so a minute of typing would report
  10-40 page views.
- **Classic script, no `type="module"`.** The dashboard hands out a module tag;
  the file is an IIFE with no imports, and a module tag is fetched CORS-only.
- **The embed guard stays.** Tools embedded in blog posts (`?embed=1`) must not
  be counted a second time; the check reads the `embed` class set at parse time,
  not the URL at load time.

`src/seo-invariants.test.js` asserts the token, the embed guard, `spa: 'false'`,
the load-time injection and the built output. Fix the invariant, don't relax it.

An empty `CF_BEACON_TOKEN` disables the beacon entirely. The token is not a
secret: it ships in every page's HTML and grants no access to the data.

## astro.config.mjs

Read the real file — it is the source of truth. Two things not to undo:

- **No adapter.** `output: 'static'` with no `@astrojs/cloudflare` adapter. The
  adapter emitted a `_worker.js` + `_routes.json` that returned 500 on
  `/compare/*` because nested dynamic routes weren't excluded from worker
  routing. Cloudflare Pages serves the static output directly.
- **Sitemap `lastmod` comes from the committed `src/data/page-lastmod.json`**,
  read via `scripts/lib/git-lastmod.mjs`. Two things it must keep doing:
  - **Never date a page from the clock.** Cloudflare Pages builds from a
    `--depth=1` clone, and on a shallow clone `git log --name-only` blames
    every file on the one visible commit — so the map looks full and correct
    while being uniformly stamped at HEAD. That shipped once: all 2,101
    sitemap entries, every "Last updated" line and every `dateModified`
    carried one date that moved forward on each deploy. `isShallowRepo()`
    therefore *discards* the git map instead of merging it. Merging
    reintroduces the bug exactly.
  - **One batched `git log`.** It used to spawn `git log -1` per URL (~1300
    spawns/build, 17s); don't reintroduce per-page subprocesses.

  `prebuild` regenerates the snapshot, so it shows up in `git status` after a
  build — commit it with the page changes, or those pages keep a stale date
  (the deploy box cannot recompute it).

## Per-Tool Functional Specs

### JWT Decoder (`jwt-decoder.astro` + `jwt.js`)
- Large textarea input for raw JWT
- Three output panels: Header (JSON), Payload (JSON), Signature (raw)
- All panels update on input change (no submit button needed)
- Handles malformed input gracefully (show error state, not a crash)
- Copy button per panel

### Unix Timestamp Converter (`unix-timestamp.astro` + `unix.js`)
- Show current Unix timestamp in real time (updates every second)
- Input: Unix timestamp → output human-readable date (with timezone)
- Input: date/time picker → output Unix timestamp
- Support UTC + local timezone toggle
- Copy button for each output

### Diff Checker (`diff-checker.astro` + `diff.js`)
- Two side-by-side textareas
- Diff result panel below: highlight added lines (green bg), removed lines (red bg)
- Line-by-line diff (not char-by-char)
- "Compare" button to trigger diff
- Show stats: X lines added, Y lines removed

### Hash Generator (`hash-generator.astro` + `hash.js`)
- Single textarea input
- Output: MD5, SHA-1, SHA-256, SHA-512 — all shown simultaneously
- Updates in real time as user types (use Web Crypto API for SHA; use pure JS implementation for MD5)
- Copy button per hash

### Base64 Encode/Decode (`base64.astro` + `base64.js`)
- Two tabs: "Text ↔ Base64" | "Image → Base64"
- Text tab: left textarea (plain text) ↔ right textarea (base64), both editable, both update the other
- Image tab: file input → shows base64 data URL + preview
- Copy button on base64 output

### UUID Generator (`uuid-generator.astro` + `uuid.js`)
- Version selector: v4 (default), v1, v5
- Quantity input: 1 to 100
- "Generate" button → list of UUIDs
- "Copy all" button + individual copy per UUID
- Use `crypto.randomUUID()` for v4

### Reading Time Calculator (`reading-time.astro` + `reading.js`)
- Large textarea for pasting text
- Output panel: reading time (slow/average/fast), word count, character count, paragraph count, sentence count
- Average: 238 WPM, Slow: 150 WPM, Fast: 350 WPM
- Updates in real time

### Text to Binary (`text-to-binary.astro` + `binary.js`)
- Two tabs: "Text → Binary" | "Binary → Text"
- Also shows hex and decimal representations
- Updates in real time
- Copy button on output

## Tone & Content Guidelines

- Write for developers: direct, no fluff, no "Welcome to our amazing tool!"
- FAQ questions should be real questions devs actually ask (check Stack Overflow phrasing)
- "How to use" steps are numbered, each one a single clear action
- No marketing language anywhere in the UI

## What Success Looks Like After This Session

- [ ] `npm run build` passes with zero errors
- [ ] All 8 Wave 1 tool pages exist and are functional
- [ ] Every page has unique title, description, canonical, WebApplication schema, FAQ schema
- [ ] sitemap.xml is generated and includes all 8 tool pages
- [ ] robots.txt exists
- [ ] Copy buttons work with visual feedback
- [ ] No layout shift (min-heights set on all tool containers)
- [ ] Internal links between related tools exist on every page

---

## gstack

Use the `/browse` skill from gstack for all web browsing. Never use `mcp__claude-in-chrome__*` tools.

Available gstack skills: `/office-hours`, `/plan-ceo-review`, `/plan-eng-review`, `/plan-design-review`, `/design-consultation`, `/review`, `/ship`, `/land-and-deploy`, `/canary`, `/benchmark`, `/browse`, `/qa`, `/qa-only`, `/design-review`, `/setup-browser-cookies`, `/setup-deploy`, `/retro`, `/investigate`, `/document-release`, `/codex`, `/cso`, `/autoplan`, `/careful`, `/freeze`, `/guard`, `/unfreeze`, `/gstack-upgrade`.

If gstack skills aren't working, run `cd .claude/skills/gstack && ./setup` to build the binary and register skills.

---

## Design System
Always read DESIGN.md before making any visual or UI decisions.
All font choices, colors, spacing, and aesthetic direction are defined there.
Do not deviate without explicit user approval.
In QA mode, flag any code that doesn't match DESIGN.md.

---

## Tarefas (Fizzy)

Antes de começar qualquer trabalho, leia o feed de tarefas.

A URL do feed (com a chave de acesso) **não é versionada** — ela fica na
variável `FIZZY_FEED_URL` no arquivo `.env` (gitignored). Carregue o valor
e faça a requisição. Exemplo:

```sh
source .env && curl -s "$FIZZY_FEED_URL"
```

Nunca cole a URL completa com a chave em arquivos versionados (este repo é open source).

- Liste as tarefas abertas por coluna
- Trabalhe no card indicado pelo usuário, ou sugira o mais prioritário
- Ao concluir, resuma o que foi feito e sugira comentar no card do Fizzy

---

<!-- master-standard: v1 -->
## Master standard
This repo is registered in the master (`almeidamarcell/maravilhosa-holding`), which collects it daily and audits it biweekly (`STATUS.md` there). Standard: `docs/superpowers/specs/2026-09-08-master-repo-and-content-pipeline-design.md` §2 in the master.
- Keep `project.json` (facts only: name, slug, url, status, year, oneLiner, stack, oss, facts, metrics) current — it feeds the public /projects page.
- `CHANGELOG.md`: Keep a Changelog, newest first, `## [X.Y.Z] - YYYY-MM-DD`, sections Added/Changed/Fixed/Removed. A new top version is a public "release" signal.
- `VERSION` equals the top CHANGELOG version. `TODOS.md` stays current.
- PR titles: conventional commits (`feat:`, `fix:`, `perf:`, `docs:`, `chore:`, `refactor:`, `test:`, `ci:`, `build:`).
