import { ComputeEngine, type Expression } from '../../../src/compute-engine.js';

const describeNightly = process.env.CE_NIGHTLY === '1' ? describe : describe.skip;

// Simplify with only the domain known, then substitute. The other route
// evaluates the original tree at a point without symbolic simplification.
describeNightly('simplification preserves values under explicit assumptions', () => {
  for (const domain of ['negative', 'positive', 'complex']) {
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.declare('x', domain === 'complex' ? 'complex' : 'real');
    if (domain !== 'complex')
      ce.assume(ce.expr([domain === 'negative' ? 'Less' : 'Greater', 'x', 0]));
    const points = domain === 'complex'
      ? [ce.expr(['Complex', -1.2, 2.1]), ce.expr(['Complex', 0.5, -1.3])]
      : [0.7, 2.2].map((n) => ce.number(domain === 'negative' ? -n : n));

    const terms = [
      'Sin', 'Cos', 'Tan', 'Sinh', 'Cosh', 'Tanh', 'Exp', 'Ln',
      'Abs', 'Sqrt', 'Negate', 'Conjugate', -3, -2, -1, 2, 3, 4,
    ];
    function apply(op: string | number, arg: Expression) {
      return typeof op === 'number'
        ? ce.expr(['Power', arg, op])
        : ce.expr([op, arg]);
    }

    test.each(terms)('outer term %s, ' + domain, (op) => {
      const x = ce.symbol('x');
      const a = apply(op, x);
      for (const inner of terms) {
        const b = apply(inner, x);
        for (const expr of [apply(op, b), a.mul(b), a.div(b), a.add(b)]) {
          const simplified = expr.simplify();
          for (const x of points) {
            const expected = expr.subs({ x }).N();
            const actual = simplified.subs({ x }).N();
            const scale = 1 + Math.hypot(expected.re, expected.im);
            const error = Math.hypot(actual.re - expected.re, actual.im - expected.im);
            if (!(error <= 1e-8 * scale && Number.isFinite(scale)))
              throw new Error(
                `${expr} → ${simplified} at x = ${x}: expected ${expected}, got ${actual}`
              );
          }
        }
      }
    });
  }
});
