/**
 * Regression tests for the branch-cut / realness P0 pair (WP-2.10):
 *
 *  - SYM P0-2: `ln(x²) → 2·ln(x)` was wrong for every negative real (the
 *    fail-open branch-cut guard). The sound form is `2·ln|x|`.
 *  - SYM P0-4: real-only rewrites (`√(x²) → |x|`, `|x|² → x²`, `|x²| → x²`,
 *    `ln(x²) → 2ln x`) fired on symbols *declared* complex/imaginary.
 *
 * Policies: D3 (three-valued `onBranchCut`, compared `=== false`/`=== true`,
 * never negated) and D4 (the generic-real convention is kept for *unconstrained*
 * symbols, but every real-only rewrite bails when the operand is declared/
 * inferred complex or imaginary).
 */

import { ComputeEngine } from '../../../src/compute-engine.js';

/** [re, im] pair of `expr.N()` (NaN-safe). */
function nv(e: any): [number, number] {
  const n = e.N();
  return [n.re ?? NaN, n.im ?? NaN];
}
function close(a: [number, number], b: [number, number]): boolean {
  return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs((a[1] || 0) - (b[1] || 0)) < 1e-9;
}
/** simplify(src) must be numerically identical to src at the substitution. */
function identityAt(
  ce: ComputeEngine,
  src: string,
  subs: Record<string, any>
): boolean {
  const orig = ce.parse(src);
  const simplified = orig.simplify();
  return close(nv(orig.subs(subs)), nv(simplified.subs(subs)));
}

describe('SYM P0-2 — ln(x²) is 2·ln|x|, not 2·ln x', () => {
  test('ln(x²) unconstrained → 2ln(|x|) and is sound at x = -2', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('\\ln(x^2)').simplify().toString()).toBe('2ln(|x|)');
    expect(identityAt(ce, '\\ln(x^2)', { x: -2 })).toBe(true);
  });

  test('ln(x⁴) unconstrained → 4ln(|x|) and is sound at x = -2', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('\\ln(x^4)').simplify().toString()).toBe('4ln(|x|)');
    expect(identityAt(ce, '\\ln(x^4)', { x: -2 })).toBe(true);
  });

  test('declared-real base also routes even powers through |x|', () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'real');
    expect(ce.parse('\\ln(t^2)').simplify().toString()).toBe('2ln(|t|)');
  });

  test('assume(x>0) keeps ln(x²) → 2ln(x)', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x>0'));
    expect(ce.parse('\\ln(x^2)').simplify().toString()).toBe('2ln(x)');
  });

  test('assume(x<0) gives ln(x²) → 2ln(-x)', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x<0'));
    expect(ce.parse('\\ln(x^2)').simplify().toString()).toBe('2ln(-x)');
  });

  test('ln(x³) stays symbolic when x is provably negative', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x<0'));
    expect(ce.parse('\\ln(x^3)').simplify().toString()).toBe('ln(x^3)');
  });

  test('generic-real convention kept: odd/irrational powers of an unconstrained base still fold', () => {
    const ce = new ComputeEngine();
    // ln(x³) - 3ln(x) → 0 under the documented convention (D4).
    expect(ce.parse('\\ln(x^3)-3\\ln(x)').simplify().isSame(0)).toBe(true);
    // ln(x^√2) → √2·ln(x)
    expect(ce.parse('\\ln(x^{\\sqrt2})').simplify().toString()).toBe(
      'sqrt(2) * ln(x)'
    );
  });
});

