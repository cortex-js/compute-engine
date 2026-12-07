import { ComputeEngine } from '../../../src/compute-engine';

/**
 * The engine used to have TWO canonical spellings of the imaginary unit: the
 * complex literal `["Complex", 0, 1]` (what bare `i` parsed to) and the symbol
 * `"ImaginaryUnit"` (what `\imaginaryI` parsed to). Since the serializer emits
 * `\imaginaryI` for both, `ce.parse('i')` did not round-trip.
 *
 * Ruling: `["Complex", 0, 1]` is THE canonical spelling. The `ImaginaryUnit`
 * symbol is declared with `holdUntil: 'never'`, so canonicalizing it must
 * substitute its value. Raw MathJSON `"ImaginaryUnit"` remains reachable
 * non-canonically.
 */
describe('imaginary unit: one canonical spelling', () => {
  const ce = new ComputeEngine();

  test('parse route: `i` and `\\imaginaryI` agree', () => {
    const a = ce.parse('i');
    const b = ce.parse('\\imaginaryI');
    expect(a.json).toEqual(['Complex', 0, 1]);
    expect(b.json).toEqual(['Complex', 0, 1]);
    expect(a.isSame(b)).toBe(true);
  });

  test('parse route: `\\mathrm{i}` and `\\operatorname{i}` agree', () => {
    expect(ce.parse('\\mathrm{i}').json).toEqual(['Complex', 0, 1]);
    expect(ce.parse('\\operatorname{i}').json).toEqual(['Complex', 0, 1]);
  });

  test('box route: `ImaginaryUnit` canonicalizes to Complex(0, 1)', () => {
    expect(ce.box('ImaginaryUnit').canonical.json).toEqual(['Complex', 0, 1]);
    expect(ce.symbol('ImaginaryUnit').json).toEqual(['Complex', 0, 1]);
    expect(ce.expr('ImaginaryUnit').json).toEqual(['Complex', 0, 1]);
  });

  test('all three routes agree structurally', () => {
    const fromLatex = ce.parse('i');
    const fromCommand = ce.parse('\\imaginaryI');
    const fromJson = ce.box('ImaginaryUnit').canonical;
    expect(fromLatex.isSame(fromCommand)).toBe(true);
    expect(fromLatex.isSame(fromJson)).toBe(true);
    expect(fromJson.isSame(ce.I)).toBe(true);
  });

  test('raw MathJSON `ImaginaryUnit` stays a symbol non-canonically', () => {
    expect(ce.box('ImaginaryUnit', { canonical: false }).json).toBe(
      'ImaginaryUnit'
    );
  });

  test('round-trips through LaTeX', () => {
    for (const latex of ['i', '\\imaginaryI']) {
      const expr = ce.parse(latex);
      expect(expr.toLatex()).toBe('\\imaginaryI');
      expect(ce.parse(expr.toLatex()).isSame(expr)).toBe(true);
    }
    // The serializer still emits `\imaginaryI` for the complex literal
    expect(ce.I.toLatex()).toBe('\\imaginaryI');
    expect(ce.box('ImaginaryUnit').canonical.toLatex()).toBe('\\imaginaryI');
  });

  test('arithmetic is unaffected', () => {
    expect(ce.parse('i^2').evaluate().json).toBe(-1);
    expect(ce.parse('\\imaginaryI^2').evaluate().json).toBe(-1);
    expect(ce.parse('\\frac{1}{i}').evaluate().json).toEqual([
      'Complex',
      0,
      -1,
    ]);
    expect(ce.parse('e^{i\\pi}').evaluate().json).toBe(-1);
    expect(ce.parse('(2+3i)(1-i)').evaluate().json).toEqual(['Complex', 5, 1]);
    expect(ce.parse('2i').json).toEqual(['Complex', 0, 2]);
    expect(ce.expr(['Multiply', 3, 'ImaginaryUnit']).json).toEqual([
      'Complex',
      0,
      3,
    ]);
    expect(ce.expr(['Negate', 'ImaginaryUnit']).json).toEqual([
      'Complex',
      0,
      -1,
    ]);
  });

  test('the symbol still has a definition (documentation/type surface)', () => {
    expect(ce.symbolInfo('ImaginaryUnit')).toBeDefined();
  });
});

