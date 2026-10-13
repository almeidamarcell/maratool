// Vectors for crates/rpn-core/src/js/json.rs: random values and their
// JSON.stringify(value, null, 2) text. One JSON line per vector:
// {"value": <tagged value>, "text": "<stringified>"} where the tagged value
// spells numbers as bit patterns so they survive transport exactly.
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

let s = 0x1234567n;
const rand = () => {
  s ^= s << 13n & 0xffffffffffffffffn;
  s ^= s >> 7n;
  s ^= s << 17n & 0xffffffffffffffffn;
  return Number(s & 0xffffffffn) / 2 ** 32;
};
const pick = (a) => a[Math.floor(rand() * a.length)];
const view = new DataView(new ArrayBuffer(8));
const bits = (x) => { view.setFloat64(0, x); return view.getBigUint64(0).toString(16).padStart(16, '0'); };

function number() {
  return pick([0, -0, 1, -1, 0.1, 1 / 3, 1e21, 1e-7, 123456789.125, NaN, Infinity, -Infinity, 9.999999e99,
    rand() * 1e6, -rand(), Math.floor(rand() * 1000), rand() * 10 ** Math.floor(rand() * 40 - 20)]);
}
function string() {
  return pick(['', '43.33.00', '12c', 'hp-calculators/1', ' padded ', 'quote"back\\slash', 'tab\tnl\n', 'ctl\u0001\u001f', 'ünïcødé', ' ']);
}
function value(depth) {
  const k = rand();
  if (depth > 2 || k < 0.35) return { n: bits(number()) };
  if (k < 0.55) return { s: string() };
  if (k < 0.6) return { b: rand() < 0.5 };
  if (k < 0.65) return { z: null };
  if (k < 0.82) return { a: Array.from({ length: Math.floor(rand() * 5) }, () => value(depth + 1)) };
  const o = [];
  for (let i = 0; i < Math.floor(rand() * 5); i++) o.push([pick(['x', 'y', 'program', 'format', 'a b', 'q"']) + i, value(depth + 1)]);
  return { o };
}
function untag(t) {
  if ('n' in t) { view.setBigUint64(0, BigInt('0x' + t.n)); return view.getFloat64(0); }
  if ('s' in t) return t.s;
  if ('b' in t) return t.b;
  if ('z' in t) return null;
  if ('a' in t) return t.a.map(untag);
  return Object.fromEntries(t.o.map(([k, v]) => [k, untag(v)]));
}
const lines = [];
for (let i = 0; i < 20000; i++) {
  const tagged = value(0);
  lines.push(JSON.stringify({ value: tagged, text: JSON.stringify(untag(tagged), null, 2) }));
}
writeFileSync(new URL('../fixtures/number/json.txt.gz', import.meta.url), gzipSync(lines.join('\n') + '\n', { level: 9 }));
console.log(`json: ${lines.length} vectors`);
