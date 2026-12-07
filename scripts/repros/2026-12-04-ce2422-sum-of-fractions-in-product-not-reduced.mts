/**
 * CE-2422: `Together` leaves a sum of fractions that is a factor of a product
 * as it is, and `simplify()` does not reduce a quotient of polynomials in two
 * variables or a product of a polynomial and a sum of fractions.
 * Each arm prints the result and whether it is the expected value. The last
 * arm prints the size of an antiderivative that holds such expressions; it is
 * a measure, not a test. The last line is `CE-2422: READY` when every arm
 * gives its expected value.
 *
 *   npx tsx scripts/repros/2026-12-04-ce2422-sum-of-fractions-in-product-not-reduced.mts
 */
import { ComputeEngine } from '../../src/compute-engine';
import { loadIntegrationRules } from '../../src/integration-rules';

console.warn = () => {};

const ce = new ComputeEngine();

type Arm = [label: string, operator: 'Together' | 'simplify', input: string, expected: string];
const ARMS: Arm[] = [
  ['[1] control, a sum of fractions', 'Together', '\\frac{1}{a+b}-\\frac{1}{a-b}', '\\frac{-2b}{(a+b)(a-b)}'],
  ['[2] control, a quotient in one variable', 'simplify', '\\frac{x^2-1}{x+1}', 'x-1'],
  ['[3] a number times a sum of fractions', 'Together', '2\\left(\\frac{1}{a+b}-\\frac{1}{a-b}\\right)', '\\frac{-4b}{(a+b)(a-b)}'],
  ['[4] a variable times a sum of fractions', 'Together', 'x\\left(\\frac{1}{x}+\\frac{1}{x+1}\\right)', '\\frac{2x+1}{x+1}'],
  ['[5] a polynomial times a sum of fractions', 'Together', '(a^2-b^2)\\left(\\frac{1}{a+b}-\\frac{1}{a-b}\\right)', '-2b'],
  ['[6] the same', 'simplify', '(a^2-b^2)\\left(\\frac{1}{a+b}-\\frac{1}{a-b}\\right)', '-2b'],
  ['[7] a quotient in two variables', 'simplify', '\\frac{x^2-y^2}{x+y}', 'x-y'],
  ['[8] complex coefficients (a root argument of CE-2390)', 'simplify', '(a^2+b^2)\\left(\\frac{1}{a+\\imaginaryI b}-\\frac{1}{a-\\imaginaryI b}\\right)', '-2\\imaginaryI b'],
];

let ready = true;
for (const [label, operator, input, expected] of ARMS) {
  const e = ce.parse(input);
  const result =
    operator === 'Together'
      ? ce.expr(['Together', e.json]).evaluate()
      : e.simplify();
  // The expected value is compared after `Together`, which reduces each of
  // these expected forms to one canonical quotient.
  const want = ce.expr(['Together', ce.parse(expected).json]).evaluate();
  const ok = result.isSame(want);
  if (!ok) ready = false;
  console.log(
    `${label}: ${operator} ${ok ? 'gives the expected value' : 'NOT REDUCED'}\n    ${result.toString()}\n    expected ${want.toString()}`
  );
}

const leaves = (e: { ops?: readonly unknown[] | null }): number =>
  1 + (e.ops ?? []).reduce((n: number, o) => n + leaves(o as never), 0);
loadIntegrationRules(ce);
for (const latex of [
  '\\int\\frac{\\sqrt{2+3x}}{\\sqrt{1+x^2}}dx',
  '\\int\\frac{\\sqrt{a+bx}}{\\sqrt{1+x^2}}dx',
]) {
  const F = ce.parse(latex).evaluate();
  console.log(`measure: ${latex} has ${leaves(F)} nodes`);
}
console.log(`CE-2422: ${ready ? 'READY' : 'NOT READY'}`);
