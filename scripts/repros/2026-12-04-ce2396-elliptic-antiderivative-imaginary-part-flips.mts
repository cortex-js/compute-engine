/**
 * CE-2396: with the Rubi rules loaded, the antiderivative of
 * `sqrt(a + b x^2 + c x^4)/sqrt(d + e x^2)` has a numeric value whose
 * imaginary part changes between two constants from one real point to the
 * next. Evaluates the antiderivative at eleven points of [0.2, 0.57] with
 * `a = 1.7`, `b = 0.6`, `c = 2.3`, `d = 1.1`, `e = 0.7`, and prints each
 * value. The last line is `CE-2396: READY` when the imaginary part is the
 * same at every point (to 1e-9).
 *
 *   npx tsx scripts/repros/2026-12-04-ce2396-elliptic-antiderivative-imaginary-part-flips.mts
 */
import { ComputeEngine } from '../../src/compute-engine';
import { loadIntegrationRules } from '../../src/integration-rules';

console.warn = () => {};

const x2 = ['Power', 'x', 2];
const integrand = [
  'Divide',
  ['Sqrt', ['Add', 'a', ['Multiply', 'b', x2], ['Multiply', 'c', ['Power', 'x', 4]]]],
  ['Sqrt', ['Add', 'd', ['Multiply', 'e', x2]]],
];
const PARAMS = { a: 1.7, b: 0.6, c: 2.3, d: 1.1, e: 0.7 };

const ce = new ComputeEngine();
ce.declare('e', 'real');
loadIntegrationRules(ce);
const F = ce.box(['Integrate', integrand, 'x'] as never).evaluate();
let ready = F.operator !== 'Integrate';
if (!ready) console.log('not integrated');
else {
  const ims: number[] = [];
  for (const x of [0.2, 0.21, 0.25, 0.3, 0.30999, 0.31, 0.31001, 0.35, 0.43, 0.5, 0.57]) {
    const v = F.subs(
      Object.fromEntries(
        Object.entries({ ...PARAMS, x }).map(([k, n]) => [k, ce.number(n)])
      )
    ).N();
    ims.push(v.im);
    console.log(`x=${x}: ${v.re.toPrecision(10)} + ${v.im.toPrecision(10)} i`);
  }
  ready = ims.every((im) => Math.abs(im - ims[0]) <= 1e-9);
}
console.log(`CE-2396: ${ready ? 'READY' : 'NOT READY'}`);
