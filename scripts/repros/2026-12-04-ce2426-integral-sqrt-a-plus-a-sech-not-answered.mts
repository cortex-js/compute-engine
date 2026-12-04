/**
 * CE-2426: with the Rubi rules loaded, `sqrt(a + a sech(c + d x))` with
 * symbolic `a`, `c` and `d` is not integrated. The only answer the engine
 * finds, from the substitution `u = cosh(c + d x)`, is the negative of an
 * antiderivative where `c + d x < 0`, and the derivative check rejects it.
 * Prints whether the integral is answered and, when it is, a central
 * difference of the answer against the integrand on each side of
 * `c + d x = 0`, with `a = 0.94`, `c = 0.41`, `d = 1.47`. The last line is
 * `CE-2426: READY` when the integral is answered and agrees at every point.
 *
 *   npx tsx scripts/repros/2026-12-04-ce2426-integral-sqrt-a-plus-a-sech-not-answered.mts
 */
import { ComputeEngine } from '../../src/compute-engine';
import { loadIntegrationRules } from '../../src/integration-rules';

console.warn = () => {};

const ce = new ComputeEngine();
loadIntegrationRules(ce);

const integrand = ce.parse('\\sqrt{a+a\\operatorname{sech}(c+dx)}');
const F = ce.expr(['Integrate', integrand.json, 'x']).evaluate();
const PARAMS = { a: 0.94, c: 0.41, d: 1.47 };

let ready = true;
if (F.has('Integrate')) {
  console.log('sqrt(a + a sech(c + d x)): not integrated');
  ready = false;
} else {
  const at = (e: typeof F, x: number): number =>
    e.subs({ ...PARAMS, x }).N().re;
  // c + d x is positive at the first two points and negative at the others.
  for (const x of [0.37, 0.83, -0.53, -1.11]) {
    const h = 1e-5;
    const d = (at(F, x + h) - at(F, x - h)) / (2 * h);
    const v = at(integrand, x);
    const ok = Math.abs(d - v) <= 1e-5 * Math.max(1, Math.abs(v));
    if (!ok) ready = false;
    console.log(
      `x=${x} (c + d x = ${(PARAMS.c + PARAMS.d * x).toFixed(3)}): F'=${d.toPrecision(7)} f=${v.toPrecision(7)} ${ok ? 'agrees' : 'WRONG'}`
    );
  }
}
console.log(`CE-2426: ${ready ? 'READY' : 'NOT READY'}`);