describe('SYM P0-4 — real-only rewrites bail on declared-complex operands', () => {
  // Each rewrite must be the identity for a declared-complex `z`, and the
  // un-simplified/ simplified forms must agree numerically at z = i (where the
  // wrong rewrite diverges, e.g. √(i²)=i but |i|=1).
  const complexTable: Array<[string, string]> = [
    ['\\sqrt{z^2}', 'sqrt(z^2)'],
    ['|z|^2', '|z|^2'],
    ['\\ln(z^2)', 'ln(z^2)'],
    ['|z^2|', '|z^2|'],
  ];

  const complexEngine = new ComputeEngine();
  complexEngine.declare('z', 'complex');
  for (const [src, expected] of complexTable) {
    test(`${src} with z:complex stays ${expected}`, () => {
      const orig = complexEngine.parse(src);
      const simp = orig.simplify();
      expect(simp.toString()).toBe(expected);
      const atI = { z: complexEngine.I };
      expect(close(nv(orig.subs(atI)), nv(simp.subs(atI)))).toBe(
        true
      );
    });
  }

  test('√(w²) with w:imaginary stays √(w²)', () => {
    const ce = new ComputeEngine();
    ce.declare('w', 'imaginary');
    expect(ce.parse('\\sqrt{w^2}').simplify().toString()).toBe('sqrt(w^2)');
  });

  test('ln(z)+ln(w) does not combine for declared-complex z,w', () => {
    const ce = new ComputeEngine();
    ce.declare('z', 'complex');
    ce.declare('w', 'complex');
    expect(ce.parse('\\ln(z)+\\ln(w)').simplify().isSame(ce.parse('\\ln(zw)'))).toBe(
      false
    );
  });
});

describe('generic-real convention still fires for unconstrained symbols', () => {
  const cases: Array<[string, string]> = [
    ['\\sqrt{x^2}', '|x|'],
    ['|x^2|', 'x^2'],
    ['|x|^2', 'x^2'],
    ['|x^3|', '|x|^3'], // odd: keeps Abs (sound for complex too)
  ];
  const ce = new ComputeEngine();
  for (const [src, expected] of cases) {
    test(`${src} → ${expected}`, () => {
      ce.pushScope();
      try {
        expect(ce.parse(src).simplify().toString()).toBe(expected);
      } finally {
        ce.popScope();
      }
    });
  }
});

// Combining or splitting logarithms needs non-negative arguments: at
// a = b = -1, ln(a) + ln(b) is 2πi but ln(ab) is 0 (decision of 2026-10-01,
// cortex-js/compute-engine#397).
describe('logarithms of unconstrained symbols are not combined or split', () => {
  const cases: Array<[string, string]> = [
    ['\\ln(x)+\\ln(y)', 'ln(x) + ln(y)'],
    ['\\ln(x/y)', 'ln(x / y)'],
    ['\\ln(1/x)', 'ln(1 / x)'],
  ];
  const ce = new ComputeEngine();
  for (const [src, expected] of cases) {
    test(`${src} → ${expected}`, () => {
      ce.pushScope();
      try {
        expect(ce.parse(src).simplify().toString()).toBe(expected);
      } finally {
        ce.popScope();
      }
    });
  }
});

describe('branch-cut-safe behaviors that must not regress', () => {
  const unchanged: Array<[string, string]> = [
    ['(x^{1/2})^2', 'x'],
    ['e^{\\ln x}', 'x'],
    ['(x^3)^{1/2}', '|x| * sqrt(x)'],
    ['\\sqrt{x}\\sqrt{y}', 'sqrt(x) * sqrt(y)'],
    ['\\ln(x y)', 'ln(x * y)'],
    ['|\\sinh x|', 'sinh(|x|)'],
  ];
  const ce = new ComputeEngine();
  for (const [src, expected] of unchanged) {
    test(`${src} → ${expected}`, () => {
      ce.pushScope();
      try {
        expect(ce.parse(src).simplify().toString()).toBe(expected);
      } finally {
        ce.popScope();
      }
    });
  }

  test('√(x²) → -x under assume(x<0)', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x<0'));
    expect(ce.parse('\\sqrt{x^2}').simplify().toString()).toBe('-x');
  });

  test('∫cot³x keeps the ln(|sin x|) term', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('\\int \\cot^3(x) dx').evaluate().toString()).toContain(
      'ln(|sin(x)|)'
    );
  });
});

