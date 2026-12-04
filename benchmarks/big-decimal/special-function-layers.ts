// Run with node --import tsx benchmarks/big-decimal/special-function-layers.ts.
import { performance } from 'node:perf_hooks';
import { ComputeEngine } from '../../src/compute-engine/index.js';
import type { MathJsonExpression } from '../../src/math-json/types.js';
import { bigGamma, bigZeta } from '../../src/compute-engine/numerics/special-functions.js';

const cases = [
  { expression: ['Zeta', { num: '1.2' }], name: 'Zeta(1.2)', kernel: bigZeta },
  { expression: ['Zeta', 3], name: 'Zeta(3)', kernel: bigZeta },
  { expression: ['Gamma', ['Rational', 1, 3]], name: 'Gamma(1/3)', kernel: bigGamma },
] satisfies { expression: MathJsonExpression; name: string; kernel: typeof bigZeta }[];

const warmup = 3;
const samples = 15;
const rows = [];
for (const precision of [50, 200, 1000]) {
  for (const { expression, name, kernel } of cases) {
    const ce = new ComputeEngine({ precision });
    const boxed = ce.expr(expression);
    const expected = boxed.N().bignumRe!;
    // Gamma evaluates an exact rational with ten extra digits before the final
    // rounding. Match the actual input and precision of its kernel call.
    const rational = kernel === bigGamma;
    const work = rational ? precision + 10 : precision;
    const input = ce.expr(expression[1]);
    const arg = rational
      ? ce.bignum(1).div(3, work)
      : input.bignumRe ?? ce.bignum(input.re);
    const routes = ['kernel', 'same', 'fresh', 'box+N'] as const;
    const times = { kernel: [], same: [], fresh: [], 'box+N': [] } as Record<
      (typeof routes)[number], number[]
    >;
    for (let round = 0; round < warmup + samples; round++) {
      for (let j = 0; j < routes.length; j++) {
        const route = routes[(round + j) % routes.length];
        const fresh = route === 'fresh' ? ce.expr(expression) : undefined;
        const start = performance.now();
        const value =
          route === 'kernel' ? kernel(ce, arg, work)
          : route === 'same' ? boxed.N()
          : route === 'fresh' ? fresh!.N()
          : ce.expr(expression).N();
        const elapsed = performance.now() - start;
        const number = 'bignumRe' in value ? value.bignumRe : value;
        if (!number?.toPrecision(precision).eq(expected))
          throw Error(`Value mismatch in ${name} at ${precision} digits (${route})`);
        if (round >= warmup) times[route].push(elapsed);
      }
    }
    const medianMs = Object.fromEntries(routes.map((route) => [
      route, times[route].sort((a, b) => a - b)[Math.floor(samples / 2)].toFixed(3),
    ]));
    rows.push({ digits: precision, expression: name, ...medianMs });
  }
}
console.log('Median milliseconds per call on a warm engine');
console.table(rows);
