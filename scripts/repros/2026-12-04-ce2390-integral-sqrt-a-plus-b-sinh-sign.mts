/**
 * CE-2390: with the Rubi rules loaded, the antiderivative of
 * `sqrt(a + b sinh(x))` for symbolic `a` and `b` has the opposite sign.
 * Integrates each arm, takes the central difference of the result at three
 * real points with `a = 1.7`, `b = 0.6`, and compares it with the integrand.
 * The last line is `CE-2390: READY` when every derivative agrees with its
 * integrand to 1e-5 (relative).
 *
 *   npx tsx scripts/repros/2026-12-04-ce2390-integral-sqrt-a-plus-b-sinh-sign.mts
 */
import { ComputeEngine } from '../../src/compute-engine';
import { loadIntegrationRules } from '../../src/integration-rules';

console.warn = () => {};

const root = ['Sqrt', ['Add', 'a', ['Multiply', 'b', ['Sinh', 'x']]]];
const ARMS: [string, unknown][] = [
  ['[1] control, 1/sqrt(a + b sinh x)', ['Divide', 1, root]],
  ['[2] control, sqrt(2 + sinh x)', ['Sqrt', ['Add', 2, ['Sinh', 'x']]]],
  ['[3] sqrt(a + b sinh x) (the cause)', root],
  ['[4] sinh x / sqrt(a + b sinh x)', ['Divide', ['Sinh', 'x'], root]],
  [
    '[5] (A + B sinh x)/sqrt(a + b sinh x) (casbench F485)',
    ['Divide', ['Add', 'A', ['Multiply', 'B', ['Sinh', 'x']]], root],
  ],
];
const PARAMS = { a: 1.7, b: 0.6, A: 1.4, B: 0.9 };

let ready = true;
for (const [label, expr] of ARMS) {
  const ce = new ComputeEngine();
  loadIntegrationRules(ce);
  const f = ce.box(expr as never);
  const F = ce.box(['Integrate', expr, 'x'] as never).evaluate();
  if (F.operator === 'Integrate') {
    console.log(`${label}: not integrated`);
    ready = false;
    continue;
  }
  const at = (e: typeof F, x: number): number =>
    e
      .subs(
        Object.fromEntries(
          Object.entries({ ...PARAMS, x }).map(([k, v]) => [k, ce.number(v)])
        )
      )
      .N().re;
  let ok = true;
  const cells: string[] = [];
  for (const x of [0.21, 0.57, -0.4]) {
    const h = 1e-5;
    const d = (at(F, x + h) - at(F, x - h)) / (2 * h);
    const v = at(f, x);
    if (!(Math.abs(d - v) <= 1e-5 * Math.max(1, Math.abs(v)))) ok = false;
    cells.push(`x=${x}: F'=${d.toPrecision(7)} f=${v.toPrecision(7)}`);
  }
  if (!ok) ready = false;
  console.log(`${label}: ${ok ? 'agrees' : 'WRONG'}\n    ${cells.join('; ')}`);
}
console.log(`CE-2390: ${ready ? 'READY' : 'NOT READY'}`);