describe('powers of the logarithm base preserve the principal value', () => {
  test.each(['Ln', 'Log'])('%s with a negative denominator', (op) => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Greater', 'b', 0]));
    ce.assume(ce.expr(['Less', 'y', 0]));
    const base = op === 'Ln' ? 'ExponentialE' : 'b';
    const quotient = ce.expr(['Divide', ['Power', base, 'x'], 'y']);
    const log =
      op === 'Ln' ? ce.expr(['Ln', quotient]) : ce.expr(['Log', quotient, base]);
    const value = log.simplify().subs({ b: 2, x: 3, y: -5 }).N();
    expect(value.im).toBeCloseTo(Math.PI / (op === 'Ln' ? 1 : Math.LN2), 10);
  });

  test.each(['complex', 'negative', 'positive'])('%s base', (domain) => {
    const ce = new ComputeEngine();
    ce.declare('b', domain === 'complex' ? 'complex' : 'real');
    ce.assume(ce.expr(['Greater', 'y', 0]));
    if (domain !== 'complex') {
      const relation = domain === 'negative' ? 'Less' : 'Greater';
      expect(ce.assume(ce.expr([relation, 'b', 0]))).toBe('ok');
    }
    const b =
      domain === 'complex'
        ? ce.expr(['Complex', -1, 1])
        : ce.number(domain === 'negative' ? -2 : 2);
    const at = { b, y: 5 };
    const exponents = [
      2, 3, ce.expr(['Rational', 5, 2]), ce.expr(['Rational', 2, 3]),
    ];
    for (const n of exponents) {
      const power = ce.expr(['Power', 'b', n]);
      const y = ce.symbol('y');
      for (const arg of [
        power,
        power.mul(y),
        power.div(y),
        y.div(power),
      ]) {
        const log = ce.expr(['Log', arg, 'b']);
        const expected = log.subs(at).N();
        const actual = log.simplify().subs(at).N();
        expect(actual.re).toBeCloseTo(expected.re, 10);
        expect(actual.im).toBeCloseTo(expected.im, 10);
      }
    }
  });
});

describe('principal logarithms of exponentials (CE-2884)', () => {
  const ce = new ComputeEngine();
  ce.declare('z', 'complex');
  const e = ce.expr(['Ln', ['Exp', 'z']]);
  const at = { z: ce.expr(['Complex', 0, 4]) };

  test('substitution after either rewrite preserves the principal value', () => {
    for (const result of [e.simplify(), e.evaluate(), ce.expr(['Exp', 'z']).ln()]) {
      const value = result.subs(at).N();
      expect(value.re).toBeCloseTo(0, 12);
      expect(value.im).toBeCloseTo(4 - 2 * Math.PI, 12);
    }
  });

  test.each([-1, 1])('the endpoint %i·πi maps to +πi', (sign) => {
    const z = ce.expr(['Multiply', sign, 'Pi', 'ImaginaryUnit']);
    for (const result of [e.simplify(), e.evaluate()]) {
      expect(result.subs({ z }).N().im).toBeCloseTo(Math.PI, 12);
    }
  });

  test('a complex exponent inside a product, quotient or base-10 log', () => {
    const exp = ce.expr(['Exp', 'z']);
    const angle = 4 - 2 * Math.PI;
    expect(exp.mul(2).ln().simplify().subs(at).N().im).toBeCloseTo(angle, 12);
    const quotient = ce.expr(['Ln', ['Divide', 'x', exp]]);
    expect(quotient.simplify().subs({ ...at, x: 2 }).N().im).toBeCloseTo(
      -angle,
      12
    );
    const log = ce.expr(['Log', ['Power', 10, 'z']]);
    expect(log.simplify().subs(at).N().im).toBeCloseTo(
      4 - (2 * Math.PI) / Math.LN10,
      12
    );
  });

  test('a broad numeric type can hide an imaginary factor', () => {
    const expr = ce.expr(['Ln', ['Exp', ['Multiply', 'ImaginaryUnit', 'x']]]);
    expect(expr.simplify().subs({ x: 4 }).N().im).toBeCloseTo(
      4 - 2 * Math.PI,
      12
    );
  });

  test('a constant integrand keeps its branch in the primitive', () => {
    const primitive = ce.expr(['Integrate', e, 'x']).evaluate();
    expect(primitive.subs({ ...at, x: 2 }).N().im).toBeCloseTo(
      2 * (4 - 2 * Math.PI),
      12
    );
  });

  test('real exponents and generic real symbols still cancel', () => {
    ce.declare('t', 'real');
    for (const x of [ce.symbol('t'), ce.symbol('x'), ce.expr(['Abs', 'z'])]) {
      const log = ce.expr(['Ln', ['Exp', x]]);
      expect(log.simplify().isSame(x)).toBe(true);
      expect(log.evaluate().isSame(x)).toBe(true);
    }
  });
});
