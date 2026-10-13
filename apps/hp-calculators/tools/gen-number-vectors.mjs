// Generates test vectors for crates/rpn-core/src/js/number.rs from the
// running JS engine. Output: one gzipped text file per function under
// fixtures/number/. Each line: inputs and expected output, space separated.
// Doubles are written as 16-hex-digit bit patterns, strings JSON-quoted.
//
//   node tools/gen-number-vectors.mjs [count] [outDir]
import { writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const COUNT = Number(process.argv[2] || 100000);
const OUT = process.argv[3] || new URL('../fixtures/number/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

// Deterministic PRNG (xorshift64*), so vectors are reproducible.
let state = 0x9e3779b97f4a7c15n;
const MASK = (1n << 64n) - 1n;
function next64() {
  state ^= state >> 12n;
  state ^= (state << 25n) & MASK;
  state ^= state >> 27n;
  return (state * 0x2545f4914f6cdd1dn) & MASK;
}
const rand = () => Number(next64() >> 11n) / 2 ** 53;
const randInt = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));

const buf = new DataView(new ArrayBuffer(8));
const bits = (x) => {
  buf.setFloat64(0, x);
  return buf.getBigUint64(0).toString(16).padStart(16, '0');
};
const fromBits = (b) => {
  buf.setBigUint64(0, b);
  return buf.getFloat64(0);
};

// A mix of doubles that stresses formatting: random bit patterns, values at
// many magnitudes, exact halves/ties, integers, and calculator-like decimals.
function sampleDouble() {
  const k = rand();
  if (k < 0.15) return fromBits(next64());
  if (k < 0.45) return (rand() < 0.5 ? -1 : 1) * rand() * 10 ** randInt(-25, 25);
  if (k < 0.6) {
    const d = randInt(0, 12);
    return (randInt(-1e6, 1e6) + 0.5) / 10 ** d; // decimal ties
  }
  if (k < 0.7) return randInt(-(2 ** 20), 2 ** 20) / 2 ** randInt(0, 30); // exact binary fractions
  if (k < 0.8) return randInt(-1e15, 1e15);
  if (k < 0.9) return Number((rand() * 1000).toFixed(randInt(0, 10))) * (rand() < 0.5 ? -1 : 1);
  const specials = [0, -0, 0.5, -0.5, 1.5, 2.5, -2.5, 0.125, 1e21, -1e21, 9.999999e99, 1e-99, 5e-324,
    Number.MAX_VALUE, Number.MIN_VALUE, 0.49999999999999994, -0.49999999999999994, Infinity, -Infinity, NaN,
    1e20, 999999999999999900000, 0.1, 0.3, 1 / 3, 2 / 3, 123.456, 1e-7, 1e-6, 1.000000082740371e-9];
  return specials[randInt(0, specials.length - 1)];
}

function write(name, lines) {
  writeFileSync(join(OUT, `${name}.txt.gz`), gzipSync(lines.join('\n') + '\n', { level: 9 }));
  console.log(`${name}: ${lines.length} vectors`);
}

{
  const lines = [];
  for (let i = 0; i < COUNT; i++) {
    const x = sampleDouble();
    const d = rand() < 0.8 ? randInt(0, 12) : randInt(0, 100);
    lines.push(`${bits(x)} ${d} ${JSON.stringify(x.toFixed(d))}`);
  }
  write('to_fixed', lines);
}
{
  const lines = [];
  for (let i = 0; i < COUNT; i++) {
    const x = sampleDouble();
    lines.push(`${bits(x)} ${JSON.stringify(String(x))}`);
  }
  write('to_string', lines);
}
{
  const lines = [];
  for (let i = 0; i < COUNT; i++) {
    const x = rand() < 0.5 ? sampleDouble() : randInt(-1e6, 1e6) / 2 ** randInt(0, 4);
    lines.push(`${bits(x)} ${bits(Math.round(x))}`);
  }
  write('math_round', lines);
}
{
  // parseFloat / parseInt on the kind of strings the calculator builds: digit
  // runs with optional sign, point and exponent, plus junk suffixes.
  const lines = [];
  const pieces = ['', '-', '+', ' ', '0', '00', '.', 'e', 'e-', 'e+', 'x', 'Infinity', '1', '9'];
  for (let i = 0; i < COUNT; i++) {
    let s;
    if (rand() < 0.6) {
      const x = sampleDouble();
      s = rand() < 0.5 ? String(x) : x.toFixed(randInt(0, 12));
      if (rand() < 0.2) s += pieces[randInt(0, pieces.length - 1)];
    } else {
      s = '';
      const n = randInt(0, 8);
      for (let j = 0; j < n; j++) s += rand() < 0.6 ? String(randInt(0, 99999)) : pieces[randInt(0, pieces.length - 1)];
    }
    lines.push(`${JSON.stringify(s)} ${bits(parseFloat(s))} ${bits(parseInt(s, 10))}`);
  }
  write('parse', lines);
}
{
  const lines = [];
  for (let i = 0; i < COUNT / 10; i++) {
    const n = rand() < 0.5 ? randInt(0, 300) : randInt(-1e9, 1e9);
    lines.push(`${n} ${JSON.stringify(n.toString(16))}`);
  }
  write('to_string_radix16', lines);
}
