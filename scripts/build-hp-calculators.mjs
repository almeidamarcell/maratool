#!/usr/bin/env node
// Builds the HP-12C / HP-15C app in apps/hp-calculators (Rust engine compiled
// to WebAssembly, React page) and copies it into public/hp-calculators/, where
// the /hp-12c-calculator/ and /hp-15c-calculator/ tool pages frame it.
//
// Not part of `prebuild`: the Cloudflare Pages build image has no Rust
// toolchain, so the output is committed. Rerun this after any change under
// apps/hp-calculators and commit public/hp-calculators with it.
//
// Needs: rustup target add wasm32-unknown-unknown, and wasm-pack.
import { execSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const web = join(root, 'apps/hp-calculators/web')
const dist = join(web, 'dist')
const out = join(root, 'public/hp-calculators')

const run = (cmd) => execSync(cmd, { cwd: web, stdio: 'inherit' })

if (!existsSync(join(web, 'node_modules'))) run('npm ci --no-audit --no-fund')
run('npm run build:wasm')
run('npm run build')

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
cpSync(dist, out, { recursive: true })

// Vite emits one file per page (hp12c.html, editor/12c.html). Cloudflare
// Pages serves a folder's index.html at the folder URL (astro.config.mjs
// teaches `astro dev` the same), so each page moves into its own folder and
// is addressed with a trailing slash, like every other URL on the site. Asset URLs are absolute
// (/hp-calculators/assets/…), so moving the HTML doesn't break them.
function toFolder(dir, file) {
  const name = file.replace(/\.html$/, '')
  mkdirSync(join(dir, name), { recursive: true })
  renameSync(join(dir, file), join(dir, name, 'index.html'))
}
for (const dir of [out, join(out, 'editor')]) {
  for (const file of readdirSync(dir)) {
    if (file.endsWith('.html')) toFolder(dir, file)
  }
}

console.log(`build-hp-calculators: wrote ${out}`)
