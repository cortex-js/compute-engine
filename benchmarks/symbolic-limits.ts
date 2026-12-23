// Run from the repository root. See benchmarks/README.md for the comparison.
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { ComputeEngine } from '../src/compute-engine.js';
import type { MathJsonExpression } from '../src/math-json/types.js';

type Case = [MathJsonExpression, number | string, number];
const input: Case[] = JSON.parse(
  readFileSync('benchmarks/symbolic-limits.json', 'utf8')
);
const directions = [1, -1, 0];
const tex = String.raw;

function* cases(): Generator<Case> {
  yield* input;
  const bases = [
    'x', '(x^2)', '(x^3)', '(-x)', '(1+x)', '(1-x)', '(1+x^2)', '(2+x)',
    '(x-1)', '(1-x^2)', tex`(\sin x)`, tex`(\cos x)`, tex`(\tan x)`,
    '(e^x-1)', tex`(\ln(1+x))`, tex`(\sin(x)/x)`, '(x+1/x)', '(1/x)',
    '(-1+x)', tex`(x\ln x)`,
  ];
  const exponents = [
    'x', '1/x', 'x^2', '1/x^2', tex`\sin x`, tex`\ln x`, tex`1/\ln x`,
    '1/2', '1/3', '2/3', tex`\pi`,
  ];
  for (const base of bases)
    for (const exponent of exponents)
      for (const dir of directions) yield [`${base}^{${exponent}}`, 0, dir];

  for (let m = 1; m <= 9; m++) {
    for (const n of [m - 1, m, m + 1]) {
      for (const body of [
        tex`x^{${m}}\ln(x)/x^{${n}}`,
        tex`(\sin x)^{${m}}/x^{${n}}`,
        tex`x^{${m}}/(\sin x)^{${n}}`,
        tex`(e^x-1)^{${m}}/x^{${n}}`,
      ])
        for (const dir of directions) yield [body, 0, dir];
    }
  }
}

const ce = new ComputeEngine();
const smoke: Case[] = [
  [tex`\sin(x)/x`, 0, 0],
  ['1/x', 0, 0],
  [tex`\frac{(1+x)^{1/x}-e}{x}`, 0, 0],
  [tex`\frac{\ln(\sin(x)\ln(1/x))}{\ln x}`, 0, 1],
];
const rows = [];
const inputs = process.argv.includes('--smoke') ? smoke : cases();
for (const [body, point, dir] of inputs) {
  const start = performance.now();
  const f = typeof body === 'string' ? ce.parse(body) : ce.box(body);
  const at =
    typeof point === 'number'
      ? ce.number(point)
      : point === 'e'
        ? ce.E
        : ce.parse('\\' + point);
  const limit = ce.function('Limit', [
    f, ce.symbol('x'), at, ...(dir ? [ce.number(dir)] : []),
  ]);
  const result = limit.evaluate();
  if (!limit.isValid || !result.isValid)
    throw Error(`Invalid limit or result for ${JSON.stringify([body, point, dir])}`);
  const value = result.operator === 'Limit' ? null : result.toString();
  rows.push({ body, point, dir, value, ms: performance.now() - start });
}
console.log(JSON.stringify({
  node: process.version,
  precision: ce.precision,
  unevaluated: rows.filter((r) => r.value === null).length,
  ms: rows.reduce((total, r) => total + r.ms, 0),
  rows,
}));
