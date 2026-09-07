// Conventions the tool scripts have to keep, enforced across every file in
// src/tools. Each one here is a bug that shipped and could not be caught by
// the build: the code is valid JavaScript, it just fails at runtime in a
// browser (or in one specific browser) with nothing in the console.

import { describe, test, expect } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { resolve } from 'path'

const ROOT = resolve(import.meta.dirname, '..')

function toolFiles() {
  const out = []
  const walk = dir => {
    for (const entry of readdirSync(resolve(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`
      if (entry.isDirectory()) walk(rel)
      else if (entry.name.endsWith('.js') && !entry.name.endsWith('.test.js')) out.push(rel)
    }
  }
  walk('src/tools')
  return out
}

const FILES = toolFiles()

test('the scan reaches the tool tree', () => {
  expect(FILES.length).toBeGreaterThan(300)
})

describe('clipboard writes go through tool-utils', () => {
  // navigator.clipboard.writeText throws *synchronously* when
  // navigator.clipboard is undefined (insecure context, sandboxed iframe), so
  // the hand-rolled `.then(...)` chains 39 tools carried could not report the
  // failure even where they had a `.catch`. copyText() guards that and falls
  // back to execCommand; copyWithFeedback() layers the "Copied!" / "Copy
  // failed" + 2s revert convention on top.
  test('no tool calls navigator.clipboard.writeText directly', () => {
    const offenders = []
    for (const rel of FILES) {
      if (rel === 'src/tools/tool-utils.js') continue // the one allowed caller
      readFileSync(resolve(ROOT, rel), 'utf-8').split('\n').forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line)) return // comments referencing the API
        if (line.includes('navigator.clipboard.writeText')) offenders.push(`${rel}:${i + 1}`)
      })
    }
    expect(offenders, `use copyWithFeedback()/copyText() from tool-utils.js:\n${offenders.join('\n')}`).toEqual([])
  })
})

describe('downloads do not revoke the object URL synchronously', () => {
  // Firefox and Safari abort an in-flight download when the blob URL is
  // revoked in the same tick as a.click(). Nine download buttons shipped that
  // way and simply did nothing in those browsers. downloadBlob() from
  // tool-utils defers the revoke by 1s.
  test('no revokeObjectURL within three lines after a .click()', () => {
    const offenders = []
    for (const rel of FILES) {
      const lines = readFileSync(resolve(ROOT, rel), 'utf-8').split('\n')
      for (let i = 0; i < lines.length; i++) {
        if (!/\.click\(\)/.test(lines[i])) continue
        for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
          const window = lines.slice(i, j + 1)
          if (/revokeObjectURL/.test(lines[j]) && !window.some(l => /setTimeout/.test(l))) {
            offenders.push(`${rel}:${j + 1}`)
            break
          }
        }
      }
    }
    expect(offenders, `use downloadBlob() from tool-utils.js:\n${offenders.join('\n')}`).toEqual([])
  })
})
