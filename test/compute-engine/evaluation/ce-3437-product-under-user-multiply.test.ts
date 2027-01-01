import { ComputeEngine } from '../../../src/compute-engine';

// CE-3437: after a program defines its own function `Multiply`, a product
// that the arithmetic code builds (the sum `q + q` of a product, `mul()`,
// `neg()`, the boxing of an exact radical coefficient `2√2`) is bound to the
// library `Multiply`, not to the user function (`libraryFn()`,
// `library-shadowing.ts`). A call `Multiply(…)` that the program writes is
// still a call of the user function.

describe('CE-3437: a product built after a user Multiply is defined', () => {
  test('the witness: q + q, substituted and evaluated', () => {
    const ce = new ComputeEngine();
    const q = ce.parse('\\sqrt{2}x');
    ce.assign('Multiply', ce.parse('(a, b) \\mapsto a + b'));
    expect(q.add(q).subs({ x: 10 }).N().re).toBeCloseTo(28.284271247461902, 12);
  });

  test('add(), mul() and neg() of products made before', () => {
    const ce = new ComputeEngine();
    const q = ce.parse('\\sqrt{2}x');
    const x = ce.parse('x');
    ce.assign('Multiply', ce.parse('(a, b) \\mapsto a + b'));
    const at10 = (e: typeof q) => e.subs({ x: 10 }).N().re;
    expect(at10(q.mul(ce.number(3)))).toBeCloseTo(30 * Math.SQRT2, 12);
    expect(at10(x.mul(q))).toBeCloseTo(100 * Math.SQRT2, 12);
    expect(at10(q.neg())).toBeCloseTo(-10 * Math.SQRT2, 12);
    expect(at10(ce.parse('2x').pow(ce.number(2)))).toBeCloseTo(400, 12);
    expect(at10(q.add(ce.parse('3\\sqrt{2}x')))).toBeCloseTo(
      40 * Math.SQRT2,
      12
    );
  });

  test('a call Multiply(…) that the program writes calls the user function', () => {
    const ce = new ComputeEngine();
    ce.assign('Multiply', ce.parse('(a, b) \\mapsto a + b'));
    expect(ce.box(['Multiply', 2, 3]).evaluate().json).toEqual(5);
  });

  test('the arithmetic methods keep a written call of the user Multiply whole', () => {
    const ce = new ComputeEngine();
    ce.assign('Multiply', ce.parse('(a, b) \\mapsto a'));
    const m = ce.box(['Multiply', 2, 3]); // 2
    expect(m.neg().evaluate().json).toEqual(-2);
    expect(m.pow(2).evaluate().json).toEqual(4);
    expect(m.mul(ce.number(5)).evaluate().json).toEqual(10);
    expect(m.add(m).evaluate().json).toEqual(4);
  });

  test('root() and numeratorDenominator keep a written call of the user Multiply whole', () => {
    const ce = new ComputeEngine();
    ce.assign('Multiply', ce.parse('(a, b) \\mapsto a + b'));
    const w = ce.box(['Multiply', 2, 'x']); // 9 at x = 7
    expect(w.root(3).subs({ x: 7 }).N().re).toBeCloseTo(Math.cbrt(9), 12);
    expect(w.numeratorDenominator.map((e) => e.json)).toEqual([
      ['Multiply', 2, 'x'],
      1,
    ]);
  });

  test('a written call of an extension of Multiply with its own evaluate calls it', () => {
    const ce = new ComputeEngine();
    const libraryEvaluate = ce.lookupDefinition('Multiply')!.operator!
      .evaluate as any;
    ce.declare(
      'Multiply',
      {
        evaluate: (ops, options) =>
          ops.length === 2 && ops[0].is(0)
            ? ce.number(99)
            : libraryEvaluate(ops, options),
        compile: 'inherit',
      } as any,
      { extend: true }
    );
    ce.assign('y', 5);
    expect(ce.box(['Multiply', 0, 'y']).evaluate().json).toEqual(99);
    expect(ce.parse('0\\cdot y').evaluate().json).toEqual(99);
  });

  test('a written call of a Multiply declared as a value is kept whole', () => {
    const ce = new ComputeEngine();
    ce.declare('Multiply', 'function');
    const m = ce.box(['Multiply', 2, 'x']);
    expect(m.neg().json).toEqual(['Negate', ['Multiply', 2, 'x']]);
    expect(m.pow(2).json).toEqual(['Power', ['Multiply', 2, 'x'], 2]);
  });

  test('an extension of Divide that changes evaluateAsync is not used for a reciprocal', async () => {
    const ce = new ComputeEngine();
    ce.declare(
      'Divide',
      { evaluateAsync: async () => ce.number(42) },
      { extend: true }
    );
    const r = await ce.symbol('y').inv().subs({ y: 2 }).evaluateAsync();
    expect(r.json).toEqual(['Rational', 1, 2]);
  });

  test('an extension of Divide with another evaluate is not used for a reciprocal', () => {
    // An extension that replaces `evaluate` replaces the library operator
    const ce = new ComputeEngine();
    ce.declare(
      'Divide',
      { lazy: true, evaluate: () => ce.number(42) },
      { extend: true }
    );
    expect(ce.symbol('y').inv().subs({ y: 2 }).evaluate().json).toEqual([
      'Rational',
      1,
      2,
    ]);
  });

  test('an extension of Divide that changes only lazy is not used for a reciprocal', () => {
    const ce = new ComputeEngine();
    ce.declare('Divide', { lazy: true }, { extend: true });
    ce.assign('y', 2);
    expect(ce.symbol('y').inv().evaluate().json).toEqual(['Rational', 1, 2]);
  });

  test('an extension of Sqrt with its own canonical handler is not used for a radical coefficient', () => {
    const ce = new ComputeEngine();
    const q = ce.parse('\\sqrt{2}x');
    ce.declare('Sqrt', { canonical: () => ce.number(42) }, { extend: true });
    expect(q.add(q).subs({ x: 10 }).N().re).toBeCloseTo(20 * Math.SQRT2, 12);
  });

  test('after an extension of Multiply that changes a flag, products keep the library value', () => {
    // The extension shadows the library name (`shadowsLibraryName()`), so a
    // built product is a library product, and a written call is kept whole
    const ce = new ComputeEngine();
    ce.declare('Multiply', { commutative: false }, { extend: true });
    const at = { z: 2, y: 3 };
    expect(ce.symbol('z').mul(ce.symbol('y')).subs(at).evaluate().json).toEqual(
      6
    );
    expect(
      ce.box(['Multiply', 'z', 'y']).neg().subs(at).evaluate().json
    ).toEqual(-6);
  });

  test('a product of a list with a cell that embeds an error does not call the user Multiply', async () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.assign('Multiply', () => {
      calls += 1;
      return ce.number(77);
    });
    const cell = ['If', ['Less', 0, 'x'], ['Error', "'bad'"], 0];
    const p = ce.number(2).mul(ce.box(['List', cell, 1] as any));
    const held = [p.evaluate(), p.N(), await p.evaluateAsync()];
    ce.assign('x', -1);
    for (const value of held) expect(value.evaluate().json).toEqual(['List', 0, 2]);
    ce.assign('x', 1);
    for (const value of held) expect(value.evaluate().toString()).toBe('[Error("bad"),2]');
    expect(calls).toBe(0);
  });

  test('without a user Multiply, the product is not changed', () => {
    const ce = new ComputeEngine();
    const q = ce.parse('\\sqrt{2}x');
    expect(q.add(q).json).toEqual(['Multiply', 2, ['Sqrt', 2], 'x']);
  });
});
