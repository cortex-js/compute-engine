import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';
import { parseEpsil } from '../../../src/epsil/parse-epsil';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

/**
 * Two readings of indexing sets (user decisions of 2026-10-01):
 *
 * 1. A definite integral with only ONE bound (`\int^2 f\,dy`, `\int_0 f\,dy`,
 *    `Limits(y, Nothing, 2)`, the flat `["Integrate", f, "x", 10]`) stays
 *    unevaluated under `evaluate()` and `N()`: no default is chosen for the
 *    missing bound. Before, `\int^2 y^2\,dy` evaluated to 7/3, as if the lower
 *    bound were 1.
 *
 * 2. The flat spelling of `Sum` and `Product` (`["Sum", body, index, lower,
 *    upper]`) is read like the flat spelling of `Integrate`:
 *    `Sum(body, Limits(index, lower, upper))`. Before, it gave
 *    `Error("missing")`.
 */

const ce = new ComputeEngine();

describe('A DEFINITE INTEGRAL WITH ONLY ONE BOUND', () => {
  const ONE_BOUND: [string, () => ReturnType<typeof ce.parse>][] = [
    ['\\int^2 y^2 dy', () => ce.parse('\\int^2 y^2 dy')],
    ['\\int_0 y^2 dy', () => ce.parse('\\int_0 y^2 dy')],
    [
      'Limits(y, Nothing, 2)',
      () =>
        ce.box(['Integrate', ['Power', 'y', 2], ['Limits', 'y', 'Nothing', 2]]),
    ],
    [
      'Limits(y, 0, Nothing)',
      () =>
        ce.box(['Integrate', ['Power', 'y', 2], ['Limits', 'y', 0, 'Nothing']]),
    ],
    ['flat "x", 10', () => ce.box(['Integrate', ['Power', 'x', 2], 'x', 10])],
    ['\\int^2\\int^3 xy dx dy', () => ce.parse('\\int^2\\int^3 xy\\,dx\\,dy')],
    [
      'an inner integral with one bound: \\int_0^1\\int^2 xy dx dy',
      () => ce.parse('\\int_0^1\\int^2 xy\\,dx\\,dy'),
    ],
    [
      // Was `1 - "Nothing"^2`.
      'a first limit with one bound',
      () =>
        ce.box([
          'Integrate',
          ['Multiply', 'x', 'y'],
          ['Limits', 'x', 'Nothing', 1],
          ['Limits', 'y', 0, 2],
        ]),
    ],
    [
      'a second limit with one bound',
      () =>
        ce.box([
          'Integrate',
          ['Multiply', 'x', 'y'],
          ['Limits', 'x', 0, 1],
          ['Limits', 'y', 'Nothing', 2],
        ]),
    ],
  ];

  test.each(ONE_BOUND)('%s stays unevaluated', (_, make) => {
    const expr = make();
    expect(expr.operator).toBe('Integrate');
    const value = expr.evaluate();
    expect(value.operator).toBe('Integrate');
    expect(value.isSame(expr)).toBe(true);
    expect(value.toString()).not.toContain('Nothing');
    const n = expr.N();
    expect(n.operator).toBe('Integrate');
    expect(n.isSame(expr)).toBe(true);
  });

  test('the flat form with one bound reads it as the upper bound', () => {
    expect(ce.box(['Integrate', ['Power', 'x', 2], 'x', 10]).json).toEqual([
      'Integrate',
      ['Function', ['Block', ['Power', 'x', 2]], 'x'],
      ['Limits', 'x', 'Nothing', 10],
    ]);
  });

  test.each([
    '\\int^{2}\\!y^2\\, \\differentialD y',
    '\\int_{0}\\!y^2\\, \\differentialD y',
  ])('%s round-trips', (latex) => {
    const expr = ce.parse(latex);
    expect(expr.latex).toBe(latex);
    expect(ce.parse(expr.latex).isSame(expr)).toBe(true);
    expect(ce.box(expr.json).isSame(expr)).toBe(true);
  });

  test('the indefinite integral is unchanged', () => {
    expect(ce.parse('\\int y^2 dy').evaluate().toString()).toBe('1/3 * y^3');
  });

  test('two bounds are unchanged', () => {
    const value = ce.parse('\\int_0^2 y^2 dy').evaluate();
    expect(value.toString()).toBe('8/3');
    expect(ce.parse('\\int_0^2 y^2 dy').N().re).toBeCloseTo(8 / 3, 12);
    expect(
      ce
        .box(['Integrate', ['Power', 'x', 2], 'x', 0, 2])
        .evaluate()
        .toString()
    ).toBe('8/3');
  });

  test('compiling an integral with one bound falls back to the interpreter', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const result = compile(ce.parse('\\int^2 y^2 dy'));
      expect(result.success).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('THE FLAT FORM OF SUM AND PRODUCT', () => {
  test('Sum(k, k, 1, 10) is 55', () => {
    const expr = ce.box(['Sum', 'k', 'k', 1, 10]);
    expect(expr.json).toEqual(['Sum', 'k', ['Limits', 'k', 1, 10]]);
    expect(expr.evaluate().toString()).toBe('55');
    expect(expr.N().re).toBe(55);
  });

  test('Product(k, k, 1, 5) is 120', () => {
    const expr = ce.box(['Product', 'k', 'k', 1, 5]);
    expect(expr.json).toEqual(['Product', 'k', ['Limits', 'k', 1, 5]]);
    expect(expr.evaluate().toString()).toBe('120');
    expect(expr.N().re).toBe(120);
  });

  test('the flat form and the Limits form are the same expression', () => {
    const flat = ce.box(['Sum', ['Power', 'k', 2], 'k', 1, 10]);
    const limits = ce.box(['Sum', ['Power', 'k', 2], ['Limits', 'k', 1, 10]]);
    expect(flat.isSame(limits)).toBe(true);
    expect(flat.evaluate().toString()).toBe('385');
  });

  test('the index takes the ranged type its Limits spelling takes', () => {
    // `√(1 − ((k − 0.5)/40)²)` is real for `k` in 1..40.
    const body = [
      'Sqrt',
      ['Subtract', 1, ['Power', ['Divide', ['Subtract', 'k', 0.5], 40], 2]],
    ] as const;
    const flat = ce.box(['Sum', body as any, 'k', 1, 40]);
    const limits = ce.box(['Sum', body as any, ['Limits', 'k', 1, 40]]);
    expect(flat.type.toString()).toBe(limits.type.toString());
  });

  test('a symbolic upper bound stays free', () => {
    const expr = ce.box(['Sum', 'k', 'k', 1, 'n']);
    expect(expr.json).toEqual(['Sum', 'k', ['Limits', 'k', 1, 'n']]);
    expect(expr.freeVariables).toEqual(['n']);
    const closed = expr.simplify();
    // n(n + 1)/2, checked at several values of n.
    for (const n of [1, 4, 10, 37]) {
      expect(closed.subs({ n }).N().re).toBe((n * (n + 1)) / 2);
      expect(expr.subs({ n }).evaluate().re).toBe((n * (n + 1)) / 2);
    }
  });

  test('a symbolic upper bound reads an assigned value', () => {
    const ce2 = new ComputeEngine();
    ce2.assign('n', 4);
    expect(ce2.box(['Sum', 'k', 'k', 1, 'n']).evaluate().toString()).toBe('10');
  });

  test('several flat indexes', () => {
    const expr = ce.box(['Sum', ['Multiply', 'i', 'j'], 'i', 1, 3, 'j', 1, 2]);
    expect(expr.json).toEqual([
      'Sum',
      ['Multiply', 'i', 'j'],
      ['Limits', 'i', 1, 3],
      ['Limits', 'j', 1, 2],
    ]);
    expect(expr.evaluate().toString()).toBe('18');
  });

  test('one bound after the index is the upper bound, as for Integrate', () => {
    expect(ce.box(['Sum', 'k', 'k', 10]).json).toEqual([
      'Sum',
      'k',
      ['Limits', 'k', 'Nothing', 10],
    ]);
  });

  test('the documented forms are unchanged', () => {
    expect(ce.box(['Sum', 'k', ['Limits', 'k', 1, 10]]).evaluate().re).toBe(55);
    expect(ce.box(['Sum', 'k', ['Tuple', 'k', 1, 10]]).evaluate().re).toBe(55);
    expect(
      ce.box(['Sum', 'k', ['Element', 'k', ['List', 1, 2, 3]]]).evaluate().re
    ).toBe(6);
    expect(ce.box(['Sum', ['List', 1, 2, 3]]).evaluate().re).toBe(6);
    expect(ce.box(['Sum', 'k', 'k']).json).toEqual([
      'Sum',
      'k',
      ['Limits', 'k', 'Nothing', 'Nothing'],
    ]);
    expect(ce.parse('\\sum_{k=1}^{10} k').evaluate().re).toBe(55);
  });

  test('the Epsil call form ∑(k, k, 1, 10) evaluates', () => {
    const [sum] = parseEpsil('∑(k, k, 1, 10)');
    expect(ce.box(sum).evaluate().re).toBe(55);
    const [product] = parseEpsil('∏(k, k, 1, 5)');
    expect(ce.box(product).evaluate().re).toBe(120);
  });

  test('the flat form compiles', () => {
    const sum = compile(ce.box(['Sum', 'k', 'k', 1, 10]));
    expect(sum.success).toBe(true);
    expect(sum.run!()).toBe(55);
    const product = compile(ce.box(['Product', 'k', 'k', 1, 5]));
    expect(product.success).toBe(true);
    expect(product.run!()).toBe(120);
  });
});

describe('A CLAUSE AFTER A BARE INDEX IS NOT A BOUND', () => {
  // An indexing-set clause (`Limits`, `Element`, …) after a bare index ends
  // the flat clause of that index. Before, it was read as the upper bound of
  // the index, and the index of the clause was not bound.
  test('Integrate(x·y, x, Limits(y, 0, 1)) keeps two integration variables', () => {
    const expr = ce.box([
      'Integrate',
      ['Multiply', 'x', 'y'],
      'x',
      ['Limits', 'y', 0, 1],
    ]);
    expect(expr.json).toEqual([
      'Integrate',
      ['Function', ['Block', ['Multiply', 'x', 'y']], 'x', 'y'],
      ['Limits', 'x', 'Nothing', 'Nothing'],
      ['Limits', 'y', 0, 1],
    ]);
    // The integral over `x` is indefinite, so its value is a function of
    // `x` (`x²/4`) and `x` is free; `y` is bound by its definite clause.
    expect(expr.unknowns).toEqual(['x']);
  });

  test('a clause in the upper-bound position is not the upper bound', () => {
    expect(
      ce.box([
        'Integrate',
        ['Multiply', 'x', 'y'],
        'x',
        0,
        ['Limits', 'y', 0, 1],
      ]).json
    ).toEqual([
      'Integrate',
      ['Function', ['Block', ['Multiply', 'x', 'y']], 'x', 'y'],
      ['Limits', 'x', 'Nothing', 0],
      ['Limits', 'y', 0, 1],
    ]);
  });

  test('Sum(n·k, n, Limits(k, 1, 3)) and Sum(n·k, n, Element(k, …))', () => {
    expect(
      ce.box(['Sum', ['Multiply', 'n', 'k'], 'n', ['Limits', 'k', 1, 3]]).json
    ).toEqual([
      'Sum',
      ['Multiply', 'k', 'n'],
      ['Limits', 'n', 'Nothing', 'Nothing'],
      ['Limits', 'k', 1, 3],
    ]);
    expect(
      ce.box([
        'Sum',
        ['Multiply', 'n', 'k'],
        'n',
        ['Element', 'k', ['List', 1, 2]],
      ]).json
    ).toEqual([
      'Sum',
      ['Multiply', 'k', 'n'],
      ['Limits', 'n', 'Nothing', 'Nothing'],
      ['Element', 'k', ['List', 1, 2]],
    ]);
  });
});

describe("Rejected integration limits", () => {
  // CE-1384: an operand of `Integrate` that is not a limit is an error, not
  // left out: left out, the integral became indefinite.

  const ce = new ComputeEngine();
  const value = (source: string) =>
    String(executeEpsil(new ComputeEngine(), source).value);

  describe('AN OPERAND OF INTEGRATE THAT IS NOT A LIMIT', () => {
    test('a limit with a step is an error', () => {
      expect(value('integrate(x, (x, 0, 1, 2))')).toContain('incompatible-type');
      expect(
        ce
          .box(['Integrate', ['Square', 'x'], ['Limits', 'x', 0, 1, 5]])
          .evaluate()
          .toString()
      ).toContain('incompatible-type');
    });

    test('an `in` clause, a set and a number are errors', () => {
      // `0..1` is the discrete range {0, 1}, not an interval.
      expect(value('integrate(x, x in 0..1)')).toContain('incompatible-type');
      expect(
        ce.box(['Integrate', 'x', ['Set', 'x', 0, 1]]).evaluate().toString()
      ).toContain('incompatible-type');
      expect(value('integrate(x, 2)')).toContain('incompatible-type');
    });

    test('the limits that Integrate reads are unchanged', () => {
      expect(value('integrate(x, (x, 0, 1))')).toBe('1/2');
      expect(value('integrate(x, x, 0, 1)')).toBe('1/2');
      expect(value('integrate(x, x)')).toBe('1/2 * x^2');
      expect(value('integrate(x * y, x, y)')).toBe('1/4 * x^2 * y^2');
      expect(ce.parse('\\int_0^1 x^2 dx').evaluate().toString()).toBe('1/3');
      expect(
        ce.parse('\\oint_{|z|=2} \\frac{1}{z} dz').evaluate().toString()
      ).toBe('2i * pi');
    });
  });
});

describe('THE FLAT FORM ["Integrate", f, "y", lower, upper]', () => {
  const ce = new ComputeEngine();
  const limitsOf = (e: unknown[]) =>
    JSON.stringify(ce.box(['Integrate', ...e] as any).json.slice(2));

  test('a symbolic bound is a bound', () => {
    const e = ce.box(['Integrate', ['Power', 'y', 2], 'y', 0, 'Pi']);
    expect(JSON.stringify(e.json.slice(2))).toBe('[["Limits","y",0,"Pi"]]');
    // ∫₀^π y² dy = π³/3 (was −π/3)
    expect(e.evaluate().N().re).toBeCloseTo(Math.PI ** 3 / 3, 12);
    expect(
      ce
        .box(['Integrate', ['Power', 'y', 2], 'y', 0, 'b'])
        .evaluate()
        .toString()
    ).toBe('1/3 * b^3');
    expect(
      limitsOf([['Power', 'y', 2], 'y', 'Pi', ['Multiply', 2, 'Pi']])
    ).toBe('[["Limits","y","Pi",["Multiply",2,"Pi"]]]');
  });

  test('variable names after the variable are more variables', () => {
    expect(limitsOf([['Multiply', 'x', 'y', 'z'], 'x', 'y', 'z'])).toBe(
      '[["Limits","x","Nothing","Nothing"],["Limits","y","Nothing","Nothing"],["Limits","z","Nothing","Nothing"]]'
    );
    expect(limitsOf([['Multiply', 'x', 'y'], 'x', 'y', 0, 2])).toBe(
      '[["Limits","x","Nothing","Nothing"],["Limits","y",0,2]]'
    );
    expect(limitsOf([['Multiply', 'x', 'y'], 'x', 0, 1, 'y', 0, 2])).toBe(
      '[["Limits","x",0,1],["Limits","y",0,2]]'
    );
  });

  test('the Epsil call form', () => {
    const value: any = executeEpsil(new ComputeEngine(), '∫(y^2, y, 0, π)');
    expect(value.value.N().re).toBeCloseTo(Math.PI ** 3 / 3, 12);
  });
});

/**
 * `Limits` with a step (GitHub #517): `["Limits", "i", 1, 4, 2]` is the
 * Wolfram iterator `{i, 1, 4, 2}`. A big operator reads it as
 * `Element(i, Range(1, 4, 2))`; before, the step was dropped and
 * `Sum(i, Limits(i, 1, 4, 2))` was 10.
 */
type Json = Parameters<typeof ce.box>[0];

function stepped(
  op: 'Sum' | 'Product',
  body: Json,
  lo: Json,
  hi: Json,
  step: Json
) {
  return ce.box([op, body, ['Limits', 'i', lo, hi, step]] as Json);
}

function ranged(
  op: 'Sum' | 'Product',
  body: Json,
  lo: Json,
  hi: Json,
  step: Json
) {
  return ce.box([op, body, ['Element', 'i', ['Range', lo, hi, step]]] as Json);
}

describe('LIMITS WITH A STEP', () => {
  test('the step is kept by boxing', () => {
    expect(ce.box(['Limits', 'i', 1, 4, 2]).json).toEqual([
      'Limits',
      'i',
      1,
      4,
      2,
    ]);
    expect(ce.box(['Sum', 'i', ['Limits', 'i', 1, 4, 2]]).json).toEqual([
      'Sum',
      'i',
      ['Element', 'i', ['Range', 1, 4, 2]],
    ]);
  });

  // [lower, upper, step, sum of i, product of i]
  const cases: [Json, Json, Json, string, string][] = [
    [1, 4, 2, '4', '3'],
    [4, 1, -2, '6', '8'],
    [1, 10, 3, '22', '280'],
    // The step does not divide the span: 1, 5, 9.
    [1, 10, 4, '15', '45'],
    [10, 1, -4, '18', '120'],
    // An empty range: the sum is 0 and the product is 1.
    [5, 1, 2, '0', '1'],
    [1, 5, -1, '0', '1'],
    // A step of 0 gives the empty range, as `Range(1, 4, 0)` does.
    [1, 4, 0, '0', '1'],
    // A step that is not an integer gives the values of `Range`.
    [1, 4, 0.5, '17.5', '315'],
    [1, 4, ['Rational', 1, 2], '35/2', '315'],
  ];

  test.each(cases)(
    'Sum and Product over Limits(i, %j, %j, %j)',
    (lo, hi, step, sum, product) => {
      const s = stepped('Sum', 'i', lo, hi, step);
      expect(s.evaluate().toString()).toBe(sum);
      expect(s.N().re).toBeCloseTo(ce.parse(sum).N().re, 12);
      const r = ranged('Sum', 'i', lo, hi, step);
      expect(s.evaluate().isSame(r.evaluate())).toBe(true);

      const p = stepped('Product', 'i', lo, hi, step);
      expect(p.evaluate().toString()).toBe(product);
      expect(p.N().re).toBeCloseTo(ce.parse(product).N().re, 12);
    }
  );

  test('a body that uses the index', () => {
    const s = stepped('Sum', ['Power', 'i', 2], 1, 4, 2);
    expect(s.evaluate().toString()).toBe('10');
    expect(s.N().re).toBe(10);
  });

  test('a stepped clause with a second clause', () => {
    const s = ce.box([
      'Sum',
      ['Multiply', 'i', 'j'],
      ['Limits', 'i', 1, 4, 2],
      ['Limits', 'j', 1, 2],
    ]);
    expect(s.evaluate().toString()).toBe('12');
  });

  test('a symbolic upper bound stays symbolic until it is known', () => {
    const s = ce.box(['Sum', 'i', ['Limits', 'i', 1, 'm', 2]]);
    expect(s.evaluate().operator).toBe('Sum');
    expect(s.subs({ m: 7 }).evaluate().toString()).toBe('16');
  });

  test('a stepped Tuple accepts a step that is not an integer; a Set is no iterator', () => {
    // These threw a type error: the index was declared `integer`.
    expect(
      ce.box(['Sum', 'i', ['Tuple', 'i', 1, 4, 0.5]]).evaluate().toString()
    ).toBe('17.5');
    expect(
      ce
        .box(['Sum', 'i', ['Tuple', 'i', 1, 4, ['Rational', 1, 2]]])
        .evaluate()
        .toString()
    ).toBe('35/2');
    expect(
      JSON.stringify(
        ce
          .box(['Sum', 'i', ['Set', 'i', 1, 4, ['Rational', 1, 2]]])
          .evaluate().json
      )
    ).toContain('"Error"');
  });

  test('compilation declines a stepped clause; the fallback works', () => {
    const s = compile(stepped('Sum', 'i', 1, 4, 2));
    expect(s.success).toBe(false);
    expect(s.run!()).toBe(4);
    const p = compile(stepped('Product', 'i', 1, 10, 4));
    expect(p.success).toBe(false);
    expect(p.run!()).toBe(45);
  });

  test('NDSolve does not read a step: it stays unevaluated', () => {
    const ode = (limits: Json) =>
      ce.box([
        'NDSolve',
        ['Equal', ['D', ['y', 't'], 't'], ['y', 't']],
        'y',
        limits,
        1,
      ] as Json);
    expect(ode(['Limits', 't', 0, 1]).evaluate().operator).toBe('List');
    expect(ode(['Limits', 't', 0, 1, 0.5]).evaluate().operator).toBe(
      'NDSolve'
    );
  });

  test('LaTeX round trip', () => {
    const s = ce.box(['Sum', 'i', ['Limits', 'i', 1, 4, 2]]);
    expect(s.latex).toBe(String.raw`\sum_{i\in 1..3..4}i`);
    expect(ce.parse(s.latex).json).toEqual(s.json);
    expect(ce.parse(s.latex).evaluate().toString()).toBe('4');

    // A non-canonical stepped clause is written as its canonical form.
    const raw = ce.box(['Product', 'i', ['Limits', 'i', 1, 10, 4]], {
      canonical: false,
    });
    expect(raw.latex).toBe(String.raw`\prod_{i\in 1..5..10}i`);
    expect(ce.parse(raw.latex).evaluate().toString()).toBe('45');

    // A `Limits` that is not in a big operator.
    const limits = ce.box(['Limits', 'i', 1, 4, 2]);
    expect(ce.parse(limits.latex).json).toEqual(limits.json);
  });
});