/**
 * `ce.I` — the interned imaginary unit every spelling resolves to — used to be
 * built from `{ im: 1 }`, which `_numericValue()` turns into an *inexact*
 * Big/Machine value, whereas the `["Complex", 0, 1]` literal boxes to an
 * ExactNumericValue. Exactness-gated folds (`canonicalPower`) then declined on
 * one route and fired on the other: `Power(ImaginaryUnit, 2)` stayed `i^2`
 * while `Power(Complex(0,1), 2)` folded to `-1`, so canonicalization was not
 * idempotent across a `.json` round-trip.
 */
describe('imaginary unit: the interned value is exact', () => {
  const ce = new ComputeEngine();

  test('`ce.I` is exact, like the Complex literal', () => {
    expect(ce.I.isExact).toBe(true);
    expect(ce.box(['Complex', 0, 1]).isExact).toBe(true);
    expect(ce.I.isSame(ce.box(['Complex', 0, 1]))).toBe(true);
  });

  test('powers fold identically on the symbol and literal routes', () => {
    const expected = {
      '-2': -1,
      '-1': ['Complex', 0, -1],
      1: ['Complex', 0, 1],
      2: -1,
      3: ['Complex', 0, -1],
      4: 1,
      5: ['Complex', 0, 1],
    };
    for (const [n, json] of Object.entries(expected)) {
      const exponent = Number(n);
      expect(ce.box(['Power', 'ImaginaryUnit', exponent]).json).toEqual(json);
      expect(ce.box(['Power', ['Complex', 0, 1], exponent]).json).toEqual(json);
      expect(ce.parse(`i^{${exponent}}`).json).toEqual(json);
    }
  });

  test('canonicalization is idempotent across a JSON round-trip', () => {
    for (const expr of [
      ce.box(['Power', 'ImaginaryUnit', 2]),
      ce.box(['Power', 'ImaginaryUnit', 3]),
      ce.parse('i^2'),
      ce.parse('\\imaginaryI^3'),
      ce.parse('(1+i)^2'),
    ]) {
      expect(ce.box(expr.json).json).toEqual(expr.json);
    }
  });

  test('simplify() folds small powers of i', () => {
    expect(ce.parse('i^2').simplify().json).toBe(-1);
    expect(ce.parse('i^3').simplify().json).toEqual(['Complex', 0, -1]);
    expect(ce.parse('i^4').simplify().json).toBe(1);
    expect(ce.box(['Power', 'ImaginaryUnit', 2]).simplify().json).toBe(-1);
  });

  /**
   * The `n·i` promotion in `canonicalMultiply` (an integer/rational/radical
   * followed by the imaginary unit folds to an exact pure-imaginary literal)
   * used to accept a NON-finite left operand and build a value out of an
   * infinite component: `Multiply(+∞, i)` collapsed to `NaN` at
   * canonicalization while `Multiply(i, +∞)` stayed symbolic. Infinities are
   * excluded from folding (see the canonicalization contract), so both
   * operand orders must keep the product symbolic.
   *
   * `evaluate()` answers `~oo`: the product is infinite with no real direction
   * left, and the engine's single point at infinity represents exactly that.
   * It is not the indeterminate form, which is reserved for `0 · ∞`.
   */
  test('a product of an infinity and i stays symbolic in both orders', () => {
    for (const [a, b] of [
      ['PositiveInfinity', 'ImaginaryUnit'],
      ['ImaginaryUnit', 'PositiveInfinity'],
      ['PositiveInfinity', ['Complex', 0, 1]],
      [['Complex', 0, 1], 'PositiveInfinity'],
      ['NegativeInfinity', 'ImaginaryUnit'],
      ['ImaginaryUnit', 'NegativeInfinity'],
    ] as const) {
      const e = ce.box(['Multiply', a, b] as any);
      expect(e.operator).toBe('Multiply');
      expect(e.isNaN).not.toBe(true);
      // `evaluate()` reaches the one point at infinity, on every route
      expect(e.evaluate().json).toBe('ComplexInfinity');
    }
  });

  test('a sum of an infinity and i stays symbolic in both orders', () => {
    for (const [a, b] of [
      ['PositiveInfinity', 'ImaginaryUnit'],
      ['ImaginaryUnit', 'PositiveInfinity'],
      ['PositiveInfinity', ['Complex', 0, 1]],
    ] as const) {
      const e = ce.box(['Add', a, b] as any);
      expect(e.json).toEqual(['Add', 'PositiveInfinity', ['Complex', 0, 1]]);
      expect(e.evaluate().json).toBe('PositiveInfinity');
    }
  });

  test('the finite n·i promotion still folds', () => {
    expect(ce.box(['Multiply', 2, 'ImaginaryUnit']).json).toEqual([
      'Complex',
      0,
      2,
    ]);
    expect(
      ce.box(['Multiply', ['Rational', 1, 2], 'ImaginaryUnit']).json
    ).toEqual(['Complex', 0, ['Rational', 1, 2]]);
    expect(ce.box(['Multiply', ['Sqrt', 2], 'ImaginaryUnit']).json).toEqual([
      'Complex',
      0,
      ['Sqrt', 2],
    ]);
    expect(ce.box(['Multiply', 0.5, 'ImaginaryUnit']).json).toEqual([
      'Complex',
      0,
      0.5,
    ]);
  });

  test('the exactness contract still holds for i', () => {
    // `√i` has an exact value in the representable set, `(√2/2)(1 + i)`, so
    // evaluate() reduces it the same way it reduces `√(i/4)` and `√(4i)`
    // (user decision, 2026-09-25: this replaced a pin that kept `√i` as a
    // symbolic `Sqrt`).
    expect(ce.parse('\\sqrt{i}').evaluate().json).toEqual([
      'Complex',
      ['Divide', ['Sqrt', 2], 2],
      ['Divide', ['Sqrt', 2], 2],
    ]);
    expect(ce.box(['Sqrt', 'ImaginaryUnit']).evaluate().json).toEqual([
      'Complex',
      ['Divide', ['Sqrt', 2], 2],
      ['Divide', ['Sqrt', 2], 2],
    ]);
    expect(ce.parse('i^{1/2}').evaluate().json).toEqual([
      'Complex',
      ['Divide', ['Sqrt', 2], 2],
      ['Divide', ['Sqrt', 2], 2],
    ]);
    // √(−i) = (√2/2)(1 − i), the principal root (real part positive)
    expect(ce.parse('\\sqrt{-i}').evaluate().json).toEqual([
      'Complex',
      ['Divide', ['Sqrt', 2], 2],
      ['Negate', ['Divide', ['Sqrt', 2], 2]],
    ]);
    for (const [src, im] of [
      ['\\sqrt{i}', Math.SQRT1_2],
      ['\\sqrt{-i}', -Math.SQRT1_2],
      ['i^{1/2}', Math.SQRT1_2],
    ] as const) {
      const exact = ce.parse(src).evaluate().N();
      const float = ce.parse(src).N();
      expect(exact.re).toBeCloseTo(Math.SQRT1_2, 10);
      expect(exact.im).toBeCloseTo(im, 10);
      expect(float.re).toBeCloseTo(Math.SQRT1_2, 10);
      expect(float.im).toBeCloseTo(im, 10);
    }
    // The principal fourth root of a negative value is √(√(−a)), so it is
    // exact whenever that square root of a Gaussian value is: ∜(−1) is the
    // same value as √i. `(−1)^{1/4}` canonicalizes to the same `Root`.
    const halfSqrt2 = ['Divide', ['Sqrt', 2], 2];
    for (const [src, json, re, im] of [
      [
        '\\sqrt[4]{-1}',
        ['Complex', halfSqrt2, halfSqrt2],
        Math.SQRT1_2,
        Math.SQRT1_2,
      ],
      [
        '(-1)^{1/4}',
        ['Complex', halfSqrt2, halfSqrt2],
        Math.SQRT1_2,
        Math.SQRT1_2,
      ],
      ['\\sqrt[4]{-4}', ['Complex', 1, 1], 1, 1],
      [
        '\\sqrt[4]{-16}',
        ['Complex', ['Sqrt', 2], ['Sqrt', 2]],
        Math.SQRT2,
        Math.SQRT2,
      ],
      [
        '\\sqrt[4]{-9}',
        ['Complex', ['Divide', ['Sqrt', 6], 2], ['Divide', ['Sqrt', 6], 2]],
        Math.sqrt(6) / 2,
        Math.sqrt(6) / 2,
      ],
      [
        '\\sqrt[4]{-\\frac14}',
        ['Complex', ['Rational', 1, 2], ['Rational', 1, 2]],
        0.5,
        0.5,
      ],
      [
        '(-4)^{-1/4}',
        ['Complex', ['Rational', 1, 2], ['Rational', -1, 2]],
        0.5,
        -0.5,
      ],
    ] as const) {
      expect(ce.parse(src).evaluate().json).toEqual(json);
      const exact = ce.parse(src).evaluate().N();
      const float = ce.parse(src).N();
      expect(exact.re).toBeCloseTo(re, 10);
      expect(exact.im).toBeCloseTo(im, 10);
      expect(float.re).toBeCloseTo(re, 10);
      expect(float.im).toBeCloseTo(im, 10);
    }
    // No exact value: ∜(−2) = 2^{1/4}(√2/2)(1 + i) needs a fourth root, and
    // the sixth and eighth roots of −1 have components with different
    // radicals. They stay a `Root`.
    for (const src of ['\\sqrt[4]{-2}', '\\sqrt[6]{-1}', '\\sqrt[8]{-1}'])
      expect(ce.parse(src).evaluate().operator).toBe('Root');
    // An odd root of a negative value keeps the real-root convention.
    expect(ce.parse('\\sqrt[3]{-8}').evaluate().json).toEqual(-2);
    // The `root()` method and `simplify()` gave the root of the absolute
    // value, ∜(−16) = 2, which is not a fourth root of −16.
    expect(ce.number(-16).root(4).json).toEqual([
      'Complex',
      ['Sqrt', 2],
      ['Sqrt', 2],
    ]);
    expect(ce.parse('\\sqrt[4]{-16}').simplify().json).toEqual([
      'Complex',
      ['Sqrt', 2],
      ['Sqrt', 2],
    ]);
    expect(ce.parse('\\sqrt[4]{-1}').simplify().isSame(1)).toBe(false);
    expect(ce.parse('-x').root(4).operator).toBe('Root');
    // A negative odd index is odd too: in JavaScript `-3 % 2` is `-1`, and
    // the method skipped the real-root rewrite. (−8)^(−1/3) = −1/2.
    expect(ce.number(-8).root(-3).json).toEqual(['Rational', -1, 2]);
    // Both float lanes give the imaginary square root of a negative real
    // (the big-decimal lane gave NaN).
    expect(ce._numericValue(ce.bignum('-4')).root(2).im).toBe(2);
    expect(ce._numericValue(-4).root(2).im).toBe(2);
    // A transcendental of an exact argument stays symbolic under evaluate()
    // and numericizes only under N().
    expect(ce.parse('\\ln(i)').evaluate().operator).toBe('Ln');
    expect(ce.parse('\\ln(i)').N().im).toBeCloseTo(Math.PI / 2, 10);
    // An inexact operand still numericizes
    expect(ce.parse('1.5i').json).toEqual(['Complex', 0, 1.5]);
  });
});
